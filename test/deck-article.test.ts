import assert from "node:assert/strict";
import test from "node:test";
import {
  buildResolvedDeckChapters,
  collectDeckSlideImageMap,
  convertDeckToManuscript,
  resolveDeckSlideFileRef,
  findMatchingCityDraftForDeck,
  formatDeckLangLabel,
  getDeckAvailableLangs,
  pickDefaultDeckLang,
} from "../src/core/deck-article.ts";
import { collectVenueCuratedAssets } from "../src/core/format-engine.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";
import { normalizeCityAssetUrl } from "../src/core/pol-bridge.ts";

test("normalizeCityAssetUrl resolves relative city media paths against https cityHost", () => {
  assert.equal(
    normalizeCityAssetUrl("/.well-known/pol-social/media/bafkrei123.jpg", "zuchiangmai.com"),
    "https://zuchiangmai.com/.well-known/pol-social/media/bafkrei123.jpg",
  );
  assert.equal(
    normalizeCityAssetUrl("/.well-known/pol-social/media/bafkrei123.jpg", "127.0.0.1:4100"),
    "http://127.0.0.1:4100/.well-known/pol-social/media/bafkrei123.jpg",
  );
  assert.equal(
    normalizeCityAssetUrl("data:image/png;base64,AAAA", "zuchiangmai.com"),
    "data:image/png;base64,AAAA",
  );
});

test("buildResolvedDeckChapters and convertDeckToManuscript produce multi-chapter essay with cover and inline slides", async () => {
  const demo = buildDemoCityBundle();
  const replayItem = demo.materials.find((m) => m.workKind === "replay");
  assert.ok(replayItem);
  assert.equal(findMatchingCityDraftForDeck(replayItem, demo.drafts), undefined);

  const recapItem = demo.materials.find((m) => m.workKind === "recap");
  assert.ok(recapItem);

  const matched = findMatchingCityDraftForDeck(recapItem, demo.drafts);
  assert.ok(matched);

  const chapters = buildResolvedDeckChapters({ item: recapItem, matchedDraft: matched });
  assert.equal(chapters.length, 4);
  assert.equal(chapters[0]?.slide, 1);
  assert.equal(chapters[1]?.slide, 2);
  assert.equal(chapters[1]?.timeLabel, "02:15");
  assert.ok(chapters[1]?.heading.includes("餐后两小时"));

  const converted = await convertDeckToManuscript({
    item: recapItem,
    matchedDraft: matched,
    preloadedChapters: chapters,
  });

  assert.equal(converted.title, "90 天血糖与 ApoB 核心结论");
  assert.ok(converted.coverMedia);
  assert.equal(converted.coverMedia.page, 1);
  assert.equal(converted.attachedMedia.length, 4);
  assert.ok(converted.bodyHtml.includes("<h2>餐后两小时回落斜率对照</h2>"));
  assert.ok(converted.bodyHtml.includes('data-cid="cid-deck1-s2"'));
  assert.ok(converted.bodyHtml.includes('data-slide="2"'));
  assert.ok(converted.bodyHtml.includes('data-slide="3"'));
  assert.ok(converted.bodyHtml.includes('data-slide="4"'));
  assert.ok(converted.shortSegments.length >= 3);
});

