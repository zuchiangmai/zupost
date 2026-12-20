import assert from "node:assert/strict";
import test from "node:test";
import { getComposerAdapter } from "../src/adapters/registry.ts";
import type { ArticleWork, DeliveryTarget, PublishJob, TargetEdition, UpsertReceiptRequest } from "../src/contracts/composer.ts";
import type { ActiveDeliveryRun } from "../src/contracts/messages.ts";
import { enqueueJob } from "../src/core/delivery-run.ts";
import { runChannelPreflight } from "../src/core/preflight.ts";
import { prepareSlideImages } from "../src/core/recap-media.ts";
import { buildTargetClipboardParts } from "../src/core/rich-clipboard.ts";
import { SequentialRunner } from "../src/core/runner.ts";
import { jobForTarget, validTargetEditions } from "../src/core/target-edition.ts";
import { inspectPastArticles, oldArticleQueue } from "../src/core/x-draft-history.ts";

function work(lang: string): ArticleWork {
  return {
    kind: "article", title: lang + " title", subtitle: lang + " subtitle", workKind: "recap",
    lead: lang + " lead", plainText: lang + " body", cleanHtml: "<p>" + lang + " body</p>", links: [],
    figures: [{
      asset: {
        name: lang + ".jpg", cid: "photo-" + lang, size: 10, mime: "image/jpeg", alt: lang + " photo",
        source: { kind: "url", url: "https://media.example/" + lang + ".jpg" },
      },
      blockIndex: 0, caption: lang + " caption",
    }, {
      asset: {
        name: "slide.svg", cid: "shared", size: 1, mime: "image/svg+xml", alt: lang + " slide",
        credit: lang + " artist", fromRef: lang + " source", source: { kind: "url", url: "https://media.example/slide.svg" },
      },
      blockIndex: 0,
    }],
    deckSections: [{ slide: 1, text: lang, imageCid: "shared", imageMime: "image/svg+xml", timeMs: 0 }],
  };
}

const en: TargetEdition = {
  draftId: "english", lang: "en", revision: 6, work: work("en"),
  contributor: [{ name: "en contributor" }], translator: [{ name: "en translator" }], agent: [{ roleName: "transcribe" }],
  sourceRefs: ["ref-en"], creditText: "en credit", creator: [{ name: "en author" }],
};
const es: TargetEdition = { draftId: "spanish", lang: "es", revision: 4, work: work("es") };
const east = { id: "east", expectedHandle: "@East", channel: "x-article", edition: en } as const;
const west = { id: "west", expectedHandle: "@West", channel: "x-article", edition: es } as const;
const job: PublishJob = {
  jobId: "group", origin: "extension", surface: "studio", cityHost: "community.example", authorDid: "did:zu:editor",
  entityId: "studio", draftId: "base", contentCid: "v1", noteKey: "base-key", sourceRevision: 3,
  contributor: [{ name: "base contributor" }], translator: [{ name: "base translator" }], agent: [{ roleName: "editor" }],
  sourceRefs: ["base"], creditText: "base-credit", creator: [{ name: "base-author" }],
  targets: [east, west], directXArticles: true, work: work("base"),
  overrides: { "x-article": { mode: "customized", bodyHtml: "<p>Wrong shared text</p>" } },
};
const run: ActiveDeliveryRun = {
  job, startedAt: 1, receiptCount: 0,
  states: Object.fromEntries(job.targets.map(({ id, expectedHandle }, i) => [
    id, { state: "draft-ready" as const, draftUrl: "https://x.com/compose/articles/edit/40" + i, activeHandle: expectedHandle! },
  ])),
};

