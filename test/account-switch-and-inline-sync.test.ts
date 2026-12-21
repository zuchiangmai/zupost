import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import {
  injectLinkedInArticleMainWorld,
  injectMediumArticleMainWorld,
  injectRedditMainWorld,
  injectSubstackArticleMainWorld,
  probePageActiveHandleMainWorld,
} from "../src/adapters/overseas-injectors.ts";
import { getComposerAdapter } from "../src/adapters/registry.ts";
import {
  injectXArticleMainWorld,
  injectXArticleMediaMainWorld,
  injectXThreadMainWorld,
  runXAccountMenuMainWorld,
} from "../src/adapters/x-mainworld.ts";
import type { InjectResult, XAccountMenuResult } from "../src/adapters/inject-types.ts";
import type { ArticleWork, AssetRef, PublishJob } from "../src/contracts/composer.ts";
import { extractInlineFiguresFromHtml } from "../src/core/article-figures.ts";
import { cityArticleContent } from "../src/core/city-article.ts";
import { parseDraft } from "../src/core/city-bridge-parser.ts";
import { convertDeckToManuscript } from "../src/core/deck-article.ts";
import { runForDraft } from "../src/core/delivery-run.ts";
import { deriveThreadFromArticle, resolveDeliveryForChannel } from "../src/core/format-engine.ts";
import { navigateTabAndWait } from "../src/core/scripting-deadline.ts";
import { SequentialRunner } from "../src/core/runner.ts";
import { evaluateInPage } from "./x-page-fixture.ts";

const TINY_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function makeAsset(cid: string, url = `https://zuchiangmai.com/.well-known/pol-social/media/${cid}.jpg`): AssetRef {
  return {
    cid,
    name: `${cid}.png`,
    mime: "image/png",
    size: 68,
    origin: "archive",
    fromRef: `arc:${cid}`,
    source: { kind: "url", url },
  };
}

function isInjectResult(val: unknown): val is InjectResult {
  return Boolean(val && typeof val === "object" && "ok" in val && typeof val.ok === "boolean");
}

test("narrow viewport X sidebar without @text detects handle from UserAvatar-Container", () => {
  const win = new Window({ url: "https://x.com/compose/post" });
  win.document.body.innerHTML = [
    '<button type="button" data-testid="SideNav_AccountSwitcher_Button">',
    '<div data-testid="UserAvatar-Container-alice"></div>',
    "</button>",
  ].join("");
  const detected = evaluateInPage(win, probePageActiveHandleMainWorld.toString(), []);
  assert.equal(detected, "alice");
  void win.happyDOM.close();
});

test("X account switcher handles delegated accounts without Logout button, @handle in Act-as aria-label, and confirmationSheetConfirm", async () => {
  const win = new Window({ url: "https://x.com/home" });
  let active = "cityhall";
  let confirmedSheet = 0;

  const render = (): void => {
    win.document.body.innerHTML = [
      '<button type="button" data-testid="SideNav_AccountSwitcher_Button">',
      `<div data-testid="UserAvatar-Container-${active}"></div>`,
      "</button>",
      '<div id="layers"></div>',
    ].join("");
    const layers = win.document.getElementById("layers");
    win.document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]')?.addEventListener("click", () => {
      if (!layers) return;
      layers.innerHTML = [
        '<div data-testid="HoverCard"><div role="menu">',
        '<button type="button" data-testid="UserCell" aria-label="Switch to @alice"><div data-testid="UserAvatar-Container-alice"></div><span>Alice @alice</span></button>',
        '<div data-testid="UserCell"><div data-testid="UserAvatar-Container-cityhall"></div><span>City Hall @cityhall</span></div>',
        '<button type="button" data-testid="UserCell" aria-label="Act as @fourseas"><div data-testid="UserAvatar-Container-fourseas"></div><span>4Seas @fourseas</span></button>',
        "</div></div>",
      ].join("");
      for (const btn of layers.querySelectorAll('button[data-testid="UserCell"]')) {
        btn.addEventListener("click", () => {
          const avatar = btn.querySelector('[data-testid^="UserAvatar-Container-"]');
          const target = avatar?.getAttribute("data-testid")?.slice("UserAvatar-Container-".length) ?? "";
          if (target === "fourseas") {
            layers.innerHTML = [
              '<div data-testid="sheetDialog">',
              '<button type="button" data-testid="confirmationSheetConfirm">Switch account</button>',
              '<button type="button" data-testid="confirmationSheetCancel">Cancel</button>',
              "</div>",
            ].join("");
            win.document.querySelector('[data-testid="confirmationSheetConfirm"]')?.addEventListener("click", () => {
              confirmedSheet += 1;
              active = "fourseas";
              render();
            });
          } else {
            active = target;
            render();
          }
        });
      }
    });
  };

  render();
  const res = (await evaluateInPage(win, runXAccountMenuMainWorld.toString(), [{ switchTo: "fourseas" }])) as {
    readonly signedIn: boolean;
    readonly switching: boolean;
  };
  assert.equal(res.signedIn, true);
  assert.equal(res.switching, true);
  assert.equal(confirmedSheet, 1);
  assert.equal(active, "fourseas");
  await win.happyDOM.close();
});

