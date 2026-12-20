import test from "node:test";
import assert from "node:assert/strict";
import { parseDraft, parseOpenStudioBridgeMessage, mergeCityDraftLists } from "../src/core/city-bridge-parser.ts";
import { matchesHandoff, sessionForHandoff, selectedCityAccounts } from "../src/core/city-intake.ts";
import { hydrateVenueDraftPair } from "../src/core/format-engine.ts";
import { assignedEdition, editionChoices, withSharedFigures } from "../src/core/edition-picker.ts";
import { buildSidePanelQuickJob } from "../src/core/draft-inspector.ts";
import { jobForTarget, validTargetEditions } from "../src/core/target-edition.ts";

const session = {
  cityHost: "city.example", cityDid: "did:zu:city", viewerDid: "did:zu:viewer",
  activeEntityId: "me", activeEntityKind: "me", activeEntityName: "Me", expectedHandles: {}, autoCredit: false,
} as const;
const accounts = ["alice", "bob"].map((handle) => ({
  id: "local-" + handle, familyId: "x", handle, displayName: handle,
  kind: "multi", addedAt: 0, defaultChannel: "x-article",
} as const));
const targets = accounts.map((a) => ({ account: "post-" + a.handle, owner: "me", platform: "x", handle: "@" + a.handle } as const));
const source = (lang: string, updatedAt: number) => ({
  id: "doc-" + lang, owner: "me", entityId: "me", lang, eventId: "event", format: "article", workKind: "recap",
  title: "Title " + lang, lead: ("Introduction " + lang + ". ").repeat(81).trim(), subtitle: "Subtitle " + lang,
  updatedAt, fromRefs: ["slides"], creator: [{ name: "Speaker", roleName: "Speaker" }],
  contributor: [{ name: "Editor " + lang }], translator: [{ name: "Translator " + lang }],
  agent: [{ roleName: "Editing", model: "example/" + lang, operator: { name: "Editor " + lang }, with: ["did:zu:editor"] }],
  articleBlocks: [{ kind: "paragraph", text: "Body " + lang }, { kind: "image", assetCids: ["photo"], alt: "Photo " + lang }],
  assets: [{ cid: "photo", mime: "image/webp", alt: "Generic" }],
});
const en = source("en", 11);
const zh = source("zh", 12);
const targetEditions = targets.map((target, i) => {
  const item = i === 0 ? zh : en;
  return { ...target, draftId: item.id, lang: item.lang, updatedAt: item.updatedAt };
});
const wire = { ...en, editionIds: [en.id, zh.id], targetEditions };
const draft = parseDraft(wire)!;
const other = parseDraft(zh)!;
const current = hydrateVenueDraftPair({ primary: draft, pairKey: draft.id, activeVariant: "article" }).articleWork;

test("Post hands over account selections and language-specific credits, full intro and media", async () => {
  const handoff = parseOpenStudioBridgeMessage({ draft: wire, drafts: [wire, zh] });
  assert.ok(handoff?.draft && handoff.drafts);
  const authorized = targets.map((t) => ({ ...t, id: t.account, name: t.handle, entityIds: ["me"] }));
  assert.deepEqual(selectedCityAccounts(handoff.draft, "me", authorized, accounts), accounts.map((a) => a.id));
  assert.deepEqual(selectedCityAccounts(handoff.draft, "other", authorized, accounts), []);
  const job = await buildSidePanelQuickJob({ session, draftId: en.id, drafts: handoff.drafts, accounts });
  assert.ok(job);
  assert.equal(job.canonicalSourceChannel, undefined);
  for (const [i, target] of job.targets.entries()) {
    const expected = i === 0 ? zh : en;
    const projected = jobForTarget(job, target);
    assert.ok(projected.work.kind === "article");
    assert.equal(target.edition?.lang, expected.lang);
    assert.equal(projected.work.title, expected.title);
    assert.equal(projected.work.subtitle, expected.subtitle);
    assert.equal(projected.work.lead, expected.lead);
    assert.equal(projected.work.plainText, "Body " + expected.lang);
    assert.equal(projected.work.figures[0]?.asset.alt, "Photo " + expected.lang);
    assert.equal(projected.creator?.[0]?.roleName, "Speaker");
    assert.deepEqual(projected.agent, expected.agent);
    assert.deepEqual(projected.translator, expected.translator);
    assert.deepEqual(projected.contributor, expected.contributor);
  }
});

