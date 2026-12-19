import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import {
  injectBlueskyMainWorld,
  injectFarcasterMainWorld,
  injectInstagramMainWorld,
  injectLinkedInArticleMainWorld,
  injectMediumArticleMainWorld,
  injectRedditMainWorld,
  injectSubstackArticleMainWorld,
  injectSubstackNoteMainWorld,
  injectThreadsMainWorld,
  injectXArticleMainWorld,
  waitForXArticleDraftSavedMainWorld,
  injectXThreadMainWorld,
} from "../src/adapters/overseas-injectors.ts";
import type { InjectResult, ThreadInjectPayload } from "../src/adapters/inject-types.ts";
import { evaluateInPage } from "./x-page-fixture.ts";

const first = "First section.";
const second = "Second section.";
const image = {
  name: "slide.png",
  mime: "image/png",
  base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
};
const thread: ThreadInjectPayload = {
  segments: [{ text: first, files: [] }, { text: second, files: [] }],
  tags: [],
};
const caption: ThreadInjectPayload = { segments: [{ text: first, files: [image] }], tags: [] };
const article = { title: "Notes", plainText: first, htmlContent: "<p>First section.</p>", reverseFigures: [] };
const post = { segments: [{ text: first, files: [] }], tags: [] };
const account = '<button data-testid="SideNav_AccountSwitcher_Button">@alice</button>';
const editor = '<div contenteditable="true" role="textbox"></div>';
const add = '<button data-testid="addButton" aria-label="Add another post">+</button>';

async function run<T>(win: Window, fn: (payload: T) => Promise<InjectResult>, payload: T): Promise<InjectResult> {
  const result = await evaluateInPage(win, fn.toString(), [payload]);
  assert.ok(result && typeof result === "object" && "ok" in result && "draftUrl" in result);
  return result as InjectResult;
}

function fixture(html: string, url = "https://x.com/compose/post"): Window {
  const win = new Window({ url });
  win.document.body.innerHTML = html + '<button id="publish" type="button">Post</button>';
  win.document.getElementById("publish")?.addEventListener("click", () => {
    win.document.body.dataset.published = "yes";
  });
  return win;
}

for (const [name, fn, html] of [
  ["X", injectXThreadMainWorld, account + '<div role="dialog"><textarea></textarea></div>'],
  ["Farcaster", injectFarcasterMainWorld, '<textarea placeholder="New cast"></textarea>'],
  ["Bluesky", injectBlueskyMainWorld, editor],
  ["Threads", injectThreadsMainWorld, editor],
] as const) {
  test(name + " never overwrites an earlier post when the next composer is missing", async (t) => {
    const win = fixture(html);
    t.after(() => win.happyDOM.close());
    const result = await run(win, fn, thread);
    const value = win.document.querySelector("textarea")?.value ?? win.document.querySelector("[contenteditable]")?.textContent;
    assert.equal(result.ok, false);
    assert.ok(!value || value === first);
    assert.equal(win.document.body.dataset.published, undefined);
  });
}

test("X waits for the second composer and verifies both posts before reporting success", async (t) => {
  const win = fixture(account + '<div role="dialog"><textarea></textarea>' + add + "</div>");
  t.after(() => win.happyDOM.close());
  win.document.querySelector('[data-testid="addButton"]')?.addEventListener("click", () => {
    setTimeout(() => win.document.querySelector('[role="dialog"]')?.appendChild(win.document.createElement("textarea")), 120);
  });
  const result = await run(win, injectXThreadMainWorld, { ...thread, expectedHandle: "@ALICE" });
  assert.equal(result.ok, true);
  assert.deepEqual(Array.from(win.document.querySelectorAll("textarea"), (e) => e.value), [first, second]);
  assert.equal(win.document.body.dataset.published, undefined);
});

test("X stops before writing the next segment if the composer switches accounts", async (t) => {
  const win = fixture(account + '<div role="dialog"><textarea></textarea>' + add + "</div>");
  t.after(() => win.happyDOM.close());
  win.document.querySelector('[data-testid="addButton"]')?.addEventListener("click", () => {
    const switcher = win.document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    if (switcher) switcher.textContent = "@bob";
    win.document.querySelector('[role="dialog"]')?.appendChild(win.document.createElement("textarea"));
  });
  const result = await run(win, injectXThreadMainWorld, { ...thread, expectedHandle: "alice" });
  assert.equal(result.code, "account-mismatch");
  assert.equal(result.activeHandle, "bob");
  assert.deepEqual(Array.from(win.document.querySelectorAll("textarea"), (e) => e.value), [first, ""]);
});