test("SequentialRunner prepares both X accounts up front via /home fallback and restores target account on focus", async () => {
  let active = "alice";
  const tabs = new Map<number, Window>();
  let nextId = 200;
  let articleTitle = "";
  let articleBody = "";
  const savedUrl = "https://x.com/compose/articles/edit/7234";

  const mountX = (win: Window, url: string): void => {
    win.happyDOM.setURL(url);
    if (url.includes("/compose/articles")) {
      win.document.body.innerHTML = [
        '<button type="button" data-testid="SideNav_AccountSwitcher_Button">',
        `<div data-testid="UserAvatar-Container-${active}"></div></button>`,
        '<textarea placeholder="Add a title"></textarea>',
        '<div class="DraftEditor-root"><div class="DraftEditor-editorContainer">',
        '<div class="public-DraftEditor-content" contenteditable="true" role="textbox">',
        '<div data-contents="true"><div data-block="true"></div></div>',
        "</div></div></div>",
        '<div role="status">Saved</div>',
      ].join("");
      const body = win.document.querySelector(".public-DraftEditor-content");
      const title = win.document.querySelector("textarea");
      assert.ok(body && title);
      if (url === savedUrl) {
        assert.equal(active, "cityhall");
        title.value = articleTitle;
        body.innerHTML = articleBody;
      }
      body.addEventListener("paste", (ev) => {
        ev.preventDefault();
        assert.ok(ev instanceof win.ClipboardEvent);
        articleTitle = title.value;
        articleBody = ev.clipboardData?.getData("text/html") ?? "";
        body.innerHTML = articleBody;
        win.happyDOM.setURL(savedUrl);
      });
      return;
    }
    if (url.includes("/compose/post")) {
      win.document.body.innerHTML = [
        '<button type="button" data-testid="SideNav_AccountSwitcher_Button">',
        `<div data-testid="UserAvatar-Container-${active}"></div></button>`,
        '<div data-testid="tweetTextarea_0" contenteditable="true" role="textbox"></div>',
        '<div id="layers"></div>',
      ].join("");
      const box = win.document.querySelector('[data-testid="tweetTextarea_0"]');
      box?.addEventListener("paste", (ev) => {
        ev.preventDefault();
        if (box && ev instanceof win.ClipboardEvent) {
          box.textContent = `${active}: ${ev.clipboardData?.getData("text/plain") ?? ""}`;
        }
      });
    } else {
      win.document.body.innerHTML = [
        '<button type="button" data-testid="SideNav_AccountSwitcher_Button">',
        `<div data-testid="UserAvatar-Container-${active}"></div></button>`,
        '<div id="layers"></div>',
      ].join("");
    }
    const layers = win.document.getElementById("layers");
    win.document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]')?.addEventListener("click", () => {
      if (!layers) return;
      layers.innerHTML = [
        '<div data-testid="HoverCard"><div>',
        '<button type="button" data-testid="UserCell" aria-label="Switch to @alice"><div data-testid="UserAvatar-Container-alice"></div><span>Alice @alice</span></button>',
        '<button type="button" data-testid="UserCell" aria-label="Act as @cityhall"><div data-testid="UserAvatar-Container-cityhall"></div><span>City Hall @cityhall</span></button>',
        '<div class="footer-wrap"><a data-testid="AccountSwitcher_Logout_Button">Log out</a></div>',
        "</div></div>",
      ].join("");
      for (const btn of layers.querySelectorAll('button[data-testid="UserCell"]')) {
        btn.addEventListener("click", () => {
          const av = btn.querySelector('[data-testid^="UserAvatar-Container-"]');
          const next = av?.getAttribute("data-testid")?.slice("UserAvatar-Container-".length) ?? "";
          if (next === active) return;
          active = next;
          mountX(win, "https://x.com/home");
        });
      }
    });
  };

  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      scripting: {
        executeScript: async (input: {
          readonly target: { readonly tabId: number };
          readonly func: () => unknown;
          readonly args?: readonly unknown[];
        }) => {
          const win = tabs.get(input.target.tabId);
          if (!win) throw new Error("No tab");
          return [{ result: await evaluateInPage(win, input.func.toString(), input.args ?? []) }];
        },
      },
      tabs: {
        create: async (props: { readonly url: string }) => {
          const id = nextId++;
          const win = new Window({ url: props.url });
          mountX(win, props.url);
          tabs.set(id, win);
          return { id, windowId: 1, status: "complete", url: win.location.href };
        },
        get: async (id: number) => {
          const win = tabs.get(id);
          if (!win) throw new Error("No tab");
          return { id, windowId: 1, status: "complete", url: win.location.href };
        },
        update: async (id: number, props: { readonly url?: string }) => {
          const win = tabs.get(id);
          if (!win) throw new Error("No tab");
          if (props.url) mountX(win, props.url);
          return { id, windowId: 1, status: "complete", url: win.location.href };
        },
        remove: async (id: number) => {
          const win = tabs.get(id);
          tabs.delete(id);
          if (win) await win.happyDOM.close();
        },
        group: async () => 1,
        onUpdated: { addListener: () => {}, removeListener: () => {} },
      },
      tabGroups: { update: async () => undefined },
    },
  });

  try {
    const runner = new SequentialRunner({ onReceipt: async () => ({ noteKey: "n1", receiptCount: 1 }) });
    const articleJob: PublishJob = {
      jobId: "job-art-switch",
      origin: "extension",
      cityHost: "zuchiangmai.com",
      authorDid: "did:zu:alice",
      entityId: "city:zcm",
      draftId: "d-art",
      contentCid: "cid-1",
      targets: [
        { id: "x-art-cityhall", channel: "x-article", expectedHandle: "@cityhall" },
        { id: "x-post-alice", channel: "x", expectedHandle: "@alice" },
      ],
      work: {
        kind: "article",
        title: "Roundtable Synthesis",
        cleanHtml: "<p>Deep sleep consolidates memory.</p>",
        plainText: "Deep sleep consolidates memory.",
        links: [],
        figures: [],
      },
    };

    const xAdapter = getComposerAdapter("x");
    assert.ok(xAdapter?.switchAccount);

    await runner.start(articleJob);
    await runner.settled();

    const run1 = runForDraft(await runner.getRuns(), "d-art");
    assert.equal(run1?.states["x-art-cityhall"]?.state, "draft-ready");
    assert.equal(run1?.states["x-post-alice"]?.state, "draft-ready");
    assert.equal(active, "cityhall");

    const firstTab = tabs.get(200);
    assert.ok(firstTab);
    firstTab.happyDOM.setURL("https://x.com/home");
    firstTab.document.body.innerHTML =
      '<div id="layers"><div data-testid="toast"><a href="/cityhall/article/998877">View</a></div></div>';

    await runner.confirmTargetPublished({ runId: "job-art-switch", targetId: "x-art-cityhall" });
    await runner.settled();

    const run2 = runForDraft(await runner.getRuns(), "d-art");
    assert.equal(run2?.states["x-art-cityhall"]?.state, "published");
    assert.equal(run2?.states["x-post-alice"]?.state, "draft-ready");

    await runner.focusTargetTab({ runId: "job-art-switch", targetId: "x-post-alice" });
    assert.equal(active, "alice");
    const run3 = runForDraft(await runner.getRuns(), "d-art");
    assert.equal(run3?.states["x-post-alice"]?.state, "draft-ready");
  } finally {
    for (const win of tabs.values()) await win.happyDOM.close();
    if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome);
    else Reflect.deleteProperty(globalThis, "chrome");
  }
});

