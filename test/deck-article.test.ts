import assert from "node:assert/strict";
import test from "node:test";
import {
  buildResolvedDeckChapters,
  convertDeckToManuscript,
  findMatchingCityDraftForDeck,
} from "../src/core/deck-article.ts";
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
  const deckItem = demo.materials.find((m) => m.kind === "deck");
  assert.ok(deckItem);

  const matched = findMatchingCityDraftForDeck(deckItem, demo.drafts);
  assert.ok(matched);

  const chapters = buildResolvedDeckChapters({ item: deckItem, matchedDraft: matched });
  assert.equal(chapters.length, 4);
  assert.equal(chapters[0]?.slide, 1);
  assert.equal(chapters[1]?.slide, 2);
  assert.equal(chapters[1]?.timeLabel, "02:15");
  assert.ok(chapters[1]?.heading.includes("餐后两小时"));

  const converted = await convertDeckToManuscript({
    item: deckItem,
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
