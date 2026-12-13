import assert from "node:assert/strict";
import test from "node:test";
import {
  isValidChannelId,
  type PublishJob,
  resolveChannelSyncMode,
  type UpsertReceiptRequest,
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

test("PublishJob and UpsertReceiptRequest preserve Pol provenance, canonical cross-linking, and unified noteKey receipts", () => {
  const job: PublishJob = {
    jobId: "job-overseas-02",
    origin: "extension",
    surface: "studio",
    cityHost: "zuchiangmai.com",
    authorDid: "did:zu:alice",
    entityId: "city:zuchiangmai",
    draftId: "draft-01",
    noteKey: "20261209-longevity",
    eventId: "ev-longevity-roundtable",
    sourceRefs: ["arc:deck-01", "arc:quote-04"],
    contentCid: "bafkreiexample",
    loroFrontiers: [{ peer: "1029384756", counter: 42 }],
    canonicalSourceChannel: "substack",
    targets: [
      { id: "acc-substack", channel: "substack", expectedHandle: "zuchiangmai" },
      { id: "acc-x-city", channel: "x", expectedHandle: "@zuchiangmai" },
      { id: "acc-x-alice", channel: "x", expectedHandle: "@alice" },
      { id: "acc-reddit", channel: "reddit", destinationSubtarget: "r/longevity" },
    ],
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
        appendCanonicalFrom: "substack",
        segments: [
          {
            text: "1/ Fasting glucose misses early metabolic drift by years.",
            media: [],
            fromRefs: ["arc:quote-04"],
          },
        ],
      },
      reddit: {
        mode: "customized",
        workKind: "short",
        destinationSubtarget: "r/longevity",
      },
    },
  };

  const receiptReq: UpsertReceiptRequest = {
    cityHost: "zuchiangmai.com",
    draftId: job.draftId,
    ...(job.noteKey ? { noteKey: job.noteKey } : {}),
    channel: "substack",
    publishedUrl: "https://zuchiangmai.substack.com/p/longevity-biomarkers",
    activeHandle: "zuchiangmai",
    owner: "city",
    ...(job.eventId ? { eventId: job.eventId } : {}),
    ...(job.sourceRefs ? { sourceRefs: job.sourceRefs } : {}),
    archiveDraftWhenComplete: false,
    publishedAt: 1796818800000,
  };

  assert.equal(job.canonicalSourceChannel, "substack");
  assert.equal(resolveChannelSyncMode(job.overrides?.["x-article"]), "synced");
  assert.equal(job.overrides?.x?.appendCanonicalFrom, "substack");
  assert.equal(job.overrides?.reddit?.destinationSubtarget, "r/longevity");
  assert.equal(receiptReq.archiveDraftWhenComplete, false);
});