test("X Articles Draft.js with internal selection state, prepended lead, multi-item list, and Insert->Media toolbar keeps exact inline figure order instead of piling images on top", async () => {
  const win = new Window({ url: "https://x.com/compose/articles/edit/9" });
  const doc = win.document;
  doc.body.innerHTML = [
    '<button type="button" data-testid="SideNav_AccountSwitcher_Button"><div data-testid="UserAvatar-Container-alice"></div></button>',
    '<button type="button" id="toolbar-insert">Insert</button>',
    '<textarea placeholder="Add a title"></textarea>',
    '<div class="DraftEditor-root"><div class="DraftEditor-editorContainer">',
    '<div class="public-DraftEditor-content" contenteditable="true" role="textbox">',
    '<div data-contents="true"><div data-block="true" data-key="b0"><span data-offset-key="b0-0-0"><span data-text="true"></span></span></div></div>',
    "</div></div></div>",
    '<input data-testid="fileInput" type="file" accept="image/png,image/jpeg" />',
    '<div id="layers"></div>',
    '<div role="status">Saved</div>',
  ].join("");

  const editor = doc.querySelector(".public-DraftEditor-content");
  const contents = doc.querySelector("[data-contents='true']");
  assert.ok(editor instanceof win.HTMLElement && contents instanceof win.HTMLElement);

  const markLoaded = (img: { readonly tagName: string }): void => {
    Object.defineProperties(img, {
      naturalWidth: { value: 320 },
      naturalHeight: { value: 180 },
      complete: { value: true },
    });
  };
  const coverInput = doc.querySelector('input[data-testid="fileInput"]');
  assert.ok(coverInput instanceof win.HTMLInputElement);
  coverInput.addEventListener("change", () => {
    const cover = doc.createElement("figure");
    cover.setAttribute("data-article-part", "cover");
    const image = doc.createElement("img");
    image.src = "https://pbs.twimg.com/media/" + coverInput.files[0]?.name;
    markLoaded(image);
    cover.appendChild(image);
    coverInput.before(cover);
  });

  let internalSelectedBlock = contents.firstElementChild;
  let blockSeq = 1;

  const makeDraftBlock = (tag: string, textContent: string) => {
    const key = `b${blockSeq++}`;
    const wrapper = doc.createElement("div");
    wrapper.setAttribute("data-block", "true");
    wrapper.setAttribute("data-key", key);
    wrapper.setAttribute("data-tag", tag);
    const offsetSpan = doc.createElement("span");
    offsetSpan.setAttribute("data-offset-key", `${key}-0-0`);
    const textSpan = doc.createElement("span");
    textSpan.setAttribute("data-text", "true");
    textSpan.textContent = textContent;
    offsetSpan.appendChild(textSpan);
    wrapper.appendChild(textSpan.parentNode === offsetSpan ? offsetSpan : offsetSpan);
    return wrapper;
  };

  const syncSelectionFromDom = (): void => {
    if (doc.activeElement !== editor) return;
    const sel = win.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const node = sel.anchorNode;
    if (!node || node.nodeType !== win.Node.TEXT_NODE) return;
    const block = node.parentElement?.closest('[data-block="true"]');
    if (block && contents.contains(block)) {
      internalSelectedBlock = block;
    }
  };

  editor.addEventListener("mouseup", syncSelectionFromDom);
  editor.addEventListener("keyup", syncSelectionFromDom);
  editor.addEventListener("select", syncSelectionFromDom);

  Object.defineProperty(doc, "execCommand", {
    configurable: true,
    value: (cmd: string, _ui?: boolean, val?: string) => {
      syncSelectionFromDom();
      const sel = win.getSelection();
      if (!sel || sel.rangeCount === 0) return false;
      if (cmd === "delete" || (cmd === "insertText" && (val ?? "") === "")) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        return true;
      }
      return false;
    },
  });

  editor.addEventListener("paste", (event) => {
    if (!(event instanceof win.ClipboardEvent) || !event.clipboardData) return;
    if (event.clipboardData.files.length > 0) {
      event.preventDefault();
      return;
    }
    const html = event.clipboardData.getData("text/html");
    if (!html) return;
    event.preventDefault();
    contents.innerHTML = "";
    const temp = doc.createElement("div");
    temp.innerHTML = html;
    for (const el of Array.from(temp.children)) {
      const tag = el.tagName.toLowerCase();
      if (tag === "ul" || tag === "ol") {
        for (const li of Array.from(el.querySelectorAll("li"))) {
          contents.appendChild(makeDraftBlock("li", (li.textContent ?? "").trim()));
        }
      } else {
        contents.appendChild(makeDraftBlock(tag, (el.textContent ?? "").trim()));
      }
    }
    internalSelectedBlock = contents.firstElementChild;
  });

  const insertBtn = doc.getElementById("toolbar-insert");
  insertBtn?.addEventListener("click", () => {
    if (insertBtn instanceof win.HTMLElement) {
      insertBtn.focus();
    }
    const layers = doc.getElementById("layers");
    if (!layers) return;
    layers.innerHTML =
      '<div role="menu"><div role="menuitem">Media<input id="inline-upload" type="file" accept="image/*" /></div></div>';
    const inlineInput = doc.getElementById("inline-upload");
    if (inlineInput instanceof win.HTMLInputElement) {
      inlineInput.addEventListener("change", () => {
        const uploaded = inlineInput.files?.[0];
        if (!uploaded) return;
        const fig = doc.createElement("figure");
        fig.setAttribute("data-block", "true");
        const img = doc.createElement("img");
        img.alt = uploaded.name;
        img.src = "https://pbs.twimg.com/media/" + uploaded.name;
        markLoaded(img);
        fig.appendChild(img);
        const target = internalSelectedBlock ?? contents.firstElementChild;
        if (target && target.parentNode === contents) {
          if ((target.textContent ?? "").trim() === "") {
            contents.replaceChild(fig, target);
          } else {
            contents.insertBefore(fig, target.nextSibling);
          }
          internalSelectedBlock = fig;
        } else {
          contents.insertBefore(fig, contents.firstChild);
        }
        layers.innerHTML = "";
      });
    }
  });

  const rawHtml = [
    '<img data-cid="fig-opening" alt="Opening" />',
    "<h2>Chapter One</h2>",
    "<p>First observation paragraph.</p>",
    '<figure data-zupost-image=""><img data-cid="fig-chart" alt="Chart" /><figcaption>Glucose curve</figcaption></figure>',
    "<ul><li>Fiber first</li><li>Protein second</li><li>Starch last</li></ul>",
    '<img data-cid="fig-closing" alt="Closing" />',
    "<p>Final takeaway paragraph.</p>",
  ].join("");

  const extracted = extractInlineFiguresFromHtml({
    rawHtml,
    fallbackHtml: "",
    attachedMedia: [makeAsset("fig-opening"), makeAsset("fig-chart"), makeAsset("fig-closing")],
    coverAsset: makeAsset("fig-cover"),
  });

  let readback: Window | undefined;
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      tabs: {
        update: async () => undefined,
        create: async ({ url, active }: { url: string; active: boolean }) => {
          assert.equal(active, false);
          assert.equal(url, win.location.href);
          const other = new Window({ url });
          other.document.body.innerHTML = doc.body.innerHTML;
          const title = other.document.querySelector("textarea");
          assert.ok(title);
          title.value = doc.querySelector("textarea")?.value ?? "";
          other.document.querySelectorAll("img").forEach(markLoaded);
          readback = other;
          return { id: 2 };
        },
        get: async () => ({ status: "complete", url: win.location.href }),
        remove: async () => readback?.happyDOM.close(),
        onUpdated: { addListener() {}, removeListener() {} },
      },
      scripting: {
        executeScript: async ({ target, func, args }: { target: { tabId: number }; func: () => unknown; args?: readonly unknown[] }) => [
          { result: await evaluateInPage(target.tabId === 2 && readback ? readback : win, func.toString(), args ?? []) },
        ],
      },
    },
  });

  try {
    const adapter = getComposerAdapter("x-article");
    assert.ok(adapter);
    const target = { id: "acc-x", channel: "x-article", expectedHandle: "@alice" };
    const work: ArticleWork = {
      kind: "article",
      title: "Metabolic Drift",
      lead: "Summary lead line",
      cover: makeAsset("fig-cover"),
      cleanHtml: extracted.cleanHtml,
      plainText: "Chapter One\n\nFirst observation paragraph.\n\nFinal takeaway paragraph.",
      links: [],
      figures: extracted.figures,
    };

    await adapter.fillDraft({
      tabId: 1,
      target,
      override: undefined,
      job: {
        jobId: "j-xart",
        origin: "extension",
        cityHost: "zuchiangmai.com",
        authorDid: "did:zu:alice",
        entityId: "me",
        draftId: "d-xart",
        contentCid: "c-xart",
        targets: [target],
        work,
      },
      resolveAsset: async (asset) => {
        const bin = Buffer.from(TINY_PNG, "base64");
        return new File([bin], `${asset.cid}.png`, { type: "image/png" });
      },
      reportProgress() {},
    });

    const renderedSequence = Array.from(contents.children)
      .map((el) => {
        const img = el.querySelector("img");
        if (img) return `IMG:${img.getAttribute("alt")}`;
        return (el.textContent ?? "").trim();
      })
      .filter((s) => s.length > 0);

    assert.deepEqual(renderedSequence, [
      "Summary lead line",
      "IMG:fig-opening.png",
      "Chapter One",
      "First observation paragraph.",
      "IMG:fig-chart.png",
      "Glucose curve",
      "Fiber first",
      "Protein second",
      "Starch last",
      "IMG:fig-closing.png",
      "Final takeaway paragraph.",
    ]);
  } finally {
    if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome);
    else Reflect.deleteProperty(globalThis, "chrome");
    await win.happyDOM.close();
  }
});