test("X refuses a draft when the account switcher and compose dialog disagree", async (t) => {
  const win = fixture(account + '<div role="dialog"><img alt="@bob"><textarea></textarea></div>');
  t.after(() => win.happyDOM.close());
  const result = await run(win, injectXThreadMainWorld, { ...post, expectedHandle: "alice" });
  assert.equal(result.code, "account-mismatch");
  assert.equal(win.document.querySelector("textarea")?.value, "");
});

test("X rejects silently truncated input and missing image controls", async (t) => {
  const win = fixture(account + '<div role="dialog"><textarea></textarea></div>');
  t.after(() => win.happyDOM.close());
  const box = win.document.querySelector("textarea");
  assert.ok(box);
  box.addEventListener("input", () => { box.value = box.value.slice(0, 26); }, { once: true });
  const result = await run(win, injectXThreadMainWorld, {
    tags: [], segments: [{ text: "123456789012345678901234567890 first", files: [] }],
  });
  assert.equal(result.ok, false);
  box.value = "";
  assert.equal((await run(win, injectXThreadMainWorld, caption)).ok, false);
});

test("X Articles rechecks the account after opening the editor", async (t) => {
  const win = fixture(account + '<main><button type="button" aria-label="Write">Write</button></main>', "https://x.com/compose/articles");
  t.after(() => win.happyDOM.close());
  win.document.querySelector("main button")?.addEventListener("click", () => {
    win.document.body.innerHTML = account.replace("alice", "bob") +
      '<textarea placeholder="Add a title"></textarea><div class="x-article-editor" contenteditable="true"></div>';
  });
  const result = await run(win, injectXArticleMainWorld, { ...article, expectedHandle: "alice" });
  assert.equal(result.code, "account-mismatch");
  assert.equal(win.document.querySelector("textarea")?.value, "");
});

for (const [name, fn] of [
  ["Instagram", injectInstagramMainWorld],
  ["Reddit", injectRedditMainWorld],
] as const) {
  test(name + " stops on login walls and missing editors", async (t) => {
    const win = fixture("<button>Sign In</button>", "https://example.com/r/Zuzalu/submit");
    t.after(() => win.happyDOM.close());
    const result = await run(win, fn, caption);
    assert.equal(result.ok, false);
    assert.equal(result.code, "not-signed-in");
    win.document.body.innerHTML = "";
    assert.equal((await run(win, fn, caption)).ok, false);
  });
}

test("Instagram requires both an image and a working caption editor", async (t) => {
  const win = fixture('<input type="file">');
  t.after(() => win.happyDOM.close());
  assert.equal((await run(win, injectInstagramMainWorld, post)).ok, false);
  assert.equal((await run(win, injectInstagramMainWorld, caption)).ok, false);
  assert.equal(win.document.body.dataset.published, undefined);
});

for (const [name, fn, html] of [
  ["Threads", injectThreadsMainWorld, editor],
  ["Substack Notes", injectSubstackNoteMainWorld, editor],
  ["Reddit", injectRedditMainWorld, editor],
] as const) {
  test(name + " rejects ignored text pastes", async (t) => {
    const win = fixture(html, "https://example.com/r/Zuzalu/submit");
    t.after(() => win.happyDOM.close());
    assert.equal((await run(win, fn, post)).ok, false);
  });
}

for (const [name, fn, html] of [
  ["Substack", injectSubstackArticleMainWorld, '<textarea id="post-title"></textarea>' + editor],
  ["LinkedIn", injectLinkedInArticleMainWorld, '<textarea placeholder="Title"></textarea>' + editor],
  ["Medium", injectMediumArticleMainWorld, '<div contenteditable="true"><h3 data-testid="editorTitleParagraph"></h3></div>'],
] as const) {
  test(name + " rejects an unchanged article body", async (t) => {
    const win = fixture(html);
    t.after(() => win.happyDOM.close());
    assert.equal((await run(win, fn, article)).ok, false);
  });
}

for (const [name, fn, label] of [
  ["Threads", injectThreadsMainWorld, "Add to thread"],
  ["Bluesky", injectBlueskyMainWorld, "Add another post"],
  ["Farcaster", injectFarcasterMainWorld, "Add another cast"],
] as const) {
  test(name + " fills a new composer per post without touching the publish button", async (t) => {
    const win = fixture('<div role="dialog">' + editor + '<button id="add">' + label + "</button></div>");
    t.after(() => win.happyDOM.close());
    const dialog = win.document.querySelector('[role="dialog"]');
    assert.ok(dialog);
    dialog.addEventListener("paste", (event) => {
      if (!(event instanceof win.ClipboardEvent) || !(event.target instanceof win.HTMLElement)) return;
      event.preventDefault();
      event.target.textContent = event.clipboardData?.getData("text/plain") ?? "";
    });
    win.document.getElementById("add")?.addEventListener("click", () => {
      dialog.insertAdjacentHTML("beforeend", editor);
    });
    const result = await run(win, fn, thread);
    assert.equal(result.ok, true, result.detail);
    assert.deepEqual(Array.from(dialog.querySelectorAll("[contenteditable]"), (el) => el.textContent), [first, second]);
    assert.equal(win.document.body.dataset.published, undefined);
  });
}

