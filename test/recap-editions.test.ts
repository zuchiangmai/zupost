import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { getComposerAdapter, verifySavedXArticle } from "../src/adapters/registry.ts";
import type { XArticleCheck } from "../src/adapters/inject-types.ts";
import type { ArticleWork, PublishJob } from "../src/contracts/composer.ts";
import { parseDraft } from "../src/core/city-bridge-parser.ts";
import { cityArticleContent } from "../src/core/city-article.ts";
import { resolveVenueDraftPair, hydrateVenueDraftPair, resolveDeliveryForChannel } from "../src/core/format-engine.ts";
import { speakerNames } from "../src/core/recap-edition.ts";
import { previewDelivery } from "../src/core/preflight.ts";
import { evaluateInPage } from "./x-page-fixture.ts";

const title = "Why sketches work";
const subtitle = "Drawing a diagram can change the question";
const lead = "Sketch a room from memory. ".repeat(9).trim();
const body = "Start with the windows.";
const creator = [
  { roleName: "Speaker", name: "Alice" },
  { roleName: "Editor", name: "Hidden editor" },
  { roleName: "Agent", name: "Hidden agent" },
];
const cover = {
  cid: "cover", name: "cover.png", size: 4, mime: "image/png", origin: "archive",
  source: { kind: "url", url: "https://example.com/cover.png" },
} as const;
const work: ArticleWork = {
  kind: "article", workKind: "recap", title, subtitle, lead, plainText: body, cleanHtml: "<p>" + body + "</p>",
  cover, links: [], figures: [],
};

test("the active edition carries its own subtitle and does not borrow a different language", () => {
  const blocks = [{ kind: "paragraph", text: body }];
  const complete = lead.repeat(4) + " The end of the full introduction.";
  const raw = {
    id: "drawing", format: "article", workKind: "recap", title, subtitle, lead: complete.slice(0, 600), creator, articleBlocks: blocks,
    deckManuscripts: { en: { title, subtitle, lead: complete, blocks }, es: { title: "Bocetos", blocks } },
    lang: "en", updatedAt: 1,
  };
  const parsed = parseDraft(raw);
  assert.ok(parsed);
  assert.equal(parsed.subtitle, subtitle);
  assert.equal(cityArticleContent(parsed, "en").subtitle, subtitle);
  assert.equal(cityArticleContent({ ...parsed, autoFill: {
    source: "source", bot: "bot", revision: "proof", received: 1,
  } }).lead, raw.lead);
  assert.equal(cityArticleContent(parsed, "es").subtitle, undefined);
  assert.equal(parseDraft({ ...raw, subtitle: "x".repeat(161) })?.subtitle, undefined);
  const pair = resolveVenueDraftPair([parsed], parsed.id);
  assert.ok(pair);
  const edition = hydrateVenueDraftPair(pair);
  assert.equal(edition.articleWork.subtitle, subtitle);
  assert.equal(edition.articleWork.lead, complete);
  const legacy = parseDraft({ ...raw, deckManuscripts: undefined });
  assert.ok(legacy);
  const fallback = resolveVenueDraftPair([legacy], legacy.id);
  assert.ok(fallback);
  assert.equal(hydrateVenueDraftPair(fallback).articleWork.lead, raw.lead);
  for (const channel of ["medium", "substack", "x-article"]) {
    const delivery = resolveDeliveryForChannel(channel, edition.articleWork, { creator });
    assert.equal(delivery.kind, "article");
    const copy = [delivery.lead, delivery.anchoredHtml].join(" ");
    assert.equal(copy.split(complete).length, 2);
    assert.equal(copy.split(raw.lead).length, 2);
  }
});