test("Substack, LinkedIn Article, Medium, and Reddit preserve inline images interleaved with text instead of dropping images or piling them on top", async () => {
  const rawHtml = [
    "<p>First <strong>section</strong> text.</p>",
    '<img data-cid="fig-1" alt="First visual" />',
    "<p>Second section text.</p>",
    '<img data-cid="fig-2" alt="Second visual" />',
    "<p>Third section text.</p>",
  ].join("");
  const extracted = extractInlineFiguresFromHtml({
    rawHtml,
    fallbackHtml: "",
    attachedMedia: [makeAsset("fig-1"), makeAsset("fig-2")],
  });
  const work: ArticleWork = {
    kind: "article",
    title: "Cross-Platform Essay",
    lead: "Deck subtitle",
    cleanHtml: extracted.cleanHtml,
    plainText: "First section text.\n\nSecond section text.\n\nThird section text.",
    links: [],
    figures: extracted.figures,
  };

  for (const [channel, htmlShell, fn] of [
    [
      "substack",
      '<textarea id="post-title"></textarea><textarea id="post-subtitle"></textarea><div class="ProseMirror" contenteditable="true"><p></p></div>',
      injectSubstackArticleMainWorld,
    ],
    [
      "linkedin-article",
      '<textarea placeholder="Title"></textarea><div class="ProseMirror" contenteditable="true"><p></p></div>',
      injectLinkedInArticleMainWorld,
    ],
    [
      "medium",
      '<div contenteditable="true"><h3 data-testid="editorTitleParagraph"></h3><p></p></div>',
      injectMediumArticleMainWorld,
    ],
  ] as const) {
    const delivery = resolveDeliveryForChannel(channel, work, {});
    assert.equal(delivery.kind, "article");
    const win = new Window({ url: `https://${channel}.example.com/edit` });
    win.document.body.innerHTML = htmlShell;
    const editor = win.document.querySelector('.ProseMirror, div[contenteditable="true"]');
    assert.ok(editor instanceof win.HTMLElement);

    editor.addEventListener("paste", (ev) => {
      if (!(ev instanceof win.ClipboardEvent) || !ev.clipboardData) return;
      const file = ev.clipboardData.files[0];
      const html = ev.clipboardData.getData("text/html");
      if (file) {
        ev.preventDefault();
        const sel = win.getSelection();
        const img = win.document.createElement("img");
        img.alt = file.name;
        if (sel && sel.rangeCount > 0) {
          const range = sel.getRangeAt(0);
          range.deleteContents();
          range.insertNode(img);
        } else {
          editor.appendChild(img);
        }
        return;
      }
      if (html) {
        ev.preventDefault();
        const titleNode = editor.querySelector("h3[data-testid='editorTitleParagraph']");
        editor.innerHTML = "";
        if (titleNode) editor.appendChild(titleNode);
        const tpl = win.document.createElement("div");
        tpl.innerHTML = html;
        while (tpl.firstChild) editor.appendChild(tpl.firstChild);
      }
    });

    const payload = {
      title: delivery.title,
      ...(delivery.lead ? { lead: delivery.lead } : {}),
      htmlContent: "anchoredHtml" in delivery && typeof delivery.anchoredHtml === "string" ? delivery.anchoredHtml : delivery.cleanHtml,
      plainText: delivery.plainText,
      reverseFigures: delivery.reverseFigures.map((f) => ({
        blockIndex: f.blockIndex,
        ...(f.anchorToken ? { anchorToken: f.anchorToken } : {}),
        file: { base64: TINY_PNG, mime: "image/png", name: `${f.asset.cid}.png` },
      })),
    };

    const res = await evaluateInPage(win, fn.toString(), [payload]);
    assert.ok(isInjectResult(res) && res.ok);
    assert.equal(editor.querySelector("strong")?.textContent, "section", channel);
    const fullOrder = Array.from(editor.querySelectorAll("p, img"))
      .map((n) => (n.tagName.toLowerCase() === "img" ? `IMG:${n.getAttribute("alt")}` : (n.textContent ?? "").trim()))
      .filter(Boolean);
    const img1At = fullOrder.indexOf("IMG:fig-1.png");
    const img2At = fullOrder.indexOf("IMG:fig-2.png");
    const p1At = fullOrder.indexOf("First section text.");
    const p2At = fullOrder.indexOf("Second section text.");
    const p3At = fullOrder.indexOf("Third section text.");
    assert.ok(p1At >= 0 && img1At > p1At && p2At > img1At && img2At > p2At && p3At > img2At, `${channel} order was: ${fullOrder.join(" | ")}`);
    await win.happyDOM.close();
  }

  const redditWin = new Window({ url: "https://www.reddit.com/r/longevity/submit" });
  redditWin.document.body.innerHTML = '<textarea name="title"></textarea><shreddit-composer name="body"><div contenteditable="true"></div></shreddit-composer>';
  const redditEvents: string[] = [];
  redditWin.document.querySelector('div[contenteditable="true"]')?.addEventListener("paste", (ev) => {
    if (!(ev instanceof redditWin.ClipboardEvent) || !ev.clipboardData) return;
    ev.preventDefault();
    if (ev.clipboardData.files.length > 0) {
      redditEvents.push(`FILE:${ev.clipboardData.files[0]?.name}`);
    } else {
      const text = ev.clipboardData.getData("text/plain");
      if (ev.target instanceof redditWin.HTMLElement) ev.target.textContent += text;
      redditEvents.push(`TEXT:${text}`);
    }
  });
  const redditRes = await evaluateInPage(redditWin, injectRedditMainWorld.toString(), [
    {
      title: "Reddit Post",
      segments: [{ text: "Opening explanation", files: [{ base64: TINY_PNG, mime: "image/png", name: "chart.png" }] }],
      tags: [],
    },
  ]);
  assert.ok(isInjectResult(redditRes) && redditRes.ok);
  assert.deepEqual(redditEvents, ["TEXT:Opening explanation", "FILE:chart.png"]);
  await redditWin.happyDOM.close();
});

