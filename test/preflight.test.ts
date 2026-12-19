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

test("preflight uses this account's destination, excluded images and expected handle", () => {
  const adapter = getComposerAdapter("reddit");
  assert.ok(adapter);
  const target = { id: "a2", channel: "reddit", expectedHandle: "bob", destinationSubtarget: "r/Zuzalu" };
  const job = { ...BASE_JOB, targets: [{ id: "a1", channel: "reddit", expectedHandle: "alice" }, target] };
  const check = { job, target, adapter, session: { channel: "reddit", signedIn: true, activeHandle: "bob" } };
  assert.deepEqual(runChannelPreflight(check), []);
});

test("preflight blocks a missing X identity, oversized X long draft and extra photos before truncation", () => {
  const adapter = getComposerAdapter("x-long");
  assert.ok(adapter);
  const target = { id: "a", channel: "x-long", expectedHandle: "alice" };
  const job = { ...BASE_JOB, targets: [target] };
  const photos = Array.from({ length: 5 }, (_, index) => ({
    cid: "photo-" + index, name: "demo.png", mime: "image/png", size: 1,
    source: { kind: "url" as const, url: "https://example.org/photo" },
  }));
  const check = (text: string, count: number) => runChannelPreflight({
    adapter, target,
    job: { ...job, overrides: { a: { mode: "customized", segments: [{ text, media: [] }], extraAssets: photos.slice(0, count) } } },
  });
  assert.equal(runChannelPreflight({ adapter, job, target: { ...target, expectedHandle: "" } })[0]?.code, "missing-account");
  assert.equal(check("ok", 5)[0]?.code, "media-limit");
  assert.equal(check("a".repeat(25001), 1)[0]?.code, "length-limit");
  assert.deepEqual(check("a".repeat(25000), 4), []);
});