test("invalid, stale and ambiguous locks cannot silently fall back to the active article", async () => {
  assert.equal(parseDraft({ ...wire, targetEditions: [...targetEditions, targetEditions[0]] }), null);
  assert.equal(parseDraft({ ...wire, editionIds: [en.id] }), null);
  assert.equal(parseOpenStudioBridgeMessage({ draft: wire, drafts: [wire, { ...zh, updatedAt: 19 }] }), null);
  const foreign = { ...other, entityId: "other" };
  const unrelated = parseDraft(source("de", 14))!;
  assert.equal(editionChoices(draft, [draft, foreign, unrelated], current).length, 1);
  assert.equal(assignedEdition(draft, editionChoices(draft, [draft, foreign], current), accounts[0]!), null);
  assert.equal(await buildSidePanelQuickJob({ session, draftId: en.id, drafts: [draft, { ...other, updatedAt: 25 }], accounts }), null);
  assert.equal(await buildSidePanelQuickJob({ session, draftId: en.id, drafts: [draft, other], accounts: [{ ...accounts[0]!, handle: "new" }] }), null);
  assert.equal(await buildSidePanelQuickJob({ session, draftId: en.id, drafts: [draft, other], accounts: [{ ...accounts[0]!, entityId: "other" }] }), null);
  assert.equal(await buildSidePanelQuickJob({ session, draftId: en.id, drafts: [draft, other], accounts: [{ ...accounts[0]!, xDraftVia: "post" }] }), null);
  assert.equal(await buildSidePanelQuickJob({ session: { ...session, activeEntityId: "other" }, draftId: en.id, drafts: [draft, other], accounts }), null);
  const refresh = mergeCityDraftLists([draft], [parseDraft(en)!]);
  assert.deepEqual(refresh[0]?.targetEditions, targetEditions);
  const { owner, entityId, ...plain } = parseDraft(en)!;
  const retained = mergeCityDraftLists([draft], [plain])[0];
  assert.deepEqual(retained?.targetEditions, targetEditions);
  assert.equal(retained?.entityId, entityId);
  assert.equal(retained?.owner, owner);
  assert.equal(mergeCityDraftLists([draft], [{ ...plain, entityId:"else" }])[0]?.targetEditions, undefined);
  assert.equal(mergeCityDraftLists([draft], [{ ...plain, owner:"city" }])[0]?.targetEditions, undefined);
  assert.equal(mergeCityDraftLists([draft], [{ ...parseDraft(en)!, updatedAt: 24 }])[0]?.targetEditions, undefined);
});

test("each embedded manuscript keeps localized fields and edited prose stays in its selected language", () => {
  const ms = (item: typeof en) => ({ ...item, blocks: item.articleBlocks });
  const root = parseDraft({ ...en, deckManuscripts: { en: ms(en), zh: ms(zh) } })!;
  const [local, peer] = editionChoices(root, [root], { ...current, title: "Edited" });
  assert.ok(local && peer);
  assert.equal(local.work.title, "Edited");
  assert.equal(peer.work.title, zh.title);
  assert.equal(peer.work.subtitle, zh.subtitle);
  assert.equal(peer.work.lead, zh.lead);
  assert.deepEqual(peer.agent, zh.agent);
  assert.equal(peer.work.figures[0]?.asset.alt, "Photo zh");
  assert.equal(withSharedFigures(peer, local), undefined);
  const missing = { ...peer, work: { ...peer.work, figures: [] } };
  const shared = withSharedFigures(missing, local);
  assert.equal(shared?.work.figures[0]?.asset.cid, "photo");
  assert.equal(shared?.work.figures[0]?.asset.alt, undefined);
  assert.equal(withSharedFigures({ ...missing, work: { ...missing.work, cleanHtml: "<h1>Title</h1>" } }, local), undefined);
});

test("omitted speakers and intentionally empty introductions stay empty in a translation", () => {
  const empty = { title: "Local", lead: "", blocks: [{ kind: "paragraph", text: "Local" }] };
  const root = parseDraft({ ...en, creditText: "Top credit", deckManuscripts: { en: { ...en, blocks: en.articleBlocks }, zh: empty } })!;
  const peer = editionChoices(root, [root], current)[1];
  assert.ok(peer);
  assert.equal(peer.creator, undefined);
  assert.equal(peer.contributor, undefined);
  assert.equal(peer.agent, undefined);
  assert.equal(peer.creditText, undefined);
  assert.equal(peer.work.lead, undefined);
  assert.equal(peer.work.subtitle, undefined);
});

test("a Chinese top-level article never falls through to the only embedded English manuscript", () => {
  const top = parseDraft({ ...zh, editionIds: [zh.id], articleRefs: { zh: "zh-ref", en: "en-ref" },
    deckManuscripts: { en: { ...en, blocks: en.articleBlocks } } })!;
  const hydrated = hydrateVenueDraftPair({ primary: top, pairKey: top.id, activeVariant: "article" });
  const [local, peer] = editionChoices(top, [top], hydrated.articleWork);
  assert.equal(local?.work.title, zh.title);
  assert.equal(local?.work.plainText, "Body zh");
  assert.deepEqual(local?.sourceRefs, ["slides", "zh-ref"]);
  assert.deepEqual(peer?.sourceRefs, ["slides", "en-ref"]);
  assert.equal(peer?.work.title, en.title);
});

