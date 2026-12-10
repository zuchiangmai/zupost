import assert from "node:assert/strict";
import test from "node:test";
import type { ArticleWork, AssetRef, VideoWork } from "../src/contracts/composer.ts";
import {
  buildArticlePayload,
  buildCarouselPayload,
  buildVideoPayload,
  computeReverseImageInsertions,
  deriveThreadFromArticle,
  resolveDeliveryForChannel,
  selectBestAspectSource,
  VIDEO_INLINE_LIMIT_BYTES,
} from "../src/core/format-engine.ts";

function makeAsset(cid: string, fromRef: string, size = 1024): AssetRef {
  return {
    cid,
    name: `${cid}.jpg`,
    mime: "image/jpeg",
    size,
    origin: "archive",
    fromRef,
    source: { kind: "url", url: `https://zuchiangmai.com/media/${cid}.jpg` },
    aspectCrops: {
      "4:5": { kind: "url", url: `https://zuchiangmai.com/media/${cid}-4x5.jpg` },
      "16:9": { kind: "url", url: `https://zuchiangmai.com/media/${cid}-16x9.jpg` },
    },
  };
}

const SAMPLE_ARTICLE: ArticleWork = {
  kind: "article",
  title: "Longevity Biomarkers in Clinical Practice",
  lead: "Field notes on post-meal glucose curves and ApoB thresholds.",
  cover: makeAsset("cid-cover", "arc:deck-01"),
  cleanHtml: "<p>First finding.</p><h2>Cohort</h2><p>Second finding.</p>",
  plainText:
    "Annual fasting glucose panels miss early metabolic drift by years.\n\nPairing quarterly ApoB checks with two-week post-meal continuous glucose curves catches slope changes early.",
  links: [{ index: 1, label: "Cohort Paper", url: "https://example.org/paper" }],
  figures: [
    { blockIndex: 1, asset: makeAsset("cid-fig-1", "arc:deck-01") },
    { blockIndex: 4, asset: makeAsset("cid-fig-2", "arc:photo-02") },
    { blockIndex: 2, asset: makeAsset("cid-fig-3", "arc:quote-03") },
  ],
};

test("article pipeline sorts inline image placements in descending blockIndex order and preserves provenance", () => {
  const reverse = computeReverseImageInsertions(SAMPLE_ARTICLE.figures);
  assert.deepEqual(
    reverse.map((r) => r.blockIndex),
    [4, 2, 1],
  );
  const article = buildArticlePayload(SAMPLE_ARTICLE, {
    mode: "customized",
    excludedCids: ["cid-fig-2"],
  });
  assert.deepEqual(
    article.reverseFigures.map((r) => r.asset.cid),
    ["cid-fig-3", "cid-fig-1"],
  );
  assert.equal(article.sourceRefs.includes("arc:deck-01"), true);
  assert.equal(article.sourceRefs.includes("arc:photo-02"), false);
});

test("thread pipeline auto-splits article under platform char cap and injects Wave-1 canonical link into tail", () => {
  const thread = deriveThreadFromArticle(SAMPLE_ARTICLE, {
    maxChars: 280,
    override: {
      mode: "customized",
      appendCanonicalFrom: "substack",
    },
    canonicalUrl: "https://zuchiangmai.substack.com/p/longevity-biomarkers",
  });
  assert.equal(thread.kind, "thread");
  assert.ok(thread.segments.length >= 2);
  const lastText = thread.segments.at(-1)?.text ?? "";
  assert.ok(lastText.includes("https://zuchiangmai.substack.com/p/longevity-biomarkers"));
});

test("carousel pipeline picks 4:5 aspect crop for Instagram and supports native PDF deck for LinkedIn", () => {
  const best45 = selectBestAspectSource(makeAsset("cid-ig", "arc:p1"), "4:5");
  assert.deepEqual(best45, { kind: "url", url: "https://zuchiangmai.com/media/cid-ig-4x5.jpg" });

  const pdfAsset: AssetRef = {
    cid: "cid-deck-pdf",
    name: "roundtable-deck.pdf",
    mime: "application/pdf",
    size: 4096,
    origin: "archive",
    fromRef: "arc:deck-01",
    source: { kind: "url", url: "https://zuchiangmai.com/media/roundtable-deck.pdf" },
  };
  const linkedin = buildCarouselPayload(SAMPLE_ARTICLE, {
    preferredAspect: "16:9",
    maxSlides: 9,
    override: {
      mode: "customized",
      deckPdf: pdfAsset,
      destinationSubtarget: "ZuChiangMai Organization Page",
    },
  });
  assert.equal(linkedin.kind, "carousel");
  assert.equal(linkedin.deckPdf?.cid, "cid-deck-pdf");
  assert.equal(linkedin.destinationSubtarget, "ZuChiangMai Organization Page");
});

test("video pipeline distinguishes small direct clips from large v2 stream uploads", () => {
  const shortClip: VideoWork = {
    kind: "video",
    title: "90-Second Roundtable Clip",
    description: "Short clip.",
    video: makeAsset("cid-short-mp4", "arc:vid-01", 4 * 1024 * 1024),
    tags: ["longevity"],
  };
  const resolvedShort = buildVideoPayload(shortClip, "16:9");
  assert.equal(resolvedShort.requiresStreamUpload, false);

  const fullTalk: VideoWork = {
    kind: "video",
    title: "Full 45-Minute Talk",
    description: "Long talk.",
    video: {
      cid: "cid-full-mp4",
      name: "talk.mp4",
      mime: "video/mp4",
      size: VIDEO_INLINE_LIMIT_BYTES + 1024,
      source: { kind: "stream", streamId: "stream-talk-01" },
    },
    tags: ["longevity"],
  };
  const resolvedFull = resolveDeliveryForChannel("youtube", fullTalk, {});
  assert.equal(resolvedFull.kind, "video");
  if (resolvedFull.kind === "video") {
    assert.equal(resolvedFull.requiresStreamUpload, true);
  }
});

test("x-long merges essay into a single unnumbered long post under 25000 chars and relays canonical link", () => {
  const longPost = resolveDeliveryForChannel("x-long", SAMPLE_ARTICLE, {
    maxSegmentChars: 25000,
    maxMediaPerSegment: 4,
    override: {
      mode: "customized",
      appendCanonicalFrom: "substack",
    },
    canonicalUrl: "https://zuchiangmai.substack.com/p/longevity-biomarkers",
  });
  assert.equal(longPost.kind, "thread");
  if (longPost.kind === "thread") {
    assert.equal(longPost.segments.length, 1);
    assert.equal(longPost.segments[0]?.text.startsWith("1/"), false);
    assert.ok(longPost.segments[0]?.text.includes("https://zuchiangmai.substack.com/p/longevity-biomarkers"));
    assert.ok((longPost.segments[0]?.media.length ?? 0) <= 4);
  }
});

test("short work converts cleanly when targeting x-article or linkedin-article", () => {
  const shortDraft = {
    kind: "short" as const,
    title: "Roundtable Note",
    segments: [
      { text: "First observation.", media: [makeAsset("cid-s1", "arc:s1")] },
      { text: "Second observation.", media: [makeAsset("cid-s2", "arc:s2")] },
    ],
    tags: [],
  };
  const xArt = resolveDeliveryForChannel("x-article", shortDraft, {});
  assert.equal(xArt.kind, "article");
  if (xArt.kind === "article") {
    assert.equal(xArt.title, "Roundtable Note");
    assert.equal(xArt.cover?.cid, "cid-s1");
    assert.equal(xArt.orderedFigures.length, 1);
  }
});
