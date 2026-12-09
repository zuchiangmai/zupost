import assert from "node:assert/strict";
import test from "node:test";
import {
  isValidChannelId,
  type PublishJob,
  resolveChannelSyncMode,
  V1_OVERSEAS_CHANNELS,
  V2_RESERVED_CHANNELS,
} from "../src/contracts/composer.ts";

test("V1 overseas and V2 reserved channel identifiers conform to CHANNEL_ID_PATTERN", () => {
  for (const ch of V1_OVERSEAS_CHANNELS) {
    assert.equal(isValidChannelId(ch), true);
  }
  for (const ch of V2_RESERVED_CHANNELS) {
    assert.equal(isValidChannelId(ch), true);
  }
  assert.equal(isValidChannelId(""), false);
  assert.equal(isValidChannelId("LinkedIn"), false);
  assert.equal(isValidChannelId("-bad"), false);
});

test("PublishJob bridges zuchiangmai identity, source material refs, Loro frontiers, and overseas multi-format overrides", () => {
  const job: PublishJob = {
    jobId: "job-overseas-01",
    origin: "extension",
    surface: "studio",
    cityHost: "zuchiangmai.com",
    authorDid: "did:zu:alice",
    entityId: "city:zuchiangmai",
    expectedHandles: {
      "x-article": "@zuchiangmai",
      x: "@zuchiangmai",
      substack: "zuchiangmai",
      linkedin: "zuchiangmai",
    },
    draftId: "draft-01",
    eventId: "ev-longevity-roundtable",
    sourceRefs: ["arc:deck-01", "arc:quote-04"],
    contentCid: "bafkreiexample",
    loroFrontiers: [{ peer: "1029384756", counter: 42 }],
    targets: ["x-article", "substack", "medium", "x", "linkedin", "bsky", "threads"],
    work: {
      kind: "article",
      title: "Longevity Biomarkers in Clinical Practice",
      lead: "Quarterly ApoB and post-meal glucose observations.",
      cleanHtml: "<h2>Cohort Findings</h2><p>Post-meal recovery slope predicts drift.</p>",
      plainText: "Cohort Findings\n\nPost-meal recovery slope predicts drift.",
      links: [{ index: 1, label: "Cohort Paper", url: "https://example.org/paper" }],
      figures: [],
    },
    overrides: {
      x: {
        mode: "customized",
        workKind: "short",
        segments: [
          { text: "1/ Fasting glucose misses early metabolic drift by years.", media: [] },
          { text: "2/ Pairing quarterly ApoB with 14-day post-meal curves changes prevention.", media: [] },
        ],
      },
    },
  };
  assert.equal(job.targets.length, 7);
  assert.equal(resolveChannelSyncMode(job.overrides?.["x-article"]), "synced");
  assert.equal(resolveChannelSyncMode(job.overrides?.x), "customized");
  assert.equal(job.overrides?.x?.workKind, "short");
});