test("a photo reused in two paragraphs keeps the alt text at each placement", () => {
  const draft = parseDraft({ ...en, articleBlocks: [
    ...en.articleBlocks, { kind: "paragraph", text: "Next" },
    { kind: "image", assetCids: ["photo"], alt: 'A & B "illustration"' },
  ] })!;
  const { articleWork } = hydrateVenueDraftPair({ primary: draft, pairKey: draft.id, activeVariant: "article" });
  assert.deepEqual(articleWork.figures.map((f) => f.asset.alt), ["Photo en", 'A & B "illustration"']);
});

test("a confirmed handoff cannot lose, duplicate or add an account in the panel", async () => {
  for (const targets of [accounts.slice(0,1), [accounts[0]!, accounts[0]!], [...accounts, accounts[1]!]]) {
    const job = await buildSidePanelQuickJob({ session, draftId: en.id, drafts: [draft, other], accounts: targets });
    assert.equal(job, null);
  }
});

test("updating original drafts requires one distinct X editor per locked account and never permits automatic writes", async () => {
  const job = await buildSidePanelQuickJob({ session, draftId: en.id, drafts: [draft, other], accounts });
  assert.ok(job);
  const linked = job.targets.map((target, i) => ({
    ...target,
    original: { url: "https://x.com/compose/articles/edit/" + (100 + i), signature: "a".repeat(64) },
  }));
  assert.equal(validTargetEditions({ ...job, targets: linked }), true);
  const [alice, bob] = linked;
  assert.ok(alice && bob);
  assert.equal(validTargetEditions({ ...job, targets: linked, automatic: { rule:"demo",tab:1 } }), false);
  assert.equal(validTargetEditions({ ...job, targets: [alice, job.targets[1]!] }), false);
  for (const original of [
    alice.original,
    { ...bob.original, url: "https://x.com/compose/articles/new" },
    { ...bob.original, signature: "" },
  ]) {
    assert.equal(validTargetEditions({ ...job, targets: [alice, { ...bob, original }] }), false);
  }
});

test("an explicit handoff follows the selected workspace and rejects unknown or ambiguous entities", () => {
  const me = {id:"me:"+session.viewerDid, kind:"me", name:"Personal", expectedHandles:{x:"alice"}} as const;
  const group = {id:"delegated:writer", kind:"delegated", name:"Team", expectedHandles:{}} as const;
  const base = {...session,activeEntityId:"city:main",activeEntityKind:"city" as const};
  const selected = {...draft,entityId:me.id};
  assert.equal(sessionForHandoff(base,[me,group],selected)?.activeEntityName,me.name);
  assert.equal(sessionForHandoff(base,[me,group],{...draft,owner:"delegated",entityId:group.id})?.activeEntityId,group.id);
  assert.equal(sessionForHandoff(base,[me,me],selected),undefined);
  assert.equal(sessionForHandoff(base,[group],selected),undefined);
  assert.equal(sessionForHandoff({...base,viewerDid:"another"},[me],selected),undefined);
  assert.equal(sessionForHandoff(base,[me],{...selected,owner:"city"}),undefined);
  assert.equal(sessionForHandoff(base,[me],other),base);
});

test("a stale, skipped, renamed, or misdirected run cannot hide the pending Post handoff", async () => {
  const job = await buildSidePanelQuickJob({session,drafts:[draft,other],draftId:draft.id,accounts});
  assert.ok(job);
  const url = "https://x.com/compose/articles/edit/420";
  const targets = job.targets.map((a,i)=>({...a,original:{url:url+i,signature:"a".repeat(64)}}));
  const editions = new Map(targets.map((a)=>[a.id,a.edition]));
  const states = Object.fromEntries(targets.map((a,i)=>[a.id,{state:"draft-ready" as const,activeHandle:accounts[i]!.handle,draftUrl:url+i}]));
  const run = {job:{...job,targets},states,startedAt:1,receiptCount:0};
  assert.ok(matchesHandoff(run,session,draft,[...accounts].reverse(),editions));
  const first = targets[0]!;
  for(const changed of [{viewerDid:"other"},{cityHost:"other"},{cityDid:"other"},{activeEntityId:"other"}])
    assert.equal(matchesHandoff(run,{...session,...changed},draft,accounts,editions),false);
  for(const changed of [{handle:"other"},{kind:"delegated" as const},{defaultChannel:"medium" as const}])
    assert.equal(matchesHandoff(run,session,draft,[{...accounts[0]!,...changed},accounts[1]!],editions),false);
  for(const state of [{state:"skipped" as const},{state:"published" as const,publishedUrl:"ignored"},
    {state:"draft-ready" as const,activeHandle:"alice",draftUrl:url+"9"}])
    assert.equal(matchesHandoff({...run,states:{...states,[first.id]:state}},session,draft,accounts,editions),false);
  assert.equal(matchesHandoff(run,session,draft,accounts,new Map(editions).set(first.id,{...first.edition!,revision:301})),false);
});
