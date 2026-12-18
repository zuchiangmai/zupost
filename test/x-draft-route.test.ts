import assert from "node:assert/strict";
import test from "node:test";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";
import { clearUnconfirmedRoute, readRoute, rememberBrowserUrls, rememberRoute, routeKey } from "../src/core/x-draft-route.ts";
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