test("recap editions keep only missing speakers, the full lead once, and the inline layout", () => {
  for (const channel of ["medium", "substack", "x-article"]) {
    const edition = resolveDeliveryForChannel(channel, {
      ...work, cleanHtml: "<p>" + lead + "</p><p><strong>Bob</strong> starts here.</p>",
      figures: [{ blockIndex: 1, asset: { ...cover, cid: "figure" } }],
    }, { creator: [...creator, { role: "Speaker", name: "Bob" }] });
    assert.equal(edition.kind, "article");
    assert.match(edition.anchoredHtml, /Alice/);
    assert.doesNotMatch(edition.anchoredHtml, /Hidden/);
    assert.equal(edition.anchoredHtml.split("Bob").length, 2);
    assert.equal(edition.anchoredHtml.split(lead).length, 2);
    const figure = edition.inlineFigures.find((f) => f.asset.cid === "figure");
    assert.ok(figure);
    assert.ok(edition.anchoredHtml.indexOf("Bob") < edition.anchoredHtml.indexOf(figure.anchorToken));
    const old = resolveDeliveryForChannel(channel, { ...work, workKind: "article" }, { creator });
    assert.equal(old.kind, "article");
    assert.equal(old.cleanHtml, work.cleanHtml);
  }
});

async function fill(channel: "medium" | "substack", article: ArticleWork, fault?: "truncated" | "title" | "photo") {
  const win = new Window({ url: "https://" + channel + ".com/edit/101" });
  const saved = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      scripting: {
        executeScript: async ({ func, args }: { func: () => unknown; args: readonly unknown[] }) => [
          { result: await evaluateInPage(win, func.toString(), args) },
        ],
      },
    },
  });
  try {
    const adapter = getComposerAdapter(channel);
    assert.ok(adapter);
    const target = { id: channel, channel };
    const job: PublishJob = {
      jobId: "job", origin: "extension", cityHost: "example.com", authorDid: "did:zu:alice",
      entityId: "city", draftId: "drawing", workKind: "recap", contentCid: "abc", targets: [target], work: article, creator,
    };
    win.document.body.innerHTML = channel === "medium"
      ? '<div contenteditable="true"><h3 data-testid="editorTitleParagraph"></h3><p></p></div>'
      : '<textarea id="post-title"></textarea><textarea id="post-subtitle"></textarea><div class="ProseMirror" contenteditable="true"></div>';
    const editor = win.document.querySelector('div[contenteditable="true"]');
    assert.ok(editor);
    editor.addEventListener("paste", (event) => {
      event.preventDefault();
      if (!(event instanceof win.ClipboardEvent)) return;
      const file = event.clipboardData?.files[0];
      if (file) {
        const range = win.getSelection()?.getRangeAt(0);
        const image = win.document.createElement("img");
        image.src = fault === "photo" ? "data:image/png;base64,AA==" : "https://cdn.example.com/" + file.name;
        range?.deleteContents();
        range?.insertNode(image);
        return;
      }
      const titleNode = editor.querySelector("h3");
      const html = event.clipboardData?.getData("text/html") ?? "";
      editor.innerHTML = fault === "truncated" ? html.replace(body, "Start") : html;
      if (titleNode) editor.prepend(titleNode);
      if (fault === "title") win.document.querySelector("h3, #post-title")?.remove();
    });
    await adapter.fillDraft({
      tabId: 1, job, target, override: undefined,
      async resolveAsset(ref) { return new File([new Uint8Array([1])], ref.name, { type: ref.mime }); },
      reportProgress() {},
    });
    const subtitleField = win.document.querySelector("textarea#post-subtitle");
    return {
      text: editor.textContent,
      subtitle: subtitleField instanceof win.HTMLTextAreaElement ? subtitleField.value : undefined,
      images: editor.querySelectorAll("img").length,
    };
  } finally {
    if (saved) Object.defineProperty(globalThis, "chrome", saved);
    else Reflect.deleteProperty(globalThis, "chrome");
    await win.happyDOM.close();
  }
}

