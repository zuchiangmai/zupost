import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { buildXDraft, draftKey, matchXAccount, saveOneDraft } from "../src/core/official-x.ts";
import type { XDraftRequest } from "../src/core/x-draft-rpc.ts";

const win = new Window();
Object.defineProperty(globalThis, "DOMParser", { value: win.DOMParser, configurable: true });
const image = {
  cid: "img",
  mime: "image/jpeg",
  size: 3,
  name: "photo",
  origin: "archive" as const,
  source: { kind: "url" as const, url: "/media/photo" },
};
const work = {
  kind: "article" as const,
  title: "Story",
  lead: "Intro",
  cover: image,
  cleanHtml: "<h2>Original</h2><p>One</p><p>Two</p>",
  plainText: "Original One Two",
  links: [],
  figures: [
    { asset: image, blockIndex: 0, caption: "A" },
    { asset: image, blockIndex: 0, caption: "B" },
    { asset: image, blockIndex: 2, caption: "C" },
  ],
};
const remote = {
  id: "23",
  platform: "x" as const,
  owner: "city" as const,
  name: "Alpha",
  handle: "@Alpha",
  entityIds: ["entity"],
};
const req: XDraftRequest = {
  cityHost: "example.org",
  cityDid: "city",
  viewerDid: "viewer",
  sourceId: "stable",
  target: { platform: "x", account: "23", owner: "city" },
  expectedHandle: "Alpha",
  article: { title: "Title", blocks: [{ kind: "paragraph", text: "Text" }] },
};
test("official drafts bind one authorized target without account fallback", () => {
  assert.equal(matchXAccount([remote], "entity", "alpha")?.account, "23");
  assert.equal(matchXAccount([remote], "other", "Alpha"), undefined);
  assert.equal(matchXAccount([remote, remote], "entity", "Alpha"), undefined);
  assert.equal(matchXAccount([remote], "entity", "Else"), undefined);
});
test("X payload preserves cover, repeated media, captions and exact positions", async () => {
  const article = await buildXDraft(work, { mode: "customized", title: "Variation" });
  assert.equal(article.title, "Variation");
  assert.equal(article.cover?.cid, "img");
  assert.deepEqual(
    article.blocks.map((b) => (b.kind === "image" ? b.caption : b.text)),
    ["Original", "A", "B", "One", "Two", "C"],
  );
  await assert.rejects(buildXDraft({ ...work, figures: [{ asset: { ...image, mime: "video/mp4" }, blockIndex: 0 }] }));
  await assert.rejects(buildXDraft({ ...work, cleanHtml: "<p>ZUPOSTIMG003</p>" }));
});
test("three independent targets retain a receipt and never resubmit an unknown write", async () => {
  const storage = win.localStorage;
  const calls: string[] = [];
  const run = async (request: XDraftRequest) => {
    const account = request.target.account;
    calls.push(account);
    if (account === "24") throw Error("late");
    return {
      account,
      handle: request.expectedHandle,
      id: "11" + account,
      url: "https://x.com/compose/articles/edit/11" + account,
    };
  };
  const batch = () =>
    Promise.all(
      ["23", "24", "25"].map((account) => saveOneDraft({ ...req, target: { ...req.target, account } }, storage, run)),
    );
  assert.deepEqual(
    (await batch()).map((r) => r.state),
    ["created", "unknown", "created"],
  );
  await batch();
  assert.equal(calls.length, 3);
  assert.equal(
    (await saveOneDraft({ ...req, article: { ...req.article, title: "edited" } }, storage, run)).state,
    "review",
  );
  assert.equal(calls.length, 3);
});
test("preserves hard breaks, links, list items and multi-paragraph quotes", async () => {
  const cleanHtml =
    '<p>Line<br><a href="https://example.org/">Two</a></p><blockquote><p>First</p><p>Second</p></blockquote><ol><li>Three</li><li>Four</li></ol>';
  const article = await buildXDraft({ ...work, cleanHtml, figures: [] });
  assert.deepEqual(
    article.blocks.map((b) => b.kind !== "image" && b.text),
    ["Line\nTwo", "First\nSecond", "Three\nFour"],
  );
  assert.match(JSON.stringify(article.blocks[1]), /<br>/);
});
test("fails before lossy conversion, dropped media, or excess text", async () => {
  for (const fragment of [
    '<video src="clip"></video>',
    '<img src="lost">',
    "<table><tr><td>Cell</td></tr></table>",
    "<ul><li>A<ul><li>B</li></ul></li></ul>",
    '<p><a href="#broken">Link</a></p>',
    "<p>" + "x".repeat(50001) + "</p>",
  ]) {
    await assert.rejects(buildXDraft({ ...work, cleanHtml: "<p>Before</p>" + fragment }));
  }
});
test("preserves alternative text independently on repeated images", async () => {
  const article = await buildXDraft({
    ...work,
    figures: [
      { asset: { ...image, alt: "Red" }, blockIndex: 0 },
      { asset: { ...image, alt: "Blue" }, blockIndex: 1 },
    ],
  });
  assert.deepEqual(
    article.blocks.flatMap((b) => (b.kind === "image" ? [b.media.alt] : [])),
    ["Red", "Blue"],
  );
  await assert.rejects(
    buildXDraft({ ...work, figures: [{ asset: { ...image, alt: "x".repeat(1001) }, blockIndex: 1 }] }),
  );
});
test("malformed prior records require review, malformed receipts stay uncertain", async () => {
  const storage = win.localStorage;
  const request = { ...req, sourceId: "prior" };
  const key = draftKey(request);
  let calls = 0;
  const run = async () => {
    calls++;
    return { id: "10", url: "https://x.com/compose/articles/edit/10", account: "45", handle: "Alpha" };
  };
  for (const record of [
    "{",
    "{}",
    JSON.stringify({ digest: "1".repeat(64), url: "https://x.com/compose/articles/edit/1?x=1" }),
  ]) {
    storage.setItem(key, record);
    assert.equal((await saveOneDraft(request, storage, run, true)).state, "review");
    assert.equal(storage.getItem(key), record);
  }
  assert.equal(calls, 0);
  storage.removeItem(key);
  assert.equal((await saveOneDraft(request, storage, run)).state, "unknown");
  assert.equal((await saveOneDraft(request, storage, run)).state, "unknown");
  assert.equal(calls, 1);
});

