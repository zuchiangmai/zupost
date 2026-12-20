import assert from "node:assert/strict";
import test from "node:test";
import { parseDraft, parseOpenStudioBridgeMessage } from "../src/core/city-bridge-parser.ts";
import { cityDraftSource, canReopenCityEdit, cityArticleContent, persistableBodyHtml } from "../src/core/city-article.ts";
import { groupVenueDraftPairs, hydrateVenueDraftPair, resolveVenueDraftPair } from "../src/core/format-engine.ts";

function edition(speaker: string, kind: "story" | "manuscript") {
  const value = parseDraft({
    id: speaker + "-" + kind,
    edition: kind,
    pairedDraftId: speaker + (kind === "story" ? "-manuscript" : "-story"),
    format: "article",
    eventId: "event",
    title: speaker + " " + kind,
    fromRefs: ["arc:" + speaker],
    articleBlocks: [
      { kind: "heading", text: "What changed?", level: 2 },
      { kind: "paragraph", text: "<script>text</script>" },
      ...(kind === "story" ? [
        { kind: "image", caption: "A & B", assetCids: ["photo", "document"], slide: 2, width: "wide" },
      ] : []),
      { kind: "quote", text: "Discussion", cite: speaker, timeLabel: "03:45" },
      { kind: "html", text: "<img src=x>" },
    ],
    assets: [
      { cid: "photo", mime: "image/webp", fromRef: "arc:photo" },
      { cid: "document", mime: "application/pdf" },
    ],
    updatedAt: 100,
  });
  assert.ok(value);
  return value;
}

test("a targeted story preserves its own ordered blocks, exact assets, credits and citations", () => {
  const story = edition("A", "story");
  const manuscript = edition("A", "manuscript");
  assert.equal(story.edition, "story");
  assert.equal(story.articleBlocks?.length, 4);
  assert.ok(story.plainText.includes("Discussion"));
  const pair = resolveVenueDraftPair([story, manuscript], "A-story", "event");
  assert.ok(pair);
  const hydrated = hydrateVenueDraftPair(pair);
  assert.equal(hydrated.title, "A story");
  assert.match(hydrated.cleanHtml, /<h2>What changed\?<\/h2>/);
  assert.match(hydrated.cleanHtml, /&lt;script&gt;/);
  assert.match(hydrated.cleanHtml, /<blockquote><p>Discussion — A<\/p><\/blockquote>/);
  assert.doesNotMatch(hydrated.cleanHtml, /03:45/);
  assert.deepEqual(hydrated.figures.map((f) => [f.blockIndex, f.asset.cid, f.caption]), [[1, "photo", "A & B"]]);
  assert.deepEqual([...hydrated.sourceRefs].sort(), ["arc:A", "arc:photo"]);
  const other = resolveVenueDraftPair([story, manuscript], "A-manuscript");
  assert.ok(other);
  assert.equal(hydrateVenueDraftPair(other).figures.length, 0);
});

test("an event with two speakers requires an exact draft, even after the bridge is parsed", () => {
  const drafts = [edition("B", "story"), edition("A", "story"), edition("A", "manuscript"), edition("B", "manuscript")];
  assert.equal(groupVenueDraftPairs(drafts).length, 2);
  assert.equal(parseOpenStudioBridgeMessage({ drafts, eventId: "event" })?.draftId, undefined);
  assert.equal(resolveVenueDraftPair(drafts, undefined, "event"), null);
  assert.equal(resolveVenueDraftPair(drafts, "missing", "event"), null);
  assert.equal(resolveVenueDraftPair(drafts, "A-story", "other"), null);
  const target = resolveVenueDraftPair(drafts, "city:A-story", "event");
  assert.equal(target?.primary.id, "A-story");
  assert.equal(target?.articleDraft?.id, "A-manuscript");
  assert.equal(target?.deckDraft?.id, "A-story");
});

test("unrelated archive decks and stale or conflicting pair IDs never select a different speaker", () => {
  const a = edition("A", "story");
  const b = edition("B", "manuscript");
  const stale = { ...a, pairedDraftId: b.id };
  const deck = { ...b, id: "deck", deckSections: [{ slide: 1, text: "One", timeMs: 0 }] };
  const conflict = { ...b, pairedDraftId: a.id, eventId: "other" };
  assert.equal(groupVenueDraftPairs([stale, b]).length, 2);
  assert.equal(groupVenueDraftPairs([stale, conflict]).length, 2);
  assert.equal(groupVenueDraftPairs([a, deck, b]).length, 3);
});

