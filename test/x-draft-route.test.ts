import assert from "node:assert/strict";
import test from "node:test";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";
import { articleSourceId, originalTabs, releaseRejectedRoutes, reservePanelRoutes, clearUnconfirmedRoute, readRoute, rememberBrowserUrls, rememberRoute, routeKey } from "../src/core/x-draft-route.ts";
import { inspectPastArticles, stoppedBeforeArticleCreate } from "../src/core/x-draft-history.ts";

test("direct drafts retain their own verified URL after a restart and block cross-route creation", () => {
  const session = buildDemoCityBundle().session;
  const store = new Map<string, string>();
  const journal = { getItem:(key:string) => store.get(key) ?? null, setItem:(key:string, value:string) => store.set(key,value) };
  const key = routeKey(session,"manuscript","Alice");
  const url = "https://x.com/compose/articles/edit/123";
  assert.equal(routeKey(session,"manuscript","@alice"),key);
  assert.notEqual(routeKey(session,"article","Alice"),key);
  assert.notEqual(routeKey(session,"manuscript","Bob"),key);
  assert.notEqual(routeKey({...session,viewerDid:"did:zu:other"},"manuscript","Alice"),key);
  assert.equal(rememberRoute(journal,key,{ via:"browser", runId:"current" }),true);
  assert.equal(rememberRoute(journal,key,{ via:"post", runId:"changed" }),false);
  const run = (jobId: string) => ({
    startedAt: 1, receiptCount: 0, paused: false,
    job: {
      jobId, cityHost:session.cityHost, authorDid:session.viewerDid, entityId:session.activeEntityId,
      origin: "extension" as const, surface: "studio" as const, directXArticles:true as const,
      draftId:"manuscript", contentCid:"article", targets:[{id:"local",channel:"x-article",expectedHandle:"alice"}],
      work:{kind:"article" as const, title:"Text",cleanHtml:"<p>Test</p>",plainText:"Test",links:[],figures:[]},
    },
    states:{local:{state:"draft-ready" as const,tabId:3,activeHandle:"alice",draftUrl:url}},
  });
  rememberBrowserUrls(journal,session,"manuscript",[run("old")]);
  assert.equal(readRoute(journal,key)?.url,undefined);
  rememberBrowserUrls(journal,session,"manuscript",[run("current")]);
  assert.equal(readRoute(journal,key)?.url,url);
  assert.equal(rememberRoute(journal,key,{via:"browser",runId:"another"}),false);
  assert.equal(rememberRoute(journal,key,{via:"post",runId:"another"}),false);
  journal.setItem(key,'{"via":"browser","runId":"other","url":"https://example.org/"}');
  assert.throws(()=>readRoute(journal,key));
});

test("pre-creation browser stops clear unconfirmed routes without poisoning past article checks", () => {
  const session = buildDemoCityBundle().session;
  const store = new Map<string, string>();
  const journal = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  const key = routeKey(session, "manuscript", "Alice");
  const job = {
    jobId: "attempt-1",
    cityHost: session.cityHost,
    cityDid: session.cityDid,
    authorDid: session.viewerDid,
    entityId: session.activeEntityId,
    origin: "extension" as const,
    surface: "studio" as const,
    directXArticles: true as const,
    draftId: "manuscript",
    contentCid: "article",
    targets: [{ id: "local", channel: "x-article", expectedHandle: "alice" }],
    work: { kind: "article" as const, title: "Text", cleanHtml: "<p>Test</p>", plainText: "Test", links: [], figures: [] },
  };
  assert.equal(rememberRoute(journal, key, { via: "browser", runId: "attempt-1" }), true);
  const stoppedRun = {
    startedAt: 1,
    receiptCount: 0,
    paused: false,
    job,
    states: {
      local: {
        state: "stopped" as const,
        code: "save-pending" as const,
        detail: "Check the existing drafts in X. No new article was created.",
        tabId: 5,
      },
    },
  };
  assert.equal(stoppedBeforeArticleCreate(stoppedRun.states.local), true);
  assert.equal(inspectPastArticles([stoppedRun], session, job, "alice").uncertain, false);
  rememberBrowserUrls(journal, session, "manuscript", [stoppedRun]);
  assert.equal(readRoute(journal, key), undefined);

  assert.equal(rememberRoute(journal, key, { via: "browser", runId: "attempt-2" }), true);
  assert.equal(clearUnconfirmedRoute(journal, key, "wrong-run"), false);
  assert.equal(clearUnconfirmedRoute(journal, key, "attempt-2"), true);
  assert.equal(readRoute(journal, key), undefined);
});

