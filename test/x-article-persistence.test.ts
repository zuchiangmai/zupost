import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { writeXArticleCaptionMainWorld } from "../src/adapters/x-article.ts";
import { injectXArticleMainWorld, injectXArticleMediaMainWorld, waitForXArticleDraftSavedMainWorld } from "../src/adapters/x-mainworld.ts";
import { evaluateInPage } from "./x-page-fixture.ts";

const url = "https://x.com/compose/articles/edit/420";
const menu = '<button type="button" aria-label="账号菜单" aria-haspopup="menu"><img alt="@alice"></button>';
const byline = '<div data-article-part="byline"><a href="/alice">@alice</a></div>';
const title = '<textarea placeholder="添加标题" data-article-part="title">Example</textarea>';
const body = '<div class="x-article-editor" data-article-part="body" data-lexical-editor="true" contenteditable="true">';
const header = '<div data-article-part="header-start"><span>草稿</span><span>556 个字</span><span>已保存</span></div>';
const image = '<div data-lexical-decorator="true" contenteditable="false"><figure><img src="https://pbs.twimg.com/media/photo"><textarea>Diagram</textarea></figure></div>';
const first = "Opening with ample detail shared across editions.";
const last = "All of the concluding paragraph.";
const expected = {
  title: "Example", html: "<h2>Section</h2><p>" + first + "</p><p>ZUPOSTIMG000</p><p>" + last + "</p>",
  expectedHandle: "alice", draftUrl: url, cover: false, mode: "readback",
  figures: [{ anchorToken: "ZUPOSTIMG000", caption: "Diagram" }], timeoutMs: 440,
};
const intro = "<h2>Section</h2><p>" + first + "</p>";
const end = "<p>" + last + "</p>";

function page(html: string, at = url): Window {
  const win = new Window({ url: at, settings: { disableJavaScriptFileLoading: true, disableCSSFileLoading: true } });
  win.document.body.innerHTML = '<nav><span>Saved</span></nav><span hidden>已保存</span>' + html;
  for (const img of win.document.querySelectorAll("figure img")) {
    Object.defineProperties(img, { complete: { value: true }, naturalWidth: { value: 640 }, naturalHeight: { value: 360 } });
  }
  return win;
}

async function run(win: Window, fn: Function, payload: object) {
  const result: unknown = await evaluateInPage(win, fn.toString(), [payload]);
  assert.ok(result && typeof result === "object" && "ok" in result);
  return result;
}

const complete = menu + header + title + byline + body + intro + image + end + "</div>";
for (const [name, html] of [
  ["failed autosave", complete.replace("已保存", "无法保存")],
  ["hidden save label", complete.replace(header, '<div data-article-part="header-start">草稿<span hidden>已保存</span></div>')],
  ["still processing", complete + '<div role="progressbar" aria-label="正在处理媒体"></div>'],
  ["truncated last paragraph", complete.replace(end, "<p>All of the</p>")],
  ["missing title", complete.replace(title, "")],
  ["wrong title", complete.replace("Example", "Other")],
  ["wrong byline", complete.replace(byline, byline.replaceAll("alice", "bob"))],
  ["detached image", complete.replace(image, '<div data-lexical-decorator="true"></div>')],
  ["unresolved placeholder", complete.replace(image, "<p>ZUPOSTIMG000</p>")],
  ["misplaced image", complete.replace(image + end, end + image)],
  ["uncommitted image", complete.replace("https://pbs.twimg.com/media/photo", "blob:https://x.com/temporary")],
  ["missing caption", complete.replace("Diagram", "")],
  ["lost heading", complete.replaceAll("h2>", "p>")],
] as const) {
  test("X article readback rejects " + name + " even with Saved in the sidebar", async (t) => {
    const win = page(html);
    t.after(() => win.happyDOM.close());
    const result = await run(win, waitForXArticleDraftSavedMainWorld, expected);
    assert.equal(result.ok, false);
  });
}

test("X article readback accepts a saved, correctly scoped and complete edition", async (t) => {
  const win = page(complete);
  t.after(() => win.happyDOM.close());
  const result = await run(win, waitForXArticleDraftSavedMainWorld, expected);
  assert.equal(result.ok, true, JSON.stringify(result));
});

