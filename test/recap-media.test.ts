import test from "node:test";
import assert from "node:assert/strict";
import type { AssetRef, PublishJob } from "../src/contracts/composer.ts";
import { resolveDeliveryForChannel } from "../src/core/format-engine.ts";
import { prepareSlideImages } from "../src/core/recap-media.ts";
import { resolveSlideVisualUrl } from "../src/core/deck-article.ts";
import { localMediaCacheUrl, resolveMaterialPreviewUrl } from "../src/core/pol-bridge.ts";
import { resolveAssetToFile, serializeFileForPage } from "../src/core/asset-resolver.ts";

const slide: AssetRef = {
  cid: "slide-1", name: "Slide.svg", fromRef: "arc:talk", alt: "Slide 1", mime: "image/svg+xml",
  source: { kind: "url", url: "/slide" }, size: 1200,
};
const photo: AssetRef = { ...slide, cid: "photo", mime: "image/jpeg", name: "Picture.jpg" };
const job: PublishJob = {
  jobId: "1", origin: "extension", cityHost: "city.example.org", authorDid: "did:zu:editor", entityId: "city",
  draftId: "story",
  contentCid: "rev",
  targets: [
    { id: "acc-x", channel: "x" },
    { id: "acc-medium", channel: "medium" },
  ],
  work: {
    kind: "article", title: "Story", cleanHtml: "<p>Hello</p>", plainText: "Hello", links: [],
    cover: slide,
    deckSections: [{ slide: 1, timeMs: 0, text: "Hello", imageCid: slide.cid, imageMime: slide.mime }],
    figures: [{ asset: photo, blockIndex: 0, gallery: [slide], caption: "Talk" }],
    shortSegments: [{ text: "Hello", media: [slide] }],
  },
  overrides: { x: { mode: "customized", extraAssets: [slide], excludedCids: ["slide-1"] } },
};

test("one SVG becomes one local PNG across every placement and override while retaining provenance", async () => {
  let calls = 0;
  const prepared = await prepareSlideImages(job, async (asset) => {
    calls++;
    return { ...asset, mime: "image/png", name: "Slide.png", cid: "png-1" };
  });
  assert.equal(calls, 1);
  assert.equal(prepared.work.kind, "article");
  if (prepared.work.kind !== "article") return;
  assert.equal(prepared.work.cover?.mime, "image/png");
  assert.equal(prepared.work.cover?.fromRef, "arc:talk");
  assert.equal(prepared.work.figures[0]?.asset, photo);
  assert.equal(prepared.work.figures[0]?.gallery?.[0]?.cid, "png-1");
  assert.equal(prepared.work.shortSegments?.[0]?.media[0]?.cid, "png-1");
  assert.equal(prepared.overrides?.x?.extraAssets?.[0]?.cid, "png-1");
  assert.deepEqual(prepared.overrides?.x?.excludedCids, ["png-1"]);
  assert.equal(prepared.work.deckSections?.[0]?.imageCid, "png-1");
  assert.equal(prepared.work.deckSections?.[0]?.imageMime, "image/png");
  assert.ok(prepared.overrides?.x);
  const delivery = resolveDeliveryForChannel("x", prepared.work, { override: prepared.overrides.x });
  assert.equal(delivery.kind, "thread");
  assert.deepEqual(delivery.segments.flatMap((segment) => segment.media.map((asset) => asset.cid)), [photo.cid]);
  assert.equal(slide.mime, "image/svg+xml");
});

test("failed rendering and raw SVG files never go through a platform transfer", async () => {
  await assert.rejects(() => prepareSlideImages(job, async () => { throw new Error("broken"); }));
  await assert.rejects(() => serializeFileForPage(new File(["<svg/>"], "s.svg", { type: "image/svg+xml" })));
});

test("an absent local cache key never becomes a preview or external file request", async () => {
  const missing: AssetRef = {
    ...photo, cid: "local-miss", source: { kind: "url", url: localMediaCacheUrl("local-miss") },
  };
  const fetchBefore = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw new Error("Unexpected external request");
  };
  try {
    await assert.rejects(() => resolveAssetToFile(missing));
    assert.equal(calls, 0);
    const bridged = await resolveAssetToFile(missing, undefined, {
      readBlobBytes: async () => new Uint8Array([1, 2, 3]),
    });
    assert.equal(bridged.size, 3);
    assert.equal(await resolveSlideVisualUrl(1, new Map([[1, missing]])), null);
    assert.equal(await resolveMaterialPreviewUrl({
      id: "photo", ref: "arc:photo", kind: "image", pool: "archive", title: "Photo", asset: missing,
    }), null);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = fetchBefore;
  }
});