test("a locked panel reserves each account and language once and keeps original URLs across a browser restart", () => {
  const session=buildDemoCityBundle().session;
  const map=new Map<string,string>();
  const store={getItem:(key:string)=>map.get(key)??null,setItem:(key:string,value:string)=>map.set(key,value),removeItem:(key:string)=>map.delete(key)};
  const work={kind:"article" as const,title:"Story",plainText:"Text",cleanHtml:"<p>Text</p>",figures:[],links:[]};
  const targets=["en","ja"].map((lang,i)=>({id:"acc"+i,channel:"x-article" as const,expectedHandle:"writer"+i,
    edition:{draftId:"master",revision:i,lang,work},original:{url:"https://x.com/compose/articles/edit/100"+i,signature:"a".repeat(64)}}));
  const job={origin:"extension" as const,surface:"side-panel" as const,directXArticles:true as const,jobId:"one",authorDid:session.viewerDid,
    cityHost:session.cityHost,cityDid:session.cityDid,entityId:session.activeEntityId,draftId:"master",contentCid:"article",work,targets};
  assert.ok(reservePanelRoutes(store,session,job));
  for (const target of targets) {
    const key=routeKey(session,articleSourceId("master",target.edition),target.expectedHandle);
    assert.equal(readRoute(store,key)?.url,undefined);
    assert.equal(clearUnconfirmedRoute(store,key,"wrong"),false);
  }
  assert.equal(reservePanelRoutes(store,session,job),false);
  releaseRejectedRoutes(store,session,{...job,jobId:"wrong"});
  assert.equal(map.size,2);
  releaseRejectedRoutes(store,session,job);
  assert.equal(map.size,0);
  assert.ok(reservePanelRoutes(store,session,job));
  rememberBrowserUrls(store,session,job.draftId,[{job,states:{},startedAt:1,receiptCount:0,paused:false}]);
  releaseRejectedRoutes(store,session,job);
  for (const target of targets) {
    const key=routeKey(session,articleSourceId("master",target.edition),target.expectedHandle);
    assert.equal(readRoute(store,key)?.url,target.original.url);
  }
  assert.equal(reservePanelRoutes(store,session,{...job,jobId:"two",targets:[{...targets[1]!,expectedHandle:"other"},targets[0]!]}),false);
  assert.equal(map.size,2);
  assert.equal(reservePanelRoutes(store,{...session,viewerDid:"another"},job),false);
});

test("a fallback panel tab lists only distinct X editors while the native panel requires the active one", () => {
  const url = "https://x.com/compose/articles/edit/42";
  const tabs = [
    {id:5,active:true,url:"chrome-extension://test/sidepanel.html"},
    {id:6,url:url+"?source=tab"},
    {id:7,url},
    {id:8,url:"https://x.com/compose/articles/new"},
    {id:9,url:"https://example.com/compose/articles/edit/43"},
    {id:10,url:url+"0"},
  ];
  assert.deepEqual(originalTabs(tabs,undefined),[]);
  assert.deepEqual(originalTabs(tabs,5),[{id:6,url},{id:10,url:url+"0"}]);
  assert.deepEqual(originalTabs([{id:6,url,active:true},...tabs],undefined),[{id:6,url}]);
});
