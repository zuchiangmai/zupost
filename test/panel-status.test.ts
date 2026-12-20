import assert from "node:assert/strict";
import test from "node:test";
import type { DeliveryTarget, ChannelRunState } from "../src/contracts/composer.ts";
import { draftEvidence, reviewCounts } from "../src/ui/panel-status.ts";
import { formatMessage } from "../src/ui/i18n.ts";

const a: DeliveryTarget = { id: "a", channel: "x-article", expectedHandle: "alice" };
const b: DeliveryTarget = { id: "b", channel: "x-article", expectedHandle: "bob" };
const c: DeliveryTarget = { id: "c", channel: "substack" };
const x = { state: "draft-ready", draftUrl: "https://x.com/compose/articles/edit/100", activeHandle: "alice" } as const;
const filled = { state: "draft-ready", draftUrl: "https://example.test/edit" } as const;
const warning: ChannelRunState = {
  ...x,
  inspection: {
    draftId: "one", channel: a.channel, draftUrl: x.draftUrl, capturedAt: 1,
    domAudit: { titleText: "A", bodyChars: 4, imageCount: 1, hasRichBlocks: true, warningText: "Image pending" },
  },
};

test("three prepared accounts include a filled Substack editor, never a missing or skipped target", () => {
  assert.deepEqual(reviewCounts([a, b, c], { a: x, b: { ...x, activeHandle: "bob" }, c: filled }),
    { ready: 3, published: 0, skipped: 0 });
  assert.deepEqual(reviewCounts([a, b, c], { a: { state: "skipped" }, c: { state: "published", publishedUrl: "https://example.test/article" } }),
    { ready: 0, published: 1, skipped: 1 });
  assert.deepEqual(reviewCounts([a, b, c], { a: x, c: filled }, (target) => target.channel === "x-article"),
    { ready: 1, published: 0, skipped: 0 });
  assert.deepEqual(reviewCounts([a, b, c], { a: warning, b: { state: "running", uploaded: 0, total: 1 }, c: filled }),
    { ready: 1, published: 0, skipped: 0 });
});

test("only a matching saved account and address can display Saved in X", () => {
  assert.equal(draftEvidence(a, x), "dist.savedArticle");
  assert.equal(draftEvidence(b, x), "sp.needsReview");
  assert.equal(draftEvidence(a, { ...x, draftUrl: "https://example.test/edit" }), "sp.needsReview");
  assert.equal(draftEvidence(c, filled), "sp.filled");
  assert.equal(draftEvidence(a, warning), "sp.needsReview");
  for (const locale of ["en", "zh-Hans"] as const) {
    assert.doesNotMatch(formatMessage(locale, "sp.auditSummary", { chars: 4, images: 1 }), /Verified|核对通过/);
  }
});
