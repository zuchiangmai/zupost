import assert from "node:assert/strict";
import test from "node:test";
import { receiptPermalink, SequentialRunner } from "../src/core/runner.ts";
import { buildSidePanelQuickJob } from "../src/core/draft-inspector.ts";
import { parseDraft } from "../src/core/city-bridge-parser.ts";
import type { PublishJob } from "../src/contracts/composer.ts";
import { canAccessDelivery } from "../src/core/city-scope.ts";
import { createReceiptLedger, mergeLocalReceiptsIntoPosted, visibleReceipts, type StoredLocalReceipt } from "../src/core/receipt-ledger.ts";

test("mergeLocalReceiptsIntoPosted creates and merges multi-channel receipts while preserving material refs", () => {
  const merged = mergeLocalReceiptsIntoPosted(
    [
      {
        key: "note-city-1",
        at: 1000,
        title: "December Weekly Notes",
        excerpt: "Roundtable summary.",
        fromRefs: ["arc:p1"],
        receipts: [{ platform: "substack", url: "https://zuchiangmai.substack.com/p/dec" }],
      },
    ],
    [
      {
        noteKey: "note-city-1",
        cityHost: "zuchiangmai.com",
        draftId: "d1",
        channel: "x-article",
        publishedUrl: "https://x.com/zuchiangmai/status/101",
        owner: "city",
        sourceRefs: ["arc:p1", "arc:p2"],
        archiveDraftWhenComplete: false,
        publishedAt: 2000,
      },
      {
        noteKey: "note-local-2",
        cityHost: "zuchiangmai.com",
        draftId: "d2",
        title: "Demo Day Recap",
        excerpt: "Seven community builds.",
        channel: "linkedin",
        publishedUrl: "https://www.linkedin.com/posts/zuchiangmai_demo",
        owner: "city",
        sourceRefs: ["arc:p7"],
        archiveDraftWhenComplete: false,
        publishedAt: 3000,
      },
    ],
  );

  assert.equal(merged.length, 2);
  assert.equal(merged[0]?.key, "note-local-2");
  assert.deepEqual(merged[0]?.fromRefs, ["arc:p7"]);
  assert.equal(merged[1]?.key, "note-city-1");
  assert.equal(merged[1]?.receipts.length, 2);
  assert.deepEqual(merged[1]?.fromRefs, ["arc:p1", "arc:p2"]);
});

const account = { cityHost: "city.example.org", cityDid: "did:zu:city", viewerDid: "did:zu:editor" };
const receipt = {
  ...account,
  draftId: "story",
  owner: "city",
  channel: "x",
  publishedUrl: "https://x.com/city/status/8",
  sourceRefs: ["arc:talk-A"],
  archiveDraftWhenComplete: false,
  publishedAt: 10,
} as const;

test("writes before dispatch, survives restart, and retries only the original person's city once", async () => {
  let stored: readonly StoredLocalReceipt[] = [];
  let calls = 0;
  let online = false;
  function openLedger() {
    return createReceiptLedger({
      read: async () => stored,
      write: async (entries) => { stored = entries; },
      deliver: async (entry) => {
        assert.equal(stored[0]?.pending, true);
        calls += 1;
        if (!online) throw new Error("No city tab");
        return { noteKey: entry.noteKey, receiptCount: 1 };
      },
    });
  }
  const initial = await openLedger().record(receipt);
  assert.match(initial.noteKey, /^zupost-[0-9a-f]{64}$/);
  assert.equal(calls, 1);
  assert.equal(stored[0]?.pending, true);
  const afterRestart = openLedger();
  online = true;
  for (const other of [
    { ...account, cityHost: "other.example.org" },
    { ...account, cityDid: "did:zu:other" },
    { ...account, viewerDid: "did:zu:other" },
    { ...account, viewerDid: "" },
    { ...account, cityDid: "" },
  ]) {
    await afterRestart.retry(other);
    assert.equal(visibleReceipts(stored, other).length, 0);
  }
  assert.equal(calls, 1);
  assert.equal(visibleReceipts(stored, account).length, 1);
  await Promise.all([afterRestart.retry(account), afterRestart.retry(account), afterRestart.record(receipt)]);
  assert.equal(calls, 2);
  assert.equal(stored.length, 1);
  assert.equal(stored[0]?.noteKey, initial.noteKey);
  assert.equal(stored[0]?.pending, false);
});

