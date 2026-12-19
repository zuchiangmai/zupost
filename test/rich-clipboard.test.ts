import assert from "node:assert/strict";
import test from "node:test";
import type { AssetRef } from "../src/contracts/composer.ts";
import type { ActiveDeliveryRun } from "../src/contracts/messages.ts";
import { buildTargetClipboardParts } from "../src/core/rich-clipboard.ts";

const image = (cid: string): AssetRef => ({
  cid, mime: "image/png", name: cid + ".png", size: 128,
  source: { kind: "url", url: "https://example.org/" + cid + ".png" },
});
const alice = { id: "account-a", channel: "x", expectedHandle: "alice" };
const bob = { id: "account-b", channel: "x", expectedHandle: "bob" };
const article = { id: "account-article", channel: "x-article" };
const instagram = { id: "account-ig", channel: "instagram" };
const note = { id: "account-note", channel: "substack-note" };
const run: ActiveDeliveryRun = {
  startedAt: 0, states: {}, receiptCount: 0, canonicalUrl: "https://example.org/full",
  job: {
    jobId: "job", origin: "extension", cityHost: "city.example.org", authorDid: "did:zu:editor",
    entityId: "entity", draftId: "draft", contentCid: "rev", targets: [alice, bob, article, instagram, note],
    work: {
      kind: "article", title: "Original title", lead: "Original lead", plainText: "Original body", links: [],
      cleanHtml: '<p>Original body</p><img src="https://example.org/removed.png">',
      figures: [{ blockIndex: 0, asset: image("removed"), gallery: [image("kept"), image("second")] }],
    },
    overrides: {
      [alice.id]: {
        mode: "customized", segments: [{ text: "Alice & friends", media: [image("removed"), image("kept")] }],
        tags: ["topic"], excludedCids: ["removed"], appendCanonicalFrom: "x-article",
      },
      x: { mode: "customized", segments: [{ text: "Legacy X", media: [] }] },
      [article.id]: {
        mode: "customized", title: "Edited", lead: "New lead", excludedCids: ["removed"],
        bodyHtml: '<p>New <strong>body</strong> &amp; text</p><img src="https://example.org/removed.png">',
      },
      [instagram.id]: {
        mode: "customized", segments: [{ text: "Caption", media: [] }], excludedCids: ["removed"],
      },
      [note.id]: { mode: "customized", segments: [{ text: "a".repeat(500), media: [] }] },
    },
  },
};

test("copying an X fallback uses the selected account's post, tags and canonical URL", () => {
  const parts = buildTargetClipboardParts(run, alice);
  assert.equal(parts.plain, "Alice & friends\n\nRead full article: https://example.org/full #topic");
  assert.match(parts.html, /Alice &amp; friends/);
  assert.match(parts.html, /kept.png/);
  assert.doesNotMatch(parts.html, /removed|Original|Legacy/);
  assert.equal(buildTargetClipboardParts(run, bob).plain, "Legacy X");
});

test("article fallback keeps edited HTML, gallery images and matching plain text", () => {
  const parts = buildTargetClipboardParts(run, article);
  assert.equal(parts.plain, "Edited\n\nNew lead\n\nNew body & text");
  assert.match(parts.html, /<strong>body<\/strong>/);
  assert.match(parts.html, /kept.png/);
  assert.match(parts.html, /second.png/);
  assert.doesNotMatch(parts.html, /removed|Original/);
});

test("carousel fallback uses the caption and selected slides, and notes use their adapter length", () => {
  const parts = buildTargetClipboardParts(run, instagram);
  assert.equal(parts.plain, "Caption");
  assert.match(parts.html, /kept.png/);
  assert.doesNotMatch(parts.html, /removed|Original/);
  assert.equal(buildTargetClipboardParts(run, note).plain, "a".repeat(500));
});