for (const line of [
  '<div data-article-part="header-start"><span>草稿 · 836 个字 · 已保存</span></div>',
  '<div data-article-part="header-start">Draft · 1,246 words · Saved</div>',
  '<div data-article-part="header-start">草稿 · <span>836 个字</span> · 已保存</div>',
  '<h2 role="heading">Draft · 836 words · Saved</h2>',
  '<div data-article-part="header-start"><span>Draft</span><span>836 words</span><span>Saved</span></div>',
]) {
  test("X verifies the current article status with a word count in " + line, async (t) => {
    const win = page(complete.replace(header, line));
    t.after(() => win.happyDOM.close());
    const result = await run(win, waitForXArticleDraftSavedMainWorld, expected);
    assert.equal(result.ok, true, JSON.stringify(result));
  });
}

test("a separate article's word count and Saved status cannot confirm this article", async (t) => {
  const win = page(complete.replace(header, '<aside><h2>草稿 · 836 个字 · 已保存</h2></aside>' +
    '<a href="/compose/articles/edit/431"><h2>Draft · 836 words · Saved</h2></a>' +
    '<h2>Draft · 836 words · <span hidden>Saved</span></h2>'));
  t.after(() => win.happyDOM.close());
  const result = await run(win, waitForXArticleDraftSavedMainWorld, expected);
  assert.equal(result.ok, false);
});

test("a saved label on the article list is never an edit address", async (t) => {
  const win = page(complete, "https://x.com/compose/articles");
  t.after(() => win.happyDOM.close());
  const result = await run(win, waitForXArticleDraftSavedMainWorld, expected);
  assert.equal(result.ok, false);
});

test("a lost media block without a placeholder is still missing at its original position", async (t) => {
  const win = page(complete.replace(image, ""));
  t.after(() => win.happyDOM.close());
  const result = await run(win, waitForXArticleDraftSavedMainWorld, { ...expected, mode: "partial" });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok("article" in result && result.article && typeof result.article === "object" && "missing" in result.article);
  assert.deepEqual(JSON.parse(JSON.stringify(result.article.missing)), [{ index: 0, offset: ("Section" + first).replace(/\s/g, "").length }]);
});

test("X does not overwrite the title of an existing draft with the same opening", async (t) => {
  const win = page(complete.replace("Example", "Author's edits"));
  t.after(() => win.happyDOM.close());
  const result = await run(win, injectXArticleMainWorld, {
    title: "New edition", plainText: first, htmlContent: "<p>" + first + "</p>", expectedHandle: "alice", reverseFigures: [],
  });
  assert.equal(win.document.querySelector("textarea")?.value, "Author's edits");
  assert.equal(result.ok, false);
});

test("X refuses to write to an editor that has no verified identity", async (t) => {
  const win = page(header + '<textarea placeholder="Add a title"></textarea>' + body + "</div>");
  t.after(() => win.happyDOM.close());
  const result = await run(win, injectXArticleMainWorld, {
    title: "New edition", plainText: first, htmlContent: "<p>" + first + "</p>", expectedHandle: "alice", reverseFigures: [],
  });
  assert.equal(result.ok, false);
  assert.equal(win.document.querySelector("textarea")?.value, "");
  assert.equal("code" in result ? result.code : "", "account-mismatch");
});

test("X blocks a media write when the current byline differs from the requested profile", async (t) => {
  const win = page(complete.replace(byline, byline.replaceAll("alice", "bob")) + '<input type="file" accept="image/*">');
  t.after(() => win.happyDOM.close());
  let uploads = 0;
  win.document.querySelector("input")?.addEventListener("change", () => uploads++);
  const result = await run(win, injectXArticleMediaMainWorld, {
    expectedHandle: "alice", draftUrl: url, role: "cover", file: { base64: "eA==", name: "cover.png", mime: "image/png" },
  });
  assert.equal(uploads, 0);
  assert.equal(result.ok, false);
});

const oldCover = [
  '<div><button aria-label="添加照片或视频"></button><input data-testid="fileInput" type="file">',
  '<button aria-label="移除照片"></button><div><img style="opacity:0" src="https://pbs.twimg.com/media/head" alt=""></div></div>',
].join("");

