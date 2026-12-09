import assert from "node:assert/strict";
import test from "node:test";
import { isValidChannelId, type PublishJob, resolveChannelSyncMode } from "../src/contracts/composer.ts";

test("isValidChannelId accepts lowercase hyphenated channel ids and rejects malformed values", () => {
  assert.equal(isValidChannelId("x-article"), true);
  assert.equal(isValidChannelId("wechat-mp"), true);
  assert.equal(isValidChannelId("rednote"), true);
  assert.equal(isValidChannelId("substack"), true);
  assert.equal(isValidChannelId(""), false);
  assert.equal(isValidChannelId("WeChat"), false);
  assert.equal(isValidChannelId("-bad"), false);
  assert.equal(isValidChannelId("a".repeat(40)), false);
});

test("PublishJob supports Loro frontiers, Synced vs Customized channel overrides, and web or agent origins", () => {
  const job: PublishJob = {
    jobId: "job-01",
    origin: "web",
    cityHost: "zuchiangmai.com",
    authorDid: "did:zu:alice",
    expectedHandle: "@zuchiangmai",
    draftId: "draft-01",
    contentCid: "bafkreiexample",
    loroFrontiers: [{ peer: "1029384756", counter: 42 }],
    targets: ["x-article", "wechat-mp", "rednote"],
    work: {
      kind: "article",
      title: "Metabolic Biomarkers Roundtable",
      lead: "Quarterly ApoB and post-meal glucose observations.",
      cleanHtml: "<h2>Cohort Findings</h2><p>Post-meal recovery slope predicts drift.</p>",
      plainText: "Cohort Findings\n\nPost-meal recovery slope predicts drift.",
      links: [{ index: 1, label: "Cohort Paper", url: "https://example.org/paper" }],
      figures: [],
    },
    overrides: {
      rednote: {
        mode: "customized",
        baseFrontiers: [{ peer: "1029384756", counter: 40 }],
        title: "90-Day Glucose Drift",
        appendMedicalDisclaimer: true,
        excludedCids: ["bafkreiqrslide"],
      },
    },
  };
  assert.equal(job.targets.length, 3);
  assert.equal(resolveChannelSyncMode(job.overrides?.["x-article"]), "synced");
  assert.equal(resolveChannelSyncMode(job.overrides?.rednote), "customized");
  assert.equal(job.overrides?.rednote?.title, "90-Day Glucose Drift");
});
