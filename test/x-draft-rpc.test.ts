import assert from "node:assert/strict";
import test from "node:test";
import background from "../entrypoints/background.ts";
import content from "../entrypoints/zuchiangmai.content.ts";
import type { ExtensionRequest, ExtensionResponse } from "../src/contracts/messages.ts";
import { DRAFT_WAIT_MS, saveCityXDraft, XDraftNotSent, type XDraftRequest } from "../src/core/x-draft-rpc.ts";

const city = { cityHost: "zuchiangmai.com", cityDid: "did:zu:city", viewerDid: "did:zu:alice" };
const target = { platform: "x", owner: "delegated", holder: "did:zu:team", account: "101" } as const;
const request: XDraftRequest = {
  ...city,
  expectedHandle: "@Alice",
  sourceId: "story",
  target,
  article: {
    title: "Title",
    blocks: [
      { kind: "paragraph", text: "Intro" },
      { kind: "image", media: { cid: "local-1", mime: "image/jpeg", bytesBase64: "/9j/2Q==" }, caption: "Photo" },
    ],
  },
};

const receipt = { account: "101", handle: "alice", id: "990", url: "https://x.com/compose/articles/edit/990" };
const session = { ...city, xDraftApi: true, activeEntityId: "team", activeEntityName: "Team" };
const account = {
  id: target.account,
  platform: "x",
  owner: "delegated",
  holder: target.holder,
  handle: "alice",
  name: "Team",
};
const cache = { session, schedulableAccounts: [account] };
type Listener = (msg: ExtensionRequest, from: object, done: (response: ExtensionResponse) => void) => void;
const studioSender = { id: "extension", frameId: 0, url: "chrome-extension://extension/sidepanel.html?handoff=story" };

