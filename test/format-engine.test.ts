import assert from "node:assert/strict";
import test from "node:test";
import type { ArticleWork, AssetRef, VideoWork } from "../src/contracts/composer.ts";
import {
  buildArticlePayload,
  buildCarouselPayload,
  buildVideoPayload,
  computeReverseImageInsertions,
  deriveThreadFromArticle,
  editThreadSegments,
  injectCanonicalLinkIntoTail,
  resolveDeliveryForChannel,
  selectBestAspectSource,
  THREAD_SEPARATOR,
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

test("edited and unedited threads remove excluded media even from saved segments and place added media once", () => {
  const keep = makeAsset("kept", "arc:kept");
  const removed = makeAsset("removed", "arc:removed");
  const extra = makeAsset("extra", "arc:extra");
  const segments = [
    { text: "First", media: [removed, keep], fromRefs: ["arc:removed", "arc:notes"] },
    { text: "Second", media: [removed] },
  ];
  const short = { kind: "short" as const, segments, tags: [] };
  const article = { ...SAMPLE_ARTICLE, shortSegments: segments };
  for (const channel of ["x", "bsky", "threads", "farcaster"]) {
    for (const work of [short, article]) {
      for (const edit of [{}, { segments }]) {
        const delivery = resolveDeliveryForChannel(channel, work, {
          maxMediaPerSegment: 2,
          override: {
            mode: "customized",
            excludedCids: ["removed"],
            extraAssets: [extra, keep, removed],
            ...edit,
          },
        });
        assert.equal(delivery.kind, "thread");
        assert.deepEqual(delivery.segments.flatMap((s) => s.media.map((m) => m.cid)), ["kept", "extra"]);
        assert.equal(delivery.sourceRefs.includes("arc:removed"), false);
        assert.ok(delivery.sourceRefs.includes("arc:notes"));
        assert.ok(delivery.sourceRefs.includes("arc:extra"));
      }
    }
  }
  assert.equal(segments[0]?.media.length, 2);
});

test("edited threads split again after a long edit, preserving text, attachment position and the final link", () => {
  const first = "A".repeat(263) + "🙂".repeat(16);
  const last = "B".repeat(250);
  const url = "https://example.org/p/demo";
  const segments = [
    { text: "1/2 " + first, media: [makeAsset("a", "arc:a")] },
    { text: "2/2 " + last, media: [makeAsset("b", "arc:b")] },
  ];
  const short = { kind: "short" as const, segments, tags: [] };
  for (const work of [short, SAMPLE_ARTICLE]) {
    const delivery = resolveDeliveryForChannel("x", work, {
      maxSegmentChars: 280,
      override: { mode: "customized", segments, tags: ["Zuzalu"], appendCanonicalFrom: "substack" },
      canonicalUrl: url,
    });
    assert.equal(delivery.kind, "thread");
    assert.ok(delivery.segments.length >= 3);
    for (const [i, segment] of delivery.segments.entries()) {
      const suffix = i === delivery.segments.length - 1 ? " #Zuzalu" : "";
      assert.ok(segment.text.length + suffix.length <= 280);
      assert.doesNotMatch(segment.text, /[\uD800-\uDFFF]/u);
    }
    assert.ok(delivery.segments.at(-1)?.text.includes(url));
    assert.equal(delivery.segments[0]?.media[0]?.cid, "a");
    assert.ok(delivery.segments.some((seg) => seg.text.includes("BBB") && seg.media[0]?.cid === "b"));
    assert.equal(delivery.segments.map((seg) => seg.text.replace(/^\d+\/\d+ /, "")).join("").startsWith(first + last), true);
  }
});

test("removing an article image also removes gallery copies and raw HTML while retaining adjacent pictures", () => {
  const removed = makeAsset("hidden-image", "arc:hidden");
  const keep = makeAsset("kept", "arc:kept");
  const extra = makeAsset("extra", "arc:extra");
  const work = {
    ...SAMPLE_ARTICLE, cover: removed,
    figures: [
      { asset: removed, blockIndex: 0, gallery: [keep], caption: "Hidden caption" },
      { asset: extra, blockIndex: 1, gallery: [removed] },
    ],
  };
  const override = {
    mode: "customized" as const,
    bodyHtml: '<p>Body<img data-cid="hidden-image" src="blob:hidden-image"></p>',
    excludedCids: ["hidden-image"],
    extraAssets: [extra, removed, makeAsset("new", "arc:new")],
  };
  const article = buildArticlePayload(work, override);
  assert.equal(article.cover, undefined);
  assert.doesNotMatch(JSON.stringify(article), /hidden-image|Hidden caption/);
  assert.deepEqual(article.inlineFigures.map((f) => f.asset.cid), ["kept", "extra", "new"]);
  assert.deepEqual(article.orderedFigures.map((f) => f.asset.cid), ["kept", "extra", "new"]);
  assert.deepEqual(article.sourceRefs, ["arc:kept", "arc:extra", "arc:new"]);
  const fromShort = buildArticlePayload({
    kind: "short", segments: [{ text: "Body", media: [removed, keep] }], tags: [],
  }, override);
  assert.doesNotMatch(JSON.stringify(fromShort), /hidden-image/);
  assert.equal(fromShort.cover?.cid, "kept");
  assert.deepEqual(fromShort.inlineFigures.map((f) => f.asset.cid), ["extra", "new"]);
});

test("media exclusions happen before segment limits and X reserves room for trailing tags", () => {
  const tags = ["Zuzalu", "ZuChiangMai"];
  const media = ["a", "b", "c"].map((cid) => makeAsset(cid, "arc:" + cid));
  const segments = [{ text: "a".repeat(271), media }];
  const result = resolveDeliveryForChannel("x", { kind: "short", segments, tags }, {
    maxSegmentChars: 280, maxMediaPerSegment: 2, override: { mode: "customized", excludedCids: ["a"] },
  });
  assert.equal(result.kind, "thread");
  assert.deepEqual(result.segments.flatMap((s) => s.media.map((m) => m.cid)), ["b", "c"]);
  const sent = result.segments.at(-1)?.text + " #Zuzalu #ZuChiangMai";
  assert.ok(sent.length <= 280);
});

test("typing one character in a thread keeps every post and its own pictures", () => {
  const segments = Array.from({ length: 13 }, (_, i) => ({
    text: String(i + 1) + "/13 Section " + i,
    media: [makeAsset("pic-" + i, "arc:" + i)],
  }));
  const text = segments.map((seg) => seg.text).join(THREAD_SEPARATOR) + "!";
  const edit = editThreadSegments(text, segments);
  assert.equal(edit.map((seg) => seg.text).join(THREAD_SEPARATOR), text);
  const delivery = resolveDeliveryForChannel("x", { kind: "short", segments, tags: [] }, {
    override: { mode: "customized", segments: edit },
  });
  assert.equal(delivery.kind, "thread");
  assert.equal(delivery.segments.length, 13);
  assert.deepEqual(delivery.segments.map((seg) => seg.media), segments.map((seg) => seg.media));
  assert.equal(delivery.segments[12]?.text, "13/13 Section 12!");
  assert.deepEqual(editThreadSegments("Merged", edit)[0]?.media, segments.flatMap((s) => s.media));
});

test("thread editing keeps dates, overflow pictures and a fitting canonical URL", () => {
  const media = Array.from({ length: 5 }, (_, i) => makeAsset("photo-" + i, "arc:" + i));
  const segments = [{ text: "12/31 Zuzalu gathering", media }];
  const delivery = resolveDeliveryForChannel("x", { kind: "short", segments, tags: [] }, {
    override: { mode: "customized", segments, extraAssets: [makeAsset("photo-5", "arc:5")] },
  });
  assert.equal(delivery.kind, "thread");
  assert.equal(delivery.segments[0]?.text, "1/2 12/31 Zuzalu gathering");
  assert.deepEqual(delivery.segments.map((s) => s.media.length), [4, 2]);
  const url = "https://example.org/p/" + "a".repeat(240);
  const tail = injectCanonicalLinkIntoTail(segments, url, 280).at(-1)?.text ?? "";
  assert.ok(tail.length <= 280 && tail.includes(url));
});
