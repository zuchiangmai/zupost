import assert from "node:assert/strict";
import test from "node:test";
import { parseDraft, parseSession } from "../src/core/city-bridge-parser.ts";
import { extractInlineFiguresFromHtml } from "../src/core/article-figures.ts";
import { canReopenCityEdit, cityDraftSource } from "../src/core/city-article.ts";
import { convertDeckToManuscript } from "../src/core/deck-article.ts";

const asset = (cid: string) => ({ cid, mime: "image/jpeg", name: cid, size: 3, origin: "archive" as const, source: { kind: "url" as const, url: "data:image/jpeg;base64,AAAA" } });
const item = { ref: "deck", id: "deck", kind: "deck" as const, pool: "archive" as const, title: "Deck", deckPages: 2, at: 1 };
const input = {
  id: "deck", title: "Deck", format: "article", origin: "archive-deck", plainText: "Old", updatedAt: 1,
  deckArticles: { en: [{ slide: 2, timeMs: 1, text: "Old" }] },
  assets: [asset("cover"), asset("slide")], deckManuscripts: {
    en: { title: "Source", lead: "Lead", assets: [asset("photo")], blocks: [
      {kind:"heading", text:"Original"},
      {kind:"paragraph", text:"First"},
      {kind:"image", slide:2, caption:"Fig 1"},
      {kind:"image", assetCids:["photo"], caption:"Fig 2"},
      {kind:"paragraph", text:"Second"},
      {kind:"image", slide:2, caption:"Fig 3"},
    ] },
  },
};
test("renders the edited edition without reflow or deduplicating placements", async () => {
  const matchedDraft = parseDraft(input);
  assert.ok(matchedDraft);
  const out = await convertDeckToManuscript({item, matchedDraft, selectedLang:"en"});
  assert.equal(out.title, "Source");
  assert.equal(out.lead, "Lead");
  assert.match(out.bodyHtml, /Original.*First.*Fig 1.*Fig 2.*Second.*Fig 3/);
  assert.equal(out.bodyHtml.match(/<img/g)?.length, 3);
  assert.equal(out.coverMedia?.asset.cid, "cover");
  assert.ok(out.coverMedia);
  const extracted = extractInlineFiguresFromHtml({
    rawHtml: out.bodyHtml, fallbackHtml: "", attachedMedia: out.attachedMedia.map((m) => m.asset),
    coverAsset: out.coverMedia.asset, cityHost: "example.com",
  });
  assert.deepEqual(extracted.figures.map((f) => [f.asset.cid, f.caption, f.blockIndex]), [
    ["slide", "Fig 1", 1], ["photo", "Fig 2", 1], ["slide", "Fig 3", 2],
  ]);
  await assert.rejects(convertDeckToManuscript({item, matchedDraft, selectedLang:"fr"}));
  const broken = parseDraft({...input, deckManuscripts: {en:{...input.deckManuscripts.en, assets:[]}}});
  assert.ok(broken);
  await assert.rejects(convertDeckToManuscript({item, matchedDraft:broken, selectedLang:"en"}));
});

test("an edited manuscript uses every referenced page and keeps the cover separate", async () => {
  const slides = Array.from({ length: 25 }, (_, i) => asset("slide-" + (i + 1)));
  const matchedDraft = parseDraft({
    ...input,
    assets: slides,
    deckManuscripts: { en: {
      title: "Ordered", lead: "", assets: [asset("cover-photo")],
      blocks: [
        { kind: "image", cover: true, assetCids: ["cover-photo"] },
        { kind: "paragraph", text: "A < B", marks: [[0, 1]] },
        ...slides.map((_, i) => ({ kind: "image", slide: i + 1, caption: "Figure " + (i + 1) })),
        { kind: "image", assetCids: ["cover-photo"], caption: "Repeated cover" },
      ],
    } },
  });
  assert.ok(matchedDraft);
  const out = await convertDeckToManuscript({ item, matchedDraft, selectedLang: "en" });
  assert.equal(out.coverMedia?.asset.cid, "cover-photo");
  assert.equal(out.bodyHtml.match(/<img src=/g)?.length, 26);
  assert.match(out.bodyHtml, /<strong>A<\/strong> &lt; B/);
  assert.match(out.bodyHtml, /data-caption="Figure 25".*data-caption="Repeated cover"/);
});

test("missing or unauthorized artwork cannot disappear into a completed manuscript", async () => {
  for (const ref of [{ slide: 3 }, { assetCids: [] }, { cover: true, assetCids: ["hidden"] }]) {
    const en = input.deckManuscripts.en;
    const draft = parseDraft({
      ...input, deckManuscripts: { en: { ...en, blocks: [...en.blocks, { kind: "image", ...ref }] } },
    });
    assert.ok(draft);
    await assert.rejects(convertDeckToManuscript({ item, matchedDraft: draft }), /unavailable/);
  }
});

test("only the boolean X drafts capability enables the API", () => {
  const session = { cityHost: "example.com", viewerDid: "viewer", activeEntityId: "owner", activeEntityName: "Owner" };
  assert.equal(parseSession({ ...session, xDraftApi: true })?.xDraftApi, true);
  assert.equal(parseSession({ ...session, xDraftApi: "true" })?.xDraftApi, undefined);
});

test("a previously reconstructed deck cannot hide a newly available illustrated manuscript", () => {
  const draft = parseDraft(input);
  const old = parseDraft({ ...input, deckManuscripts: undefined });
  assert.ok(draft && old);
  const scope = { cityDid: "did:zu:city", viewerDid: "did:zu:viewer", cityHost: "example.com" };
  assert.equal(canReopenCityEdit(cityDraftSource(old, scope), draft, scope), false);
  assert.equal(canReopenCityEdit(cityDraftSource(draft, scope), draft, scope), true);
  const enSource = cityDraftSource({ ...draft, lang: "en" }, scope);
  assert.equal(canReopenCityEdit(enSource, draft, scope), true);
  assert.equal(canReopenCityEdit(enSource, { ...draft, lang: "zh-Hans" }, scope), false);
  const hidden = parseDraft({ ...input, deckManuscripts: { en: { ...input.deckManuscripts.en, assets: [] } } });
  assert.ok(hidden);
  assert.equal(canReopenCityEdit(enSource, hidden, scope), false);
});