test("unplaced images and conflicting local references cannot silently disappear", async () => {
  await assert.rejects(buildXDraft({ ...work, figures: [{ asset: image, blockIndex: 0.5 }] }));
  await assert.rejects(
    buildXDraft({ ...work, figures: [{ asset: { ...image, source: { kind: "url", url: "/other" } }, blockIndex: 1 }] }),
    /Conflicting/,
  );
  await assert.rejects(
    buildXDraft({ ...work, figures: [{ asset: image, blockIndex: 1, caption: "z".repeat(1001) }] }),
    /caption/,
  );
});

test("X recap puts the subtitle ahead of the intro without repeating the dedicated cover", async () => {
  const recap = {
    ...work, workKind: "recap" as const, subtitle: "A closer look",
    figures: [
      { asset: image, blockIndex: 0 },
      { asset: { ...image, cid: "diagram" }, blockIndex: 1, caption: "Diagram" },
    ],
  };
  const article = await buildXDraft(recap, undefined, [
    { name: "Alice", role: "Speaker" },
    { name: "Someone else", role: "Editor" },
  ]);
  assert.equal(article.title, work.title);
  assert.equal(article.lead, undefined);
  assert.equal(article.cover?.cid, "img");
  assert.deepEqual(
    article.blocks.map((b) => b.kind === "image" ? b.caption : b.text),
    ["A closer look", work.lead, "Based on remarks by Alice.", "Original", "One", "Diagram", "Two"],
  );
  await assert.rejects(buildXDraft({ ...recap, lead: "x".repeat(2001) }), /introduction length/);
  const without = await buildXDraft({ ...recap, subtitle: "" });
  assert.equal(without.lead, work.lead);
  assert.ok(!JSON.stringify(without.blocks).includes(work.lead));
});