test("20-page PDF deck with pre-extracted chapters converts in under 350ms without blocking on full PDF download", async () => {
  const sections = Array.from({ length: 20 }, (_, idx) => ({
    slide: idx + 1,
    t: idx * 60_000,
    timeMs: idx * 60_000,
    text: `Chapter ${idx + 1}: Sleep and neural plasticity findings.`,
    paragraphs: [`Chapter ${idx + 1}: Sleep and neural plasticity findings.`],
    imageCid: `bafkreislide${String(idx + 1).padStart(2, "0")}`,
    imageMime: "image/jpeg",
  }));

  const startMs = Date.now();
  const converted = await convertDeckToManuscript({
    item: {
      id: "sleep-deck-20p",
      ref: "archive:sleep-deck-20p",
      pool: "archive",
      kind: "deck",
      title: "Sleep & Cognitive Performance | Sleep Week",
      deckPages: 20,
      asset: {
        cid: "bafybeihuge30mbpdf",
        name: "sleep-week.pdf",
        mime: "application/pdf",
        size: 32_000_000,
        origin: "archive",
        source: { kind: "url", url: "/.well-known/pol-social/media/bafybeihuge30mbpdf.pdf" },
      },
    },
    matchedDraft: {
      id: "archive:sleep-deck-20p",
      format: "article",
      title: "Sleep & Cognitive Performance | Sleep Week",
      lead: "Memory, focus, and decision-making",
      plainText: "Sleep and neural plasticity findings.",
      mediaCount: 20,
      updatedAt: Date.now(),
      deckSections: sections,
    },
    cityHost: "zuchiangmai.com",
  });
  const elapsedMs = Date.now() - startMs;

  assert.ok(elapsedMs < 350, `expected <350ms conversion, got ${elapsedMs}ms`);
  assert.ok(converted.coverMedia);
  assert.equal(converted.attachedMedia.length, 20);
  assert.ok(converted.bodyHtml.includes('data-cid="bafkreislide02"'));
});

test("multi-language deck articles let ZuPost switch between original, zh-Hans, and en and convert in the chosen language", async () => {
  const deckItem = {
    id: "deck-multilang",
    ref: "archive:deck-multilang",
    pool: "archive" as const,
    kind: "deck" as const,
    title: "Sleep & Memory",
    deckPages: 2,
  };
  const matchedDraft = {
    id: "archive:deck-multilang",
    format: "article" as const,
    title: "Sleep & Memory",
    lead: "",
    plainText: "Original text",
    mediaCount: 2,
    updatedAt: Date.now(),
    articleLangs: ["original", "zh-Hans", "en"],
    deckArticles: {
      original: [
        { slide: 1, timeMs: 0, text: "Original bilingual opener.", paragraphs: ["Original bilingual opener."], imageCid: "cid-s1", imageMime: "image/jpeg" },
        { slide: 2, timeMs: 30_000, text: "Original slide two.", paragraphs: ["Original slide two."], imageCid: "cid-s2", imageMime: "image/jpeg" },
      ],
      "zh-Hans": [
        { slide: 1, timeMs: 0, text: "中文整理稿第一页：深度睡眠巩固记忆。", paragraphs: ["中文整理稿第一页：深度睡眠巩固记忆。"], imageCid: "cid-s1", imageMime: "image/jpeg" },
        { slide: 2, timeMs: 30_000, text: "中文整理稿第二页：快速眼动提升专注。", paragraphs: ["中文整理稿第二页：快速眼动提升专注。"], imageCid: "cid-s2", imageMime: "image/jpeg" },
      ],
      en: [
        { slide: 1, timeMs: 0, text: "English polished slide one: Deep sleep consolidates memory.", paragraphs: ["English polished slide one: Deep sleep consolidates memory."], imageCid: "cid-s1", imageMime: "image/jpeg" },
        { slide: 2, timeMs: 30_000, text: "English polished slide two: REM boosts focus.", paragraphs: ["English polished slide two: REM boosts focus."], imageCid: "cid-s2", imageMime: "image/jpeg" },
      ],
    },
  };

  const langs = getDeckAvailableLangs(matchedDraft);
  assert.deepEqual(langs, ["original", "zh-Hans", "en"]);
  assert.equal(pickDefaultDeckLang(langs, "zh-Hans"), "zh-Hans");
  assert.equal(pickDefaultDeckLang(langs, "en"), "en");
  assert.equal(formatDeckLangLabel("original", "zh-Hans"), "原文");
  assert.equal(formatDeckLangLabel("zh-Hans", "en"), "中文");
  assert.equal(formatDeckLangLabel("en", "zh-Hans"), "English");

  const zhEssay = await convertDeckToManuscript({
    item: deckItem,
    matchedDraft,
    selectedLang: "zh-Hans",
  });
  assert.match(zhEssay.plainText, /中文整理稿第一页/);
  assert.equal(zhEssay.plainText.includes("English polished"), false);

  const enEssay = await convertDeckToManuscript({
    item: deckItem,
    matchedDraft,
    selectedLang: "en",
  });
  assert.match(enEssay.plainText, /English polished slide one/);
  assert.equal(enEssay.plainText.includes("中文整理稿"), false);
});