test("unconfirmed RPCs remain pending and local drafts or receipts missing identity cannot replay", async () => {
  let stored: readonly StoredLocalReceipt[] = [];
  let calls = 0;
  const ledger = createReceiptLedger({
    read: async () => stored,
    write: async (entries) => { stored = entries; },
    deliver: async () => {
      calls += 1;
      return { noteKey: "unrelated", receiptCount: 1 };
    },
  });
  await ledger.record(receipt);
  await ledger.record({ ...receipt, viewerDid: "" });
  await ledger.record({ ...receipt, cityDid: "" });
  await ledger.record({ ...receipt, viewerDid: "did:zu:local" });
  assert.equal(calls, 1);
  assert.equal(stored.length, 4);
  await ledger.retry(account);
  assert.equal(calls, 2);
  assert.equal(stored[0]?.pending, true);
  const posted = mergeLocalReceiptsIntoPosted([], visibleReceipts(stored, account));
  assert.equal(posted[0]?.receipts[0]?.pending, true);
  assert.equal(posted.length, 1);
});

test("recording two channels concurrently preserves both entries and uses one stable note key per draft", async () => {
  let stored: readonly StoredLocalReceipt[] = [];
  const ledger = createReceiptLedger({
    read: async () => stored,
    write: async (entries) => { stored = entries; },
    deliver: async () => null,
  });
  const [one, two] = await Promise.all([
    ledger.record(receipt),
    ledger.record({ ...receipt, channel: "linkedin", publishedUrl: "https://linkedin.com/posts/1" }),
  ]);
  assert.equal(one.noteKey, two.noteKey);
  assert.equal(two.receiptCount, 2);
  assert.equal(stored.length, 2);
  const second = await ledger.record({ ...receipt, draftId: "manuscript" });
  assert.notEqual(second.noteKey, one.noteKey);
});

test("a person switching city or account cannot confirm another account's delivery", () => {
  const job = { ...account, authorDid: account.viewerDid };
  assert.equal(canAccessDelivery(job, account), true);
  assert.equal(canAccessDelivery(job, { ...account, viewerDid: "did:zu:second" }), false);
  assert.equal(canAccessDelivery(job, { ...account, cityDid: "did:zu:second" }), false);
  assert.equal(canAccessDelivery(job, { ...account, cityHost: "other.example.org" }), false);
  assert.equal(canAccessDelivery(job, undefined), false);
  assert.equal(canAccessDelivery({ authorDid: "did:zu:local", cityHost: "city.example.org" }, undefined), true);
});

test("a composer, profile or unrelated platform URL is never a publication receipt", () => {
  assert.equal(receiptPermalink("x", "https://x.com/compose/post"), undefined);
  assert.equal(receiptPermalink("x", "https://x.com/alice"), undefined);
  assert.equal(receiptPermalink("x", "https://other.example.org/published"), undefined);
  assert.equal(receiptPermalink("x", "https://x.com/alice/status/123?source=tab"), "https://x.com/alice/status/123");
  assert.equal(receiptPermalink("substack", "https://city.substack.com/publish/post"), undefined);
  assert.equal(receiptPermalink("substack", "https://city.substack.com/p/story"), "https://city.substack.com/p/story");
  assert.equal(receiptPermalink("linkedin", "https://www.linkedin.com/feed/"), undefined);
});

