import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import {
  discoverXAccountsMainWorld,
  injectXArticleMainWorld,
  injectXArticleMediaMainWorld,
  injectXThreadMainWorld,
} from "../src/adapters/x-mainworld.ts";
import type { ArticleInjectPayload, InjectResult, ThreadInjectPayload } from "../src/adapters/inject-types.ts";
import type { ArticleWork } from "../src/contracts/composer.ts";
import { fileToBase64 } from "../src/core/asset-resolver.ts";
import { buildRichClipboardParts } from "../src/core/rich-clipboard.ts";
import { isPageAccessError, withDeadline } from "../src/core/scripting-deadline.ts";

const TINY_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function articlePayload(extra: Partial<ArticleInjectPayload> = {}): ArticleInjectPayload {
  return {
    title: "Sleep and Focus",
    lead: "A short lead",
    htmlContent: "<h2>Why sleep</h2><p>Deep sleep restores working memory.</p>",
    plainText: "Why sleep Deep sleep restores working memory.",
    reverseFigures: [],
    ...extra,
  };
}

interface FixtureNode {
  value?: string;
  textContent: string | null;
  files?: { readonly length: number } | null;
  querySelector(selector: string): FixtureNode | null;
}

interface PasteLike {
  target: object | null;
  clipboardData?: {
    getData: (type: string) => string;
    files?: { readonly length: number };
  } | null;
  preventDefault: () => void;
}

function isFixtureNode(value: object | null): value is FixtureNode {
  if (!value || typeof value !== "object") return false;
  return "textContent" in value && "querySelector" in value;
}

function asPaste(event: object): PasteLike {
  return event as PasteLike;
}

function isInjectResult(value: unknown): value is InjectResult {
  if (!value || typeof value !== "object") return false;
  return "ok" in value && typeof value.ok === "boolean" && "draftUrl" in value && typeof value.draftUrl === "string";
}

async function runInPage<T>(
  win: Window,
  fn: (arg: T) => Promise<InjectResult>,
  arg: T,
): Promise<InjectResult> {
  const factory = win.Function(`return (${fn.toString()});`);
  const evaluated: unknown = factory();
  if (typeof evaluated !== "function") {
    throw new Error("Injector did not evaluate in the page.");
  }
  const raw: unknown = await evaluated(arg);
  if (!isInjectResult(raw)) throw new Error("Injector returned an unexpected value.");
  return raw;
}

function mountArticlesEditor(win: Window, options?: { readonly withPaste?: boolean }): {
  readonly title: FixtureNode;
  readonly body: FixtureNode;
  readonly pasteTarget: { current: object | null };
} {
  const pasteTarget: { current: object | null } = { current: null };
  win.document.body.innerHTML = [
    '<div data-testid="SideNav_AccountSwitcher_Button">City @alice</div>',
    '<textarea placeholder="Add a title" name="Article Title"></textarea>',
    '<div class="DraftEditor-root"><div class="DraftEditor-editorContainer">',
    '<div class="public-DraftEditor-content" contenteditable="true" role="textbox" aria-multiline="true">',
    '<div data-contents="true"><div data-block="true"></div></div>',
    "</div></div></div>",
    '<input data-testid="fileInput" type="file" accept="image/png,image/jpeg" />',
  ].join("");
  const title = win.document.querySelector("textarea");
  const body = win.document.querySelector(".public-DraftEditor-content");
  if (options?.withPaste !== false && body) {
    body.addEventListener("paste", (event: object) => {
      const paste = asPaste(event);
      const clipboard = paste.clipboardData;
      const plain = clipboard?.getData("text/plain") ?? "";
      const html = clipboard?.getData("text/html") ?? "";
      const fileCount = clipboard?.files?.length ?? 0;
      pasteTarget.current = paste.target;
      if (!plain && !html && fileCount === 0) return;
      paste.preventDefault();
      const block = win.document.createElement("div");
      block.setAttribute("data-block", "true");
      if (fileCount > 0) {
        const image = win.document.createElement("img");
        image.alt = "inline";
        block.appendChild(image);
      } else {
        block.textContent = `PASTED:${plain}`;
      }
      body.querySelector("[data-contents='true']")?.appendChild(block);
    });
  }
  if (!isFixtureNode(title) || !isFixtureNode(body)) {
    throw new Error("Fixture did not mount.");
  }
  return { title, body, pasteTarget };
}