test("Pol cover block separation, external HTML/WeChat image extraction, single-paragraph deck interleaving, and thread figure alignment preserve reading order", async () => {
  const polDraft = parseDraft({
    id: "pol-recap-1",
    edition: "story",
    format: "article",
    title: "Illustrated Recap",
    lead: "Lead",
    articleBlocks: [
      { kind: "image", cover: true, assetCids: ["banner-cid"], caption: "Cover banner" },
      { kind: "heading", level: 2, text: "Section 1" },
      { kind: "paragraph", text: "Body 1" },
      { kind: "image", assetCids: ["inline-1"], caption: "Inline 1" },
      { kind: "paragraph", text: "Body 2" },
    ],
    assets: [makeAsset("banner-cid"), makeAsset("inline-1")],
    updatedAt: 100,
  });
  assert.ok(polDraft);
  const cityContent = cityArticleContent(polDraft);
  assert.equal("cover" in cityContent && cityContent.cover?.cid, "banner-cid");
  assert.equal(cityContent.bodyHtml.includes("banner-cid"), false);
  assert.equal(cityContent.bodyHtml.includes("inline-1"), true);

  const externalExtracted = extractInlineFiguresFromHtml({
    rawHtml: [
      "<p>WeChat opening paragraph.</p>",
      '<figure><img data-src="https://mmbiz.qpic.cn/mmbiz_jpg/abc123/640" alt="WeChat diagram" /><figcaption>Diagram 1</figcaption></figure>',
      "<p>Substack middle paragraph.</p>",
      '<img src="https://substackcdn.com/image/fetch/chart2.png" alt="Chart 2" />',
      "<p>Closing paragraph.</p>",
    ].join(""),
    fallbackHtml: "",
    attachedMedia: [],
  });
  assert.equal(externalExtracted.figures.length, 2);
  assert.equal(externalExtracted.figures[0]?.caption, "Diagram 1");
  assert.equal(
    externalExtracted.figures[0]?.asset.source.kind === "url" && externalExtracted.figures[0].asset.source.url,
    "https://mmbiz.qpic.cn/mmbiz_jpg/abc123/640",
  );
  assert.equal(
    externalExtracted.figures[1]?.asset.source.kind === "url" && externalExtracted.figures[1].asset.source.url,
    "https://substackcdn.com/image/fetch/chart2.png",
  );

  const convertedDeck = await convertDeckToManuscript({
    item: {
      id: "deck-short-prose",
      ref: "arc:deck-short-prose",
      pool: "archive",
      kind: "deck",
      title: "Five Slide Deck",
      excerpt: "Single summary paragraph for the whole presentation.",
      deckPages: 4,
    },
    openedDeck: {
      count: 4,
      ratio: 9 / 16,
      slideTexts: new Map(),
      async drawToCanvas() {},
      async renderSlideJpeg(page) {
        return { bytes: new Uint8Array([0xff, 0xd8, page, 0xd9]), width: 1280, height: 720 };
      },
      close() {},
    },
  });
  const firstParaPos = convertedDeck.bodyHtml.indexOf("<p>");
  const firstImgPos = convertedDeck.bodyHtml.indexOf("<img");
  assert.ok(firstParaPos >= 0 && firstImgPos > firstParaPos, `expected opening text before inline slides, got: ${convertedDeck.bodyHtml}`);

  const longParas = Array.from(
    { length: 6 },
    (_, i) => `Paragraph ${i + 1} with enough clinical observations on post-meal glucose slopes and ApoB panels to occupy its own post segment in a thread.`,
  );
  const threadDelivery = deriveThreadFromArticle(
    {
      kind: "article",
      title: "Six-Part Illustrated Study",
      cleanHtml: longParas.map((p) => `<p>${p}</p>`).join(""),
      plainText: longParas.join("\n\n"),
      links: [],
      figures: [
        { blockIndex: 0, asset: makeAsset("fig-early") },
        { blockIndex: 4, asset: makeAsset("fig-late") },
      ],
    },
    { maxChars: 240, maxMediaPerSegment: 4 },
  );
  const earlySegIdx = threadDelivery.segments.findIndex((s) => s.media.some((m) => m.cid === "fig-early"));
  const lateSegIdx = threadDelivery.segments.findIndex((s) => s.media.some((m) => m.cid === "fig-late"));
  assert.ok(earlySegIdx >= 0 && lateSegIdx > earlySegIdx, `expected fig-late on later tweet than fig-early, got ${earlySegIdx} vs ${lateSegIdx}`);
});

