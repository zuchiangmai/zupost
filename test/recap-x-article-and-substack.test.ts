import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { generateHTML, generateJSON } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Window } from "happy-dom";
import { createElement } from "react";
import ts from "typescript";

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith(".tsx")) {
      return nextLoad(url, context);
    }
    const source = readFileSync(fileURLToPath(url), "utf8");
    const out = ts.transpileModule(source, {
      fileName: fileURLToPath(url),
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ESNext,
      },
    });
    return {
      format: "module",
      shortCircuit: true,
      source: out.outputText,
    };
  },
});
import { getComposerAdapter } from "../src/adapters/registry.ts";
import { injectSubstackArticleMainWorld } from "../src/adapters/overseas-injectors.ts";
import type {
  AssetRef,
  CityDraftSummary,
  CitySchedulableAccount,
  PublishJob,
} from "../src/contracts/composer.ts";
import type { ExtensionRequest, ExtensionResponse } from "../src/contracts/messages.ts";
import { extractInlineFiguresFromHtml } from "../src/core/article-figures.ts";
import {
  type ConnectedChannelAccount,
  saveConnectedAccounts,
  loadConnectedAccounts,
} from "../src/core/channel-accounts.ts";
import { cityArticleContent, renderMarkedInlineHtml } from "../src/core/city-article.ts";
import { parseDraft } from "../src/core/city-bridge-parser.ts";
import { convertDeckToManuscript } from "../src/core/deck-article.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";
import { buildSidePanelQuickJob } from "../src/core/draft-inspector.ts";
import { hydrateVenueDraftPair, resolveDeliveryForChannel, resolveVenueDraftPair } from "../src/core/format-engine.ts";
import { validDirectArticles } from "../src/core/x-draft-history.ts";
import { buildXDraft } from "../src/core/official-x.ts";
import { buildRichClipboardParts } from "../src/core/rich-clipboard.ts";
import { previewDelivery, runChannelPreflight } from "../src/core/preflight.ts";
import { buildServerScheduleRequests, matchSchedulableTargets } from "../src/core/server-schedule.ts";
import { ArticleImageNode } from "../src/ui/article-image.ts";

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function makePngAsset(cid: string, name: string): AssetRef {
  return {
    cid,
    name,
    mime: "image/png",
    size: 68,
    origin: "archive",
    source: { kind: "url", url: `data:image/png;base64,${TINY_PNG_BASE64}` },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil<T>(probe: () => T | null | undefined, timeoutMs = 4000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = probe();
    if (val !== null && val !== undefined) return val;
    await sleep(20);
  }
  throw new Error("Timed out waiting for UI condition.");
}

test("Recap workKind threads onto ArticleWork, coerces X accounts to x-article, excludes X from server scheduling, and blocks x and x-long in preflight", async () => {
  const recapDraft = parseDraft({
    id: "recap-metabolic-01",
    workKind: "recap",
    format: "article",
    entityId: "city:zuchiangmai",
    owner: "city",
    title: "Metabolic Drift & ApoB Cohort Recap",
    lead: "Ninety-day continuous glucose slope and quarterly ApoB synthesis.",
    articleBlocks: [
      { kind: "heading", level: 2, text: "Key Cohort Findings" },
      { kind: "paragraph", text: "Post-meal recovery slope separates responders early." },
    ],
    updatedAt: 1000,
  });
  assert.ok(recapDraft);
  const pair = resolveVenueDraftPair([recapDraft], recapDraft.id);
  assert.ok(pair);
  const hydrated = hydrateVenueDraftPair(pair);
  assert.equal(hydrated.workKind, "recap");
  assert.equal(hydrated.articleWork.workKind, "recap");

  const session = buildDemoCityBundle().session;
  const xThreadAccount: ConnectedChannelAccount = {
    id: "x::zuchiangmai",
    entityId: "city:zuchiangmai",
    familyId: "x",
    defaultChannel: "x",
    handle: "ZuChiangMai",
    displayName: "ZuChiangMai",
    kind: "multi",
    addedAt: 1,
  };
  const xLongAccount: ConnectedChannelAccount = {
    id: "x::4seas",
    entityId: "city:zuchiangmai",
    familyId: "x",
    defaultChannel: "x-long",
    handle: "4seasDeSoc",
    displayName: "4Seas",
    kind: "delegated",
    addedAt: 2,
  };
  const bskyAccount: ConnectedChannelAccount = {
    id: "bsky::zuchiangmai",
    entityId: "city:zuchiangmai",
    familyId: "bsky",
    defaultChannel: "bsky",
    handle: "zuchiangmai.bsky.social",
    displayName: "ZuChiangMai Bluesky",
    kind: "primary",
    addedAt: 3,
  };

  const quickJob = await buildSidePanelQuickJob({
    drafts: [recapDraft],
    draftId: recapDraft.id,
    session,
    accounts: [xThreadAccount, xLongAccount],
  });
  assert.ok(quickJob);
  assert.deepEqual(quickJob.targets.map((t) => t.xDelegated), [undefined, true]);
  assert.deepEqual(
    quickJob.targets.map((t) => t.channel),
    ["x-article", "x-article"],
  );

  const schedulable: readonly CitySchedulableAccount[] = [
    {
      id: "city-x-1",
      platform: "x",
      owner: "city",
      handle: "ZuChiangMai",
      name: "ZuChiangMai",
      entityIds: ["city:zuchiangmai"],
    },
    {
      id: "city-bsky-1",
      platform: "bsky",
      owner: "city",
      handle: "zuchiangmai.bsky.social",
      name: "ZuChiangMai Bluesky",
      entityIds: ["city:zuchiangmai"],
    },
  ];
  const matchedForRecap = matchSchedulableTargets(
    [xThreadAccount, xLongAccount, bskyAccount],
    schedulable,
    "city:zuchiangmai",
    "recap",
  );
  assert.deepEqual(
    matchedForRecap.map((m) => m.target.platform),
    ["bsky"],
  );

  const matchedUnfiltered = matchSchedulableTargets(
    [xThreadAccount, bskyAccount],
    schedulable,
    "city:zuchiangmai",
  );
  const scheduleReqs = await buildServerScheduleRequests({
    session,
    runAt: Date.now() + 60_000,
    workKind: "recap",
    work: hydrated.articleWork,
    overrides: {},
    matched: matchedUnfiltered,
  });
  assert.equal(scheduleReqs.length, 1);
  assert.deepEqual(
    scheduleReqs[0]?.targets.map((t) => t.platform),
    ["bsky"],
  );

  const xAdapter = getComposerAdapter("x");
  const xLongAdapter = getComposerAdapter("x-long");
  const xArticleAdapter = getComposerAdapter("x-article");
  const substackAdapter = getComposerAdapter("substack");
  assert.ok(xAdapter && xLongAdapter && xArticleAdapter && substackAdapter);

  const xPreview = previewDelivery(hydrated.articleWork, xAdapter);
  assert.equal(xPreview.issues[0]?.code, "unsupported-format");
  assert.match(xPreview.issues[0]?.message ?? "", /X Articles only/i);

  const xLongPreview = previewDelivery(hydrated.articleWork, xLongAdapter);
  assert.equal(xLongPreview.issues[0]?.code, "unsupported-format");
  assert.match(xLongPreview.issues[0]?.message ?? "", /X Articles only/i);

  const badJob: PublishJob = {
    jobId: "job-recap-bad-x",
    origin: "extension",
    cityHost: "zuchiangmai.com",
    authorDid: "did:zu:alice",
    entityId: "city:zuchiangmai",
    draftId: recapDraft.id,
    workKind: "recap",
    contentCid: "cid-recap",
    targets: [
      { id: "acc-x", channel: "x", expectedHandle: "ZuChiangMai" },
      { id: "acc-x-long", channel: "x-long", expectedHandle: "ZuChiangMai" },
      { id: "acc-x-article", channel: "x-article", expectedHandle: "ZuChiangMai" },
    ],
    work: hydrated.articleWork,
  };
  assert.ok(
    runChannelPreflight({ job: badJob, adapter: xAdapter }).some(
      (i) => i.code === "unsupported-format" && /X Articles only/i.test(i.message),
    ),
  );
  assert.ok(
    runChannelPreflight({ job: badJob, adapter: xLongAdapter }).some(
      (i) => i.code === "unsupported-format" && /X Articles only/i.test(i.message),
    ),
  );
  assert.deepEqual(runChannelPreflight({ job: badJob, adapter: xArticleAdapter }), []);
  assert.deepEqual(runChannelPreflight({ job: badJob, adapter: substackAdapter }), []);
});

test("bad emphasis ranges cannot split characters or turn unknown marks into bold in the reader", () => {
  const draft = parseDraft({
    id: "recap-unicode",
    format: "article",
    workKind: "recap",
    title: "Measurements",
    articleBlocks: [{
      kind: "paragraph",
      text: "💧日降雨量",
      marks: [[0, 1], [1, 2, "bold"], [2, 100], { start: 2, end: 3, type: "unknown" }, [3, 6]],
    }],
    updatedAt: 1,
  });
  assert.ok(draft);
  const html = cityArticleContent(draft).bodyHtml;
  assert.equal(html, "<p>💧日<strong>降雨量</strong></p>");
});

test("Recap preserves bold and italic across editing, article destinations and plain copy", async () => {
  const win = new Window({ settings: { disableJavaScriptEvaluation: true, disableIframePageLoading: true } });
  const globals = { window: win, document: win.document, DOMParser: win.DOMParser, Node: win.Node };
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  for (const [k, v] of Object.entries(globals)) {
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  }
  try {
    const disclaimerA = "Edited from live session transcript; speakers have not reviewed every word.";
    const disclaimerB = "Figures reflect preliminary community cohort measurements.";
    assert.equal(
      renderMarkedInlineHtml(disclaimerA, [[0, disclaimerA.length, "italic"]]),
      `<em>${disclaimerA}</em>`,
    );
    assert.equal(
      renderMarkedInlineHtml(disclaimerB, [{ start: 0, end: disclaimerB.length, type: "italic" }]),
      `<em>${disclaimerB}</em>`,
    );

    const body = "💧每小时 < 5 mm，不能推断日降雨量。";
    const marked = "<p>💧每小时 <strong>&lt; 5 mm</strong>，<strong>不能推断</strong>日降雨量。</p>";
    const cover = makePngAsset("cid-hero", "hero.png");
    const roomPhoto = makePngAsset("cid-room", "room.png");
    const slideFig = makePngAsset("cid-slide-3", "slide-3.png");
    const draft = parseDraft({
      id: "recap-clean-01",
      workKind: "recap",
      format: "article",
      title: "Clean Recap Without Timestamp Noise",
      lead: "Full subtitle preserved for Substack and X Article.",
      assets: [cover, roomPhoto, slideFig],
      articleBlocks: [
        { kind: "image", cover: true, assetCids: ["cid-hero"], timeLabel: "00:12" },
        { kind: "heading", level: 2, text: "First Section" },
        { kind: "paragraph", text: body, marks: [[6, 12, "bold"], [13, 17]] },
        { kind: "paragraph", text: "Body paragraph with speaker metadata attached.", cite: "Dr. Lin", timeLabel: "24:43" },
        { kind: "quote", text: "Measure post-meal slope, not just fasting glucose.", cite: "Dr. Lin", timeLabel: "24:43" },
        { kind: "quote", text: "Anonymous audience question.", timeLabel: "28:19" },
        { kind: "image", assetCids: ["cid-room"], timeLabel: "39:04", cite: "Photographer" },
        { kind: "image", assetCids: ["cid-slide-3"], caption: "Figure 3: Slope comparison", timeLabel: "41:10", cite: "Dr. Lin" },
        { kind: "paragraph", text: disclaimerA, marks: [[0, disclaimerA.length, "italic"]] },
        { kind: "paragraph", text: disclaimerB, marks: [{ start: 0, end: disclaimerB.length, type: "italic" }] },
      ],
      updatedAt: 2000,
    });
    assert.ok(draft);

    const content = cityArticleContent(draft);
    assert.equal(content.cover?.cid, "cid-hero");
    assert.doesNotMatch(content.bodyHtml, /24:43|28:19|39:04|41:10|00:12/);
    assert.match(content.bodyHtml, /<p>Body paragraph with speaker metadata attached\.<\/p>/);
    assert.match(
      content.bodyHtml,
      /<blockquote><p>Measure post-meal slope, not just fasting glucose\. — Dr\. Lin<\/p><\/blockquote>/,
    );
    assert.match(content.bodyHtml, /<blockquote><p>Anonymous audience question\.<\/p><\/blockquote>/);
    assert.doesNotMatch(content.bodyHtml, /data-cid="cid-room"[^>]*data-caption=/);
    assert.match(content.bodyHtml, /data-cid="cid-slide-3"[^>]*data-caption="Figure 3: Slope comparison"/);
    assert.match(content.bodyHtml, new RegExp(`<p><em>${disclaimerA}<\\/em><\\/p>`));
    assert.match(content.bodyHtml, new RegExp(`<p><em>${disclaimerB}<\\/em><\\/p>`));

    const extensions = [StarterKit, ArticleImageNode];
    const tiptapHtml = generateHTML(generateJSON(content.bodyHtml, extensions), extensions);
    assert.doesNotMatch(tiptapHtml, /24:43|28:19|39:04|41:10/);
    assert.match(tiptapHtml, new RegExp(`<p><em>${disclaimerA}<\\/em><\\/p>`));
    assert.match(tiptapHtml, new RegExp(`<p><em>${disclaimerB}<\\/em><\\/p>`));

    const extracted = extractInlineFiguresFromHtml({
      rawHtml: tiptapHtml,
      fallbackHtml: "",
      attachedMedia: content.assets,
      ...(content.cover ? { coverAsset: content.cover } : {}),
    });
    assert.equal(extracted.figures.length, 2);
    assert.equal(extracted.figures[0]?.asset.cid, "cid-room");
    assert.equal(extracted.figures[0]?.caption, undefined);
    assert.equal(extracted.figures[1]?.asset.cid, "cid-slide-3");
    assert.equal(extracted.figures[1]?.caption, "Figure 3: Slope comparison");
    assert.match(extracted.cleanHtml, new RegExp(`<p><em>${disclaimerA}<\\/em><\\/p>`));
    assert.match(extracted.cleanHtml, new RegExp(`<p><em>${disclaimerB}<\\/em><\\/p>`));

    const articleWork = {
      kind: "article" as const,
      workKind: "recap" as const,
      title: draft.title,
      lead: draft.lead,
      ...(content.cover ? { cover: content.cover } : {}),
      cleanHtml: extracted.cleanHtml,
      plainText: draft.plainText,
      links: [],
      figures: extracted.figures,
    };
    const clip = buildRichClipboardParts(articleWork);
    assert.ok(clip.html.includes(marked), clip.html);
    assert.ok(clip.plain.includes(body));
    assert.doesNotMatch(clip.plain, /<strong>|\*\*/);
    for (const channel of ["substack", "medium", "linkedin-article", "x-article"]) {
      const delivery = resolveDeliveryForChannel(channel, articleWork, {});
      assert.equal(delivery.kind, "article");
      assert.ok(delivery.anchoredHtml.includes(marked), channel);
      assert.ok(delivery.plainText.includes(body), channel);
    }
    const substackDelivery = resolveDeliveryForChannel("substack", articleWork, {});
    assert.equal(substackDelivery.kind, "article");
    if (substackDelivery.kind === "article") {
      assert.match(substackDelivery.anchoredHtml, new RegExp(`<p><em>${disclaimerA}<\\/em><\\/p>`));
      assert.match(substackDelivery.anchoredHtml, new RegExp(`<p><em>${disclaimerB}<\\/em><\\/p>`));
    }

    const xDraft = await buildXDraft(articleWork);
    const paragraph = xDraft.blocks.find((b) => b.kind === "paragraph" && b.text === body);
    assert.ok(paragraph?.kind === "paragraph");
    assert.equal(paragraph.html, marked);
    const tailBlocks = xDraft.blocks.slice(-2);
    assert.equal(tailBlocks[0]?.kind, "paragraph");
    assert.match(tailBlocks[0]?.html ?? "", new RegExp(`<em>${disclaimerA}<\\/em>`));
    assert.equal(tailBlocks[1]?.kind, "paragraph");
    assert.match(tailBlocks[1]?.html ?? "", new RegExp(`<em>${disclaimerB}<\\/em>`));
  } finally {
    for (const key of Object.keys(globals)) {
      const desc = saved[key];
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
    await win.happyDOM.close();
  }
});

test("Substack adapter places hero cover at block 0 with zero caption without input#cover-file and polls up to 3000ms for async ProseMirror image mount without duplicate drop", async () => {
  const win = new Window({ url: "https://zuchiangmai.substack.com/publish/post/101" });
  const domGlobals = {
    window: win,
    document: win.document,
    location: win.location,
    HTMLElement: win.HTMLElement,
    HTMLInputElement: win.HTMLInputElement,
    HTMLTextAreaElement: win.HTMLTextAreaElement,
    Element: win.Element,
    Node: win.Node,
    NodeFilter: win.NodeFilter,
    Text: win.Text,
    DataTransfer: win.DataTransfer,
    ClipboardEvent: win.ClipboardEvent,
    DragEvent: win.DragEvent,
    Event: win.Event,
    MutationObserver: win.MutationObserver,
  };
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  for (const [k, v] of Object.entries(domGlobals)) {
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  }

  let dropEvents = 0;
  win.document.body.innerHTML = [
    '<textarea id="post-title" placeholder="Title"></textarea>',
    '<textarea id="post-subtitle" placeholder="Add a subtitle..."></textarea>',
    '<div class="ProseMirror" contenteditable="true" role="textbox"></div>',
  ].join("");

  const pm = win.document.querySelector(".ProseMirror");
  assert.ok(pm instanceof win.HTMLElement);

  pm.addEventListener("drop", () => {
    dropEvents += 1;
  });

  pm.addEventListener("paste", (event) => {
    if (!(event instanceof win.ClipboardEvent) || !event.clipboardData) return;
    if (event.clipboardData.files.length > 0) {
      event.preventDefault();
      const file = event.clipboardData.files[0];
      if (!file) return;
      const sel = win.getSelection();
      const anchorNode = sel && sel.rangeCount > 0 ? sel.anchorNode : null;
      const anchorEl =
        anchorNode?.nodeType === win.Node.TEXT_NODE
          ? anchorNode.parentElement
          : anchorNode instanceof win.Element
            ? anchorNode
            : null;
      const topBlock = anchorEl?.closest(".ProseMirror > *") ?? null;
      setTimeout(() => {
        const fig = win.document.createElement("figure");
        const img = win.document.createElement("img");
        img.alt = file.name;
        img.setAttribute("data-uploaded-name", file.name);
        fig.appendChild(img);
        if (topBlock && topBlock.parentNode === pm) {
          pm.insertBefore(fig, topBlock);
        } else {
          pm.appendChild(fig);
        }
      }, 380);
      return;
    }
    const html = event.clipboardData.getData("text/html");
    if (html) {
      event.preventDefault();
      pm.innerHTML = html;
    }
  });

  const chromeMock = {
    scripting: {
      executeScript: async (opts: { readonly func: (arg: unknown) => Promise<unknown>; readonly args: readonly unknown[] }) => [
        { result: await opts.func(opts.args[0]) },
      ],
    },
  };
  Object.defineProperty(globalThis, "chrome", { value: chromeMock, configurable: true, writable: true });

  try {
    const substack = getComposerAdapter("substack");
    assert.ok(substack);
    const cover = makePngAsset("cid-cover", "hero-cover.png");
    const fig1 = makePngAsset("cid-fig-1", "slide-diagram.png");
    const job: PublishJob = {
      jobId: "job-substack-hero",
      origin: "extension",
      cityHost: "zuchiangmai.com",
      authorDid: "did:zu:alice",
      entityId: "city:zuchiangmai",
      draftId: "recap-substack-01",
      workKind: "recap",
      contentCid: "cid-01",
      targets: [{ id: "acc-sub", channel: "substack", destinationSubtarget: "zuchiangmai" }],
      work: {
        kind: "article",
        workKind: "recap",
        title: "Substack Recap With Hero Cover",
        lead: "Complete subtitle placed into Substack post-subtitle field.",
        cover,
        cleanHtml: "<h2>Opening Chapter</h2><p>First body paragraph.</p><p><em>Closing editorial disclaimer.</em></p>",
        plainText: "Opening Chapter\n\nFirst body paragraph.\n\nClosing editorial disclaimer.",
        links: [],
        figures: [{ blockIndex: 1, asset: fig1, caption: "Slide 2 architecture" }],
      },
    };

    const filled = await substack.fillDraft({
      tabId: 1,
      job,
      target: job.targets[0]!,
      override: undefined,
      async resolveAsset(ref) {
        return new File([new Uint8Array([137, 80, 78, 71])], ref.name, { type: "image/png" });
      },
      reportProgress() {},
    });

    assert.equal(filled.draftUrl, "https://zuchiangmai.substack.com/publish/post/101");
    assert.equal(dropEvents, 0, "Polling wait prevented fallback drop event while async paste mounted");

    const titleEl = win.document.querySelector("#post-title");
    const subtitleEl = win.document.querySelector("#post-subtitle");
    assert.ok(titleEl instanceof win.HTMLTextAreaElement);
    assert.ok(subtitleEl instanceof win.HTMLTextAreaElement);
    assert.equal(titleEl.value, "Substack Recap With Hero Cover");
    assert.equal(subtitleEl.value, "Complete subtitle placed into Substack post-subtitle field.");

    const children = Array.from(pm.children);
    assert.equal(children[0]?.tagName.toLowerCase(), "figure", "Leading block 0 is the hero cover figure");
    assert.equal(children[0]?.querySelector("img")?.getAttribute("data-uploaded-name"), "hero-cover.png");
    assert.equal(children[1]?.tagName.toLowerCase(), "h2", "No caption paragraph inserted after hero cover");
    assert.equal(children[2]?.tagName.toLowerCase(), "p");
    assert.equal(children[3]?.tagName.toLowerCase(), "figure");
    assert.equal(children[3]?.querySelector("img")?.getAttribute("data-uploaded-name"), "slide-diagram.png");
    assert.equal(children[4]?.innerHTML, "<em>Slide 2 architecture</em>");
    assert.equal(children[5]?.innerHTML, "<em>Closing editorial disclaimer.</em>");

    pm.innerHTML = "";
    const dedupRes = await injectSubstackArticleMainWorld({
      title: "Already Leading Cover",
      htmlContent: "<p>Body</p>",
      anchoredHtml: "<p>ZUPOSTIMG000</p><p>Body</p>",
      plainText: "Body",
      cover: { name: "hero-cover.png", mime: "image/png", base64: TINY_PNG_BASE64 },
      inlineFigures: [
        {
          blockIndex: -1,
          anchorToken: "ZUPOSTIMG000",
          file: { name: "hero-cover.png", mime: "image/png", base64: TINY_PNG_BASE64 },
        },
      ],
      reverseFigures: [],
    });
    assert.equal(dedupRes.ok, true);
    assert.equal(pm.querySelectorAll("img").length, 1, "Identical leading cover is not duplicated");
  } finally {
    for (const key of [...Object.keys(domGlobals), "chrome"]) {
      const desc = saved[key];
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
    await win.happyDOM.close();
  }
});

test("parseDraft preserves docAsset, convertDeckToManuscript renders slides at 1920px, and StudioApp preserves Substack canonical relay with activeSource.lang while restricting Recap X formats to X Article", async () => {
  const parsed = parseDraft({
    id: "recap-with-doc",
    workKind: "recap",
    lang: "en",
    format: "article",
    entityId: "city:zuchiangmai",
    owner: "city",
    title: "Crisp Slide Recap",
    lead: "High-res scientific figures.",
    docAsset: {
      cid: "bafybeipdfslides",
      name: "slides.pdf",
      mime: "application/pdf",
      size: 1024,
      origin: "archive",
      source: { kind: "url", url: "/.well-known/pol-social/media/bafybeipdfslides.pdf" },
    },
    articleBlocks: [
      { kind: "heading", level: 2, text: "Diagram Section" },
      { kind: "image", slide: 2, caption: "Pathway diagram" },
      { kind: "paragraph", text: "Detailed analysis." },
    ],
    updatedAt: 3000,
  });
  assert.ok(parsed);
  assert.equal(parsed.docAsset?.cid, "bafybeipdfslides");
  assert.equal(parsed.docAsset?.mime, "application/pdf");

  const requestedWidths: number[] = [];
  const converted = await convertDeckToManuscript({
    item: {
      id: parsed.id,
      ref: parsed.id,
      pool: "archive",
      kind: "text",
      workKind: "recap",
      title: parsed.title,
    },
    matchedDraft: parsed,
    openedDeck: {
      count: 3,
      ratio: 9 / 16,
      slideTexts: new Map(),
      async drawToCanvas() {},
      async renderSlideJpeg(page, width) {
        requestedWidths.push(width ?? 0);
        return { bytes: new Uint8Array([0xff, 0xd8, page, 0xd9]), width: width ?? 1920, height: 1080 };
      },
      close() {},
    },
  });
  assert.deepEqual(requestedWidths, [1920]);
  assert.equal(converted.attachedMedia[0]?.asset.width, 1920);

  const ui = new Window({ url: "chrome-extension://zupost/studio.html?draft=article-bilingual-en" });
  const keys = [
    "window", "document", "navigator", "location", "localStorage", "HTMLElement", "HTMLInputElement",
    "HTMLTextAreaElement", "HTMLButtonElement", "HTMLAnchorElement", "Element", "Node", "Text", "DOMParser",
    "MutationObserver", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "ClipboardEvent", "DataTransfer",
  ] as const;
  const city = buildDemoCityBundle();
  const session = { ...city.session, activeEntityId: "city:zuchiangmai", activeEntityKind: "city" as const };
  const bilingualArticle: CityDraftSummary = {
    id: "article-bilingual-en",
    workKind: "article",
    lang: "en",
    format: "article",
    entityId: "city:zuchiangmai",
    owner: "city",
    title: "Bilingual Essay With Canonical Relay",
    lead: "English edition subtitle",
    plainText: "Paragraph one of bilingual essay.",
    articleBlocks: [{ kind: "paragraph", text: "Paragraph one of bilingual essay." }],
    mediaCount: 0,
    updatedAt: 4000,
  };
  const bilingualRecap: CityDraftSummary = {
    id: "recap-bilingual-en",
    workKind: "recap",
    lang: "en",
    format: "article",
    entityId: "city:zuchiangmai",
    owner: "city",
    title: "Bilingual Recap X Article Only",
    lead: "Recap subtitle",
    plainText: "Recap paragraph.",
    articleBlocks: [{ kind: "paragraph", text: "Recap paragraph.", marks: [[0, 5, "bold"]] }],
    mediaCount: 0,
    updatedAt: 5000,
  };

  const { entityId: sourceEntity, ...scopeByOwner } = bilingualRecap;
  const separateVersions: CityDraftSummary = {
    ...scopeByOwner,
    id: "recap-split",
    title: "Round Table",
    subtitle: "One spare seat",
    lead: "An open invitation.",
    articleLangs: ["en", "zh-Hans"],
    deckManuscripts: {
      en: {
        title: "Round Table",
        subtitle: "One spare seat",
        lead: "An open invitation.",
        blocks: [
          { kind: "paragraph", text: "The room grew quiet." },
          { kind: "image", assetCids: ["scene"] },
          { kind: "paragraph", text: "Then someone spoke." },
        ],
        assets: [makePngAsset("scene", "scene.png")],
      },
      "zh-Hans": {
        title: "圆桌",
        subtitle: "一把空椅",
        lead: "开放的邀请。",
        blocks: [
          { kind: "paragraph", text: "房间安静下来。", marks: [[2, 6]] },
          { kind: "paragraph", text: "然后有人开口了。" },
          { kind: "image", assetCids: ["slide"], caption: "课件" },
        ],
        assets: [makePngAsset("slide", "slide.png")],
      },
    },
    targetEditions: [
      { owner: "city", platform: "x", account: "city-x-1", handle: "ZuChiangMai", lang: "en", draftId: "recap-split", updatedAt: 5000 },
      { owner: "city", platform: "substack", account: "substack::zuchiangmai", handle: "zuchiangmai", lang: "zh-Hans", draftId: "recap-split", updatedAt: 5000 },
      { owner: "city", platform: "x", account: "city-x-2", handle: "reading", lang: "en", draftId: "recap-split", updatedAt: 4999 },
    ],
  };
  const startedJobs: PublishJob[] = [];
  let queue: ExtensionResponse = { ok: true, runs: [] };
  const runtime = {
    id: "zupost",
    onMessage: { addListener() {}, removeListener() {} },
    sendMessage(message: ExtensionRequest, cb?: (response: ExtensionResponse) => void) {
      let response: ExtensionResponse = message.type === "GET_DELIVERIES" ? queue : { ok: true, runs: [] };
      if (message.type === "GET_CACHED_CITY") {
        response = {
          ...city,
          ok: true,
          connected: true,
          session,
          drafts: [bilingualArticle, bilingualRecap, separateVersions],
          materials: [],
          schedulableAccounts: [
            {
              id: "city-x-1",
              platform: "x",
              owner: "city",
              handle: "ZuChiangMai",
              name: "ZuChiangMai",
              entityIds: ["city:zuchiangmai"],
            },
            {
              id: "city-x-2",
              platform: "x",
              owner: "city",
              handle: "reading",
              name: "Reading X",
              entityIds: ["city:zuchiangmai"],
            },
          ],
        };
      } else if (message.type === "PROBE_SESSIONS") {
        response = {
          ok: true,
          sessions: [
            { channel: "substack", signedIn: true, activeHandle: "zuchiangmai", permissionGranted: true },
            { channel: "x", signedIn: true, activeHandle: "ZuChiangMai", permissionGranted: true },
            { channel: "x-article", signedIn: true, activeHandle: "ZuChiangMai", permissionGranted: true },
          ],
        };
      } else if (message.type === "START_DELIVERY") {
        startedJobs.push(message.job);
        response = { ok: true, runs: message.job.draftId === separateVersions.id ? [{
          job: message.job,
          startedAt: Date.now(),
          receiptCount: 0,
          states: Object.fromEntries(message.job.targets.map((target) =>
            [target.id, { state: "stopped" as const, code: "account-mismatch" as const, detail: "Switch accounts" }])),
        }] : [] };
        queue = response;
      }
      return cb ? cb(response) : Promise.resolve(response);
    },
  };

  const globals = {
    ...Object.fromEntries(keys.map((key) => [key, ui[key]])),
    chrome: { runtime },
    getComputedStyle: ui.getComputedStyle.bind(ui),
    requestAnimationFrame: ui.requestAnimationFrame.bind(ui),
    cancelAnimationFrame: ui.cancelAnimationFrame.bind(ui),
  };
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }

  try {
    saveConnectedAccounts([
      {
        id: "substack::zuchiangmai",
        entityId: "city:zuchiangmai",
        familyId: "substack",
        defaultChannel: "substack",
        handle: "zuchiangmai",
        displayName: "ZuChiangMai Substack",
        kind: "publication",
        subtarget: "zuchiangmai",
        addedAt: 1,
      },
      {
        id: "x::zuchiangmai",
        entityId: "city:zuchiangmai",
        familyId: "x",
        defaultChannel: "x",
        handle: "ZuChiangMai",
        displayName: "ZuChiangMai X",
        kind: "multi",
        addedAt: 2,
      },
    ]);

    const { StudioApp } = await import("../src/ui/StudioApp.tsx");
    const { createRoot } = await import("react-dom/client");
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    try {
      root.render(createElement(StudioApp));
      await waitUntil(() => (host.querySelector(".ProseMirror")?.textContent?.includes("Paragraph one") ? true : null));
      host.querySelector<HTMLButtonElement>(".zp-bar .zp-cta")?.click();
      await waitUntil(() => (host.querySelectorAll(".zp-ch-row").length === 2 ? true : null));

      for (const box of host.querySelectorAll<HTMLButtonElement>('.zp-ch-check-hit[aria-pressed="false"]')) {
        box.click();
      }
      const fillBtn = await waitUntil(() =>
        host.querySelector<HTMLButtonElement>(".zp-dist-cta-box .zp-cta:not(:disabled)"),
      );
      fillBtn.click();
      await waitUntil(() => (startedJobs.length === 1 ? true : null));
      assert.equal(startedJobs[0]?.canonicalSourceChannel, "substack");
      assert.equal(startedJobs[0]?.overrides?.["x::zuchiangmai"]?.appendCanonicalFrom, "substack");
    } finally {
      root.unmount();
    }

    ui.happyDOM.setURL("chrome-extension://zupost/studio.html?draft=recap-bilingual-en");
    const recapHost = document.body.appendChild(document.createElement("div"));
    const recapRoot = createRoot(recapHost);
    try {
      recapRoot.render(createElement(StudioApp));
      await waitUntil(() => (recapHost.querySelector(".ProseMirror")?.textContent?.includes("Recap paragraph") ? true : null));
      assert.equal(recapHost.querySelector(".ProseMirror p strong")?.textContent, "Recap");
      recapHost.querySelector<HTMLButtonElement>(".zp-bar .zp-cta")?.click();
      const rows = await waitUntil(() => {
        const list = Array.from(recapHost.querySelectorAll<HTMLElement>(".zp-ch-row"));
        return list.length === 2 ? list : null;
      });
      const xRow = rows.find((r) => r.textContent?.includes("ZuChiangMai X"));
      assert.ok(xRow);
      assert.match(xRow.textContent ?? "", /X Article/);
      assert.doesNotMatch(xRow.textContent ?? "", /Thread|Long Post/);
      xRow.click();
      await sleep(30);
      const segBtns = Array.from(recapHost.querySelectorAll(".zp-fmt-row .zp-seg-btn"), (b) => b.textContent ?? "");
      assert.deepEqual(segBtns, [], "Recap never offers Thread or Long Post format buttons on X");
      assert.equal(
        Array.from(recapHost.querySelectorAll("button")).some((b) => /schedule/i.test(b.textContent ?? "")),
        false,
        "Recap excludes X from server-side tweet scheduling",
      );

      for (const box of recapHost.querySelectorAll<HTMLButtonElement>('.zp-ch-check-hit[aria-pressed="false"]')) {
        box.click();
      }
      const recapFillBtn = await waitUntil(() =>
        recapHost.querySelector<HTMLButtonElement>(".zp-dist-cta-box .zp-cta:not(:disabled)"),
      );
      recapFillBtn.click();
      await waitUntil(() => (startedJobs.length === 2 ? true : null));
      const xTarget = startedJobs[1]?.targets.find((t) => t.id === "x::zuchiangmai");
      assert.equal(xTarget?.channel, "x-article");
      assert.equal(startedJobs[1]?.work.kind, "article");
      if (startedJobs[1]?.work.kind === "article") {
        assert.equal(startedJobs[1].work.workKind, "recap");
      }
      assert.equal(startedJobs[1]?.canonicalSourceChannel, "substack");
    } finally {
      recapRoot.unmount();
    }

    saveConnectedAccounts([...loadConnectedAccounts(), {
      id: "x::reading", entityId: "city:zuchiangmai", familyId: "x", defaultChannel: "x-article",
      handle: "reading", displayName: "Reading X", kind: "multi", addedAt: 3,
    }]);
    ui.happyDOM.setURL("chrome-extension://zupost/studio.html?draft=recap-split");
    const splitHost = document.body.appendChild(document.createElement("div"));
    const splitRoot = createRoot(splitHost);
    try {
      splitRoot.render(createElement(StudioApp));
      await waitUntil(() => splitHost.querySelector(".ProseMirror")?.textContent?.includes("The room grew quiet.") || null);
      splitHost.querySelector<HTMLButtonElement>(".zp-bar .zp-cta")?.click();
      const rows = await waitUntil(() => {
        const list = [...splitHost.querySelectorAll<HTMLElement>(".zp-ch-row")];
        return list.length === 3 ? list : null;
      });
      const row = (name: string) => rows.find((item) => item.querySelector(".zp-ch-name")?.textContent?.includes(name))!;
      const primary = row("ZuChiangMai X");
      const second = row("Reading X");
      const newsletter = row("Substack");
      const picked = (item: HTMLElement) => item.querySelector(".zp-edition-picker summary")?.textContent;
      const choose = (item: HTMLElement, lang: string) => {
        item.querySelector<HTMLElement>("summary")?.click();
        const button = item.querySelector<HTMLButtonElement>('button span[lang="' + lang + '"]')?.closest("button");
        assert.ok(button);
        button.click();
      };
      const title = () => splitHost.querySelector(".zp-ap-h1")?.textContent;
      const subtitle = () => splitHost.querySelector(".zp-ap-subtitle")?.textContent;
      const body = () => splitHost.querySelector(".zp-ap-body")?.textContent ?? "";
      const image = () => splitHost.querySelector(".zp-ap-body img")?.getAttribute("data-cid");
      const submit = () => splitHost.querySelector<HTMLButtonElement>(".zp-dist-cta-box .zp-cta");
      assert.equal(picked(primary), "English");
      assert.equal(picked(newsletter), "中文");
      assert.equal(picked(second), "Choose a version");
      assert.equal(splitHost.querySelectorAll('.zp-ch-check-hit[aria-pressed="true"]').length, 3);
      second.click();
      await waitUntil(() => submit()?.disabled && !splitHost.querySelector(".zp-edition-preview") || null);
      assert.equal(splitHost.querySelector(".zp-dist-cta-box input[type=datetime-local]"), null);
      assert.equal(splitHost.querySelector(".zp-edition-preview"), null);
      choose(second, "zh-Hans");
      await waitUntil(() => title() === "圆桌" || null);
      assert.equal(subtitle(), "一把空椅");
      assert.match(body(), /房间安静下来/);
      assert.equal(splitHost.querySelector(".zp-ap-body p strong")?.textContent, "安静下来");
      assert.doesNotMatch(body(), /The room grew quiet/);
      assert.equal(image(), "slide");
      splitHost.querySelector<HTMLButtonElement>(".zp-attach-rm")?.click();
      await waitUntil(() => !image() || null);
      choose(second, "en");
      await waitUntil(() => title() === "Round Table" || null);
      assert.equal(image(), "scene");
      assert.equal(subtitle(), "One spare seat");
      assert.match(body(), /The room grew quiet/);
      choose(second, "zh-Hans");
      await waitUntil(() => image() === "slide" || null);
      assert.equal(picked(primary), "English");
      assert.equal(picked(newsletter), "中文");
      primary.click();
      await waitUntil(() => image() === "scene" || null);
      const share = splitHost.querySelector<HTMLInputElement>(".zp-edition-share input");
      assert.ok(share);
      share.click();
      newsletter.click();
      await waitUntil(() => splitHost.querySelectorAll(".zp-ap-body img").length === 2 || null);
      assert.equal(title(), "圆桌");
      assert.equal(submit()?.disabled, false);
      submit()?.click();
      await waitUntil(() => startedJobs.length === 3 || null);
      const job = startedJobs[2]!;
      assert.equal(job.targets.length, 3);
      assert.equal(job.entityId, sourceEntity);
      const english = job.targets.find((item) => item.id === "x::zuchiangmai")?.edition;
      const chinese = job.targets.find((item) => item.id === "x::reading")?.edition;
      assert.equal(english?.lang, "en");
      assert.equal(english?.work.subtitle, "One spare seat");
      assert.equal(chinese?.lang, "zh-Hans");
      assert.equal(chinese?.work.subtitle, "一把空椅");
      assert.doesNotMatch(chinese?.work.plainText ?? "", /The room grew quiet/);
      assert.deepEqual(chinese?.work.figures.map(({ asset }) => asset.cid), ["scene", "slide"]);
      assert.equal(job.targets.find((item) => item.channel === "substack")?.edition?.lang, "zh-Hans");
      assert.equal(job.canonicalSourceChannel, undefined);
      assert.equal(job.automatic, undefined);
      assert.equal(job.overrides, undefined);
      assert.equal(validDirectArticles(job), true);
      await waitUntil(() => splitHost.querySelectorAll(".zp-edition-line strong").length === 3 || null);
      assert.equal(splitHost.querySelector(".zp-edition-picker"), null);
      assert.doesNotMatch(splitHost.textContent ?? "", /Use current account/i);
      primary.click();
      await waitUntil(() => splitHost.querySelector(".zp-edition-snapshot strong")?.textContent === "Round Table" || null);
      second.click();
      await waitUntil(() => splitHost.querySelector(".zp-edition-snapshot strong")?.textContent === "圆桌" || null);
    } finally {
      splitRoot.unmount();
    }
  } finally {
    await ui.happyDOM.close();
    for (const key of Object.keys(globals)) {
      const desc = saved[key];
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("each selected account has an independent, reversible permission for future editorial drafts", async () => {
  const ui = new Window({ url: "chrome-extension://zupost/studio.html" });
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  const storage: Record<string, unknown> = {};
  const globals = {
    window: ui, document: ui.document, HTMLElement: ui.HTMLElement, Node: ui.Node, navigator: ui.navigator,
    chrome: { storage: { local: {
      get: async () => storage,
      set: async (values: object) => Object.assign(storage, values),
      remove: async (key: string) => { delete storage[key]; },
    } } },
  };
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  try {
    const { createRoot } = await import("react-dom/client");
    const { DraftRule } = await import("../src/ui/DraftRule.tsx");
    const { fillRules } = await import("../src/core/auto-fill.ts");
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    try {
      const account = { id: "editor", entityId: "me:reader", familyId: "x", defaultChannel: "x-article",
        handle: "author", kind: "primary" as const, displayName: "Author", addedAt: 1 };
      const publication = { ...account, id: "journal", familyId: "substack", kind: "publication" as const,
        defaultChannel: "substack", handle: "weekly", subtarget: "weekly" };
      const verified = { channel: "x-article", activeHandle: "author", signedIn: true, permissionGranted: true };
      const scope = "personal";
      const draft = parseDraft({
        id: "recap-" + "a".repeat(32) + "-en", owner: "me", entityId: "me:reader", format: "article", workKind: "recap",
        lang: "en", eventId: "event", title: "Example", lead: "", plainText: "Example body", updatedAt: 1,
        autoFill: { bot: "main", source: "editorial", revision: "a".repeat(64), received: 1 },
        articleBlocks: [{kind: "paragraph", text: "Example body"}],
      });
      assert.ok(draft);
      root.render(createElement(DraftRule, {
        scope, draft, accounts: [account, publication, { ...account, id: "other", kind: "delegated" },
          { ...account, id: "wrong", handle: "missing" }, { ...account, id: "overlap", entityId: "city:example" }],
        sessions: { "x-article": verified, substack: { ...verified, channel: "substack", activeHandle: "weekly" } },
        t: (_key, vars) => String(vars?.channel),
      }));
      const boxes = () => [...host.querySelectorAll<HTMLInputElement>("input:not(:disabled)")];
      const rules = () => fillRules(scope, storage);
      await waitUntil(() => boxes().length === 2 || null);
      assert.equal(rules().length, 0);
      boxes()[0]?.click();
      await waitUntil(() => rules().length === 1 && boxes().some((b) => b.checked) || null);
      boxes().find((b) => !b.checked)?.click();
      await waitUntil(() => rules().length === 2 && boxes().filter((b) => b.checked).length === 2 || null);
      assert.deepEqual(rules().map(({rule}) => rule.target.channel), ["x-article","substack"]);
      boxes()[0]?.click();
      await waitUntil(() => rules().length === 1 || null);
      assert.equal(rules()[0]?.rule.target.channel, "substack");
    } finally {
      root.unmount();
    }
  } finally {
    await ui.happyDOM.close();
    for (const key of Object.keys(globals)) {
      const desc = saved[key];
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
