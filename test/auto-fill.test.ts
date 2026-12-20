import test from "node:test";
import assert from "node:assert/strict";
import { automaticJob, canQueueFill, fillRules, matchesAccount, ruleKey, serializedFills, type FillRule } from "../src/core/auto-fill.ts";
import { parseDraft } from "../src/core/city-bridge-parser.ts";
import { cityScopeKey } from "../src/core/city-scope.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";
import { SequentialRunner } from "../src/core/runner.ts";
import type { CityDraftSummary, TargetEdition, PublishJob, DeliveryTarget } from "../src/contracts/composer.ts";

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

test("a Recap can prepare separate editions for authorized platforms without replacing a pending editor", async () => {
  const substack = {
    id: "newsletter", channel: "substack" as const, expectedHandle: "weekly", destinationSubtarget: "weekly",
  };
  const observed = { channel: "substack", activeHandle: "weekly", signedIn: true, permissionGranted: true };
  assert.equal(matchesAccount(substack, observed), true);
  assert.equal(matchesAccount({ ...substack, destinationSubtarget: "other" }, observed), false);
  assert.equal(matchesAccount({ ...substack, expectedHandle: "other" }, observed), false);
  assert.equal(matchesAccount({ ...substack, xDelegated: true }, observed), false);
  const second = automaticJob(session, { ...rule, id: "publication", target: substack }, source, 3);
  assert.ok(second);
  const edition = automaticJob(session, { ...rule, target: substack }, { ...source, subtitle: "A field report" }, 3);
  assert.ok(edition && edition.work.kind === "article");
  assert.equal(edition.work.subtitle, "A field report");
  assert.equal(edition.work.lead, source.lead);
  const configured = { platform: "substack", owner: "me" as const, account: "a-different-account" };
  assert.equal(automaticJob(session, rule, { ...source, targets: [configured] }, 3), undefined);
  assert.equal(automaticJob(session, rule, {
    ...source, targetEditions: [{ ...configured, draftId: source.id, lang: "en", updatedAt: source.updatedAt }],
  }, 3), undefined);
  assert.equal(automaticJob(session, { ...rule, target: { ...substack, destinationSubtarget: "other" } }, source, 3), undefined);
  const first = example();
  assert.notEqual(first.jobId, second.jobId);
  const runs = await import("../src/core/delivery-run.ts");
  const initial = runs.enqueueJob([], first, 1);
  assert.equal(canQueueFill(initial.runs, first), false);
  assert.equal(canQueueFill(initial.runs, { ...second, contentCid: "changed" }), false);
  assert.equal(canQueueFill(initial.runs, second), true);
  const paired = runs.enqueueJob(initial.runs, second, 2);
  assert.equal(canQueueFill(paired.runs, second), false);
  assert.deepEqual(paired.runs.map((run) => run.job.jobId), [first.jobId, second.jobId]);
  assert.equal(paired.runs[0]?.states.target?.state, "queued");
  assert.equal(paired.runs[1]?.states.newsletter?.state, "queued");
  assert.deepEqual(paired.staleTabIds, []);
});

test("fill permissions are isolated by city, channel and publication and may be revoked separately", () => {
  const grant = {
    ...rule, id: "newsletter",
    target: { id: "publication", channel: "substack", expectedHandle: "weekly", destinationSubtarget: "weekly" },
  };
  const x = { ...rule, id: "x", target: { id: "x", channel: "x-article", expectedHandle: "reader" } };
  const key = ruleKey(rule.scope, "substack");
  const saved = { [ruleKey(rule.scope)]: rule, [ruleKey(rule.scope, "x-article")]: x, [key]: grant };
  assert.deepEqual(fillRules(rule.scope, saved).map(({ rule }) => rule.id).sort(), [rule.id, grant.id, x.id].sort());
  assert.deepEqual(fillRules("elsewhere", saved), []);
  for (const item of [
    undefined, null, { ...grant, scope: "elsewhere" }, { ...grant, target: x.target },
    { ...grant, target: { ...grant.target, destinationSubtarget: "other" } },
    { ...grant, target: { ...grant.target, edition: {} } },
    { ...grant, target: { ...grant.target, xDelegated: true } },
  ]) {
    assert.deepEqual(fillRules(rule.scope, { ...saved, [key]: item }).map((entry) => entry.rule.id).sort(), [rule.id, x.id].sort());
  }
  assert.deepEqual(fillRules(rule.scope, { [ruleKey(rule.scope)]: grant }), []);
});