test("X 2026 base-ui xds DOM without data-testid detects handle, switches menuitemradio accounts, fills modal textarea threads, and reports paywallScrim cleanly", async () => {
  const win = new Window({ url: "https://x.com/home" });
  try {
    let active = "alice";
    const mountXdsHome = (): void => {
      win.happyDOM.setURL("https://x.com/home");
      win.document.body.innerHTML = [
        '<nav><a href="/home">主页</a><a href="/explore">探索</a><a href="/' + active + '" aria-label="个人资料">个人资料</a></nav>',
        '<button type="button" aria-label="账号菜单" aria-haspopup="menu" aria-expanded="false"><img src="data:image/png;base64,' + TINY_PNG + '" /></button>',
      ].join("");
      const btn = win.document.querySelector('button[aria-haspopup="menu"]');
      btn?.addEventListener("click", () => {
        btn.setAttribute("aria-expanded", "true");
        const menu = win.document.createElement("div");
        menu.setAttribute("role", "menu");
        menu.setAttribute("data-slot", "xds-menu-content");
        menu.innerHTML = [
          '<div role="group">',
          `<div role="menuitemradio" aria-checked="${active === "alice" ? "true" : "false"}"><span>Alice</span><span>@alice</span></div>`,
          `<div role="menuitemradio" aria-checked="${active === "zuchiangmai" ? "true" : "false"}"><span>6</span><span>ZuChiangMai</span><span>@zuchiangmai 条未读通知</span></div>`,
          "</div>",
          '<div role="group" aria-labelledby="delegated-head">',
          '<div id="delegated-head" aria-hidden="true">委派账号</div>',
          `<div role="menuitemradio" aria-checked="${active === "cityhall" ? "true" : "false"}"><span>CityHall</span><span>@cityhall</span></div>`,
          "</div>",
          '<a role="menuitem" href="/logout">登出 @alice</a>',
        ].join("");
        win.document.body.appendChild(menu);
        for (const item of menu.querySelectorAll('[role="menuitemradio"]')) {
          item.addEventListener("click", () => {
            const matched = /@([A-Za-z0-9_]+)/.exec(item.textContent ?? "");
            if (matched?.[1]) {
              active = matched[1];
              mountXdsHome();
            }
          });
        }
      });
    };

    mountXdsHome();
    assert.equal(evaluateInPage(win, probePageActiveHandleMainWorld.toString(), []), "alice");

    const discovered = (await evaluateInPage(win, runXAccountMenuMainWorld.toString(), [{}])) as XAccountMenuResult;
    assert.equal(discovered.signedIn, true);
    assert.deepEqual(
      Array.from(discovered.accounts, (a) => ({
        handle: a.handle,
        displayName: a.displayName,
        kind: a.kind,
        isActive: a.isActive,
      })),
      [
        { handle: "alice", displayName: "Alice", kind: "primary", isActive: true },
        { handle: "zuchiangmai", displayName: "ZuChiangMai", kind: "multi", isActive: false },
        { handle: "cityhall", displayName: "CityHall", kind: "delegated", isActive: false },
      ],
    );

    mountXdsHome();
    const switched = (await evaluateInPage(win, runXAccountMenuMainWorld.toString(), [{ switchTo: "cityhall" }])) as XAccountMenuResult;
    assert.equal(switched.switching, true);
    assert.equal(active, "cityhall");

    win.happyDOM.setURL("https://x.com/compose/post");
    win.document.body.innerHTML = [
      '<nav><a href="/cityhall" aria-label="个人资料">个人资料</a></nav>',
      '<div role="dialog" data-slot="xds-modal-surface">',
      '<textarea placeholder="有什么新鲜事？"></textarea>',
      '<button type="button" aria-label="添加另一个帖子"></button>',
      '<input type="file" accept="image/jpeg,image/png" />',
      "</div>",
    ].join("");
    const dlg = win.document.querySelector('[role="dialog"]');
    const addPostBtn = win.document.querySelector('button[aria-label="添加另一个帖子"]');
    addPostBtn?.addEventListener("click", () => {
      const nextTa = win.document.createElement("textarea");
      nextTa.setAttribute("placeholder", "添加另一篇帖子");
      dlg?.appendChild(nextTa);
    });

    const threadRes = (await evaluateInPage(win, injectXThreadMainWorld.toString(), [
      {
        expectedHandle: "cityhall",
        segments: [
          { text: "First circadian note on sleep regularity.", files: [] },
          { text: "Second note on peripheral clocks.", files: [] },
        ],
        tags: ["ZuChiangMai"],
      },
    ])) as InjectResult;
    assert.equal(threadRes.ok, true);
    const filledValues = Array.from(win.document.querySelectorAll("textarea")).map((t) => t.value);
    assert.deepEqual(filledValues, [
      "First circadian note on sleep regularity.",
      "Second note on peripheral clocks. #ZuChiangMai",
    ]);

    win.happyDOM.setURL("https://x.com/compose/articles");
    win.document.body.innerHTML = [
      '<a data-testid="AppTabBar_Profile_Link" href="/zuchiangmai"></a>',
      '<div data-testid="paywallScrim"></div>',
    ].join("");
    const paywallRes = (await evaluateInPage(win, injectXArticleMainWorld.toString(), [
      {
        expectedHandle: "zuchiangmai",
        title: "Test",
        htmlContent: "<p>Body</p>",
        plainText: "Body",
        reverseFigures: [],
      },
    ])) as InjectResult;
    assert.equal(paywallRes.ok, false);
    assert.match(paywallRes.detail ?? "", /X Premium/);
  } finally {
    await win.happyDOM.close();
  }
});