async function setup() {
  const sent: { tab: number; message: { type: string; payload?: unknown } }[] = [];
  let listener: Listener | undefined;
  const noop = { addListener() {} };
  const state: {
    bundle: unknown;
    sender: object;
    result: () => Promise<unknown>;
  } = { bundle: cache, sender: studioSender, result: async () => ({ ok: true, data: receipt }) };
  const api = {
    runtime: {
      id: "extension",
      getURL: (path: string) => "chrome-extension://extension/" + path,
      getManifest: () => ({}),
      onMessage: {
        addListener(cb: Listener) {
          listener = cb;
        },
      },
      onMessageExternal: noop,
      onInstalled: noop,
      sendMessage(req: ExtensionRequest) {
        return new Promise<ExtensionResponse>((resolve) => {
          assert.ok(listener);
          listener(req, state.sender, resolve);
        });
      },
    },
    tabs: {
      onUpdated: noop,
      onRemoved: noop,
      query: async () => [
        { id: 1, url: "https://other.zuzalu.ink/post" },
        { id: 2, url: "https://zuchiangmai.com/archive" },
        { id: 3, url: "https://zuchiangmai.com/post" },
        { id: 4, url: "https://zuchiangmai.com/post?article=en" },
        { id: 5, url: "https://zuchiangmai.com/post" },
      ],
      async sendMessage(tab: number, message: { type: string; payload?: unknown }, options?: { frameId: number }) {
        sent.push({ tab, message });
        assert.equal(options?.frameId, 0);
        if (message.type === "CITY_RPC_X_DRAFT_READY") return { ok: tab !== 3 };
        if (message.type === "CITY_RPC_SAVE_X_DRAFT") return state.result();
        throw Error("Unexpected RPC");
      },
    },
    storage: { local: { get: async () => ({ zupost_city_cache_v1: state.bundle }) } },
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  Object.defineProperty(globalThis, "chrome", { configurable: true, value: api });
  await background.main?.();
  return {
    sent,
    state,
    writes: () => sent.filter((x) => x.message.type === "CITY_RPC_SAVE_X_DRAFT"),
    restore() {
      if (original) Object.defineProperty(globalThis, "chrome", original);
      else Reflect.deleteProperty(globalThis, "chrome");
    },
  };
}

test("direct X queues require Studio's main frame and a matching viewer", async () => {
  const h = await setup();
  try {
    const start: ExtensionRequest = {
      type: "START_DELIVERY",
      job: {
        origin: "extension", surface: "studio", directXArticles: true, jobId: "direct", draftId: "story",
        authorDid: "did:zu:other", cityHost: city.cityHost, cityDid: city.cityDid, entityId: "team", contentCid: "body",
        targets: [{ id: "local", channel: "x-article", expectedHandle: "alice" }],
        work: { kind: "article", title: "Title", cleanHtml: "<p>Intro</p>", plainText: "Intro", figures: [], links: [] },
      },
    };
    for (const sender of [{ ...studioSender, frameId: 1 }, { ...studioSender, id: "other" },
      { ...studioSender, url: "https://zuchiangmai.com/post" }]) {
      h.state.sender = sender;
      const response: ExtensionResponse = await chrome.runtime.sendMessage(start);
      assert.equal(response.ok, false);
      assert.match(response.error, /Studio/);
    }
    h.state.sender = studioSender;
    const response: ExtensionResponse = await chrome.runtime.sendMessage(start);
    assert.equal(response.ok, false);
    assert.match(response.error, /original city/);
    assert.equal(h.sent.length, 0);
  } finally {
    h.restore();
  }
});

test("only the selected top-level Post document receives the article", async () => {
  const h = await setup();
  try {
    assert.deepEqual(await saveCityXDraft(request), receipt);
    assert.equal(h.writes().length, 1);
    assert.equal(h.writes()[0]?.tab, 4);
    assert.deepEqual(h.writes()[0]?.message.payload, request);
    for (const { tab, message } of h.sent) {
      assert.ok(tab >= 3);
      if (message.type === "CITY_RPC_X_DRAFT_READY") assert.ok(!JSON.stringify(message.payload).includes("Intro"));
    }
  } finally {
    h.restore();
  }
});

test("ambiguous failures never trigger a second write or tab fallback", async () => {
  const h = await setup();
  try {
    for (const invalid of [
      undefined,
      { ok: false, error: "Unknown result" },
      { ok: true, error: "Partial failure", data: receipt },
      { ok: true, data: { ...receipt, id: "" } },
      { ok: true, data: { ...receipt, url: "https://x.com/compose/articles/edit/999" } },
      { ok: true, data: { ...receipt, handle: "bob" } },
      { ok: true, data: { ...receipt, account: "102" } },
      { ok: true, data: { ...receipt, url: "https://example.com" } },
    ]) {
      const before = h.writes().length;
      h.state.result = async () => invalid;
      await assert.rejects(saveCityXDraft(request), (err) => err instanceof Error && !(err instanceof XDraftNotSent));
      assert.equal(h.writes().length, before + 1);
    }
    const before = h.writes().length;
    h.state.result = async () => {
      throw Error("the tab closed");
    };
    await assert.rejects(saveCityXDraft(request));
    assert.equal(h.writes().length, before + 1);
  } finally {
    h.restore();
  }
});

test("missing API, another viewer, wrong delegated holder or webpage sender all fail before transmission", async () => {
  const h = await setup();
  try {
    for (const bundle of [
      { ...cache, session: { ...session, xDraftApi: false } },
      { ...cache, session: { ...session, viewerDid: "did:zu:other" } },
      { ...cache, schedulableAccounts: [{ ...account, holder: "did:zu:wrong" }] },
      { ...cache, schedulableAccounts: [account, account] },
    ]) {
      h.state.bundle = bundle;
      await assert.rejects(saveCityXDraft(request), { name: "XDraftNotSent" });
    }
    h.state.bundle = cache;
    h.state.sender = { ...studioSender, url: "https://zuchiangmai.com/post" };
    await assert.rejects(saveCityXDraft(request));
    assert.equal(h.sent.length, 0);
  } finally {
    h.restore();
  }
});

test("a timed out write is unresolved and cannot fall through to the next tab", async (t) => {
  const h = await setup();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    h.state.result = () => new Promise(() => {});
    const pending = saveCityXDraft(request);
    const result = assert.rejects(
      pending,
      (err) => err instanceof Error && !(err instanceof XDraftNotSent) && err.message.includes("Check X Drafts"),
    );
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(h.writes().length, 1);
    t.mock.timers.tick(DRAFT_WAIT_MS + 2_001);
    await result;
    assert.equal(h.writes().length, 1);
  } finally {
    t.mock.timers.reset();
    h.restore();
  }
});