test("X Articles paste lands on the Draft.js contenteditable, not the inner data-contents node", async () => {
  const win = new Window({ url: "https://x.com/compose/articles" });
  const { title, body, pasteTarget } = mountArticlesEditor(win);
  const result = await runInPage(win, injectXArticleMainWorld, articlePayload());
  assert.equal(result.ok, true);
  assert.equal(title.value, "Sleep and Focus");
  assert.match(body.textContent ?? "", /PASTED:Why sleep/);
  assert.equal(pasteTarget.current, body);
  await win.happyDOM.abort();
});

test("X Articles list page clicks Write and then fills the editor that appears", async () => {
  const win = new Window({ url: "https://x.com/compose/articles" });
  win.document.body.innerHTML = [
    '<div data-testid="SideNav_AccountSwitcher_Button">@alice</div>',
    "<main><button data-testid='empty_state_button_text' type='button'>Write</button></main>",
  ].join("");
  const button = win.document.querySelector("button");
  button?.addEventListener("click", () => {
    win.document.body.insertAdjacentHTML(
      "beforeend",
      [
        '<textarea placeholder="Add a title" name="Article Title"></textarea>',
        '<div class="DraftEditor-editorContainer">',
        '<div class="public-DraftEditor-content" contenteditable="true">',
        '<div data-contents="true"></div></div></div>',
      ].join(""),
    );
    const editor = win.document.querySelector(".public-DraftEditor-content");
    editor?.addEventListener("paste", (event: object) => {
      const paste = asPaste(event);
      const plain = paste.clipboardData?.getData("text/plain") ?? "";
      if (!plain) return;
      paste.preventDefault();
      const block = win.document.createElement("div");
      block.setAttribute("data-block", "true");
      block.textContent = `PASTED:${plain}`;
      editor.querySelector("[data-contents='true']")?.appendChild(block);
    });
  });
  const result = await runInPage(win, injectXArticleMainWorld, articlePayload());
  assert.equal(result.ok, true);
  assert.match(win.document.body.textContent ?? "", /PASTED:Why sleep/);
  await win.happyDOM.abort();
});

test("X Articles Chinese UI waits for delayed role=button 撰写 hydration, places caret, and fills editor", async () => {
  const win = new Window({ url: "https://x.com/compose/articles" });
  win.document.body.innerHTML = [
    '<div data-testid="SideNav_AccountSwitcher_Button">City @alice</div>',
    "<main><div id='articles-pane'></div></main>",
  ].join("");

  let selectionCountAtPaste = 0;
  setTimeout(() => {
    const pane = win.document.getElementById("articles-pane");
    if (!pane) return;
    pane.innerHTML =
      "<div><div>你可以在这里撰写</div><div role='button' tabindex='0'><span>撰写</span></div></div>";
    const writeBtn = pane.querySelector('[role="button"]');
    writeBtn?.addEventListener("click", () => {
      setTimeout(() => {
        pane.innerHTML = [
          '<textarea placeholder="添加标题"></textarea>',
          '<div class="DraftEditor-root"><div class="DraftEditor-editorContainer">',
          '<div class="public-DraftEditor-content" contenteditable="true" role="textbox">',
          '<div data-contents="true"><div data-block="true"></div></div>',
          "</div></div></div>",
        ].join("");
        const editor = pane.querySelector(".public-DraftEditor-content");
        editor?.addEventListener("paste", (event: object) => {
          selectionCountAtPaste = win.getSelection()?.rangeCount ?? 0;
          const paste = asPaste(event);
          const plain = paste.clipboardData?.getData("text/plain") ?? "";
          if (!plain) return;
          paste.preventDefault();
          const block = win.document.createElement("div");
          block.setAttribute("data-block", "true");
          block.textContent = `PASTED:${plain}`;
          editor.querySelector("[data-contents='true']")?.appendChild(block);
        });
      }, 80);
    });
  }, 180);

  const result = await runInPage(win, injectXArticleMainWorld, articlePayload());
  assert.equal(result.ok, true);
  assert.equal(selectionCountAtPaste > 0, true);
  const titleEl = win.document.querySelector('textarea[placeholder="添加标题"]');
  assert.equal(isFixtureNode(titleEl) ? titleEl.value : "", "Sleep and Focus");
  assert.match(win.document.body.textContent ?? "", /PASTED:Why sleep/);
  await win.happyDOM.abort();
});

