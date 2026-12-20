import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { generateHTML, generateJSON } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Window } from "happy-dom";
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
import background from "../entrypoints/background.ts";
import type {
  CitySchedulableAccount,
  PublishJob,
  PublishWork,
  UpsertReceiptRequest,
} from "../src/contracts/composer.ts";
import type { ExtensionRequest, ExtensionResponse } from "../src/contracts/messages.ts";
import { automaticJob, type FillRule } from "../src/core/auto-fill.ts";
import type { ConnectedChannelAccount } from "../src/core/channel-accounts.ts";
import { cityArticleContent, renderMarkedInlineHtml } from "../src/core/city-article.ts";
import {
  parseCityStatePayload,
  parseCreatorCredits,
  parseDraft,
  parseMaterial,
  parsePosted,
  parseWorkKind,
} from "../src/core/city-bridge-parser.ts";
import { cityScopeKey } from "../src/core/city-scope.ts";
import {
  buildResolvedDeckChapters,
  convertDeckToManuscript,
  findMatchingCityDraftForDeck,
  getDeckAvailableLangs,
  hasStructuredManuscriptData,
  resolveEffectiveMaterialWorkKind,
  resolveImportableWorkKind,
} from "../src/core/deck-article.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";
import { filterRealCityDraftsForEntity } from "../src/core/entity-scope.ts";
import { resolveVenueDraftPair } from "../src/core/format-engine.ts";
import { SequentialRunner } from "../src/core/runner.ts";
import { buildServerScheduleRequest, matchSchedulableTargets } from "../src/core/server-schedule.ts";
import { ArticleImageNode } from "../src/ui/article-image.ts";
import {
  formatCreatorAttribution,
  MESSAGES,
  resolveCreatorRoleLabel,
  resolveDraftKindLabel,
  resolveMaterialKindLabel,
} from "../src/ui/i18n.ts";

test("legacy pol payloads without workKind, marks, deckManuscripts, or creator still parse identically", () => {
  const legacyDraft = parseDraft({
    id: "legacy-draft-1",
    format: "article",
    edition: "manuscript",
    title: "Legacy Session",
    lead: "Legacy lead.",
    plainText: "First paragraph.\n\nSecond paragraph.",
    eventId: "ev-legacy",
    fromRefs: ["arc:legacy-1"],
    articleBlocks: [
      { kind: "heading", level: 2, text: "Section One" },
      { kind: "paragraph", text: "Plain body without inline marks." },
    ],
    mediaCount: 0,
    updatedAt: 1700000000000,
  });
  assert.ok(legacyDraft);
  assert.equal(legacyDraft.format, "article");
  assert.equal(legacyDraft.edition, "manuscript");
  assert.equal(legacyDraft.workKind, undefined);
  assert.equal(legacyDraft.creator, undefined);
  assert.equal(legacyDraft.creditText, undefined);
  assert.equal(legacyDraft.deckManuscripts, undefined);
  assert.equal(legacyDraft.articleBlocks?.[1]?.marks, undefined);
  assert.equal(cityArticleContent(legacyDraft).bodyHtml, "<h2>Section One</h2><p>Plain body without inline marks.</p>");

  for (const kind of ["deck", "audio", "image", "video", "text", "link", "file"] as const) {
    const mat = parseMaterial({
      id: `mat-${kind}`,
      ref: `arc:${kind}`,
      pool: "archive",
      kind,
      title: `Item ${kind}`,
      ...(kind === "deck" ? { deckPages: 12 } : {}),
    });
    assert.ok(mat);
    assert.equal(mat.kind, kind);
    assert.equal(mat.workKind, undefined);
    assert.equal(mat.creator, undefined);
    assert.equal(mat.creditText, undefined);
  }
});