test("preflight hooks and rich copy use the chosen article, attachments and source credits", () => {
  const active = jobForTarget(job, east);
  assert.equal(active.jobId, job.jobId);
  assert.equal(active.targets, job.targets);
  assert.equal(active.work, en.work);
  assert.equal(active.sourceRevision, en.revision);
  assert.deepEqual(active.sourceRefs, en.sourceRefs);
  assert.equal(active.creditText, en.creditText);
  assert.equal(active.creator, en.creator);
  assert.equal(active.contributor, en.contributor);
  assert.equal(active.translator, en.translator);
  assert.equal(active.agent, en.agent);
  assert.equal(active.noteKey, undefined);
  const adapter = getComposerAdapter(west.channel);
  assert.ok(adapter);
  let inspected: PublishJob | undefined;
  runChannelPreflight({ job, target: west, adapter, hooks: [{
    id: "editor", appliesTo: [west.channel], inspect(view) { inspected = view; return []; },
  }] });
  assert.equal(inspected?.draftId, es.draftId);
  assert.equal(inspected?.work, es.work);
  assert.equal(inspected?.workKind, "recap");
  assert.equal(inspected?.creator, undefined);
  assert.equal(inspected?.contributor, undefined);
  assert.equal(inspected?.translator, undefined);
  assert.equal(inspected?.agent, undefined);
  assert.equal(inspected?.sourceRefs, undefined);
  assert.equal(inspected?.creditText, undefined);
  assert.equal(inspected?.overrides, undefined);
  const parts = buildTargetClipboardParts(run, west);
  assert.match(parts.html, /es subtitle.*es lead.*es body/);
  assert.match(parts.plain, /es subtitle\n\nes lead\n\nes body/);
  assert.match(parts.html, /es body/);
  assert.match(parts.html, /es photo/);
  assert.doesNotMatch(parts.html, /Wrong shared|base|en photo|en body/);
  assert.equal(job.work.kind, "article");
  assert.equal(job.work.title, "base title");
});

test("shared slide bytes are converted once while captions, alternative text and custom images stay local to each edition", async () => {
  let count = 0;
  const prepared = await prepareSlideImages(job, async (asset) => {
    count++;
    return { ...asset, name: "slide.png", cid: "local-png", mime: "image/png", size: 100 };
  });
  assert.equal(count, 1);
  for (const target of prepared.targets) {
    assert.ok(target.edition);
    const { lang, work } = target.edition;
    assert.equal(work.subtitle, lang + " subtitle");
    assert.equal(work.lead, lang + " lead");
    assert.equal(work.figures[0]?.asset.cid, "photo-" + lang);
    assert.equal(work.figures[0]?.caption, lang + " caption");
    const slide = work.figures[1]?.asset;
    assert.equal(slide?.cid, "local-png");
    assert.equal(slide?.alt, lang + " slide");
    assert.equal(slide?.fromRef, lang + " source");
    assert.equal(slide?.credit, lang + " artist");
    assert.equal(work.deckSections?.[0]?.imageCid, "local-png");
  }
  assert.equal(en.work.figures[1]?.asset.mime, "image/svg+xml");
});

test("the runner rejects incomplete, unbound, automated and duplicate locks before reaching the browser", async () => {
  assert.equal(validTargetEditions(job), true);
  const invalid: PublishJob[] = [
    { ...job, targets: [east, { id: "missing", channel: "medium", expectedHandle: "editor" }] },
    { ...job, targets: [{ ...east, expectedHandle: "" }] },
    { ...job, targets: [{ ...east, edition: { ...en, revision: -1 } }] },
    { ...job, targets: [{ ...east, edition: { ...en, lang: "" } }] },
    { ...job, targets: [east, { ...west, expectedHandle: "EAST" }] },
    { ...job, targets: [east, { ...west, id: east.id }] },
    { ...job, targets: [{ ...west, channel: "x-long" }] },
    { ...job, automatic: { rule: "background", tab: 1 } },
    { ...job, origin: "agent" },
    { ...job, surface: "web-bridge" },
  ];
  const runner = new SequentialRunner({ onReceipt: async () => { throw new Error("Unexpected receipt"); } });
  for (const attempt of invalid) {
    assert.equal(validTargetEditions(attempt), false);
    assert.equal(oldArticleQueue(attempt), true);
    await assert.rejects(runner.start(attempt), /Check the selected account/);
  }
  assert.deepEqual(await runner.getRuns(), []);
});

test("history keeps the saved editor for the matching account and never assigns it to a changed version", () => {
  const scope = { cityHost: job.cityHost, viewerDid: job.authorDid };
  const past = (target: DeliveryTarget) => inspectPastArticles([run], scope, { ...job, targets: [target] }, "west");
  assert.equal(past(west).url, "https://x.com/compose/articles/edit/401");
  for (const edition of [
    { ...es, revision: 8 }, { ...es, lang: "en" }, { ...es, work: { ...es.work, lead: "updated" } },
    { ...es, work: { ...es.work, figures: [] } },
  ]) {
    const result = past({ ...west, edition });
    assert.equal(result.url, undefined);
    assert.equal(result.blocked, true);
  }
  const changed = { ...job, draftId: "another", work: work("another"), targets: [west] };
  assert.equal(inspectPastArticles([run], scope, changed, "@west").blocked, true);
  assert.equal(inspectPastArticles([run], scope, { ...changed, entityId: "different" }, "west").blocked, false);
});