test("X Articles Chinese UI clicks top-right compose aria-label button when drafts list is non-empty", async () => {
  const win = new Window({ url: "https://x.com/compose/articles" });
  win.document.body.innerHTML = [
    '<div data-testid="SideNav_AccountSwitcher_Button">@alice</div>',
    "<main><div role='button' aria-label='撰写文章'></div><div>草稿 1</div></main>",
  ].join("");
  const iconBtn = win.document.querySelector('[aria-label="撰写文章"]');
  iconBtn?.addEventListener("click", () => {
    win.document.body.insertAdjacentHTML(
      "beforeend",
      [
        '<textarea placeholder="添加标题"></textarea>',
        '<div class="DraftEditor-editorContainer"><div class="public-DraftEditor-content" contenteditable="true"><div data-contents="true"></div></div></div>',
      ].join(""),
    );
    const editor = win.document.querySelector(".public-DraftEditor-content");
    editor?.addEventListener("paste", (event: object) => {
      const paste = asPaste(event);
      const plain = paste.clipboardData?.getData("text/plain") ?? "";
      if (!plain) return;
      paste.preventDefault();
      const block = win.document.createElement("div");
      block.textContent = `PASTED:${plain}`;
      editor.querySelector("[data-contents='true']")?.appendChild(block);
    });
  });

  const result = await runInPage(win, injectXArticleMainWorld, articlePayload());
  assert.equal(result.ok, true);
  assert.match(win.document.body.textContent ?? "", /PASTED:Why sleep/);
  await win.happyDOM.abort();
});

test("X Articles returns a real error when Draft.js ignores the paste and insertText", async () => {
  const win = new Window({ url: "https://x.com/compose/articles" });
  mountArticlesEditor(win, { withPaste: false });
  Object.defineProperty(win.document, "execCommand", { configurable: true, value: () => false });
  const result = await runInPage(win, injectXArticleMainWorld, articlePayload());
  assert.equal(result.ok, false);
  assert.equal(result.code, "dom-changed");
  assert.match(result.detail ?? "", /paste/i);
  await win.happyDOM.abort();
});

test("X Articles stops on the wrong delegated account and on the login wall", async () => {
  const mismatchWin = new Window({ url: "https://x.com/compose/articles" });
  mountArticlesEditor(mismatchWin);
  const mismatch = await runInPage(
    mismatchWin,
    injectXArticleMainWorld,
    articlePayload({ expectedHandle: "@zuchiangmai" }),
  );
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, "account-mismatch");
  assert.equal(mismatch.activeHandle, "alice");
  await mismatchWin.happyDOM.abort();

  const loginWin = new Window({ url: "https://x.com/i/flow/login" });
  const login = await runInPage(loginWin, injectXArticleMainWorld, articlePayload());
  assert.equal(login.ok, false);
  assert.equal(login.code, "not-signed-in");
  await loginWin.happyDOM.abort();
});

test("X Articles cover uses the file input and inline images paste onto the contenteditable", async () => {
  const win = new Window({ url: "https://x.com/compose/articles/edit/1" });
  const { body } = mountArticlesEditor(win);
  const file = { base64: TINY_PNG, mime: "image/png", name: "cover.png" };
  const cover = await runInPage(win, injectXArticleMediaMainWorld, { file, role: "cover" });
  const input = win.document.querySelector('[data-testid="fileInput"]');
  if (cover.ok) {
    if (!isFixtureNode(input)) throw new Error("Missing cover file input.");
    assert.equal(input.files?.length, 1);
  } else {
    assert.match(cover.detail ?? "", /cover|file|image/i);
  }
  const inline = await runInPage(win, injectXArticleMediaMainWorld, {
    file,
    role: "inline",
    blockIndex: 0,
  });
  assert.equal(inline.ok, true);
  assert.ok(body.querySelector("img"));
  await win.happyDOM.abort();
});

