import assert from "node:assert/strict";
import test from "node:test";
import { mergeLocalReceiptsIntoPosted } from "../src/core/receipt-ledger.ts";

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