function oldEditor(status: string, cover = ""): Window {
  const list = '<section><a href="/compose/articles/edit/17"><span>上一次保存 昨天</span></a><span>Saved</span></section>';
  const win = page(menu + '<main>' + list + '<section role="region"><h2 role="heading"><span>草稿 · <span>' + status +
    '</span></span></h2>' + cover + title +
    '<div data-testid="composer" class="public-DraftEditor-content" contenteditable="true"><p>Notes</p></div></section></main>');
  for (const img of win.document.querySelectorAll('section img')) {
    Object.defineProperties(img, { complete: { value: true }, naturalWidth: { value: 1200 }, naturalHeight: { value: 480 } });
  }
  return win;
}

const legacyExpected = { ...expected, html: "<p>Notes</p>", figures: [] };

test("legacy X checks the crop preview next to the dedicated file input with its native transparent image", async (t) => {
  const win = oldEditor("上一次保存 12月14日", oldCover);
  t.after(() => win.happyDOM.close());
  const result = await run(win, waitForXArticleDraftSavedMainWorld, { ...legacyExpected, cover: true });
  assert.equal(result.ok, true, JSON.stringify(result));
});

test("a last-saved date in another legacy draft cannot vouch for the open article", async (t) => {
  const win = oldEditor("草稿");
  t.after(() => win.happyDOM.close());
  const result = await run(win, waitForXArticleDraftSavedMainWorld, legacyExpected);
  assert.equal(result.ok, false, JSON.stringify(result));
});