test("X Articles 2026 Lexical editor promotes H2/H3 headings, replaces ZUPOSTIMG anchors via selectionchange, and fills inline figure caption textareas", async () => {
  const win = new Window({ url: "https://x.com/compose/articles/edit/9001" });
  try {
    win.document.body.innerHTML = [
      '<nav><a href="/alice" aria-label="个人资料">个人资料</a></nav>',
      '<div><button type="button">添加封面</button><input class="sr-only" type="file" accept="image/jpeg,image/png,image/webp" /></div>',
      '<textarea placeholder="添加标题"></textarea>',
      '<div class="x-article-editor" contenteditable="true" role="textbox" data-article-part="body" data-lexical-editor="true"><p><br /></p></div>',
      '<input class="hidden" type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4" multiple />',
    ].join("");

    const ed = win.document.querySelector(".x-article-editor");
    assert.ok(ed instanceof win.HTMLElement);

    let activeLexicalBlock: ReturnType<typeof win.document.createElement> | null = null;
    win.document.addEventListener("selectionchange", () => {
      const sel = win.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const node = sel.anchorNode;
      const el = node?.nodeType === win.Node.TEXT_NODE ? node.parentElement : node instanceof win.Element ? node : null;
      const top = el?.closest(".x-article-editor > *");
      if (top instanceof win.HTMLElement) {
        activeLexicalBlock = top;
      }
    });

    ed.addEventListener("paste", (event) => {
      if (!(event instanceof win.ClipboardEvent) || !event.clipboardData) return;
      if (event.clipboardData.files.length > 0) {
        event.preventDefault();
        const file = event.clipboardData.files[0];
        if (!file) return;
        const dec = win.document.createElement("div");
        dec.setAttribute("data-lexical-decorator", "true");
        dec.innerHTML = `<figure><img alt="${file.name}" /><textarea placeholder="提供字幕（可选）"></textarea></figure>`;
        if (activeLexicalBlock && activeLexicalBlock.parentNode === ed) {
          ed.replaceChild(dec, activeLexicalBlock);
        } else {
          ed.insertBefore(dec, ed.firstChild);
        }
        return;
      }
      const html = event.clipboardData.getData("text/html");
      if (!html) return;
      event.preventDefault();
      const tmp = win.document.createElement("div");
      tmp.innerHTML = html;
      ed.innerHTML = "";
      for (const child of Array.from(tmp.children)) {
        const tag = child.tagName.toLowerCase();
        const mappedTag = tag === "h1" ? "h2" : tag === "h2" ? "h3" : tag === "h3" ? "p" : tag;
        const blk = win.document.createElement(mappedTag);
        blk.textContent = (child.textContent ?? "").trim();
        ed.appendChild(blk);
      }
      activeLexicalBlock = null;
    });

    const textRes = (await evaluateInPage(win, injectXArticleMainWorld.toString(), [
      {
        expectedHandle: "alice",
        title: "Circadian Regularity & Peripheral Clocks",
        anchoredHtml: [
          "<h2>Section 1: Regularity</h2>",
          "<h3>UK Biobank Cohort</h3>",
          "<p>Sleep regularity predicts survival.</p>",
          "<p>ZUPOSTIMG000</p>",
          "<p>Light pushes and melatonin pulls.</p>",
          "<p>ZUPOSTIMG001</p>",
          "<p>Closing synthesis.</p>",
        ].join(""),
        htmlContent: "<p>Fallback</p>",
        plainText: "Sleep regularity predicts survival.",
        reverseFigures: [],
      },
    ])) as InjectResult;
    assert.equal(textRes.ok, true);

    const coverInput = win.document.querySelector("input.sr-only");
    assert.ok(coverInput instanceof win.HTMLInputElement);
    const coverRes = (await evaluateInPage(win, injectXArticleMediaMainWorld.toString(), [
      {
        role: "cover",
        file: { name: "cover.png", mime: "image/png", base64: TINY_PNG },
      },
    ])) as InjectResult;
    assert.equal(coverRes.ok, true);
    assert.equal(coverInput.files?.length, 1);

    const fig0Res = (await evaluateInPage(win, injectXArticleMediaMainWorld.toString(), [
      {
        role: "inline",
        blockIndex: 2,
        anchorToken: "ZUPOSTIMG000",
        caption: "UK Biobank 2024 SRI survival gradient",
        file: { name: "sri.png", mime: "image/png", base64: TINY_PNG },
      },
    ])) as InjectResult;
    assert.equal(fig0Res.ok, true);

    const fig1Res = (await evaluateInPage(win, injectXArticleMediaMainWorld.toString(), [
      {
        role: "inline",
        blockIndex: 3,
        anchorToken: "ZUPOSTIMG001",
        caption: "Phase response curve around CBTmin",
        file: { name: "prc.png", mime: "image/png", base64: TINY_PNG },
      },
    ])) as InjectResult;
    assert.equal(fig1Res.ok, true);

    const finalLayout = Array.from(ed.children, (el) => {
      if (el.getAttribute("data-lexical-decorator") === "true") {
        const imgAlt = el.querySelector("img")?.getAttribute("alt") ?? "";
        const cap = el.querySelector("textarea")?.value ?? "";
        return `figure:${imgAlt}:${cap}`;
      }
      return `${el.tagName.toLowerCase()}:${(el.textContent ?? "").trim()}`;
    });

    assert.deepEqual(finalLayout, [
      "h2:Section 1: Regularity",
      "h3:UK Biobank Cohort",
      "p:Sleep regularity predicts survival.",
      "figure:sri.png:UK Biobank 2024 SRI survival gradient",
      "p:Light pushes and melatonin pulls.",
      "figure:prc.png:Phase response curve around CBTmin",
      "p:Closing synthesis.",
    ]);
  } finally {
    await win.happyDOM.close();
  }
});

test("X 2026 base-ui account menu reads exact handle when unread badge digit touches @handle text", async () => {
  const win = new Window({ url: "https://x.com/home" });
  try {
    let clickedHandle = "";
    const mountMenuHome = (): void => {
      win.document.body.innerHTML = [
        '<nav><a href="/home">主页</a><a href="/alice">个人资料</a></nav>',
        '<button type="button" aria-label="账号菜单" aria-haspopup="menu" aria-expanded="false"><span>Alice</span><span dir="ltr">@alice</span></button>',
      ].join("");
      const btn = win.document.querySelector('button[aria-haspopup="menu"]');
      btn?.addEventListener("click", () => {
        btn.setAttribute("aria-expanded", "true");
        const menu = win.document.createElement("div");
        menu.setAttribute("role", "menu");
        menu.setAttribute("data-slot", "xds-menu-content");
        menu.innerHTML = [
          '<div role="group">',
          '<div><div role="menuitemradio" aria-checked="true" data-slot="xds-menu-radio-item"><span><img alt="@alice" /></span><span><div><span>Alice</span><span dir="ltr">@alice</span></div></span></div></div>',
          '<div><div role="menuitemradio" aria-checked="false" data-slot="xds-menu-radio-item"><span><div><img alt="@cityhall" /></div><span aria-hidden="true"><span aria-label="6">6</span></span></span><span><div><span>CityHall</span><span dir="ltr">@cityhall</span></div><span>6 条未读通知</span></span></div></div>',
          "</div>",
          '<div role="group" aria-labelledby="delegated-group-label">',
          '<div id="delegated-group-label" aria-hidden="true">委派账号</div>',
          '<div><div role="menuitemradio" aria-checked="false" data-slot="xds-menu-radio-item"><span><img alt="@bob" /></span><span><div><span>Bob</span><span dir="ltr">@bob</span></div></span></div></div>',
          "</div>",
        ].join("");
        win.document.body.appendChild(menu);
        for (const item of menu.querySelectorAll('[role="menuitemradio"]')) {
          item.addEventListener("click", () => {
            const ltr = item.querySelector('[dir="ltr"]')?.textContent?.trim() ?? "";
            clickedHandle = ltr.replace(/^@/, "");
          });
        }
      });
    };

    mountMenuHome();
    const discovered = (await evaluateInPage(win, runXAccountMenuMainWorld.toString(), [{}])) as XAccountMenuResult;
    assert.deepEqual(
      Array.from(discovered.accounts, (a) => a.handle),
      ["alice", "cityhall", "bob"],
    );
    assert.ok(!discovered.accounts.some((a) => a.handle === "cityhall6"));

    mountMenuHome();
    const switched = (await evaluateInPage(win, runXAccountMenuMainWorld.toString(), [
      { switchTo: "cityhall" },
    ])) as XAccountMenuResult;
    assert.equal(switched.switching, true);
    assert.equal(clickedHandle, "cityhall");
  } finally {
    await win.happyDOM.close();
  }
});