for (const channel of ["medium", "substack"] as const) {
  test(channel + " keeps one cover, a short subtitle and the complete lead", async () => {
    for (const existing of [true, false]) {
      const result = await fill(channel, { ...work, figures: existing ? [{ asset: cover, blockIndex: 0 }] : [] });
      assert.equal(result.images, 1);
      assert.equal(result.text.split(lead).length, 2);
      assert.match(result.text, /Alice/);
      assert.doesNotMatch(result.text, /Hidden/);
      if (channel === "substack") assert.equal(result.subtitle, subtitle);
      else assert.ok(result.text.includes(subtitle));
    }
  });
  test(channel + " rejects missing title, incomplete text and an unuploaded photo", async () => {
    for (const fault of ["title", "truncated", "photo"] as const) await assert.rejects(fill(channel, work, fault));
  });
}

test("missing recap text cannot be replaced by a generated opening", async () => {
  for (const channel of ["medium", "substack"] as const) {
    await assert.rejects(fill(channel, { ...work, plainText: "", cleanHtml: "<p></p>" }));
  }
});

test("Substack leaves the subtitle empty when only a long lead exists", async () => {
  const result = await fill("substack", { ...work, subtitle: "" });
  assert.equal(result.subtitle, "");
  assert.equal(result.text.split(lead).length, 2);
});

test("preview shows the same recap attribution before filling, and blocks missing copy", () => {
  for (const channel of ["medium", "substack", "x-article"] as const) {
    const adapter = getComposerAdapter(channel);
    assert.ok(adapter);
    const preview = previewDelivery(work, adapter, undefined, "recap", creator);
    assert.equal(preview.delivery.kind, "article");
    assert.equal(preview.delivery.opening?.source, "Based on remarks by Alice.");
    assert.deepEqual(preview.issues, []);
    for (const incomplete of [{ ...work, title: "" }, { ...work, cleanHtml: "<p></p>" }]) {
      assert.equal(previewDelivery(incomplete, adapter).issues[0]?.code, "unsupported-format");
    }
  }
});

test("only unambiguous people with speaking roles appear in a recap", () => {
  assert.deepEqual(speakerNames([
    { name: "Alice", roleName: "Presenter" },
    { name: "Bob", role: "LECTURER" },
    { name: "Carol", role: "panelist", roleName: "Speaker" },
    { name: "Conflicting", role: "Speaker", roleName: "Editor" },
    { name: "Mixed", role: "Editor + Speaker" },
    { name: "Hidden", type: "Organization", role: "Speaker" },
    { did: "did:zu:private", role: "Speaker" },
    { name: "Other" },
  ]), ["Alice", "Bob", "Carol"]);
});

test("X draft readback expects subtitle, lead and source in order with no inline copy of the cover", async () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  const draftUrl = "https://x.com/compose/articles/edit/9876";
  const target = { id: "x", channel: "x-article", expectedHandle: "alice" } as const;
  const checks: XArticleCheck[] = [];
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      scripting: {
        executeScript: async ({ args }: { args: [XArticleCheck] }) => {
          checks.push(args[0]);
          return [{ result: { ok: true, draftUrl, activeHandle: "alice", article: {} } }];
        },
      },
    },
  });
  try {
    await verifySavedXArticle(1, draftUrl, {
      jobId: "job", origin: "extension", cityHost: "example.com", authorDid: "did:zu:alice",
      entityId: "city", draftId: "drawing", workKind: "recap", contentCid: "abc", targets: [target],
      work: { ...work, figures: [{ asset: cover, blockIndex: 0 }] }, creator,
    }, target, undefined);
    assert.equal(checks[0]?.title, title);
    assert.equal(checks[0]?.cover, true);
    assert.deepEqual(checks[0]?.figures, []);
    assert.equal(checks[0]?.html,
      "<p><em>" + subtitle + "</em></p><p>" + lead + "</p><p><em>Based on remarks by Alice.</em></p>" + work.cleanHtml,
    );
  } finally {
    if (saved) Object.defineProperty(globalThis, "chrome", saved);
    else Reflect.deleteProperty(globalThis, "chrome");
  }
});