test("a lost marker between two paragraphs uses a verified empty block at the matching offset", async (t) => {
  const win = page(complete.replace(image, "<p><br></p>"));
  t.after(() => win.happyDOM.close());
  const editor = win.document.querySelector('[data-article-part="body"]');
  assert.ok(editor);
  let replaced = "none";
  editor.addEventListener("paste", (event) => {
    event.preventDefault();
    const node = win.getSelection()?.anchorNode;
    const selected = node instanceof win.Element ? node : node?.parentElement;
    if (!selected) return;
    replaced = selected.textContent;
    selected.outerHTML = image;
  });
  const result = await run(win, injectXArticleMediaMainWorld, {
    expectedHandle: "alice", draftUrl: url, role: "inline", blockIndex: 1,
    offset: ("Section" + first).replace(/\s/g, "").length,
    file: { base64: "eA==", name: "diagram.png", mime: "image/png" },
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(replaced, "");
  assert.ok(editor.textContent.includes(first) && editor.textContent.includes(last));
});

test("a missing media marker cannot turn a text mismatch into an arbitrary insertion", async (t) => {
  const win = page(complete.replace(image, ""));
  t.after(() => win.happyDOM.close());
  const editor = win.document.querySelector('[data-article-part="body"]');
  assert.ok(editor);
  let writes = 0;
  editor.addEventListener("paste", () => {
    writes++;
    editor.insertAdjacentHTML("beforeend", image);
  });
  const result = await run(win, injectXArticleMediaMainWorld, {
    expectedHandle: "alice", draftUrl: url, role: "inline", blockIndex: 1, offset: 4,
    file: { base64: "eA==", name: "diagram.png", mime: "image/png" },
  });
  assert.equal(result.ok, false);
  assert.equal(writes, 0);
});

test("a link target changed on save invalidates the draft even if the visible text matches", async (t) => {
  const annotated = (domain: string) => "<p><a href=\"https://" + domain + "/page\">Details</a></p>";
  const win = page(complete.replace(end, annotated("other.example")));
  t.after(() => win.happyDOM.close());
  const result = await run(win, waitForXArticleDraftSavedMainWorld, {
    ...expected, html: expected.html.replace(end, annotated("source.example")),
  });
  assert.equal(result.ok, false);
});

test("a stored article address is always read first, even when the initial saved editor is still empty", async (t) => {
  const win = page(menu + header + byline + '<textarea data-article-part="title"></textarea>' + body + "<p><br></p></div>");
  t.after(() => win.happyDOM.close());
  let edits = 0;
  win.document.addEventListener("input", () => edits++);
  win.document.addEventListener("paste", () => edits++);
  const result = await run(win, injectXArticleMainWorld, {
    resumeUrl: url, title: "Example", expectedHandle: "alice", htmlContent: intro, plainText: first, reverseFigures: [],
  });
  assert.equal(edits, 0);
  assert.equal(result.ok, false);
});

test("a blank saved caption is repairable without replacing its original photograph", async (t) => {
  const win = page(complete.replace("Diagram", ""));
  t.after(() => win.happyDOM.close());
  const result = await run(win, waitForXArticleDraftSavedMainWorld, { ...expected, mode: "partial" });
  assert.equal(result.ok, true);
  assert.ok("article" in result && result.article && typeof result.article === "object" && "captions" in result.article);
  assert.deepEqual(JSON.parse(JSON.stringify(result.article.captions)), [0]);
});

test("an image caption edited by the author is preserved on retry", async (t) => {
  const win = page(complete.replace("Diagram", "Another caption"));
  t.after(() => win.happyDOM.close());
  const result = await run(win, waitForXArticleDraftSavedMainWorld, { ...expected, mode: "partial" });
  assert.equal(result.ok, false);
  const edited = win.document.querySelector("figure textarea");
  assert.ok(edited instanceof win.HTMLTextAreaElement);
  assert.equal(edited.value, "Another caption");
});

test("concurrent X save indicators cannot advance another account", async (t) => {
  const win = page(complete.replace("<span>已保存", "<span>正在保存...</span><span>已保存"));
  t.after(() => win.happyDOM.close());
  const result = await run(win, waitForXArticleDraftSavedMainWorld, expected);
  assert.equal(result.ok, false);
});

test("losing a word boundary in English cannot be reported as an intact article", async (t) => {
  const win = page(complete.replace("Opening with", "Openingwith"));
  t.after(() => win.happyDOM.close());
  const result = await run(win, waitForXArticleDraftSavedMainWorld, expected);
  assert.equal(result.ok, false);
});

test("caption recovery addresses the image in the saved layout after X has replaced every decorator", async (t) => {
  const win = page(complete.replace("Diagram", "").replace(end, end + image.replace("Diagram","Another diagram")));
  t.after(() => win.happyDOM.close());
  const payload = {
    ...expected, mode: "partial", captionIndex: 0,
    figures: [...expected.figures, { anchorToken: "ZUPOSTIMG001", caption: "Another diagram" }],
    html: expected.html + "<p>ZUPOSTIMG001</p>",
  };
  const firstWrite = await run(win, writeXArticleCaptionMainWorld, payload);
  assert.equal(firstWrite.ok, true, JSON.stringify(firstWrite));
  const secondWrite = await run(win, writeXArticleCaptionMainWorld, { ...payload, captionIndex: 1 });
  assert.equal(secondWrite.ok, false);
  const saved = await run(win, waitForXArticleDraftSavedMainWorld, { ...expected, html: payload.html, figures: payload.figures });
  assert.equal(saved.ok, true, JSON.stringify(saved));
});

test("account menu works without a popup hint and ignores unrelated avatar buttons", async (t) => {
  const win = page(complete.replace(byline, "").replace(' aria-haspopup="menu"', "") +
    '<button aria-label="More"><img alt="@bob"></button>');
  t.after(() => win.happyDOM.close());
  assert.equal((await run(win, waitForXArticleDraftSavedMainWorld, expected)).ok, true);
});

test("a different draft's loading spinner does not block a saved article", async (t) => {
  const win = page('<section><div role="progressbar"></div></section>' + complete);
  t.after(() => win.happyDOM.close());
  assert.equal((await run(win, waitForXArticleDraftSavedMainWorld, expected)).ok, true);
});

const upload = {
  expectedHandle: "alice", draftUrl: url, role: "cover", file: { base64: "eA==", name: "cover.png", mime: "image/png" },
};
for (const scenario of ["masked", "changed", "unrelated", "existing"]) {
  test("cover crop requires the same account and a new media dialog — " + scenario, async (t) => {
    const win = page('<main id="shell">' + complete.replace(menu, "") +
      '<input type="file" data-testid="fileInput"></main>');
    t.after(() => win.happyDOM.close());
    const shell = win.document.getElementById("shell");
    const control = win.document.querySelector("input");
    assert.ok(shell && control);
    let applied = 0;
    let uploads = 0;
    const dialog = () => {
      const modal = win.document.createElement("div");
      modal.setAttribute("role", "dialog");
      modal.innerHTML = scenario === "unrelated"
        ? "<h2>Change settings</h2><button>Save</button>"
        : '<h2>Edit media</h2><button data-testid="applyButton">Apply</button>';
      modal.querySelector("button")?.addEventListener("click", () => {
        applied++;
        modal.remove();
        shell.removeAttribute("aria-hidden");
      });
      win.document.body.appendChild(modal);
    };
    if (scenario === "existing") dialog();
    control.addEventListener("change", () => {
      uploads++;
      if (scenario === "changed") shell.querySelector("a")?.setAttribute("href", "/bob");
      if (scenario !== "unrelated") shell.setAttribute("aria-hidden", "true");
      if (scenario !== "existing") dialog();
    });
    const result = await run(win, injectXArticleMediaMainWorld, upload);
    assert.equal(uploads, scenario === "existing" ? 0 : 1);
    assert.equal(applied, scenario === "masked" ? 1 : 0);
    assert.equal(result.ok, scenario === "masked", JSON.stringify(result));
  });
}


test("the draft list must finish loading before a new X article is started", async (t) => {
  const win = page(menu + '<main><button>Write</button><div role="progressbar"></div></main>', "https://x.com/compose/articles");
  t.after(() => win.happyDOM.close());
  let created = 0;
  win.document.querySelector("main button")?.addEventListener("click", () => {
    created++;
    win.document.body.insertAdjacentHTML("beforeend", title + body + "</div>");
  });
  const timer = setTimeout(() => {
    const progress = win.document.querySelector('[role="progressbar"]');
    if (progress) progress.outerHTML = '<a href="/compose/articles/edit/420"><span>Example</span></a>';
  }, 880);
  t.after(() => clearTimeout(timer));
  const result = await run(win, injectXArticleMainWorld, {
    title: "Example", plainText: first, htmlContent: "<p>" + first + "</p>", expectedHandle: "alice", reverseFigures: [],
  });
  assert.equal(created, 0);
  assert.equal("existingDraftUrl" in result && result.existingDraftUrl, url);
});

test("an abbreviated draft title cannot trigger a second X article", async (t) => {
  const win = page(menu + '<main><button>Write</button><a href="/compose/articles/edit/420"><span>Example…</span></a></main>', "https://x.com/compose/articles");
  t.after(() => win.happyDOM.close());
  let created = 0;
  win.document.querySelector("main button")?.addEventListener("click", () => {
    created++;
    win.document.body.insertAdjacentHTML("beforeend", title + body + "</div>");
  });
  const result = await run(win, injectXArticleMainWorld, {
    title: "Example article", plainText: first, htmlContent: "<p>" + first + "</p>", expectedHandle: "alice", reverseFigures: [],
  });
  assert.equal(created, 0);
  assert.equal(result.ok, false);
  assert.equal("existingDraftUrl" in result, false);
});

test("X cannot assign a caption to an unidentified survivor of two adjacent photographs", async (t) => {
  const win = page(complete.replace("Diagram", ""));
  t.after(() => win.happyDOM.close());
  const input = {
    ...expected, mode: "partial", captionIndex: 0,
    html: expected.html.replace(end, "<p>ZUPOSTIMG001</p>" + end),
    figures: [...expected.figures, { anchorToken: "ZUPOSTIMG001", caption: "Second diagram" }],
  };
  const result = await run(win, writeXArticleCaptionMainWorld, input);
  assert.equal(result.ok, false);
  assert.equal(win.document.querySelector("figure")?.querySelector("textarea")?.value, "");
});

test("a photograph that appeared after the last check is never uploaded twice", async (t) => {
  const win = page(complete.replace(image, image + "<p><br></p>"));
  t.after(() => win.happyDOM.close());
  let uploads = 0;
  win.document.querySelector('[data-article-part="body"]')?.addEventListener("paste", (event) => {
    uploads++;
    event.preventDefault();
    win.document.querySelector("figure")?.insertAdjacentHTML("afterend", image);
  });
  const result = await run(win, injectXArticleMediaMainWorld, {
    ...upload, role: "inline", offset: ("Section" + first).replace(/\s/g, "").length,
    check: { ...expected, mode: "partial" }, figureIndex: 0,
  });
  assert.equal(uploads, 0);
  assert.equal(result.ok, true, JSON.stringify(result));
});

test("an intact marker next to a saved photograph receives just the missing adjacent photo", async (t) => {
  const win = page(complete.replace(image, image + "<p>ZUPOSTIMG001</p>"));
  t.after(() => win.happyDOM.close());
  const check = {
    ...expected, mode: "partial",
    html: expected.html.replace(end, "<p>ZUPOSTIMG001</p>" + end),
    figures: [...expected.figures, { anchorToken: "ZUPOSTIMG001", caption: "Second diagram" }],
  };
  let uploads = 0;
  win.document.querySelector('[data-article-part="body"]')?.addEventListener("paste", (event) => {
    uploads++;
    event.preventDefault();
    const marker = win.getSelection()?.anchorNode?.parentElement;
    if (marker?.textContent === "ZUPOSTIMG001") marker.outerHTML = image.replace("Diagram", "Second diagram");
  });
  const result = await run(win, injectXArticleMediaMainWorld, {
    ...upload, role: "inline", offset: ("Section" + first).replace(/\s/g, "").length,
    check, figureIndex: 1, anchorToken: "ZUPOSTIMG001",
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(uploads, 1);
  assert.deepEqual(Array.from(win.document.querySelectorAll("figure textarea"), (el) => el.textContent), ["Diagram", "Second diagram"]);
});

test("a Lexical heading saved as a subheading needs review", async (t) => {
  const win = page(complete.replaceAll("h2>", "h3>"));
  t.after(() => win.happyDOM.close());
  const result = await run(win, waitForXArticleDraftSavedMainWorld, expected);
  assert.equal(result.ok, false);
});

test("X readback finds the image and its sibling caption in a single Lexical body block", async (t) => {
  const win = page(complete.replace(image,
    '<div contenteditable="false"><figure><img src="https://pbs.twimg.com/media/photo"></figure>' +
    '<textarea aria-label="提供字幕（可选）">Diagram</textarea></div>'));
  t.after(() => win.happyDOM.close());
  const result = await run(win, waitForXArticleDraftSavedMainWorld, expected);
  assert.equal(result.ok, true, JSON.stringify(result));
});

for (const quantity of [1, 2]) {
  test("the Articles list avoids creating over " + quantity + " matching saved title(s)", async (t) => {
    const win = page(menu + '<main><button>Write</button></main>', "https://x.com/compose/articles");
    t.after(() => win.happyDOM.close());
    let created = 0;
    win.document.querySelector("main button")?.addEventListener("click", () => {
      created++;
      win.document.body.insertAdjacentHTML("beforeend", title + body + "</div>");
    });
    const main = win.document.querySelector("main");
    assert.ok(main);
    for (let n = 0; n < quantity; n++) {
      main.insertAdjacentHTML("beforeend", '<a href="/compose/articles/edit/' + (420 + n) + '"><span>Example</span><span>Saved</span></a>');
    }
    const result = await run(win, injectXArticleMainWorld, {
      title: "Example", plainText: first, htmlContent: "<p>" + first + "</p>", expectedHandle: "alice", reverseFigures: [],
    });
    assert.equal(created, 0);
    assert.equal(result.ok, false);
    assert.equal("existingDraftUrl" in result ? result.existingDraftUrl : undefined, quantity === 1 ? url : undefined);
  });
}

test("literal text resembling a position marker is retained while restoring another image", async (t) => {
  const win = page(complete.replace(intro, "<p>ZUPOSTIMG000</p>").replace(image, "<p><br></p>"));
  t.after(() => win.happyDOM.close());
  const editor = win.document.querySelector('[data-article-part="body"]');
  assert.ok(editor);
  editor.addEventListener("paste", (event) => {
    event.preventDefault();
    const node = win.getSelection()?.anchorNode;
    if (node instanceof win.Element) node.outerHTML = image;
  });
  const result = await run(win, injectXArticleMediaMainWorld, {
    ...upload, role: "inline", offset: "ZUPOSTIMG000".length, markers: ["ZUPOSTIMG001"],
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(editor.firstElementChild?.textContent, "ZUPOSTIMG000");
});