test("resending a locked non-X delivery keeps the live editor for that exact version", () => {
  const { directXArticles, ...base } = job;
  const target = { ...west, channel: "medium" };
  const first = { ...base, targets: [target] };
  const prior = { ...run, job: first, states: { west: {
    state: "draft-ready" as const, tabId: 14, draftUrl: "https://medium.com/p/test/edit",
  } } };
  const same = enqueueJob([prior], { ...first, jobId: "again" }, 2);
  assert.equal(same.runs.length, 1);
  assert.deepEqual(same.staleTabIds, []);
  assert.deepEqual(same.runs[0]?.states, prior.states);
  const next = enqueueJob([prior], { ...first, jobId: "next", targets: [{ ...target, edition: en }] }, 3);
  assert.deepEqual(next.staleTabIds, []);
  assert.equal(next.runs[0]?.states.west?.state, "draft-ready");
  assert.equal(next.runs[1]?.states.west?.state, "queued");
});

test("simulated receipt callbacks use separate sources and never pass a sibling's note key", async () => {
  const calls: UpsertReceiptRequest[] = [];
  const runner = new SequentialRunner({
    loadRuns: async () => [run],
    onReceipt: async (input) => { calls.push(input); return { noteKey: input.draftId, receiptCount: 1 }; },
  });
  for (const target of [east, west]) {
    await runner.confirmTargetPublished(
      { runId: job.jobId, targetId: target.id }, "https://x.com/" + target.expectedHandle.slice(1) + "/status/404",
    );
  }
  assert.deepEqual(calls.map(({ draftId, title, noteKey, sourceRefs }) => [draftId, title, noteKey, sourceRefs]), [
    [en.draftId, en.work.title, undefined, en.sourceRefs], [es.draftId, es.work.title, undefined, undefined],
  ]);
  assert.equal((await runner.getRuns())[0]?.receiptCount, 2);
});

test("changing a selection never creates a second draft for the same publication and locked version", () => {
  const { directXArticles, ...base } = job;
  const publication = (id: string, edition: TargetEdition) => ({
    id, channel: "substack", expectedHandle: "editor", destinationSubtarget: id, edition,
  });
  const first = publication("one", en);
  const second = publication("two", es);
  const third = publication("three", en);
  const initial = { ...base, targets: [first, second] };
  const prior = { ...run, job: initial, states: {
    one: { state: "draft-ready" as const, tabId: 11, draftUrl: "https://one.substack.com/publish/post/1" },
    two: { state: "draft-ready" as const, tabId: 12, draftUrl: "https://two.substack.com/publish/post/2" },
  } };
  const fewer = enqueueJob([prior], { ...initial, jobId: "fewer", targets: [first] }, 2);
  assert.deepEqual(fewer.runs, [prior]);
  assert.deepEqual(fewer.staleTabIds, []);
  const rebound = { ...first, id: "new-row", destinationSubtarget: "one.substack.com" };
  const more = enqueueJob([prior], { ...initial, jobId: "more", targets: [rebound, second, third] }, 3);
  assert.deepEqual(more.staleTabIds, []);
  assert.deepEqual(more.runs[0]?.states, prior.states);
  assert.deepEqual(more.runs.flatMap((item) => item.job.targets.filter((target) =>
    item.states[target.id]?.state === "queued").map((target) => target.id)), ["three"]);
  const again = enqueueJob(more.runs, { ...initial, jobId: "again", targets: [first, third] }, 4);
  assert.equal(again.runs.length, more.runs.length);
  const changed = { ...first, edition: { ...en, revision: en.revision + 1 } };
  const next = enqueueJob([prior], { ...initial, jobId: "changed", targets: [changed, second] }, 5);
  assert.equal(next.runs[1]?.states.one?.state, "queued");
  assert.equal(next.runs[1]?.states.two, undefined);
  const unrelated = enqueueJob([prior], { ...initial, jobId: "elsewhere", targets: [first], entityId: "another" }, 6);
  assert.equal(unrelated.runs[1]?.states.one?.state, "queued");
});