test("fileToBase64 works in Chrome MV3 Service Workers without FileReader", async () => {
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const file = new File([bytes], "slide-1.png", { type: "image/png" });
  const encoded = await fileToBase64(file);
  assert.equal(encoded, Buffer.from(bytes).toString("base64"));
});

test("X Articles inline image falls back to Chinese 插入 toolbar media input and clicks 应用 on cover crop dialog", async () => {
  const win = new Window({ url: "https://x.com/compose/articles/edit/2" });
  mountArticlesEditor(win, { withPaste: false });
  const coverInput = win.document.querySelector('[data-testid="fileInput"]');
  let appliedCover = false;
  coverInput?.addEventListener("change", () => {
    setTimeout(() => {
      win.document.body.insertAdjacentHTML(
        "beforeend",
        '<div role="dialog"><button type="button" id="cn-apply">应用</button></div>',
      );
      win.document.getElementById("cn-apply")?.addEventListener("click", () => {
        appliedCover = true;
        win.document.querySelector('[role="dialog"]')?.remove();
      });
    }, 60);
  });

  const file = { base64: TINY_PNG, mime: "image/png", name: "slide.png" };
  const coverRes = await runInPage(win, injectXArticleMediaMainWorld, { file, role: "cover" });
  assert.equal(coverRes.ok, true);
  assert.equal(appliedCover, true);

  win.document.body.insertAdjacentHTML("afterbegin", '<button type="button" id="cn-insert">插入</button>');
  const insertBtn = win.document.getElementById("cn-insert");
  insertBtn?.addEventListener("click", () => {
    win.document.body.insertAdjacentHTML(
      "beforeend",
      '<div role="menu"><div role="menuitem">媒体<input id="inline-media-input" type="file" accept="image/*" /></div></div>',
    );
    const inlineInput = win.document.getElementById("inline-media-input");
    inlineInput?.addEventListener("change", () => {
      const img = win.document.createElement("img");
      img.alt = "slide-2";
      win.document.querySelector(".public-DraftEditor-content")?.appendChild(img);
    });
  });

  const inlineRes = await runInPage(win, injectXArticleMediaMainWorld, {
    file,
    role: "inline",
    blockIndex: 0,
  });
  assert.equal(inlineRes.ok, true);
  assert.ok(win.document.querySelector('.public-DraftEditor-content img[alt="slide-2"]'));
  await win.happyDOM.abort();
});