test("content script rechecks the exact session after probing and ignores untrusted confirmations", async () => {
  const sent: { type: string; reqId: string; payload?: unknown }[] = [];
  const origin = "https://zuchiangmai.com";
  const page = Object.assign(new EventTarget(), {
    location: new URL(origin + "/post"),
    postMessage: (message: (typeof sent)[number]) => sent.push(message),
  });
  Object.assign(page, { top: page });
  let listener: ((request: object, sender: object, done: (response: unknown) => void) => void) | undefined;
  const globals: Record<string, unknown> = {
    chrome: {
      runtime: {
        id: "extension",
        getManifest: () => ({ version: "test" }),
        sendMessage: async () => {},
        onMessage: {
          addListener: (cb: typeof listener) => {
            listener = cb;
          },
          removeListener: () => {},
        },
      },
    },
    window: page,
    document: { documentElement: { dataset: {} } },
  };
  const original = new Map(
    Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
  );
  for (const [name, value] of Object.entries(globals))
    Object.defineProperty(globalThis, name, { configurable: true, value });
  const fromCity = (body: object, from = origin) =>
    page.dispatchEvent(
      Object.assign(new Event("message"), {
        origin: from,
        source: page,
        data: { channel: "zupost-city-bridge", direction: "from-city", ...body },
      }),
    );
  const rpc = (type: string, payload: unknown, expires = Date.now() + 15_000) =>
    new Promise<unknown>((resolve) => {
      assert.ok(listener);
      listener({ type, payload, expires }, { id: "extension" }, resolve);
    });
  try {
    Reflect.apply(content.main, content, []);
    fromCity({ type: "ZUPOST_CITY_STATE", payload: cache });
    assert.deepEqual(await rpc("CITY_RPC_X_DRAFT_READY", request), { ok: true });
    fromCity({
      type: "ZUPOST_CITY_STATE",
      payload: { ...cache, session: { ...session, viewerDid: "did:zu:another" } },
    });
    assert.deepEqual(await rpc("CITY_RPC_SAVE_X_DRAFT", request), { ok: false, notSent: true });
    fromCity({ type: "ZUPOST_CITY_STATE", payload: cache });
    assert.deepEqual(await rpc("CITY_RPC_SAVE_X_DRAFT", request, 0), { ok: false, notSent: true });
    const action = rpc("CITY_RPC_SAVE_X_DRAFT", request);
    const writes = sent.filter((m) => m.type === "ZUPOST_SAVE_X_DRAFT");
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0]?.payload, request);
    const reqId = writes[0]?.reqId;
    fromCity({ type: "ZUPOST_RPC_RESULT", reqId, ok: true, data: {} }, "https://other.zuzalu.ink");
    fromCity({ type: "ZUPOST_RPC_RESULT", reqId, ok: true, data: receipt });
    assert.deepEqual(await action, { ok: true, data: receipt });
  } finally {
    globalThis.zupostBridgeCleanup?.();
    Reflect.deleteProperty(globalThis, "zupostBridgeCleanup");
    for (const [name, value] of original) {
      if (value) Object.defineProperty(globalThis, name, value);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});

test("saveXDraftOnCityTab reinjects bridge on orphaned Post tab and opens background Post tab when none is open", async () => {
  const injectedTabs: number[] = [];
  const createdUrls: string[] = [];
  const removedTabs: number[] = [];
  let listener: Listener | undefined;
  let mode: "orphaned" | "no-tab" = "orphaned";
  let probeAttempts = 0;
  const noop = { addListener() {} };
  const api = {
    runtime: {
      id: "extension",
      getURL: (path: string) => "chrome-extension://extension/" + path,
      getManifest: () => ({}),
      onMessage: {
        addListener(cb: Listener) {
          listener = cb;
        },
      },
      onMessageExternal: noop,
      onInstalled: noop,
      sendMessage(req: ExtensionRequest) {
        return new Promise<ExtensionResponse>((resolve) => {
          assert.ok(listener);
          listener(req, studioSender, resolve);
        });
      },
    },
    scripting: {
      async executeScript(spec: { target: { tabId: number } }) {
        injectedTabs.push(spec.target.tabId);
        return [];
      },
    },
    tabs: {
      onUpdated: noop,
      onRemoved: noop,
      query: async () => (mode === "orphaned" ? [{ id: 10, url: "https://zuchiangmai.com/post" }] : []),
      get: async (id: number) => ({ id, status: "complete", url: "https://zuchiangmai.com/post" }),
      create: async ({ url }: { url: string }) => {
        createdUrls.push(url);
        return { id: 20, status: "complete", url };
      },
      remove: async (id: number) => {
        removedTabs.push(id);
      },
      async sendMessage(tab: number, message: { type: string }) {
        if (message.type === "CITY_PULL_STATE") {
          if (!injectedTabs.includes(tab)) throw new Error("Receiving end does not exist.");
          return { ok: true };
        }
        if (message.type === "CITY_RPC_X_DRAFT_READY") {
          probeAttempts += 1;
          if (!injectedTabs.includes(tab)) throw new Error("Receiving end does not exist.");
          return { ok: true };
        }
        if (message.type === "CITY_RPC_SAVE_X_DRAFT") {
          return { ok: true, data: receipt };
        }
        throw new Error("Unexpected RPC");
      },
    },
    storage: { local: { get: async () => ({ zupost_city_cache_v1: cache }) } },
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  Object.defineProperty(globalThis, "chrome", { configurable: true, value: api });
  try {
    await background.main?.();
    assert.deepEqual(await saveCityXDraft(request), receipt);
    assert.ok(injectedTabs.includes(10));
    assert.equal(createdUrls.length, 0);

    mode = "no-tab";
    assert.deepEqual(await saveCityXDraft(request), receipt);
    assert.deepEqual(createdUrls, ["https://zuchiangmai.com/post"]);
    assert.ok(injectedTabs.includes(20));
    assert.deepEqual(removedTabs, [20]);
    assert.ok(probeAttempts >= 3);
  } finally {
    if (original) Object.defineProperty(globalThis, "chrome", original);
    else Reflect.deleteProperty(globalThis, "chrome");
  }
});