test("receipts with a named author must match the selected and observed publishing account", () => {
  for (const [channel, link] of [
    ["x", "https://x.com/Alice/status/123"],
    ["x-article", "https://x.com/Alice/articles/123"],
    ["x-long", "https://twitter.com/Alice/status/123"],
    ["medium", "https://medium.com/@Alice/recap-abcdef123456"],
  ] as const) {
    assert.equal(receiptPermalink(channel, link, "@alice", "ALICE"), link);
    assert.equal(receiptPermalink(channel, link, "@bob"), undefined);
    assert.equal(receiptPermalink(channel, link, undefined, "@bob"), undefined);
    assert.equal(receiptPermalink(channel, link, "alice", "bob"), undefined);
  }
  assert.equal(receiptPermalink("substack", "https://city.substack.com/p/story", "other"), undefined);
  assert.equal(receiptPermalink("substack", "https://city.substack.com/p/story", "city.substack.com", "alice"),
    "https://city.substack.com/p/story");
  assert.equal(receiptPermalink("x-article", "https://x.com/i/articles/123", "@alice", "alice"),
    "https://x.com/i/articles/123");
});

test("one Archive manuscript retains separate receipts per language, revision and local edit", async () => {
  const session = {
    cityHost: "city.example", cityDid: "did:zu:city", viewerDid: "did:zu:viewer",
    activeEntityId: "me", activeEntityKind: "me", activeEntityName: "Me", expectedHandles: {}, autoCredit: false,
  } as const;
  const accounts = ["east", "west", "north"].map((handle) => ({
    id: "local-" + handle, familyId: "x", handle, displayName: handle,
    kind: "multi", addedAt: 0, defaultChannel: "x-article",
  } as const));
  const manuscript = (lang: string) => ({
    title: lang + " title", lead: lang + " introduction",
    blocks: [{ kind: "paragraph", text: lang + " body" }],
  });
  const draftId = "one-archive-source";
  const quick = async (updatedAt: number) => {
    const draft = parseDraft({
      id: draftId, entityId: "me", owner: "me", updatedAt, format: "article", workKind: "recap", lang: "en",
      ...manuscript("en"), deckManuscripts: { en: manuscript("en"), zh: manuscript("zh") },
      editionIds: [draftId], targetEditions: accounts.map(({ handle }, i) => ({
        platform: "x", account: handle, handle, owner: "me", lang: i === 1 ? "zh" : "en", draftId, updatedAt,
      })),
    });
    assert.ok(draft);
    const prepared = await buildSidePanelQuickJob({ session, draftId, drafts: [draft], accounts });
    assert.ok(prepared);
    return prepared;
  };
  let stored: readonly StoredLocalReceipt[] = [];
  const ledger = createReceiptLedger({
    read: async () => stored,
    write: async (entries) => { stored = entries; },
    deliver: async () => null,
  });
  const record = async (job: PublishJob, start: number) => {
    const runner = new SequentialRunner({
      onReceipt: (entry) => ledger.record(entry),
      loadRuns: async () => [{
        job, startedAt: start, noteKey: "shared-key", receiptCount: 0,
        states: Object.fromEntries(job.targets.map(({ id, expectedHandle }, idx) => [id, {
          state: "draft-ready" as const, draftUrl: "https://x.com/compose/articles/edit/" + (start + idx),
          activeHandle: expectedHandle!,
        }])),
      }],
    });
    for (const [idx, target] of job.targets.entries()) {
      await runner.confirmTargetPublished(
        { runId: job.jobId, targetId: target.id },
        "https://x.com/" + target.expectedHandle + "/status/" + (start + idx),
      );
    }
  };
  const first = await quick(1);
  await record(first, 100);
  await record(first, 100);
  assert.equal(stored.length, 3);
  const notes = mergeLocalReceiptsIntoPosted([], stored);
  assert.equal(notes.length, 2);
  assert.deepEqual(notes.find((n) => n.title === "en title")?.receipts.map((r) => r.handle), ["east", "north"]);
  assert.deepEqual(notes.find((n) => n.title === "zh title")?.receipts.map((r) => r.handle), ["west"]);
  const revised = await quick(2);
  const target = revised.targets[0]!;
  await record({ ...revised, targets: [target] }, 200);
  await record({ ...revised, targets: [target], overrides: {
    [target.id]: { mode: "customized", bodyHtml: "<p>New text without a title change</p>" },
  } }, 300);
  assert.ok(stored.every((entry) => entry.draftId === draftId && entry.noteKey !== "shared-key"));
  assert.equal(mergeLocalReceiptsIntoPosted(notes, stored).length, 4);
});