test("local edits reopen only for their source edition, city, account and revision", () => {
  const account = { cityHost: "city.example.org", cityDid: "did:zu:city", viewerDid: "did:zu:viewer" };
  const story = edition("A", "story");
  const source = cityDraftSource(story, account);
  assert.ok(source);
  assert.equal(canReopenCityEdit(source, story, account), true);
  const personal = { ...story, owner: "me", entityId: "me:alice" } as const;
  const scoped = cityDraftSource(personal, account);
  assert.equal(canReopenCityEdit(scoped, personal, account), true);
  assert.equal(canReopenCityEdit(scoped, { ...personal, owner: "delegated" }, account), false);
  assert.equal(canReopenCityEdit(scoped, { ...personal, entityId: "delegated:team" }, account), false);
  assert.equal(canReopenCityEdit(source, edition("A", "manuscript"), account), false);
  assert.equal(canReopenCityEdit(source, story, { ...account, viewerDid: "did:zu:other" }), false);
  assert.equal(canReopenCityEdit(source, story, { ...account, cityDid: "did:zu:other" }), false);
  assert.equal(canReopenCityEdit(source, { ...story, updatedAt: 101 }, account), false);
  assert.equal(cityDraftSource(story, { ...account, viewerDid: "" }), undefined);
  assert.equal(canReopenCityEdit(undefined, story, account), false);
});

test("the editor receives placed media and saves stable CIDs instead of transient image bytes", () => {
  const story = edition("A", "story");
  const { bodyHtml, assets } = cityArticleContent(story);
  assert.match(bodyHtml, /<p>.*<img .*data-cid="photo".*data-width="wide".*<blockquote>/);
  assert.equal(assets[0]?.mime, "image/webp");
  assert.equal(assets.length, 1);
  assert.doesNotMatch(bodyHtml, /zupost\.local/);
  const withPreview = bodyHtml.replace("<img ", '<img src="data:image/png;base64,large" ');
  assert.equal(persistableBodyHtml(withPreview), bodyHtml);
  assert.equal(persistableBodyHtml('<img src="blob:id" data-cid="pic"><p>My text</p>'),
    '<img data-cid="pic"><p>My text</p>');
  assert.equal(persistableBodyHtml('<img data-cid="pic" src="https://zupost.local/media/pic">'),
    '<img data-cid="pic">');
});

test("single-sided legacy pairs require an unambiguous origin and deck before sections arrive", () => {
  const legacy = {
    id: "draft", format: "article", title: "Notes", lead: "", plainText: "From the speaker",
    eventId: "ev", mediaCount: 0, updatedAt: 1,
  } as const;
  const deck = { ...legacy, id: "deck", pairedDraftId: legacy.id, origin: "archive-deck" } as const;
  assert.equal(resolveVenueDraftPair([deck, legacy], "deck")?.articleDraft?.id, legacy.id);
  assert.equal(groupVenueDraftPairs([legacy, deck, { ...deck, id: "other-deck" }]).length, 3);
  assert.equal(groupVenueDraftPairs([deck, { ...deck, id: "other-deck" }, legacy]).length, 3);
  const literal = { ...legacy, id: "city:draft" };
  assert.equal(resolveVenueDraftPair([legacy, literal], literal.id)?.primary.id, literal.id);
});

test("bilingual single-article drafts pair across languages and isolate local edit state by lang", () => {
  const en = parseDraft({
    id: "recap-job-en",
    lang: "en",
    pairedDraftId: "recap-job-zh-Hans",
    format: "article",
    eventId: "event-1",
    title: "Posture & Ergonomics",
    fromRefs: ["arc:rec"],
    articleBlocks: [
      { kind: "heading", text: "Key Principles", level: 2 },
      { kind: "paragraph", text: "The best posture is the next posture." },
      { kind: "image", caption: "Slide 4", assetCids: ["slide-4"] },
    ],
    assets: [{ cid: "slide-4", mime: "image/png", fromRef: "arc:deck" }],
    updatedAt: 200,
  });
  const zh = parseDraft({
    id: "recap-job-zh-Hans",
    lang: "zh-Hans",
    pairedDraftId: "recap-job-en",
    format: "article",
    eventId: "event-1",
    title: "姿势与人体工学",
    fromRefs: ["arc:rec"],
    articleBlocks: [
      { kind: "heading", text: "核心原则", level: 2 },
      { kind: "paragraph", text: "最好的姿势是下一个姿势。" },
      { kind: "image", caption: "第 4 页课件", assetCids: ["slide-4"] },
    ],
    assets: [{ cid: "slide-4", mime: "image/png", fromRef: "arc:deck" }],
    updatedAt: 200,
  });
  assert.ok(en && zh);
  assert.equal(en.lang, "en");
  assert.equal(zh.lang, "zh-Hans");
  assert.equal(groupVenueDraftPairs([en, zh]).length, 1);
  const picked = resolveVenueDraftPair([en, zh], "recap-job-zh-Hans", "event-1");
  assert.equal(picked?.primary.id, "recap-job-zh-Hans");
  assert.equal(picked?.articleDraft?.lang, "en");
  assert.equal(picked?.deckDraft?.lang, "zh-Hans");
  const account = { cityHost: "city.example.org", cityDid: "did:zu:city", viewerDid: "did:zu:viewer" };
  const source = cityDraftSource(en, account);
  assert.ok(source);
  assert.equal(source.lang, "en");
  assert.equal(canReopenCityEdit(source, en, account), true);
  assert.equal(canReopenCityEdit(source, { ...en, lang: "zh-Hans" }, account), false);
});