test("X waits beyond four seconds when Add is slow and keeps the first segment intact", async (t) => {
  const win = fixture(account + '<div role="dialog"><textarea></textarea>' + add + "</div>");
  t.after(() => win.happyDOM.close());
  win.document.querySelector('[data-testid="addButton"]')?.addEventListener("click", () => {
    setTimeout(() => win.document.querySelector('[role="dialog"]')?.appendChild(win.document.createElement("textarea")), 4400);
  });
  const result = await run(win, injectXThreadMainWorld, { ...thread, expectedHandle: "alice" });
  assert.equal(result.ok, true, result.detail);
  assert.deepEqual(Array.from(win.document.querySelectorAll("textarea"), (e) => e.value), [first, second]);
});

for (const [name, fn, field] of [
  ["X", injectXThreadMainWorld, "<textarea>Unsent text</textarea>"],
  ["Farcaster", injectFarcasterMainWorld, '<textarea placeholder="New cast">Unsent text</textarea>'],
] as const) {
  test(name + " preserves a preexisting draft", async (t) => {
    const win = fixture(account + '<div role="dialog">' + field + "</div>");
    t.after(() => win.happyDOM.close());
    assert.equal((await run(win, fn, post)).ok, false);
    assert.equal(win.document.querySelector("textarea")?.value, "Unsent text");
  });
}

test("Instagram accepts a complete caption and image with no publish action", async (t) => {
  const win = fixture('<input type="file"><div contenteditable="true" role="textbox" data-lexical-editor="true"></div>');
  t.after(() => win.happyDOM.close());
  const box = win.document.querySelector("[contenteditable]");
  assert.ok(box);
  box.addEventListener("paste", (event) => {
    if (!(event instanceof win.ClipboardEvent)) return;
    event.preventDefault();
    box.textContent = event.clipboardData?.getData("text/plain") ?? "";
  });
  const result = await run(win, injectInstagramMainWorld, caption);
  assert.equal(result.ok, true, result.detail);
  assert.equal(win.document.querySelector("input")?.files?.[0]?.name, image.name);
  assert.equal(box.textContent, first);
  assert.equal(win.document.body.dataset.published, undefined);
});

test("X Articles never treats a draft label, unsaved status or a failed save as ready", async (t) => {
  const win = fixture('<div role="status">Draft · Not saved</div><div contenteditable="true">Saved</div>', "https://x.com/compose/articles/edit/123");
  t.after(() => win.happyDOM.close());
  const result = await run(win, waitForXArticleDraftSavedMainWorld, undefined);
  assert.equal(result.ok, false);
});

test("X Articles waits for media and uses the final editor URL after a confirmed save", async (t) => {
  const win = fixture('<div role="status">Draft · 正在上传</div>', "https://x.com/compose/articles");
  t.after(() => win.happyDOM.close());
  setTimeout(() => {
    win.happyDOM.setURL("https://x.com/compose/articles/edit/456");
    win.document.body.innerHTML = '<div role="status">已保存</div>';
  }, 60);
  const result = await run(win, waitForXArticleDraftSavedMainWorld, undefined);
  assert.equal(result.ok, true);
  assert.ok(result.draftUrl.endsWith("/edit/456"));
});

test("X waits for the foreground media preview and ignores character counters", async () => {
  const win = fixture(account + '<input type="file"><div role="dialog"><textarea></textarea><input type="file"><div role="progressbar" aria-valuenow="16"></div></div>');
  const dialog = win.document.querySelector('[role="dialog"]');
  assert.ok(dialog);
  let finished = false;
  dialog.querySelector("input")?.addEventListener("change", () => {
    dialog.insertAdjacentHTML("beforeend", '<div data-testid="attachments"><img src="test.png"></div><div role="progressbar" aria-label="正在准备媒体..."></div>');
    setTimeout(() => {
      dialog.querySelector("[aria-label]")?.remove();
      finished = true;
    }, 450);
  });
  const result = await run(win, injectXThreadMainWorld, caption);
  assert.equal(result.ok, true, result.detail);
  assert.equal(finished, true);
});

test("X stops on a rejected media upload without reporting a ready draft", async () => {
  const win = fixture(account + '<div role="dialog"><textarea></textarea><input type="file"></div>');
  win.document.querySelector("input")?.addEventListener("change", () => {
    win.document.querySelector("textarea")?.insertAdjacentHTML("afterend", '<div role="alert">Upload failed</div>');
  });
  assert.equal((await run(win, injectXThreadMainWorld, caption)).ok, false);
});