test("the delivery runner queues both approved channels, checks each account again and never submits", async () => {
  const substack = automaticJob(session, { ...rule, id: "publication", target: {
    id: "newsletter", channel: "substack", expectedHandle: "weekly", destinationSubtarget: "weekly",
  } }, source, 3);
  assert.ok(substack);
  const tabs = new Map<number, {id: number; url: string; status: string}>();
  const checked: string[] = [];
  const filled: string[] = [];
  let receipts = 0;
  const api = {
    tabs: {
      create: async ({url}: {url: string}) => {
        const tab = {id: tabs.size + 1, url, status: "complete"};
        tabs.set(tab.id, tab);
        return tab;
      },
      group: async () => 1,
      get: async (id: number) => tabs.get(id),
      query: async ({url}: {url: string[]}) =>
        [...tabs.values()].filter((tab) => tab.url.includes("substack") === url.some((u) => u.includes("substack"))),
      update: async (id: number) => tabs.get(id),
      remove: async (id: number) => tabs.delete(id),
      onUpdated: { addListener() {}, removeListener() {} },
    },
    tabGroups: { update: async () => {} },
    cookies: { get: async () => ({value:"fixture"}) },
    scripting: {
      executeScript: async ({target, args}: {target: {tabId: number}; args?: Array<{expectedPublication?: string}>}) => {
        const url = tabs.get(target.tabId)?.url ?? "";
        const pub = url.includes("substack");
        const handle = pub ? "weekly" : "alice";
        if (!args?.length) return [{result: handle}];
        if (pub) {
          assert.equal(args[0]?.expectedPublication, "weekly");
          assert.equal(url, "https://weekly.substack.com/publish/post");
        }
        filled.push(handle);
        return [{result: {ok: true, activeHandle: handle, draftUrl: pub ? url + "/123" : url}}];
      },
    },
  };
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  Object.defineProperty(globalThis, "chrome", {configurable: true, value: api});
  try {
    const runner = new SequentialRunner({
      stillCurrent: async (job) => { checked.push(job.automatic?.rule ?? ""); return true; },
      onReceipt: async () => { receipts++; return {noteKey: "note", receiptCount: 1}; },
    });
    const work = { kind:"article" as const, title:"Story", plainText:"Morning", cleanHtml:"<p>Morning</p>", figures:[], links:[] };
    await runner.start({ ...example(), work });
    await runner.start({ ...substack, work });
    await runner.start({ ...substack, work });
    await runner.settled();
    const runs = await runner.getRuns();
    assert.equal(runs.length, 2);
    assert.deepEqual(checked, ["grant","publication"]);
    assert.deepEqual(filled, ["alice","weekly"]);
    assert.equal(runs[0]?.states.target?.state, "draft-ready");
    assert.equal(runs[1]?.states.newsletter?.state, "draft-ready");
    assert.equal(receipts, 0);
  } finally {
    if (descriptor) Object.defineProperty(globalThis,"chrome", descriptor);
    else Reflect.deleteProperty(globalThis,"chrome");
  }
});

test("an account's locked translation excludes only that destination, independently of master language or target order", async () => {
  const { enqueueJob } = await import("../src/core/delivery-run.ts");
  const job = example();
  const work = job.work;
  assert.ok(work.kind === "article");
  const master = job.draftId.replace(/-en$/, "-zh-Hans");
  const english = { draftId: job.draftId, lang: "en", revision: 2, work };
  const chinese = { draftId: master, lang: "zh-Hans", revision: 1, work };
  const alice = { ...rule.target, expectedHandle: "@ALICE", edition: english };
  const bob = { ...rule.target, id: "other", expectedHandle: "bob", edition: chinese };
  const { automatic, ...original } = job;
  assert.ok(automatic);
  const manual = { ...original, jobId: "locked", origin: "extension" as const, draftId: master };
  for (const targets of [[alice, bob], [bob, alice]]) {
    const { runs } = enqueueJob([], { ...manual, targets }, 1);
    assert.equal(canQueueFill(runs, job), false);
    assert.equal(canQueueFill(runs, { ...job, authorDid: "did:zu:other" }), true);
    assert.equal(canQueueFill(runs, { ...job, cityDid: "did:zu:elsewhere" }), true);
    assert.equal(canQueueFill(runs, { ...job, targets: [{ ...rule.target, expectedHandle: "bob" }] }), true);
    assert.equal(canQueueFill(runs, { ...job, targets: [{ ...rule.target, channel: "x-article" }] }), true);
  }
  const swapped = [{ ...alice, edition: chinese }, { ...bob, edition: english }];
  assert.equal(canQueueFill(enqueueJob([], { ...manual, targets: swapped }, 1).runs, job), true);
  const manualSource = { ...manual, draftId: job.draftId, targets: [rule.target] };
  assert.equal(canQueueFill(enqueueJob([], manualSource, 1).runs, job), false);
});