test("X post composer receives plain text on tweetTextarea, not the Draft.js contents child", async () => {
  const win = new Window({ url: "https://x.com/compose/post" });
  const pasteTarget: { current: object | null } = { current: null };
  win.document.body.innerHTML = [
    '<div data-testid="SideNav_AccountSwitcher_Button">@alice</div>',
    '<div data-testid="tweetTextarea_0" class="public-DraftEditor-content" contenteditable="true" role="textbox">',
    '<div data-contents="true"></div></div>',
    '<input data-testid="fileInput" type="file" accept="image/png" />',
  ].join("");
  const editor = win.document.querySelector('[data-testid="tweetTextarea_0"]');
  if (!editor) throw new Error("Missing composer.");
  editor.addEventListener("paste", (event: object) => {
    const paste = asPaste(event);
    const plain = paste.clipboardData?.getData("text/plain") ?? "";
    pasteTarget.current = paste.target;
    if (!plain) return;
    paste.preventDefault();
    const block = win.document.createElement("div");
    block.textContent = `PASTED:${plain}`;
    editor.appendChild(block);
  });
  const payload: ThreadInjectPayload = {
    segments: [{ text: "Memory improves after a full night.", files: [] }],
    tags: ["sleep"],
  };
  const result = await runInPage(win, injectXThreadMainWorld, payload);
  assert.equal(result.ok, true);
  assert.equal(pasteTarget.current, editor);
  assert.match(editor.textContent ?? "", /PASTED:Memory improves after a full night\./);
  assert.match(editor.textContent ?? "", /#sleep/);
  await win.happyDOM.abort();
});

test("article clipboard fallback keeps a heading and the plain text", () => {
  const work: ArticleWork = {
    kind: "article",
    title: "Sleep & Focus",
    lead: "Lead line",
    cleanHtml: "<p>Body paragraph</p>",
    plainText: "Body paragraph",
    links: [],
    figures: [],
  };
  const parts = buildRichClipboardParts(work);
  assert.match(parts.html, /<h1>Sleep &amp; Focus<\/h1>/);
  assert.match(parts.html, /<p>Lead line<\/p>/);
  assert.match(parts.html, /<p>Body paragraph<\/p>/);
  assert.match(parts.plain, /Sleep & Focus/);
  assert.match(parts.plain, /Body paragraph/);
});

test("injector source preloads DataTransfer and a stalled script is bounded", async () => {
  const source = injectXArticleMainWorld.toString();
  const setAt = source.indexOf("setData(");
  const eventAt = source.indexOf("new ClipboardEvent");
  assert.ok(setAt > 0 && eventAt > setAt);
  assert.match(source, /\.DraftEditor-editorContainer \[contenteditable="true"\]/);
  assert.equal(source.includes("clipboardData: new DataTransfer()"), false);

  await assert.rejects(
    withDeadline(new Promise<void>(() => {}), 20, new Error("Filling the draft timed out")),
    /timed out/,
  );
  assert.equal(isPageAccessError(new Error("Cannot access contents of the page.")), true);
  assert.equal(isPageAccessError(new Error("Editor missing")), false);
});

test("discoverXAccountsMainWorld scrapes active, delegated, and multi-login X accounts from Chinese switcher", async () => {
  const win = new Window({ url: "https://x.com/home" });
  win.document.body.innerHTML = [
    '<button type="button" data-testid="SideNav_AccountSwitcher_Button">Alice @alice</button>',
    '<div id="layers"></div>',
  ].join("");
  const switcher = win.document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
  switcher?.addEventListener("click", () => {
    const layers = win.document.getElementById("layers");
    if (!layers) return;
    layers.innerHTML = [
      '<div role="menu">',
      '  <div role="menuitem">Alice @alice</div>',
      '  <div role="button" aria-expanded="true">委派账号</div>',
      '  <div role="menuitem">4Seas @4seasDeSoc</div>',
      '  <div role="button" aria-expanded="true">个人账号</div>',
      '  <div role="menuitem">ZuChiangMai @ZuChiangMai</div>',
      '  <div data-testid="AccountSwitcher_Logout_Button" role="menuitem">登出 @alice</div>',
      "</div>",
    ].join("");
  });

  const factory = win.Function(`return (${discoverXAccountsMainWorld.toString()});`);
  const evaluated = factory() as () => Promise<{
    readonly signedIn: boolean;
    readonly accounts: ReadonlyArray<{
      readonly handle: string;
      readonly displayName: string;
      readonly kind: string;
      readonly isActive: boolean;
    }>;
  }>;
  const discovered = await evaluated();
  assert.equal(discovered.signedIn, true);
  assert.deepEqual(
    Array.from(discovered.accounts, (a) => ({ handle: a.handle, kind: a.kind, isActive: a.isActive })),
    [
      { handle: "alice", kind: "primary", isActive: true },
      { handle: "4seasDeSoc", kind: "delegated", isActive: false },
      { handle: "ZuChiangMai", kind: "multi", isActive: false },
    ],
  );
  await win.happyDOM.abort();
});

test("X Articles auto-switches to delegated or multi-login account when found in X switcher menu", async () => {
  const win = new Window({ url: "https://x.com/compose/articles" });
  win.document.body.innerHTML = [
    '<button type="button" data-testid="SideNav_AccountSwitcher_Button">Alice @alice</button>',
    '<div id="layers"></div>',
  ].join("");
  let clickedTarget = false;
  const switcher = win.document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
  switcher?.addEventListener("click", () => {
    const layers = win.document.getElementById("layers");
    if (!layers) return;
    layers.innerHTML = [
      '<div role="menu">',
      '  <div role="menuitem" id="row-4seas">4Seas @4seasDeSoc</div>',
      '  <div data-testid="AccountSwitcher_Logout_Button" role="menuitem">登出 @alice</div>',
      "</div>",
    ].join("");
    win.document.getElementById("row-4seas")?.addEventListener("click", () => {
      clickedTarget = true;
    });
  });

  const res = await runInPage(
    win,
    injectXArticleMainWorld,
    articlePayload({ expectedHandle: "@4seasDeSoc" }),
  );
  assert.equal(res.ok, false);
  assert.equal(res.switchedAccount, true);
  assert.equal(res.reopenUrl, "https://x.com/compose/articles");
  assert.equal(clickedTarget, true);
  await win.happyDOM.abort();
});

test("X Articles inline media intercepts 插入 -> 媒体 hidden file input even when paste preventDefault ignores files", async () => {
  const win = new Window({ url: "https://x.com/compose/articles/edit/3" });
  mountArticlesEditor(win, { withPaste: false });
  const editorEl = win.document.querySelector(".public-DraftEditor-content");
  if (!editorEl) throw new Error("Missing editor.");
  editorEl.addEventListener("paste", (ev: object) => {
    (ev as { preventDefault(): void }).preventDefault();
  });
  win.document.body.insertAdjacentHTML(
    "afterbegin",
    '<button type="button" id="cn-insert">插入</button><div id="layers"></div>',
  );
  const hiddenInput = win.document.createElement("input");
  hiddenInput.type = "file";
  hiddenInput.accept = "image/*";
  hiddenInput.id = "detached-media-input";
  hiddenInput.addEventListener("change", () => {
    const layers = win.document.getElementById("layers");
    if (layers) {
      layers.innerHTML = '<div aria-modal="true"><button type="button" id="inline-apply">应用</button></div>';
      win.document.getElementById("inline-apply")?.addEventListener("click", () => {
        layers.innerHTML = "";
        const img = win.document.createElement("img");
        img.alt = "intercepted-slide";
        editorEl.appendChild(img);
      });
    }
  });
  win.document.getElementById("cn-insert")?.addEventListener("click", () => {
    const layers = win.document.getElementById("layers");
    if (!layers) return;
    layers.innerHTML = '<div role="menu"><div role="menuitem" id="cn-media-item">媒体</div></div>';
    win.document.getElementById("cn-media-item")?.addEventListener("click", () => {
      hiddenInput.click();
    });
  });

  const file = { base64: TINY_PNG, mime: "image/png", name: "slide-3.png" };
  const res = await runInPage(win, injectXArticleMediaMainWorld, { file, role: "inline", blockIndex: 0 });
  assert.equal(res.ok, true);
  assert.ok(editorEl.querySelector('img[alt="intercepted-slide"]'));
  await win.happyDOM.abort();
});

test("X Articles inline media returns ok=false honestly when paste preventDefault adds no image", async () => {
  const win = new Window({ url: "https://x.com/compose/articles/edit/4" });
  mountArticlesEditor(win, { withPaste: false });
  const editorEl = win.document.querySelector(".public-DraftEditor-content");
  if (!editorEl) throw new Error("Missing editor.");
  editorEl.addEventListener("paste", (ev: object) => {
    (ev as { preventDefault(): void }).preventDefault();
  });
  const file = { base64: TINY_PNG, mime: "image/png", name: "slide-4.png" };
  const res = await runInPage(win, injectXArticleMediaMainWorld, { file, role: "inline", blockIndex: 0 });
  assert.equal(res.ok, false);
  assert.match(res.detail ?? "", /inline image/i);
  await win.happyDOM.abort();
});
