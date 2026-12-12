import test from "node:test";
import assert from "node:assert/strict";
import type { AssetRef, PublishJob } from "../src/contracts/composer.ts";
import { prepareSlideImages } from "../src/core/recap-media.ts";
import { serializeFileForPage } from "../src/core/asset-resolver.ts";

const slide: AssetRef = {
  cid: "slide-1", name: "Slide.svg", fromRef: "arc:talk", alt: "Slide 1", mime: "image/svg+xml",
  source: { kind: "url", url: "/slide" }, size: 1200,
};
const photo: AssetRef = { ...slide, cid: "photo", mime: "image/jpeg", name: "Picture.jpg" };
const job: PublishJob = {
  jobId: "1", origin: "extension", cityHost: "city.example.org", authorDid: "did:zu:editor", entityId: "city",
  draftId: "story", contentCid: "rev", targets: ["x", "medium"],
  work: {
    kind: "article", title: "Story", cleanHtml: "<p>Hello</p>", plainText: "Hello", links: [],
    cover: slide,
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
  assert.equal(slide.mime, "image/svg+xml");
});

test("failed rendering and raw SVG files never go through a platform transfer", async () => {
  await assert.rejects(() => prepareSlideImages(job, async () => { throw new Error("broken"); }));
  await assert.rejects(() => serializeFileForPage(new File(["<svg/>"], "s.svg", { type: "image/svg+xml" })));
});
