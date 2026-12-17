import assert from "node:assert/strict";
import test from "node:test";
import type { PublishJob } from "../src/contracts/composer.ts";
import type { ActiveDeliveryRun } from "../src/contracts/messages.ts";
import { inspectPastArticles, isPreviousArticle, oldArticleQueue, previousArticles } from "../src/core/x-draft-history.ts";
import { cityScopeKey } from "../src/core/city-scope.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";
import { draftKey, saveOneDraft } from "../src/core/official-x.ts";

const session = { ...buildDemoCityBundle().session, xDraftApi: true };
const scope = cityScopeKey(session);
assert.ok(scope);
const job: PublishJob = {
  jobId: "before", origin: "extension", surface: "studio", cityHost: session.cityHost, cityDid: session.cityDid,
  authorDid: session.viewerDid, entityId: session.activeEntityId, draftId: "doc", contentCid: "v1",
  targets: ["West", "East", "North"].map((id) => ({ id, channel: "x-article", expectedHandle: id })),
  work: { kind: "article", title: "Story", plainText: "Body", figures: [], links: [], cleanHtml: "<p>Body</p>" },
};
const url = "https://x.com/compose/articles/edit/111";
const run: ActiveDeliveryRun = {
  job, startedAt: 1, receiptCount: 0, paused: true,
  states: {
    West: {state:"stopped", code:"tab-closed", detail:"Interrupted", draftUrl:url},
    North: {state:"stopped", code:"dom-changed", detail:"Interrupted"},
    East: {state:"queued"},
  },
};
function storage() {
  const items = new Map<string,string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key,value); },
    removeItem: (key: string) => { items.delete(key); },
  };
}

test("legacy queues are frozen only for manual city articles and leave other platforms alone", () => {
  assert.equal(oldArticleQueue(job), true);
  assert.equal(oldArticleQueue({ ...job, automatic: {rule:"allow", tab:2} }, session), false);
  assert.equal(oldArticleQueue({ ...job, targets: [...job.targets, {id:"news",channel:"substack"}] }, session), false);
  const one = { ...job, targets: job.targets.slice(0,1) };
  assert.equal(oldArticleQueue(one, session),true);
  assert.equal(oldArticleQueue(one, {...session, xDraftApi:false}),false);
});

test("only explicit direct Studio jobs bypass the legacy X queue freeze", () => {
  const direct = { ...job, directXArticles: true } as const;
  assert.equal(oldArticleQueue(direct, session), false);
  assert.equal(oldArticleQueue({ ...direct, targets: direct.targets.slice(0, 1) }, session), false);
  const first = direct.targets[0]!;
  for (const invalid of [
    { ...direct, surface: "web-bridge" as const },
    { ...direct, origin: "agent" as const },
    { ...direct, automatic: { rule: "auto", tab: 2 } },
    { ...direct, targets: [{ ...first, id: "pol-x-draft:row" }] },
    { ...direct, targets: [{ ...first, expectedHandle: "" }] },
    { ...direct, targets: [first, { ...first, id: "other", expectedHandle: "@west" }] },
    { ...direct, targets: [first, { ...first, expectedHandle: "another" }] },
    { ...direct, targets: [{ id: "other", channel: "medium" }] },
  ]) assert.equal(oldArticleQueue(invalid, session), true);
});

test("prior draft discovery separates an existing editor, an interrupted write and a waiting account", () => {
  const past = (handle:string) => inspectPastArticles([run], session, job, handle);
  assert.equal(past("@west").url, url);
  assert.equal(past("West").blocked, true);
  assert.equal(past("North").uncertain, true);
  assert.equal(past("East").uncertain, false);
  assert.equal(inspectPastArticles([{...run,paused:false}],session,job,"East").blocked,true);
  assert.equal(inspectPastArticles([run],{...session,viewerDid:"did:zu:other"},job,"West").blocked,false);
  const another = {...run, states:{West:{state:"stopped", code:"save-pending", detail:"wait", draftUrl:url+"1"}}} as const;
  const both = inspectPastArticles([run,another],session,job,"west");
  assert.equal(both.blocked,true);
  assert.equal(both.url,undefined);
});

test("upgraded articles remain identifiable after session data disappears without retaining copies of the text", () => {
  const local = storage();
  const citySource = { scope: cityScopeKey(session)!, draftId:"deck", revision:1, structured:true };
  const before = previousArticles(local,[{id:"saved",format:"article",citySource},{id:"post", format:"short"}]);
  assert.equal(isPreviousArticle(before,"deck",scope),true);
  assert.equal(isPreviousArticle(before,"deck","other"),false);
  assert.equal(isPreviousArticle(before,"post"),false);
  const after = previousArticles(local,[{id:"new",format:"article"}]);
  assert.equal(isPreviousArticle(after,"deck",scope),true);
  assert.equal(isPreviousArticle(after,"new"),false);
});

test("a pre-upgrade article requires an explicit missing-only retry and a known editor always wins", async () => {
  const local = storage();
  const request = {
    cityHost:session.cityHost, cityDid:session.cityDid, viewerDid:session.viewerDid, sourceId:"deck", expectedHandle:"West",
    target: {platform:"x",owner:"city",account:"123"}, article:{title:"Title",blocks:[{kind:"paragraph",text:"Text"}]},
  } as const;
  let calls = 0;
  const send = async () => {
    calls++;
    return {id:"111",url,handle:"West",account:"123"};
  };
  assert.equal((await saveOneDraft(request,local,send,true,true)).state,"unknown");
  assert.equal((await saveOneDraft(request,local,send)).state,"unknown");
  assert.equal(calls,0);
  assert.equal((await saveOneDraft(request,local,send,true,true)).url,url);
  assert.equal((await saveOneDraft(request,local,send,false,true)).url,url);
  assert.equal(calls,1);
  local.setItem(draftKey(request),JSON.stringify({review:true,url}));
  assert.deepEqual(await saveOneDraft(request,local,send,true),{state:"review",url});
  assert.equal(calls,1);
});
