import test from "node:test";
import assert from "node:assert/strict";
import { automaticJob, matchesAccount, serializedFills, type FillRule } from "../src/core/auto-fill.ts";
import { parseDraft } from "../src/core/city-bridge-parser.ts";
import { cityScopeKey } from "../src/core/city-scope.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";
import { SequentialRunner } from "../src/core/runner.ts";
import type { CityDraftSummary } from "../src/contracts/composer.ts";

const session = {
  ...buildDemoCityBundle().session,
  cityHost: "example.com",
  viewerDid: "did:zu:writer",
  cityDid: "did:zu:city",
};
const rule: FillRule = {
  scope: cityScopeKey(session) ?? "",
  id: "grant",
  bot: "writer",
  source: "rule",
  lang: "en",
  after: 100,
  target: { id: "target", channel: "medium", expectedHandle: "alice" },
};
const proof = { bot: "writer", source: "rule", revision: "a".repeat(64), received: 102 };
const source: CityDraftSummary = {
  id: "recap-" + "a".repeat(32) + "-en",
  format: "article",
  lang: "en",
  title: "Story",
  lead: "Intro",
  plainText: "Morning",
  owner: "me",
  entityId: "me:" + session.viewerDid,
  fromRefs: ["recording"],
  eventId: "meeting",
  autoFill: proof,
  articleBlocks: [
    { kind: "paragraph", text: "Morning" },
    { kind: "image", assetCids: ["file"], caption: "Picture" },
  ],
  assets: [
    {
      cid: "file",
      name: "file.png",
      mime: "image/png",
      size: 5,
      origin: "archive",
      source: { kind: "url", url: "https://example.com/.well-known/pol-social/media/file.png" },
    },
  ],
  mediaCount: 1,
  updatedAt: 102,
};

function example() {
  const draft = parseDraft(source);
  assert.ok(draft);
  const job = automaticJob(session, rule, draft, 3);
  assert.ok(job);
  return job;
}

test("a rule only fills new illustrated articles from this personal assistant, rule, city and language", () => {
  const job = example();
  assert.equal(job.work.kind, "article");
  assert.equal(job.work.cleanHtml, "<p>Morning</p>");
  assert.equal(job.work.figures[0]?.asset.cid, "file");
  assert.equal(job.work.figures[0]?.caption, "Picture");
  assert.equal(job.contentCid, proof.revision);
  for (const changed of [
    { scope: "elsewhere" },
    { bot: "other" },
    { lang: "th" },
    { after: 102 },
    { source: "new-config" },
  ]) {
    assert.equal(automaticJob(session, { ...rule, ...changed }, source, 3), undefined);
  }
  for (const changed of [
    { viewerDid: "did:zu:other" },
    { cityDid: "did:zu:other" },
    { cityHost: "other.example.com" },
  ]) {
    assert.equal(automaticJob({ ...session, ...changed }, rule, source, 3), undefined);
  }
  for (const changed of [
    { assets: [] },
    { owner: "city" },
    { autoFill: undefined },
    { autoFill: { ...proof, revision: "old" } },
  ]) {
    const draft = parseDraft({ ...source, ...changed });
    assert.ok(draft);
    assert.equal(automaticJob(session, rule, draft, 3), undefined);
  }
  const active = { channel: "medium", permissionGranted: true, signedIn: true, activeHandle: "@Alice" };
  assert.equal(matchesAccount(rule.target, active), true);
  for (const changed of [
    { permissionGranted: false },
    { signedIn: false },
    { activeHandle: "bob" },
    { activeHandle: "" },
    { channel: "x" },
  ]) {
    assert.equal(matchesAccount(rule.target, { ...active, ...changed }), false);
  }
});

test("repeated sync, restart and an unknown outcome never re-open the same editor", async () => {
  const job = example();
  const claims = new Set<string>();
  let count = 0;
  let ready = false;
  const start = () =>
    serializedFills(
      async (key) => claims.has(key),
      async (key) => {
        claims.add(key);
      },
      async () => ready,
      async () => {
        count++;
        throw new Error("Disconnected");
      },
    );
  const run = start();
  await run(job);
  assert.equal(count, 0);
  ready = true;
  await Promise.allSettled([run(job), run(job)]);
  await start()(job);
  assert.equal(count, 1);
});

for (const failure of ["stale", "account", "offline", "switched", "none"]) {
  test("recheck the original draft and open editor before filling: " + failure, async () => {
    let probes = 0;
    let fills = 0;
    let receipts = 0;
    const tab = { id: 4, url: "https://medium.com/new-story", status: "complete" };
    const api = {
      tabs: {
        create: async () => tab,
        group: async () => 1,
        get: async () => tab,
        query: async () => [tab],
        update: async () => tab,
        remove: async () => {},
        onUpdated: { addListener() {}, removeListener() {} },
      },
      tabGroups: { update: async () => {} },
      cookies: { get: async () => (failure === "offline" ? null : { value: "fixture" }) },
      scripting: {
        executeScript: async ({ args }: { args?: Array<{ title: string }> }) => {
          if (!args?.length) {
            probes++;
            return [{ result: failure === "account" || (failure === "switched" && probes > 1) ? "bob" : "alice" }];
          }
          fills++;
          assert.equal(args[0]?.title, "Story");
          return [{ result: { ok: true, draftUrl: tab.url } }];
        },
      },
    };
    const original = Object.getOwnPropertyDescriptor(globalThis, "chrome");
    Object.defineProperty(globalThis, "chrome", { configurable: true, value: api });
    try {
      const runner = new SequentialRunner({
        stillCurrent: async () => failure !== "stale",
        onReceipt: async () => {
          receipts++;
          return { noteKey: "note", receiptCount: 1 };
        },
      });
      const job = example();
      const textOnly = {
        ...job,
        work: {
          kind: "article" as const,
          title: "Story",
          plainText: "Morning",
          cleanHtml: "<p>Morning</p>",
          figures: [],
          links: [],
        },
      };
      await runner.start(textOnly);
      await runner.settled();
      const ref = { runId: job.jobId, targetId: "target" };
      assert.equal((await runner.getRuns())[0]?.states.target?.state, failure === "none" ? "draft-ready" : "stopped");
      await runner.retryTarget(ref, { ignoreExpectedHandle: true });
      await runner.settled();
      assert.equal(fills, failure === "none" ? 1 : 0);
      await runner.confirmTargetPublished(ref, "https://medium.com/@bob/story-1234567890");
      assert.equal(receipts, 0);
      if (failure === "none") {
        const link = "https://medium.com/@alice/story-1234567890";
        await runner.confirmTargetPublished(ref, link);
        await runner.confirmTargetPublished(ref, link);
        assert.equal(receipts, 1);
      }
    } finally {
      if (original) Object.defineProperty(globalThis, "chrome", original);
      else Reflect.deleteProperty(globalThis, "chrome");
    }
  });
}