test("restarting with an English master and a locked Chinese edition cannot start a second delivery", async () => {
  const { enqueueJob } = await import("../src/core/delivery-run.ts");
  const job = example();
  const { automatic, work, ...rest } = job;
  assert.ok(automatic && work.kind === "article");
  const draftId = job.draftId.replace(/-en$/, "-zh-Hans");
  const translation = automaticJob(session, { ...rule, lang: "zh-Hans" },
    { ...source, id: draftId, lang: "zh-Hans" }, 3);
  assert.ok(translation);
  const targets = [
    { ...rule.target, id: "original", expectedHandle: "bob", edition: { draftId: job.draftId, lang: "en", revision: 1, work } },
    { ...rule.target, id: "translation", edition: { draftId, lang: "zh-Hans", revision: 2, work } },
  ];
  const manual = { ...rest, jobId: "prior", origin: "extension" as const, work, targets };
  const saved = enqueueJob([], manual, 1).runs.map((run) => ({ ...run, paused: true }));
  const restored = new SequentialRunner({
    loadRuns: async () => structuredClone(saved),
    onReceipt: async () => { throw new Error("Unexpected receipt"); },
  });
  await restored.start(translation);
  assert.deepEqual((await restored.getRuns()).map((run) => run.job.jobId), ["prior"]);
  assert.deepEqual((await restored.getRuns())[0]?.job.targets, targets);
});

test("automatic first, then manual only queues missing account editions after worker recovery", async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  Object.defineProperty(globalThis, "chrome", {configurable:true, value:{tabs:{get:async()=>undefined}}});
  t.after(() => {
    if (previous) Object.defineProperty(globalThis,"chrome",previous);
    else Reflect.deleteProperty(globalThis,"chrome");
  });
  const { enqueueJob } = await import("../src/core/delivery-run.ts");
  const { validTargetEditions } = await import("../src/core/target-edition.ts");
  const base = example();
  const { automatic, work, ...rest } = base;
  assert.ok(automatic && work.kind === "article");
  const master = base.draftId.replace(/-en$/, "-ja");
  for (const channel of ["medium", "substack"] as const) {
    const publication = channel === "substack";
    const auto = { ...base, targets: [{ id: "old", channel, expectedHandle: "alice",
      ...(publication ? {destinationSubtarget:"alice"} : {}) }] };
    const english: TargetEdition = { draftId: base.draftId, lang: "en", revision: 5, work };
    const alice: DeliveryTarget = { id:"new", channel, expectedHandle: publication ? "alice.substack.com" : "@ALICE", edition:english };
    const bob: DeliveryTarget & {edition:TargetEdition} = { id:"other", channel, expectedHandle:"bob", edition:{ draftId:master, lang:"ja", revision:6, work } };
    const fresh = enqueueJob([], auto, 1).runs;
    for (const targets of [[alice,bob],[bob,alice]]) {
      const manual: PublishJob = {...rest, jobId:"manual", work, origin:"extension" as const, draftId:master, targets};
      assert.ok(validTargetEditions(manual));
      for (const state of ["queued","running","draft-ready","published","stopped"] as const) {
        const restored = JSON.parse(JSON.stringify(fresh));
        restored[0].states.old = { state };
        const result = enqueueJob(restored,manual,2);
        assert.deepEqual(result.runs[1]?.job.targets,[bob]);
        assert.equal(enqueueJob(result.runs,manual,3).runs.length,2);
      }
      const saved = structuredClone(enqueueJob(fresh, manual, 2).runs);
      const url = publication ? "https://bob.substack.com/publish/post/42" : "https://medium.com/p/987654321aaa/edit";
      const recovered = new SequentialRunner({
        loadRuns: async () => saved.map((run, i) => i === 0 ? {...run, paused:true} : ({
          ...run, states: {other: {state:"draft-ready" as const, tabId:88, draftUrl:url, activeHandle:"bob"}},
        })),
        onReceipt: async () => { throw new Error("Unexpected receipt"); },
      });
      const restored = await recovered.getRuns();
      const repeated = {...manual, jobId:"repeated"};
      assert.equal(enqueueJob(restored, repeated, 3).runs.length, 2);
      assert.deepEqual(restored[1]?.states.other, {state:"draft-ready", draftUrl:url, activeHandle:"bob"});
      const reviewed = await recovered.focusTargetTab({runId:manual.jobId, targetId:bob.id});
      assert.equal(enqueueJob(reviewed, repeated, 4).runs.length, 2);
      const single: PublishJob = {...manual,targets:[alice]};
      const runner = new SequentialRunner({
        loadRuns:async()=>fresh.map((run)=>({...run,paused:true})),
        onReceipt:async()=>{throw new Error("Unexpected receipt");},
      });
      await runner.start(single);
      assert.deepEqual((await runner.getRuns()).map((r)=>r.job.jobId),[auto.jobId]);
      const variants: Partial<PublishJob>[] = [{authorDid:"did:zu:else"}, {cityDid:"did:zu:else"}, {cityHost:"elsewhere.example"},
        {entityId:"else"}, {targets:[{...alice,channel:publication?"medium" as const:"substack" as const}]},
        {targets:[{...alice,edition:bob.edition}]}, {targets:[{...alice,expectedHandle:"carol"}]}];
      for (const changed of variants) {
        assert.equal(enqueueJob(fresh,{...single,...changed},4).runs.length,2);
      }
    }
  }
});
