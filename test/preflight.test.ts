import assert from "node:assert/strict";
import test from "node:test";
import { getComposerAdapter } from "../src/adapters/registry.ts";
import type { PreflightHook, PublishJob } from "../src/contracts/composer.ts";
import { runChannelPreflight } from "../src/core/preflight.ts";

const BASE_JOB: PublishJob = {
  jobId: "job-preflight-01",
  origin: "extension",
  cityHost: "zuchiangmai.com",
  authorDid: "did:zu:alice",
  entityId: "city:zuchiangmai",
  draftId: "draft-01",
  contentCid: "cid-01",
  targets: [
    { id: "acc-x", channel: "x", expectedHandle: "@zuchiangmai" },
    { id: "acc-instagram", channel: "instagram", expectedHandle: "@zuchiangmai" },
    { id: "acc-reddit", channel: "reddit" },
  ],
  work: {
    kind: "article",
    title: "Longevity Roundtable",
    cleanHtml: "<p>No images attached yet.</p>",
    plainText: "No images attached yet.",
    links: [],
    figures: [],
  },
};

test("preflight catches handle mismatch, missing Instagram visual media, and missing Reddit subreddit", () => {
  const xAdapter = getComposerAdapter("x");
  const igAdapter = getComposerAdapter("instagram");
  const redditAdapter = getComposerAdapter("reddit");
  assert.ok(xAdapter && igAdapter && redditAdapter);

  const xIssues = runChannelPreflight({
    job: BASE_JOB,
    adapter: xAdapter,
    session: { channel: "x", signedIn: true, activeHandle: "@alice_personal" },
  });
  assert.equal(xIssues[0]?.code, "account-mismatch");

  const igIssues = runChannelPreflight({
    job: BASE_JOB,
    adapter: igAdapter,
    session: { channel: "instagram", signedIn: true, activeHandle: "@zuchiangmai" },
  });
  assert.equal(igIssues[0]?.code, "missing-visual");

  const redditIssues = runChannelPreflight({
    job: BASE_JOB,
    adapter: redditAdapter,
    session: { channel: "reddit", signedIn: true },
  });
  assert.equal(redditIssues[0]?.code, "missing-subtarget");
});

test("preflight supports pluggable v2 PreflightHook without changing core logic", () => {
  const xAdapter = getComposerAdapter("x");
  assert.ok(xAdapter);
  const v2Hook: PreflightHook = {
    id: "v2-custom-check",
    appliesTo: ["x"],
    inspect() {
      return [{ channel: "x", code: "compliance-v2", message: "Custom v2 hook triggered." }];
    },
  };
  const issues = runChannelPreflight({
    job: BASE_JOB,
    adapter: xAdapter,
    session: { channel: "x", signedIn: true, activeHandle: "@zuchiangmai" },
    hooks: [v2Hook],
  });
  assert.equal(issues.length, 1);
  assert.equal(issues[0]?.code, "compliance-v2");
});