test("X 2026 /home waits for delayed base-ui sidebar hydration before switching accounts", async () => {
  const win = new Window({ url: "https://x.com/home" });
  try {
    let clickedHandle = "";
    win.document.body.innerHTML = "<main><div>Loading timeline...</div></main>";
    setTimeout(() => {
      win.document.body.insertAdjacentHTML(
        "afterbegin",
        [
          '<nav><a href="/home">主页</a><a href="/alice">个人资料</a></nav>',
          '<button type="button" aria-label="账号菜单" aria-haspopup="menu" aria-expanded="false"><span>Alice</span><span dir="ltr">@alice</span></button>',
        ].join(""),
      );
      const btn = win.document.querySelector('button[aria-haspopup="menu"]');
      btn?.addEventListener("click", () => {
        btn.setAttribute("aria-expanded", "true");
        const menu = win.document.createElement("div");
        menu.setAttribute("role", "menu");
        menu.setAttribute("data-slot", "xds-menu-content");
        menu.innerHTML = [
          '<div role="group">',
          '<div><div role="menuitemradio" aria-checked="true" data-slot="xds-menu-radio-item"><span><img alt="@alice" /></span><span><div><span>Alice</span><span dir="ltr">@alice</span></div></span></div></div>',
          '<div><div role="menuitemradio" aria-checked="false" data-slot="xds-menu-radio-item"><span><div><img alt="@cityhall" /></div><span aria-hidden="true"><span aria-label="6">6</span></span></span><span><div><span>CityHall</span><span dir="ltr">@cityhall</span></div><span>6 条未读通知</span></span></div></div>',
          "</div>",
        ].join("");
        win.document.body.appendChild(menu);
        for (const item of menu.querySelectorAll('[role="menuitemradio"]')) {
          item.addEventListener("click", () => {
            const ltr = item.querySelector('[dir="ltr"]')?.textContent?.trim() ?? "";
            clickedHandle = ltr.replace(/^@/, "");
          });
        }
      });
    }, 600);

    const switched = (await evaluateInPage(win, runXAccountMenuMainWorld.toString(), [
      { switchTo: "cityhall" },
    ])) as XAccountMenuResult;
    assert.equal(switched.switching, true);
    assert.equal(clickedHandle, "cityhall");
  } finally {
    await win.happyDOM.close();
  }
});

test("navigateTabAndWait ignores stale complete status on old URL and resolves once target URL finishes loading", async () => {
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  const listeners = new Set<(id: number, info: { readonly status?: string }, tab?: { readonly url?: string }) => void>();
  let tabUrl = "https://x.com/compose/post";
  let tabStatus = "complete";

  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      tabs: {
        update: async (_id: number, props: { readonly url?: string }) => {
          const stale = { id: 7, status: tabStatus, url: tabUrl };
          setTimeout(() => {
            tabStatus = "loading";
            for (const fn of listeners) fn(7, { status: "loading" }, { url: tabUrl });
          }, 30);
          setTimeout(() => {
            tabUrl = props.url ?? tabUrl;
            tabStatus = "complete";
            for (const fn of listeners) fn(7, { status: "complete" }, { url: tabUrl });
          }, 80);
          return stale;
        },
        get: async () => ({ id: 7, status: tabStatus, url: tabUrl }),
        onUpdated: {
          addListener: (fn: (id: number, info: { readonly status?: string }, tab?: { readonly url?: string }) => void) => {
            listeners.add(fn);
          },
          removeListener: (fn: (id: number, info: { readonly status?: string }, tab?: { readonly url?: string }) => void) => {
            listeners.delete(fn);
          },
        },
      },
    },
  });

  try {
    await navigateTabAndWait(7, "https://x.com/home", 2000);
    assert.equal(tabUrl, "https://x.com/home");
    assert.equal(tabStatus, "complete");
    assert.equal(listeners.size, 0);
  } finally {
    if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome);
    else Reflect.deleteProperty(globalThis, "chrome");
  }
});

test("navigateTabAndWait retries once when a post-switch /home reload completes before compose/post loads", async () => {
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  const listeners = new Set<(id: number, info: { readonly status?: string }, tab?: { readonly url?: string }) => void>();
  let tabUrl = "https://x.com/home";
  let tabStatus = "loading";
  let updateCalls = 0;

  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      tabs: {
        update: async (_id: number, props: { readonly url?: string }) => {
          updateCalls += 1;
          if (updateCalls === 1) {
            setTimeout(() => {
              tabUrl = "https://x.com/home";
              tabStatus = "complete";
              for (const fn of listeners) fn(9, { status: "complete" }, { url: tabUrl });
            }, 30);
            return { id: 9, status: "loading", url: "https://x.com/home" };
          }
          tabStatus = "loading";
          setTimeout(() => {
            tabUrl = props.url ?? tabUrl;
            tabStatus = "complete";
            for (const fn of listeners) fn(9, { status: "complete" }, { url: tabUrl });
          }, 50);
          return { id: 9, status: "loading", url: tabUrl };
        },
        get: async () => ({ id: 9, status: tabStatus, url: tabUrl }),
        onUpdated: {
          addListener: (fn: (id: number, info: { readonly status?: string }, tab?: { readonly url?: string }) => void) => {
            listeners.add(fn);
          },
          removeListener: (fn: (id: number, info: { readonly status?: string }, tab?: { readonly url?: string }) => void) => {
            listeners.delete(fn);
          },
        },
      },
    },
  });

  try {
    await navigateTabAndWait(9, "https://x.com/compose/post", 3000);
    assert.equal(updateCalls, 2);
    assert.equal(tabUrl, "https://x.com/compose/post");
    assert.equal(listeners.size, 0);
  } finally {
    if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome);
    else Reflect.deleteProperty(globalThis, "chrome");
  }
});

test("X 2026 /home retries clicking SSR account switcher button until React hydrates its menu handler", async () => {
  const win = new Window({ url: "https://x.com/home" });
  try {
    let clickedHandle = "";
    win.document.body.innerHTML = [
      '<nav><a href="/home">主页</a><a href="/alice">个人资料</a></nav>',
      '<button type="button" aria-label="账号菜单" aria-haspopup="menu" aria-expanded="false"><span>Alice</span><span dir="ltr">@alice</span></button>',
    ].join("");
    setTimeout(() => {
      const btn = win.document.querySelector('button[aria-haspopup="menu"]');
      btn?.addEventListener("click", () => {
        btn.setAttribute("aria-expanded", "true");
        const menu = win.document.createElement("div");
        menu.setAttribute("role", "menu");
        menu.setAttribute("data-slot", "xds-menu-content");
        menu.innerHTML = [
          '<div role="group">',
          '<div><div role="menuitemradio" aria-checked="true" data-slot="xds-menu-radio-item"><span><img alt="@alice" /></span><span><div><span>Alice</span><span dir="ltr">@alice</span></div></span></div></div>',
          '<div><div role="menuitemradio" aria-checked="false" data-slot="xds-menu-radio-item"><span><img alt="@cityhall" /></span><span><div><span>CityHall</span><span dir="ltr">@cityhall</span></div></span></div></div>',
          "</div>",
        ].join("");
        win.document.body.appendChild(menu);
        for (const item of menu.querySelectorAll('[role="menuitemradio"]')) {
          item.addEventListener("click", () => {
            const ltr = item.querySelector('[dir="ltr"]')?.textContent?.trim() ?? "";
            clickedHandle = ltr.replace(/^@/, "");
          });
        }
      });
    }, 450);

    const switched = (await evaluateInPage(win, runXAccountMenuMainWorld.toString(), [
      { switchTo: "cityhall" },
    ])) as XAccountMenuResult;
    assert.equal(switched.switching, true);
    assert.equal(clickedHandle, "cityhall");
  } finally {
    await win.happyDOM.close();
  }
});