test("19-page deck with single slide-1 section distributes multiple slides across the essay body", async () => {
  const paragraphs = Array.from({ length: 24 }, (_, idx) => `Paragraph ${idx + 1} discussing power naps and daytime recovery.`);
  const renderedCalls: number[] = [];
  const fakeDeck = {
    count: 19,
    ratio: 9 / 16,
    slideTexts: new Map<number, string>([[1, "Power Naps"], [2, "Adenosine Clearance"]]),
    async drawToCanvas() {},
    async renderSlideJpeg(page: number) {
      renderedCalls.push(page);
      return { bytes: new Uint8Array([0xff, 0xd8, page, 0xd9]), width: 1280, height: 720 };
    },
    close() {},
  };

  const converted = await convertDeckToManuscript({
    item: {
      id: "deck-single-section-19p",
      ref: "archive:deck-single-section-19p",
      pool: "archive",
      kind: "deck",
      title: "Power_Naps_Daytime_Recovery",
      deckPages: 19,
    },
    matchedDraft: {
      id: "archive:deck-single-section-19p",
      format: "article",
      title: "Power_Naps_Daytime_Recovery",
      lead: "",
      plainText: paragraphs.join("\n\n"),
      mediaCount: 1,
      updatedAt: Date.now(),
      deckSections: [
        {
          slide: 1,
          timeMs: 0,
          text: paragraphs.join("\n\n"),
          paragraphs,
        },
      ],
    },
    openedDeck: fakeDeck,
    cityHost: "zuchiangmai.com",
  });

  assert.ok(converted.coverMedia);
  assert.ok(converted.attachedMedia.length >= 16, `expected >=16 slides, got ${converted.attachedMedia.length}`);
  assert.ok(renderedCalls.length >= 16);
  const inlineImgMatches = converted.bodyHtml.match(/<img\b/gi) ?? [];
  assert.ok(inlineImgMatches.length >= 15, `expected >=15 inline images in bodyHtml, got ${inlineImgMatches.length}`);
});

for (const mime of ["application/pdf", "application/vnd.openxmlformats-officedocument.presentationml.presentation"]) {
  test("only rendered slide JPEGs are attached for a single " + mime + " document", async () => {
    const doc = {
      cid: "doc", mime, name: "File", size: 40, source: { kind: "url", url: "/doc" },
    } as const;
    const item = {
      id: "deck", ref: "arc:deck", pool: "archive", kind: "deck", title: "Deck", docAsset: doc,
      thumbCid: "doc", thumbMime: mime,
    } as const;
    const draft = {
      id: "deck", format: "article", origin: "archive-deck", title: "Slides", lead: "", plainText: "First",
      assets: [doc], mediaCount: 1, updatedAt: 1,
      deckSections: [{ slide: 1, text: "First", timeMs: 0, imageCid: "doc" }],
    } as const;
    assert.deepEqual(resolveDeckSlideFileRef(item, draft), { cid: "doc", mime });
    assert.equal(collectDeckSlideImageMap(item, draft).size, 0);
    assert.deepEqual(collectVenueCuratedAssets(undefined, draft), []);
    const calls: number[] = [];
    const converted = await convertDeckToManuscript({
      item, matchedDraft: draft,
      openedDeck: {
        count: 2, ratio: 0.75, slideTexts: new Map(),
        async drawToCanvas() {},
        async renderSlideJpeg(page) {
          calls.push(page);
          return { bytes: new Uint8Array([255, 216, page, 217]), width: 1280, height: 960 };
        },
        close() {},
      },
    });
    assert.deepEqual(calls, [1, 2]);
    assert.deepEqual(converted.attachedMedia.map((m) => m.asset.mime), ["image/jpeg", "image/jpeg"]);
    assert.ok(!converted.bodyHtml.includes('data-cid="doc"'));
  });
}
