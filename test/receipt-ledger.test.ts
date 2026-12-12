import assert from "node:assert/strict";
import test from "node:test";
import { receiptPermalink } from "../src/core/runner.ts";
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
