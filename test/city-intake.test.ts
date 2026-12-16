import assert from "node:assert/strict";
import test from "node:test";
import { cityDraftAttachments, photosBySegment, selectedCityAccounts } from "../src/core/city-intake.ts";
import { createConnectedAccount } from "../src/core/channel-accounts.ts";
import { enqueueJob } from "../src/core/delivery-run.ts";
import type { PublishJob } from "../src/contracts/composer.ts";
import { cityArticleContent } from "../src/core/city-article.ts";
import { mergeCityDraftLists, parseDraft, parseStudioHandoff, parseOpenStudioBridgeMessage } from "../src/core/city-bridge-parser.ts";

const photo = (cid: string) => ({ cid, mime: "image/png", fromRef: "ref-" + cid });
const raw = {
  id: "d", format: "short", updatedAt: 2, plainText: "First\n\nSecond",
  targets: [{ platform: "x", owner: "delegated", account: "a", holder: "h" }],
  assets: [photo("a"), photo("b")],
  segments: [{ text: "First", assetCids: ["b"] }, { text: "Second", assetCids: ["a", "b"] }],
};

test("Pol short posts retain ordered per-post media and explicit account identity through both parses", () => {
  const parsed = parseDraft(parseDraft(raw));
  assert.ok(parsed);
  assert.deepEqual(parsed.segments, raw.segments);
  assert.deepEqual(parsed.targets, raw.targets);
  assert.deepEqual(parseDraft({ ...raw, targets: [...raw.targets, {}] })?.targets, []);
  assert.deepEqual(parseDraft({ ...raw, assets: [], assetCids: [] })?.assets, []);
  assert.equal(parseDraft({ id: "legacy" })?.assets, undefined);
});

test("a newer version cannot inherit old text, photos, owner, targets or event", () => {
  const old = parseDraft({ ...raw, format: "article", owner: "city", eventId: "event", articleBlocks: [{ kind: "paragraph", text: "Old" }] });
  const next = parseDraft({ id: "d", updatedAt: 3, format: "short", plainText: "New" });
  assert.ok(old && next);
  assert.deepEqual(mergeCityDraftLists([old], [next]), [next]);
  assert.deepEqual(mergeCityDraftLists([next], [old]), [next]);
});

test("pending opens retain their original city and user", () => {
  assert.equal(parseStudioHandoff({ handoffId: "a", scope: "scope" })?.scope, "scope");
});

test("attachments follow segment order and shared photos, never unrelated material source refs", () => {
  const draft = parseDraft({ ...raw, fromRefs: ["source"] });
  assert.ok(draft);
  const restored = cityDraftAttachments(draft, []);
  assert.ok(restored?.media && restored.segmentCids);
  assert.deepEqual(restored.sourceRefs, ["source", "ref-b", "ref-a"]);
  const media = photosBySegment(restored.shortSegments, restored.segmentCids, restored.media.map((asset) => ({ asset })));
  assert.deepEqual(media.map((list) => list.map(({ asset }) => asset.cid)), [["b"], ["a", "b"]]);
  assert.equal(cityDraftAttachments({ ...draft, assets: [] }, []), null);
  assert.deepEqual(cityDraftAttachments({ ...draft, segments: [{ text: "No photos", assetCids: [] }] }, [])?.media, []);
  const legacy = parseDraft({ id: "legacy", assets: [photo("legacy")] });
  assert.ok(legacy);
  assert.equal(cityDraftAttachments(legacy, [])?.media?.[0]?.cid, "legacy");
});

test("only a unique scoped account with the selected platform, holder and handle is preselected", () => {
  const entityId = "delegated:h";
  const draft = parseDraft({ ...raw, entityId });
  assert.ok(draft);
  const city = { platform: "x", owner: "delegated", holder: "h", id: "a", handle: "@Bob", entityIds: [entityId], name: "Bob" } as const;
  const alice = createConnectedAccount({ familyId: "x", handle: "alice" });
  const bob = createConnectedAccount({ familyId: "x", handle: "bob", entityId });
  assert.deepEqual(selectedCityAccounts(draft, entityId, [city], [alice, bob]), [bob.id]);
  for (const patch of [{ owner: "me" as const }, { id: "b" }, { holder: "other" }, { entityIds: [] }, { handle: "" }]) {
    assert.deepEqual(selectedCityAccounts(draft, entityId, [{ ...city, ...patch }], [alice, bob]), []);
  }
  assert.deepEqual(selectedCityAccounts(draft, entityId, [city], [bob, { ...bob, id: "duplicate" }]), []);
  assert.deepEqual(selectedCityAccounts(draft, entityId, [city, city], [bob]), []);
  assert.deepEqual(selectedCityAccounts(draft, "other", [city], [bob]), []);
  assert.deepEqual(selectedCityAccounts({ ...draft, targets: [] }, entityId, [city], [bob]), []);
});

test("a new city revision cannot absorb an earlier draft or its open tab", () => {
  const job: PublishJob = {
    jobId: "old", sourceRevision: 1, origin: "extension", cityHost: "example.org", cityDid: "did:zu:city",
    authorDid: "did:zu:alice", entityId: "me", draftId: "d", contentCid: "cid-1", targets: [{ id: "a", channel: "x" }],
    work: { kind: "short", segments: [{ text: "Old", media: [] }], tags: [] },
  };
  const prior = enqueueJob([], job, 1).runs[0];
  assert.ok(prior);
  const next = enqueueJob([{ ...prior, states: { a: { state: "draft-ready", tabId: 1, draftUrl: "https://example.org/" } } }],
    { ...job, jobId: "new", sourceRevision: 2 }, 2);
  assert.deepEqual(next.staleTabIds, []);
  assert.deepEqual(next.runs.map((item) => item.job.jobId), ["old", "new"]);
});

test("an invalid inline draft cannot fall back to a cached draft by ID", () => {
  assert.equal(parseOpenStudioBridgeMessage({ draftId: "d", draft: { ...raw, segments: [{}] } }), null);
  assert.equal(parseOpenStudioBridgeMessage({ draftId: "other", draft: raw }), null);
});

test("structured article import flags missing photos before editing or preparing a partial draft", () => {
  const article = parseDraft({
    id: "figures", format: "article", assets: [photo("a")],
    articleBlocks: [{ kind: "image", assetCids: ["a", "b"] }],
  });
  assert.ok(article);
  assert.equal(cityArticleContent(article).missingMedia, true);
  const complete = parseDraft({ ...article, assets: [photo("a"), photo("b")] });
  assert.ok(complete);
  assert.equal(cityArticleContent(complete).missingMedia, false);
});