test("new pol payloads parse workKind, deckManuscripts, inline marks, and creator credits without loss", async () => {
  const bundle = parseCityStatePayload({
    session: {
      cityHost: "zuchiangmai.com",
      cityDid: "did:zu:zuchiangmai",
      viewerDid: "did:zu:alice",
      activeEntityId: "city:zuchiangmai",
      activeEntityKind: "city",
      activeEntityName: "ZuChiangMai",
      autoCredit: true,
      expectedHandles: { x: "@zuchiangmai" },
    },
    materials: [
      {
        id: "replay-item",
        ref: "arc:replay-1",
        pool: "archive",
        kind: "deck",
        workKind: "replay",
        title: "Circadian Alignment Replay",
        deckPages: 18,
        creator: [{ did: "did:plc:alice123", name: "Alice", roleName: "Speaker" }],
        creditText: "Recorded at Main Hall",
      },
      {
        id: "recap-item",
        ref: "arc:recap-1",
        pool: "archive",
        kind: "text",
        workKind: "recap",
        title: "Circadian Alignment Recap",
        creator: [
          { did: "did:plc:alice123", name: "Alice", role: "Speaker" },
          { did: "did:plc:bob456", name: "Bob", role: "Editor", handle: "bob" },
        ],
        creditText: "ZuChiangMai Sleep Week",
      },
      {
        id: "transcript-item",
        ref: "arc:tr-1",
        pool: "archive",
        kind: "text",
        workKind: "transcript",
        title: "Circadian Alignment Verbatim Transcript",
      },
    ],
    drafts: [
      {
        id: "arc:replay-1",
        origin: "archive-deck",
        format: "article",
        workKind: "recap",
        title: "Circadian Alignment",
        lead: "Fallback lead",
        plainText: "",
        eventId: "ev-sleep",
        fromRefs: ["arc:replay-1"],
        creator: [
          { did: "did:plc:alice123", name: "Alice", roleName: "Speaker" },
          { did: "did:plc:bob456", name: "Bob", roleName: "Editor" },
        ],
        creditText: "ZuChiangMai Sleep Week",
        articleRefs: {
          "zh-Hans": "did:plc:bob456~recap-zh",
          en: "did:plc:bob456~recap-en",
        },
        deckSections: [
          {
            slide: 1,
            timeMs: 0,
            text: "Raw slide 1 speech",
            imageCid: "cid-slide-1",
            imageMime: "image/jpeg",
          },
          {
            slide: 2,
            timeMs: 60000,
            text: "Raw slide 2 speech",
            imageCid: "cid-slide-2",
            imageMime: "image/jpeg",
          },
        ],
        deckManuscripts: {
          "zh-Hans": {
            title: "昼夜节律与褪黑素窗口",
            lead: "晨间光照锁定皮质醇节律峰值。",
            workKind: "recap",
            blocks: [
              { kind: "image", cover: true, assetCids: ["cid-cover-photo"] },
              { kind: "heading", level: 2, text: "核心机制" },
              {
                kind: "paragraph",
                text: "起床后 30 分钟接触自然光可提前锁定节律，详见 protocol_v2 文档。",
                marks: [
                  [4, 9],
                  { start: 25, end: 36, type: "code" },
                ],
              },
              { kind: "image", slide: 2, caption: "第 2 页节律曲线对照" },
            ],
            assets: [
              {
                cid: "cid-cover-photo",
                name: "stage.jpg",
                mime: "image/jpeg",
                size: 2048,
                origin: "archive",
                fromRef: "arc:photo-stage",
                source: { kind: "url", url: "https://zuchiangmai.com/.well-known/pol-social/media/cid-cover-photo.jpg" },
              },
            ],
          },
          en: {
            title: "Circadian Phase & Melatonin Window",
            lead: "Morning daylight anchors the cortisol peak.",
            workKind: "recap",
            blocks: [
              { kind: "heading", level: 2, text: "Core Mechanism" },
              {
                kind: "paragraph",
                text: "Outdoor light within 30 minutes anchors phase; read the full study.",
                marks: [
                  [21, 31],
                  [32, 39, "italic"],
                  { start: 56, end: 66, type: "link", href: "https://zuchiangmai.com/study" },
                ],
              },
            ],
          },
        },
        updatedAt: 1700000500000,
      },
      {
        id: "draft-original-article",
        origin: "draft",
        owner: "me",
        entityId: "me:did:zu:alice",
        format: "article",
        workKind: "article",
        title: "Local-First Archive Replication",
        lead: "Why append-only logs simplify venue sync.",
        plainText: "",
        creator: [{ did: "did:plc:alice123", name: "Alice", role: "Author", url: "https://zuchiangmai.com/alice" }],
        creditText: " Independent monograph ",
        articleBlocks: [
          { kind: "heading", level: 2, text: "Replication Invariants" },
          {
            kind: "paragraph",
            text: "Signed Cid pointers keep blobs immutable; avoid unsafe click.",
            marks: [
              [0, 6],
              { start: 7, end: 10, type: "code" },
              { start: 25, end: 30, type: "italic" },
              { start: 31, end: 40, type: "link", href: "https://zuchiangmai.com/specs" },
              { start: 55, end: 60, type: "link", href: "javascript:alert(1)" },
            ],
          },
        ],
        updatedAt: 1700000600000,
      },
    ],
  });

  assert.ok(bundle);
  assert.equal(bundle.materials[0]?.workKind, "replay");
  assert.equal(bundle.materials[0]?.creator?.[0]?.role, "Speaker");
  assert.equal(bundle.materials[0]?.creditText, "Recorded at Main Hall");
  assert.equal(bundle.materials[1]?.workKind, "recap");
  assert.equal(bundle.materials[1]?.creator?.[1]?.handle, "bob");
  assert.equal(bundle.materials[2]?.workKind, "transcript");

  const recapDraft = bundle.drafts.find((d) => d.id === "arc:replay-1");
  assert.ok(recapDraft);
  assert.equal(recapDraft.workKind, "recap");
  assert.deepEqual(getDeckAvailableLangs(recapDraft), ["zh-Hans", "en"]);

  const zhContent = cityArticleContent(recapDraft, "zh-Hans");
  assert.equal(zhContent.title, "昼夜节律与褪黑素窗口");
  assert.equal(zhContent.cover?.cid, "cid-cover-photo");
  assert.match(zhContent.bodyHtml, /<strong>30 分钟<\/strong>/);
  assert.match(zhContent.bodyHtml, /<code>protocol_v2<\/code>/);
  assert.match(zhContent.bodyHtml, /data-cid="cid-slide-2"/);
  assert.match(zhContent.bodyHtml, /data-caption="第 2 页节律曲线对照"/);
  assert.ok(zhContent.sourceRefs.includes("did:plc:bob456~recap-zh"));

  const enContent = cityArticleContent(recapDraft, "en");
  assert.equal(enContent.title, "Circadian Phase & Melatonin Window");
  assert.match(enContent.bodyHtml, /<strong>30 minutes<\/strong>/);
  assert.match(enContent.bodyHtml, /<em>anchors<\/em>/);
  assert.match(enContent.bodyHtml, /<a href="https:\/\/zuchiangmai\.com\/study">full study<\/a>/);

  assert.equal(
    findMatchingCityDraftForDeck(bundle.materials[0]!, bundle.drafts),
    undefined,
    "Replay items must never match an article CityDraftSummary",
  );
  assert.equal(resolveImportableWorkKind(bundle.materials[0]!, recapDraft), undefined);

  const converted = await convertDeckToManuscript({
    item: bundle.materials[1]!,
    matchedDraft: recapDraft,
    selectedLang: "zh-Hans",
  });
  assert.equal(converted.title, "昼夜节律与褪黑素窗口");
  assert.equal(converted.coverMedia?.asset.cid, "cid-cover-photo");
  assert.match(converted.bodyHtml, /<strong>30 分钟<\/strong>/);
  assert.match(converted.bodyHtml, /<code>protocol_v2<\/code>/);

  const recapWithDocSlides = parseMaterial({
    id: "recap-doc-item",
    ref: "deck:recap-doc-1",
    pool: "archive",
    kind: "text",
    workKind: "recap",
    title: "Glucose Curve Recap",
    docAsset: {
      cid: "cid-recap-doc-pdf",
      name: "glucose.pdf",
      mime: "application/pdf",
      size: 2048,
      source: { kind: "url", url: "/.well-known/pol-social/media/cid-recap-doc-pdf.pdf" },
    },
  });
  assert.ok(recapWithDocSlides);
  const recapDocDraft = parseDraft({
    id: "recap-doc-1",
    origin: "archive-deck",
    format: "article",
    workKind: "recap",
    title: "Glucose Curve Recap",
    lead: "Post-meal slope analysis.",
    plainText: "",
    fromRefs: ["recap-doc-1"],
    assets: [
      {
        cid: "cid-room-uncaptioned",
        name: "room.jpg",
        mime: "image/jpeg",
        size: 1024,
        source: { kind: "url", url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" },
      },
    ],
    articleBlocks: [
      { kind: "heading", level: 2, text: "Slope Findings" },
      { kind: "paragraph", text: "Fiber first flattens post-meal spikes." },
      { kind: "image", assetCids: ["cid-room-uncaptioned"] },
      { kind: "image", slide: 2, caption: "Slide 2 Comparison" },
    ],
    updatedAt: 1700000700000,
  });
  assert.ok(recapDocDraft);
  assert.equal(
    findMatchingCityDraftForDeck(recapWithDocSlides, [recapDocDraft])?.id,
    "recap-doc-1",
    "findMatchingCityDraftForDeck supports legacy deck: prefix fallback for Recap items",
  );
  const renderedSlidePages: number[] = [];
  const docSlideConverted = await convertDeckToManuscript({
    item: recapWithDocSlides,
    matchedDraft: recapDocDraft,
    openedDeck: {
      count: 4,
      ratio: 9 / 16,
      slideTexts: new Map(),
      async drawToCanvas() {},
      async renderSlideJpeg(page) {
        renderedSlidePages.push(page);
        return { bytes: new Uint8Array([255, 216, page, 217]), width: 1280, height: 720 };
      },
      close() {},
    },
  });
  assert.deepEqual(renderedSlidePages, [2]);
  assert.match(docSlideConverted.bodyHtml, /data-cid="cid-room-uncaptioned"/);
  assert.doesNotMatch(docSlideConverted.bodyHtml, /data-cid="cid-room-uncaptioned"[^>]*data-caption=/);
  assert.match(docSlideConverted.bodyHtml, /data-cid="deck-slide-recap-doc-item-p2"/);
  assert.match(docSlideConverted.bodyHtml, /data-caption="Slide 2 Comparison"/);

  const replayPseudoDraft = parseDraft({
    id: "replay-pseudo-1",
    format: "article",
    workKind: "replay",
    title: "Raw Replay",
    lead: "",
    plainText: "Raw transcript",
    entityId: "city:zuchiangmai",
    eventId: "ev-sleep",
    updatedAt: 1700000800000,
  });
  assert.ok(replayPseudoDraft);
  assert.equal(resolveVenueDraftPair([replayPseudoDraft], "replay-pseudo-1"), null);
  assert.deepEqual(
    filterRealCityDraftsForEntity({
      drafts: [replayPseudoDraft],
      materials: [],
      activeEntity: {
        id: "city:zuchiangmai",
        kind: "city",
        name: "ZuChiangMai",
        expectedHandles: {},
      },
      allEntities: [
        {
          id: "city:zuchiangmai",
          kind: "city",
          name: "ZuChiangMai",
          expectedHandles: {},
        },
      ],
    }),
    [],
  );

  const articleDraft = bundle.drafts.find((d) => d.id === "draft-original-article");
  assert.ok(articleDraft);
  assert.equal(articleDraft.workKind, "article");
  assert.equal(articleDraft.creditText, "Independent monograph");
  const artContent = cityArticleContent(articleDraft);
  assert.equal(
    artContent.bodyHtml,
    '<h2>Replication Invariants</h2><p><strong>Signed</strong> <code>Cid</code> pointers keep <em>blobs</em> <a href="https://zuchiangmai.com/specs">immutable</a>; avoid unsafe click.</p>',
  );

  const nestedHtml = renderMarkedInlineHtml("Bold italic link\nSecond line", [
    [0, 16],
    { start: 5, end: 16, type: "italic" },
    { start: 12, end: 28, type: "link", href: "https://zuchiangmai.com/doc" },
  ]);
  assert.equal(
    nestedHtml,
    '<strong>Bold </strong><strong><em>italic </em></strong><a href="https://zuchiangmai.com/doc"><strong><em>link</em></strong></a><br><a href="https://zuchiangmai.com/doc">Second line</a>',
  );

  const win = new Window({ settings: { disableJavaScriptEvaluation: true, disableIframePageLoading: true } });
  const prevGlobals = Object.getOwnPropertyDescriptors(globalThis);
  Object.defineProperty(globalThis, "window", { value: win, configurable: true });
  Object.defineProperty(globalThis, "document", { value: win.document, configurable: true });
  Object.defineProperty(globalThis, "DOMParser", { value: win.DOMParser, configurable: true });
  Object.defineProperty(globalThis, "Node", { value: win.Node, configurable: true });
  try {
    const extensions = [StarterKit, ArticleImageNode];
    const roundTripped = generateHTML(generateJSON(artContent.bodyHtml, extensions), extensions);
    assert.match(roundTripped, /<strong>Signed<\/strong>/);
    assert.match(roundTripped, /<code>Cid<\/code>/);
    assert.match(roundTripped, /<em>blobs<\/em>/);
    assert.match(roundTripped, /href="https:\/\/zuchiangmai\.com\/specs"/);
  } finally {
    for (const k of ["window", "document", "DOMParser", "Node"]) {
      const d = prevGlobals[k];
      if (d) Object.defineProperty(globalThis, k, d);
      else Reflect.deleteProperty(globalThis, k);
    }
    await win.happyDOM.close();
  }
});

test("workKind, creator, and creditText round-trip on ZUPOST_UPSERT_RECEIPT, ZUPOST_SCHEDULE_DRAFT, and standalone article auto-fill", async () => {
  const demo = buildDemoCityBundle();
  const session = {
    ...demo.session,
    cityHost: "zuchiangmai.com",
    cityDid: "did:zu:zuchiangmai",
    viewerDid: "did:zu:alice",
  };
  const credits = [
    { did: "did:plc:alice123", name: "Alice", role: "Speaker", url: "https://zuchiangmai.com/alice" },
    { did: "did:plc:bob456", name: "Bob", role: "Editor", handle: "bob" },
  ] as const;

  const autoArticleDraft = parseDraft({
    id: `article-${"b".repeat(32)}-en`,
    format: "article",
    workKind: "article",
    lang: "en",
    title: "Autonomous Monograph",
    lead: "Lead",
    plainText: "Body",
    owner: "me",
    entityId: `me:${session.viewerDid}`,
    eventId: "ev-mono",
    fromRefs: ["arc:mono-1"],
    creator: [{ did: "did:plc:alice123", name: "Alice", role: "Author" }],
    creditText: "Written in Chiang Mai",
    autoFill: {
      bot: "writer",
      source: "rule-1",
      revision: "c".repeat(64),
      received: 250,
    },
    articleBlocks: [{ kind: "paragraph", text: "Body", marks: [[0, 4]] }],
    mediaCount: 0,
    updatedAt: 250,
  });
  assert.ok(autoArticleDraft);
  const fillRule: FillRule = {
    id: "rule-id",
    scope: cityScopeKey(session) ?? "",
    bot: "writer",
    source: "rule-1",
    lang: "en",
    after: 100,
    target: { id: "t-med", channel: "medium", expectedHandle: "alice" },
  };
  const autoJob = automaticJob(session, fillRule, autoArticleDraft, 9);
  assert.ok(autoJob);
  assert.equal(autoJob.workKind, "article");
  assert.equal(autoJob.creator?.[0]?.role, "Author");
  assert.equal(autoJob.creditText, "Written in Chiang Mai");
  assert.equal(autoJob.work.kind, "article");
  if (autoJob.work.kind === "article") {
    assert.equal(autoJob.work.cleanHtml, "<p><strong>Body</strong></p>");
  }

  let capturedReceiptReq: UpsertReceiptRequest | undefined;
  const tab = { id: 7, url: "https://x.com/alice/status/9876543210", status: "complete" };
  const runnerChrome = {
    permissions: { contains: async () => true },
    tabs: {
      create: async () => tab,
      group: async () => 1,
      get: async () => tab,
      query: async () => [tab],
      update: async () => tab,
      remove: async () => {},
      onUpdated: { addListener() {}, removeListener() {} },
    },
    tabGroups: { update: async () => {} },
    cookies: { get: async () => ({ value: "cookie-ok" }) },
    scripting: {
      executeScript: async ({ args }: { args?: readonly unknown[] }) => {
        if (!args?.length) return [{ result: "alice" }];
        return [{ result: { ok: true, draftUrl: "https://x.com/compose/post", activeHandle: "alice" } }];
      },
    },
  };
  const origChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  Object.defineProperty(globalThis, "chrome", { configurable: true, value: runnerChrome });
  try {
    const runner = new SequentialRunner({
      onReceipt: async (req) => {
        capturedReceiptReq = req;
        return { noteKey: "note-recap-1", receiptCount: 1 };
      },
    });
    const job: PublishJob = {
      jobId: "job-recap-credits",
      origin: "extension",
      surface: "studio",
      cityHost: session.cityHost,
      cityDid: session.cityDid,
      authorDid: session.viewerDid,
      entityId: "city:zuchiangmai",
      owner: "city",
      draftId: "recap-draft-1",
      eventId: "ev-longevity",
      sourceRefs: ["arc:recap-1"],
      workKind: "recap",
      creator: credits,
      creditText: "Sleep Week Session",
      contentCid: "cid-1",
      targets: [{ id: "acc-x", channel: "x", expectedHandle: "alice" }],
      work: {
        kind: "short",
        title: "Sleep Week Recap",
        segments: [{ text: "Morning sunlight anchors phase.", media: [] }],
        tags: [],
      },
    };
    await runner.start(job);
    await runner.settled();
    await runner.confirmTargetPublished(
      { runId: job.jobId, targetId: "acc-x" },
      "https://x.com/alice/status/9876543210",
    );
    assert.ok(capturedReceiptReq);
  } finally {
    if (origChrome) Object.defineProperty(globalThis, "chrome", origChrome);
    else Reflect.deleteProperty(globalThis, "chrome");
  }

  const schedulable: readonly CitySchedulableAccount[] = [
    {
      platform: "x",
      id: "city-x",
      owner: "city",
      handle: "zuchiangmai",
      name: "ZuChiangMai",
      entityIds: ["city:zuchiangmai"],
    },
  ];
  const selected: readonly ConnectedChannelAccount[] = [
    {
      id: "acc-x",
      entityId: "city:zuchiangmai",
      familyId: "x",
      handle: "zuchiangmai",
      displayName: "ZuChiangMai",
      kind: "primary",
      defaultChannel: "x",
      addedAt: 1,
    },
  ];
  const matched = matchSchedulableTargets(selected, schedulable, "city:zuchiangmai");
  const schedWork: PublishWork = {
    kind: "short",
    title: "Sleep Week Recap",
    tags: [],
    segments: [{ text: "Scheduled recap thread.", media: [] }],
  };
  const scheduleReq = await buildServerScheduleRequest({
    session,
    runAt: Date.now() + 7200_000,
    title: "Sleep Week Recap",
    eventId: "ev-longevity",
    sourceRefs: ["arc:recap-1"],
    workKind: "recap",
    creator: credits,
    creditText: "Sleep Week Session",
    work: schedWork,
    overrides: {},
    matched,
  });
  assert.equal(scheduleReq.workKind, "recap");
  assert.equal(scheduleReq.creditText, "Sleep Week Session");
  assert.equal(scheduleReq.creator?.length, 2);

  assert.ok(capturedReceiptReq);
  const storage: Record<string, unknown> = {
    zupost_receipts_v1: [{ ...capturedReceiptReq, noteKey: "note-recap-1", pending: true }],
  };
  const rpcMessages: Array<{ readonly type: string; readonly payload: Record<string, unknown> }> = [];
  let bgListener:
    | ((request: ExtensionRequest, sender: object, done: (response: ExtensionResponse) => void) => void)
    | undefined;
  const dispatch = (req: ExtensionRequest) =>
    new Promise<ExtensionResponse>((resolve) => {
      assert.ok(bgListener);
      bgListener(req, {}, resolve);
    });
  const noop = { addListener() {} };
  const bgChrome = {
    runtime: {
      onMessage: {
        addListener(cb: typeof bgListener) {
          bgListener = cb;
        },
      },
      onMessageExternal: noop,
      onInstalled: noop,
      async sendMessage() {},
      getManifest: () => ({}),
    },
    tabs: {
      onUpdated: noop,
      onRemoved: noop,
      query: async () => [{ id: 22, url: "https://zuchiangmai.com/post" }],
      async sendMessage(_tab: number, msg: { readonly type: string; readonly payload: Record<string, unknown> }) {
        rpcMessages.push(msg);
        if (msg.type === "CITY_RPC_UPSERT_RECEIPT") {
          return { ok: true, data: { noteKey: "note-recap-1", receiptCount: 1 } };
        }
        if (msg.type === "CITY_RPC_SCHEDULE_DRAFT") {
          return { ok: true, data: { draftId: "sched-1", runAt: scheduleReq.runAt, sentCount: 1, errors: [] } };
        }
        return { ok: false };
      },
    },
    storage: {
      local: {
        get: async () => structuredClone(storage),
        async set(update: Record<string, unknown>) {
          Object.assign(storage, structuredClone(update));
        },
      },
    },
  };

  Object.defineProperty(globalThis, "chrome", { configurable: true, value: bgChrome });
  try {
    await background.main?.();
    await dispatch({ type: "BRIDGE_SYNC_CITY", ...demo, session, posted: [] });
    await dispatch({ type: "SCHEDULE_ON_CITY", req: scheduleReq });

    const upsertWire = rpcMessages.find((m) => m.type === "CITY_RPC_UPSERT_RECEIPT")?.payload;
    const schedWire = rpcMessages.find((m) => m.type === "CITY_RPC_SCHEDULE_DRAFT")?.payload;
    assert.ok(upsertWire);
    assert.ok(schedWire);

    for (const wire of [upsertWire, schedWire]) {
      assert.equal(parseWorkKind(wire.workKind), "recap");
      assert.equal(wire.creditText, "Sleep Week Session");
      assert.deepEqual(wire.creator, [
        { did: "did:plc:alice123", name: "Alice", url: "https://zuchiangmai.com/alice", roleName: "Speaker" },
        { did: "did:plc:bob456", name: "Bob", roleName: "Editor" },
      ]);
      const reparsedCredits = parseCreatorCredits(wire);
      assert.equal(reparsedCredits.creditText, "Sleep Week Session");
      assert.equal(reparsedCredits.creator?.[0]?.role, "Speaker");
      assert.equal(reparsedCredits.creator?.[1]?.role, "Editor");
    }

    const reparsedPosted = parsePosted({
      key: "note-recap-1",
      at: 1000,
      title: "Sleep Week Recap",
      excerpt: "Morning sunlight anchors phase.",
      workKind: upsertWire.workKind,
      creator: upsertWire.creator,
      creditText: upsertWire.creditText,
      receipts: [{ platform: "x", url: "https://x.com/alice/status/9876543210" }],
    });
    assert.equal(reparsedPosted?.workKind, "recap");
    assert.equal(reparsedPosted?.creator?.[0]?.role, "Speaker");
    assert.equal(reparsedPosted?.creator?.[1]?.role, "Editor");
    assert.equal(reparsedPosted?.creditText, "Sleep Week Session");
  } finally {
    if (origChrome) Object.defineProperty(globalThis, "chrome", origChrome);
    else Reflect.deleteProperty(globalThis, "chrome");
  }
});

test("Decision 0209 terminology & attribution labels distinguish Replay, Recap, Article, Transcript, Text, Post vs Thread, and Speaker/Editor/Author", () => {
  assert.equal(MESSAGES.en["studio.story"], "Recap");
  assert.equal(MESSAGES["zh-Hans"]["studio.story"], "回顾稿");
  assert.equal(MESSAGES.en["studio.manuscript"], "Recap");
  assert.equal(MESSAGES["zh-Hans"]["studio.manuscript"], "回顾稿");
  assert.equal(MESSAGES.en["kind.text"], "Text");
  assert.equal(MESSAGES["zh-Hans"]["kind.text"], "文本");

  assert.equal(resolveMaterialKindLabel({ kind: "deck" }, "en"), "Replay");
  assert.equal(resolveMaterialKindLabel({ kind: "deck" }, "zh-Hans"), "回放");
  assert.equal(resolveMaterialKindLabel({ kind: "text", workKind: "recap" }, "en"), "Recap");
  assert.equal(resolveMaterialKindLabel({ kind: "text", workKind: "recap" }, "zh-Hans"), "回顾稿");
  assert.equal(resolveMaterialKindLabel({ kind: "text", workKind: "article" }, "en"), "Article");
  assert.equal(resolveMaterialKindLabel({ kind: "text", workKind: "article" }, "zh-Hans"), "文章");
  assert.equal(resolveMaterialKindLabel({ kind: "text", workKind: "transcript" }, "en"), "Transcript");
  assert.equal(resolveMaterialKindLabel({ kind: "text", workKind: "transcript" }, "zh-Hans"), "逐字稿");
  assert.equal(resolveMaterialKindLabel({ kind: "text" }, "en"), "Text");
  assert.equal(resolveMaterialKindLabel({ kind: "text" }, "zh-Hans"), "文本");

  assert.equal(
    resolveDraftKindLabel({ format: "article", workKind: "replay" }, "en"),
    "Replay",
  );
  assert.equal(
    resolveDraftKindLabel({ format: "article", workKind: "replay" }, "zh-Hans"),
    "回放",
  );
  assert.equal(
    resolveDraftKindLabel({ format: "article", workKind: "recap" }, "en"),
    "Recap",
  );
  assert.equal(
    resolveDraftKindLabel({ format: "article", workKind: "recap" }, "zh-Hans"),
    "回顾稿",
  );
  assert.equal(
    resolveDraftKindLabel({ format: "article", workKind: "article" }, "en"),
    "Article",
  );
  assert.equal(
    resolveDraftKindLabel({ format: "article", workKind: "article" }, "zh-Hans"),
    "文章",
  );
  assert.equal(
    resolveDraftKindLabel({ format: "article", workKind: "transcript" }, "en"),
    "Transcript",
  );
  assert.equal(
    resolveDraftKindLabel({ format: "article", workKind: "transcript" }, "zh-Hans"),
    "逐字稿",
  );
  assert.equal(
    resolveDraftKindLabel({ format: "article", workKind: "text" }, "en"),
    "Text",
  );
  assert.equal(
    resolveDraftKindLabel({ format: "article", workKind: "text" }, "zh-Hans"),
    "文本",
  );
  assert.equal(
    resolveDraftKindLabel({ format: "short", segmentCount: 1 }, "en"),
    "Post",
  );
  assert.equal(
    resolveDraftKindLabel({ format: "short", segmentCount: 1 }, "zh-Hans"),
    "帖子",
  );
  assert.equal(
    resolveDraftKindLabel({ format: "short", segmentCount: 3 }, "en"),
    "Thread",
  );
  assert.equal(
    resolveDraftKindLabel({ format: "short", segmentCount: 3 }, "zh-Hans"),
    "串推",
  );

  assert.equal(resolveCreatorRoleLabel("Speaker", "en"), "Speaker");
  assert.equal(resolveCreatorRoleLabel("Speaker", "zh-Hans"), "主讲");
  assert.equal(resolveCreatorRoleLabel("Editor", "en"), "Editor");
  assert.equal(resolveCreatorRoleLabel("Compiler", "en"), "Editor");
  assert.equal(resolveCreatorRoleLabel("Compiler", "zh-Hans"), "整理者");
  assert.equal(resolveCreatorRoleLabel("Author", "en"), "Author");
  assert.equal(resolveCreatorRoleLabel("Author", "zh-Hans"), "作者");

  const recapCredits = {
    workKind: "recap" as const,
    creator: [
      { name: "Alice", role: "Speaker" },
      { name: "Bob", roleName: "Compiler" },
    ],
    creditText: "ZuChiangMai Main Hall",
  };
  assert.equal(
    formatCreatorAttribution(recapCredits, "en"),
    "Speaker: Alice · Editor: Bob · ZuChiangMai Main Hall",
  );
  assert.equal(
    formatCreatorAttribution(recapCredits, "zh-Hans"),
    "主讲：Alice · 整理者：Bob · ZuChiangMai Main Hall",
  );
  assert.equal(
    formatCreatorAttribution({ workKind: "article", creator: [{ name: "Alice" }] }, "en"),
    "Author: Alice",
  );
  assert.equal(
    formatCreatorAttribution({ workKind: "article", creator: [{ name: "Alice" }] }, "zh-Hans"),
    "作者：Alice",
  );
});

test("StudioApp renders Decision 0209 badges, Speaker/Editor attribution, and Post vs Thread composer steps", async () => {
  const uiWin = new Window({ url: "http://127.0.0.1:19481/studio.html?demo=1&lang=en" });
  const domGlobals = {
    window: uiWin,
    document: uiWin.document,
    navigator: uiWin.navigator,
    location: uiWin.location,
    localStorage: uiWin.localStorage,
    HTMLElement: uiWin.HTMLElement,
    HTMLInputElement: uiWin.HTMLInputElement,
    HTMLTextAreaElement: uiWin.HTMLTextAreaElement,
    HTMLButtonElement: uiWin.HTMLButtonElement,
    HTMLAnchorElement: uiWin.HTMLAnchorElement,
    Element: uiWin.Element,
    Node: uiWin.Node,
    Text: uiWin.Text,
    DOMParser: uiWin.DOMParser,
    MutationObserver: uiWin.MutationObserver,
    Event: uiWin.Event,
    CustomEvent: uiWin.CustomEvent,
    MouseEvent: uiWin.MouseEvent,
    KeyboardEvent: uiWin.KeyboardEvent,
    ClipboardEvent: uiWin.ClipboardEvent,
    DataTransfer: uiWin.DataTransfer,
    getComputedStyle: uiWin.getComputedStyle.bind(uiWin),
    requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
  };
  const savedDescriptors = Object.getOwnPropertyDescriptors(globalThis);
  for (const [k, v] of Object.entries(domGlobals)) {
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  }
  Reflect.deleteProperty(globalThis, "chrome");

  const [{ createElement }, { createRoot }, { StudioApp }] = await Promise.all([
    import("react"),
    import("react-dom/client"),
    import("../src/ui/StudioApp.tsx"),
  ]);
  const host = globalThis.document.createElement("div");
  globalThis.document.body.appendChild(host);
  const root = createRoot(host);

  const wait = async <T>(probe: () => T | null | undefined): Promise<T> => {
    for (let i = 0; i < 60; i += 1) {
      const hit = probe();
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 15));
    }
    throw new Error("Timed out waiting for Studio UI state");
  };

  try {
    root.render(createElement(StudioApp));

    const cards = await wait(() => {
      const list = Array.from(host.querySelectorAll(".zp-draft-card"));
      return list.length >= 4 ? list : null;
    });
    const pills = cards.map((c) => c.querySelector(".zp-draft-kind-pill")?.textContent?.trim() ?? "");
    assert.ok(pills.includes("Recap"), `expected Recap badge in ${JSON.stringify(pills)}`);
    assert.ok(pills.includes("Article"), `expected Article badge in ${JSON.stringify(pills)}`);
    assert.ok(pills.some((p) => p.startsWith("Thread · 2")), `expected Thread · 2 badge in ${JSON.stringify(pills)}`);

    const recapCard = cards.find((c) => (c.textContent ?? "").includes("Demo Day 的七个现场实验"));
    assert.ok(recapCard);
    assert.match(recapCard.textContent ?? "", /Speaker: Alice · Editor: Bob/);

    recapCard.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const byline = await wait(() => host.querySelector(".zp-sub-byline"));
    assert.match(byline.textContent ?? "", /Speaker: Alice · Editor: Bob/);

    const postSegBtn = Array.from(host.querySelectorAll(".zp-bar .zp-seg-btn")).find(
      (el) => el.textContent?.trim() === "Post",
    );
    assert.ok(postSegBtn instanceof HTMLElement);
    postSegBtn.click();

    const singleStep = await wait(() => host.querySelector(".zp-thread-step"));
    assert.equal(singleStep.textContent?.trim(), "Post");

    const addSegBtn = host.querySelector(".zp-thread-add-row button");
    assert.ok(addSegBtn instanceof HTMLElement);
    addSegBtn.click();

    const multiStep = await wait(() => {
      const el = host.querySelector(".zp-thread-step");
      return el?.textContent?.includes("Thread") ? el : null;
    });
    assert.equal(multiStep.textContent?.trim(), "Thread · 1/2");

    const backHubBtn = host.querySelector(".zp-bar .zp-ghost");
    assert.ok(backHubBtn instanceof HTMLElement);
    backHubBtn.click();

    const assetsNavBtn = await wait(() => {
      const navItems = Array.from(host.querySelectorAll(".zp-nav-item"));
      return navItems[2] instanceof HTMLElement ? navItems[2] : null;
    });
    assetsNavBtn.click();

    const tabButtons = await wait(() => {
      const btns = Array.from(host.querySelectorAll(".zp-filter-bar .zp-uline-tab"));
      return btns.length >= 7 ? btns : null;
    });
    const tabLabels = tabButtons.map((b) => b.textContent?.trim() ?? "");
    assert.deepEqual(tabLabels, [
      "All",
      "Recaps",
      "Articles",
      "Photos",
      "Replays",
      "Audio & Video",
      "Text & Files",
    ]);

    const replayTileInAll = await wait(() => host.querySelector(".zp-mat-tile.work-replay"));
    assert.equal(
      replayTileInAll.querySelector(".zp-mat-quick-btn"),
      null,
      "Replay cards must have zero Convert/Import Article button",
    );
    const replayTileInAllPreview = replayTileInAll.querySelector("button.zp-mat-primary");
    assert.ok(replayTileInAllPreview instanceof HTMLElement);
    assert.match(replayTileInAllPreview.getAttribute("aria-label") ?? "", /Preview/);
    replayTileInAllPreview.click();

    const replayModal = await wait(() => host.querySelector(".zp-replay-viewer-modal"));
    const replayModalButtons = Array.from(replayModal.querySelectorAll("button")).map(
      (b) => b.textContent?.trim() ?? "",
    );
    assert.equal(
      replayModalButtons.some((txt) => /Convert|Import Recap|Import Article|转为文章|导入回顾稿|导入文章/i.test(txt)),
      false,
      `Replay lightbox must have zero article import buttons, got ${JSON.stringify(replayModalButtons)}`,
    );
    assert.match(replayModal.textContent ?? "", /Dr\. Lin · 02:15/);
    const closeReplayBtn = replayModal.querySelector('button[aria-label="Close"]');
    assert.ok(closeReplayBtn instanceof HTMLElement);
    closeReplayBtn.click();
    await wait(() => (!host.querySelector(".zp-modal-scrim") ? true : null));

    const textTabBtn = tabButtons.find((b) => b.textContent?.trim() === "Text & Files");
    assert.ok(textTabBtn instanceof HTMLElement);
    textTabBtn.click();

    const plainTextTiles = await wait(() => {
      const tiles = Array.from(host.querySelectorAll(".zp-mat-tile"));
      return tiles.length === 1 ? tiles : null;
    });
    assert.equal(plainTextTiles[0]?.classList.contains("work-recap"), false);
    assert.equal(plainTextTiles[0]?.classList.contains("work-article"), false);
    assert.equal(plainTextTiles[0]?.querySelector(".zp-mat-quick-btn"), null);

    const articlesTabBtn = tabButtons.find((b) => b.textContent?.trim() === "Articles");
    assert.ok(articlesTabBtn instanceof HTMLElement);
    articlesTabBtn.click();

    const articleTile = await wait(() => {
      const tiles = Array.from(host.querySelectorAll(".zp-mat-tile"));
      return tiles.length === 1 && tiles[0]?.classList.contains("work-article") ? tiles[0] : null;
    });
    assert.equal(articleTile.querySelector(".zp-mat-quick-btn")?.textContent?.trim(), "Import Article");
    const articleTilePreview = articleTile.querySelector("button.zp-mat-primary");
    assert.ok(articleTilePreview instanceof HTMLElement);
    assert.match(articleTilePreview.getAttribute("aria-label") ?? "", /Preview/);
    articleTilePreview.click();

    const articleReaderModal = await wait(() => host.querySelector(".zp-recap-reader-modal"));
    assert.match(articleReaderModal.textContent ?? "", /为什么单点数值会制造假警报/);
    assert.match(articleReaderModal.textContent ?? "", /Author: Alice/);
    const uncaptionedFig = articleReaderModal.querySelector("figure.zp-reader-figure");
    assert.ok(uncaptionedFig, "Uncaptioned room photo renders inside figure");
    assert.equal(
      uncaptionedFig.querySelector("img")?.getAttribute("data-cid"),
      "cid-p7",
    );
    assert.equal(
      uncaptionedFig.querySelector("figcaption"),
      null,
      "Uncaptioned room photo must omit <figcaption>",
    );
    assert.equal(
      articleReaderModal.querySelector(".zp-modal-actions .zp-cta")?.textContent?.trim(),
      "Import Article",
    );
    const closeArticleBtn = articleReaderModal.querySelector('button[aria-label="Close"]');
    assert.ok(closeArticleBtn instanceof HTMLElement);
    closeArticleBtn.click();
    await wait(() => (!host.querySelector(".zp-modal-scrim") ? true : null));

    const recapsTabBtn = tabButtons.find((b) => b.textContent?.trim() === "Recaps");
    assert.ok(recapsTabBtn instanceof HTMLElement);
    recapsTabBtn.click();

    const recapTile = await wait(() => {
      const tiles = Array.from(host.querySelectorAll(".zp-mat-tile"));
      return tiles.length === 1 && tiles[0]?.classList.contains("work-recap") ? tiles[0] : null;
    });
    assert.equal(recapTile.querySelector(".zp-mat-quick-btn")?.textContent?.trim(), "Import Recap");
    const recapTilePreview = recapTile.querySelector("button.zp-mat-primary");
    assert.ok(recapTilePreview instanceof HTMLElement);
    assert.match(recapTilePreview.getAttribute("aria-label") ?? "", /Preview/);
    recapTilePreview.click();

    const recapReaderModal = await wait(() => host.querySelector(".zp-recap-reader-modal"));
    assert.match(recapReaderModal.textContent ?? "", /Speaker: Dr\. Lin · Editor: Alice/);
    assert.match(recapReaderModal.textContent ?? "", /Two-Hour Recovery Slope Comparison/);
    const importRecapCta = recapReaderModal.querySelector(".zp-modal-actions .zp-cta");
    assert.ok(importRecapCta instanceof HTMLElement);
    assert.equal(importRecapCta.textContent?.trim(), "Import Recap");
    importRecapCta.click();

    const enToast = await wait(() => host.querySelector(".zp-toast"));
    assert.equal(enToast.textContent?.trim(), "Imported Recap.");

    const langToggleBtn = Array.from(host.querySelectorAll(".zp-bar .zp-ghost")).find(
      (b) => b.textContent?.trim() === "中文",
    );
    assert.ok(langToggleBtn instanceof HTMLElement);
    langToggleBtn.click();

    const backHubZh = await wait(() => {
      const btn = host.querySelector(".zp-bar .zp-ghost");
      return btn?.textContent?.includes("工作台") && btn instanceof HTMLElement ? btn : null;
    });
    backHubZh.click();

    const assetsNavZh = await wait(() => {
      const navItems = Array.from(host.querySelectorAll(".zp-nav-item"));
      return navItems[2] instanceof HTMLElement ? navItems[2] : null;
    });
    assetsNavZh.click();

    const zhTabs = await wait(() => {
      const btns = Array.from(host.querySelectorAll(".zp-filter-bar .zp-uline-tab"));
      return btns[1]?.textContent?.trim() === "回顾稿" ? btns : null;
    });
    assert.deepEqual(
      zhTabs.map((b) => b.textContent?.trim() ?? ""),
      ["全部", "回顾稿", "文章", "照片", "回放", "录音与视频", "文本与文件"],
    );
    const zhRecapsTab = zhTabs[1];
    assert.ok(zhRecapsTab instanceof HTMLElement);
    zhRecapsTab.click();

    const zhQuickImport = await wait(() => {
      const btn = host.querySelector(".zp-mat-tile.work-recap .zp-mat-quick-btn");
      return btn instanceof HTMLElement && btn.textContent?.trim() === "导入回顾稿" ? btn : null;
    });
    zhQuickImport.click();

    const zhToast = await wait(() => {
      const el = host.querySelector(".zp-toast");
      return el?.textContent?.trim() === "已导入回顾稿。" ? el : null;
    });
    assert.equal(zhToast.textContent?.trim(), "已导入回顾稿。");
  } finally {
    root.unmount();
    await uiWin.happyDOM.close();
    for (const key of [...Object.keys(domGlobals), "chrome"]) {
      const desc = savedDescriptors[key];
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("plain-text items and live/report excerpts claiming workKind recap without structured blocks fall into Text & Files and never fabricate slide chapters", async () => {
  const plainReportItem = parseMaterial({
    id: "live-report-1",
    ref: "arc:live-report-1",
    pool: "archive",
    kind: "text",
    workKind: "recap",
    title: "Evening Room Field Report",
    eventId: "ev-longevity",
    eventTitle: "长寿圆桌交流",
    excerpt: "First 110-char observation from live/report without structured manuscript blocks; Second clause after semicolon.",
  });
  assert.ok(plainReportItem);

  const plainReportDraft = parseDraft({
    id: "arc:live-report-1",
    origin: "archive-deck",
    format: "article",
    workKind: "recap",
    title: "Evening Room Field Report",
    lead: "Short plain excerpt",
    plainText: "First plain paragraph from legacy from reference.\n\nSecond plain paragraph with zero structured blocks.",
    eventId: "ev-longevity",
    fromRefs: ["arc:take-1"],
    mediaCount: 0,
    updatedAt: 1700000900000,
  });
  assert.ok(plainReportDraft);

  const barePlainArticleItem = parseMaterial({
    id: "plain-article-claim",
    ref: "arc:plain-article-claim",
    pool: "archive",
    kind: "text",
    workKind: "article",
    title: "Unstructured Text Claiming Article",
    excerpt: "Plain text without blocks or publication sections.",
  });
  assert.ok(barePlainArticleItem);

  assert.equal(hasStructuredManuscriptData(plainReportDraft), false);
  assert.equal(
    findMatchingCityDraftForDeck(plainReportItem, [plainReportDraft]),
    undefined,
    "Unstructured plain-text drafts must not match as importable Recap/Article manuscripts",
  );
  assert.equal(resolveImportableWorkKind(plainReportItem, undefined), undefined);
  assert.equal(resolveImportableWorkKind(plainReportItem, plainReportDraft), undefined);
  assert.equal(resolveImportableWorkKind(barePlainArticleItem, undefined), undefined);
  assert.equal(resolveEffectiveMaterialWorkKind(plainReportItem, plainReportDraft), "text");
  assert.equal(resolveEffectiveMaterialWorkKind(barePlainArticleItem, undefined), "text");

  assert.deepEqual(
    buildResolvedDeckChapters({ item: plainReportItem, matchedDraft: plainReportDraft }),
    [],
    "Plain-text items must never synthesize Slide 1 / Deck Overview headings or 00:00 / 01:30 timestamps",
  );
  assert.deepEqual(
    buildResolvedDeckChapters({ item: plainReportItem }),
    [],
  );

  const { matchesArchiveAssetTab } = await import("../src/ui/AssetGrid.tsx");
  assert.equal(matchesArchiveAssetTab(plainReportItem, "recaps", [plainReportDraft]), false);
  assert.equal(matchesArchiveAssetTab(plainReportItem, "articles", [plainReportDraft]), false);
  assert.equal(matchesArchiveAssetTab(plainReportItem, "text", [plainReportDraft]), true);
  assert.equal(matchesArchiveAssetTab(plainReportItem, "notes", [plainReportDraft]), true);
  assert.equal(matchesArchiveAssetTab(barePlainArticleItem, "articles", []), false);
  assert.equal(matchesArchiveAssetTab(barePlainArticleItem, "text", []), true);

  const uiWin = new Window({ url: "http://127.0.0.1:19481/studio.html?lang=en" });
  const domGlobals = {
    window: uiWin,
    document: uiWin.document,
    navigator: uiWin.navigator,
    location: uiWin.location,
    localStorage: uiWin.localStorage,
    HTMLElement: uiWin.HTMLElement,
    Element: uiWin.Element,
    Node: uiWin.Node,
    Text: uiWin.Text,
    Event: uiWin.Event,
    MouseEvent: uiWin.MouseEvent,
    KeyboardEvent: uiWin.KeyboardEvent,
    getComputedStyle: uiWin.getComputedStyle.bind(uiWin),
  };
  const savedDescriptors = Object.getOwnPropertyDescriptors(globalThis);
  for (const [k, v] of Object.entries(domGlobals)) {
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  }
  Reflect.deleteProperty(globalThis, "chrome");

  const [{ createElement }, { createRoot }, { AssetGrid }, { AssetLightbox }, { formatMessage }] = await Promise.all([
    import("react"),
    import("react-dom/client"),
    import("../src/ui/AssetGrid.tsx"),
    import("../src/ui/AssetLightbox.tsx"),
    import("../src/ui/i18n.ts"),
  ]);
  const t = (key: Parameters<typeof formatMessage>[1], vars?: Parameters<typeof formatMessage>[2]) =>
    formatMessage("en", key, vars);
  const host = globalThis.document.createElement("div");
  globalThis.document.body.appendChild(host);
  const root = createRoot(host);

  const wait = async <T>(probe: () => T | null | undefined): Promise<T> => {
    for (let i = 0; i < 40; i += 1) {
      const hit = probe();
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 15));
    }
    throw new Error("Timed out waiting for plain-text guard UI state");
  };

  try {
    root.render(
      createElement("div", null, [
        createElement(AssetGrid, {
          key: "grid",
          items: [plainReportItem],
          cityDrafts: [plainReportDraft],
          compact: false,
          assetTab: "text",
          pickedIds: [],
          t,
          onOpenLightbox: () => {},
          onTogglePick: () => {},
          onQuickConvertToArticle: () => {},
        }),
        createElement(AssetLightbox, {
          key: "lightbox",
          locale: "en",
          item: plainReportItem,
          siblings: [plainReportItem],
          cityDrafts: [plainReportDraft],
          picked: false,
          mode: "hub",
          t,
          onNavigate: () => {},
          onClose: () => {},
          onTogglePick: () => {},
          onWriteWith: () => {},
          onConvertToArticle: () => {},
        }),
      ]),
    );

    const tile = await wait(() => host.querySelector(".zp-mat-tile"));
    assert.equal(tile.classList.contains("work-recap"), false);
    assert.equal(tile.querySelector(".zp-mat-quick-btn"), null);
    assert.equal(tile.querySelector(".zp-mat-type-pill")?.textContent?.trim(), "Text");

    assert.equal(host.querySelector(".zp-recap-reader-modal"), null);
    const modal = await wait(() => host.querySelector(".zp-modal-card"));
    const modalText = modal.textContent ?? "";
    assert.equal(modalText.includes("Slide 1"), false);
    assert.equal(modalText.includes("Deck Overview"), false);
    assert.equal(modalText.includes("00:00"), false);
    assert.equal(modalText.includes("01:30"), false);
    assert.equal(modalText.includes("Import Recap"), false);
    assert.match(modalText, /Use in Post/);
  } finally {
    root.unmount();
    await uiWin.happyDOM.close();
    for (const key of [...Object.keys(domGlobals), "chrome"]) {
      const desc = savedDescriptors[key];
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("canonical ?cat=replays and ?cat=text deep-links work alongside legacy ?cat=decks and ?cat=notes aliases and WorkspaceHub emits canonical slugs", async () => {
  const { parseArchiveAssetTab } = await import("../src/ui/AssetGrid.tsx");
  assert.equal(parseArchiveAssetTab("replays"), "replays");
  assert.equal(parseArchiveAssetTab("decks"), "replays");
  assert.equal(parseArchiveAssetTab("text"), "text");
  assert.equal(parseArchiveAssetTab("notes"), "text");
  assert.equal(parseArchiveAssetTab("recaps"), "recaps");
  assert.equal(parseArchiveAssetTab("articles"), "articles");
  assert.equal(parseArchiveAssetTab("photos"), "photos");
  assert.equal(parseArchiveAssetTab("audio"), "audio");
  assert.equal(parseArchiveAssetTab("all"), "all");
  assert.equal(parseArchiveAssetTab("invalid"), undefined);
  const runAtUrl = async (
    initialUrl: string,
    inspect: (host: HTMLElement, win: Window, wait: <T>(probe: () => T | null | undefined) => Promise<T>) => Promise<void>,
  ): Promise<void> => {
    const uiWin = new Window({ url: initialUrl });
    const domGlobals = {
      window: uiWin,
      document: uiWin.document,
      navigator: uiWin.navigator,
      location: uiWin.location,
      history: uiWin.history,
      localStorage: uiWin.localStorage,
      HTMLElement: uiWin.HTMLElement,
      HTMLInputElement: uiWin.HTMLInputElement,
      HTMLTextAreaElement: uiWin.HTMLTextAreaElement,
      HTMLButtonElement: uiWin.HTMLButtonElement,
      HTMLAnchorElement: uiWin.HTMLAnchorElement,
      Element: uiWin.Element,
      Node: uiWin.Node,
      Text: uiWin.Text,
      DOMParser: uiWin.DOMParser,
      MutationObserver: uiWin.MutationObserver,
      Event: uiWin.Event,
      CustomEvent: uiWin.CustomEvent,
      MouseEvent: uiWin.MouseEvent,
      KeyboardEvent: uiWin.KeyboardEvent,
      ClipboardEvent: uiWin.ClipboardEvent,
      DataTransfer: uiWin.DataTransfer,
      getComputedStyle: uiWin.getComputedStyle.bind(uiWin),
      requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0),
      cancelAnimationFrame: (id: number) => clearTimeout(id),
    };
    const savedDescriptors = Object.getOwnPropertyDescriptors(globalThis);
    for (const [k, v] of Object.entries(domGlobals)) {
      Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
    }
    Reflect.deleteProperty(globalThis, "chrome");

    const [{ createElement }, { createRoot }, { StudioApp }] = await Promise.all([
      import("react"),
      import("react-dom/client"),
      import("../src/ui/StudioApp.tsx"),
    ]);
    const host = globalThis.document.createElement("div");
    globalThis.document.body.appendChild(host);
    const root = createRoot(host);
    const wait = async <T>(probe: () => T | null | undefined): Promise<T> => {
      for (let i = 0; i < 60; i += 1) {
        const hit = probe();
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 15));
      }
      throw new Error(`Timed out waiting for Studio state at ${initialUrl}`);
    };

    try {
      root.render(createElement(StudioApp));
      await inspect(host, uiWin, wait);
    } finally {
      root.unmount();
      await new Promise<void>((resolve) => setImmediate(resolve));
      await uiWin.happyDOM.waitUntilComplete();
      await uiWin.happyDOM.close();
      for (const key of [...Object.keys(domGlobals), "chrome"]) {
        const desc = savedDescriptors[key];
        if (desc) Object.defineProperty(globalThis, key, desc);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  };

  for (const replaySlug of ["replays", "decks"]) {
    await runAtUrl(`http://127.0.0.1:19481/studio.html?demo=1&lang=en&cat=${replaySlug}`, async (host, _win, wait) => {
      const activeTab = await wait(() => host.querySelector(".zp-filter-bar .zp-uline-tab.on"));
      assert.equal(activeTab.textContent?.trim(), "Replays");
      const tiles = await wait(() => {
        const list = Array.from(host.querySelectorAll(".zp-mat-tile"));
        return list.length === 1 ? list : null;
      });
      assert.equal(tiles[0]?.classList.contains("work-replay"), true);
    });
  }

  for (const textSlug of ["text", "notes"]) {
    await runAtUrl(`http://127.0.0.1:19481/studio.html?demo=1&lang=en&cat=${textSlug}`, async (host, win, wait) => {
      const activeTab = await wait(() => host.querySelector(".zp-filter-bar .zp-uline-tab.on"));
      assert.equal(activeTab.textContent?.trim(), "Text & Files");
      const tiles = await wait(() => {
        const list = Array.from(host.querySelectorAll(".zp-mat-tile"));
        return list.length === 1 ? list : null;
      });
      assert.equal(tiles[0]?.classList.contains("work-text"), true);

      const tabBtns = Array.from(host.querySelectorAll(".zp-filter-bar .zp-uline-tab"));
      const replaysBtn = tabBtns.find((b) => b.textContent?.trim() === "Replays");
      assert.ok(replaysBtn instanceof HTMLElement);
      assert.equal(replaysBtn.getAttribute("data-cat"), "replays");
      replaysBtn.click();
      await wait(() =>
        new URLSearchParams(win.location.search).get("cat") === "replays" ? true : null,
      );

      const textBtn = tabBtns.find((b) => b.textContent?.trim() === "Text & Files");
      assert.ok(textBtn instanceof HTMLElement);
      assert.equal(textBtn.getAttribute("data-cat"), "text");
      textBtn.click();
      await wait(() =>
        new URLSearchParams(win.location.search).get("cat") === "text" ? true : null,
      );
    });
  }
});
