import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { act, createElement } from "react";
import { Window } from "happy-dom";
import ts from "typescript";
import background from "../entrypoints/background.ts";
import content from "../entrypoints/zuchiangmai.content.ts";
import { STORAGE_CONNECTED_ACCOUNTS_KEY, type ConnectedChannelAccount } from "../src/core/channel-accounts.ts";
import {
  isRecord,
  parseOpenChannel,
  parseOpenStudioBridgeMessage,
  parseStudioHandoff,
} from "../src/core/city-bridge-parser.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";
import type {
  ExtensionRequest,
  ExtensionResponse,
  StudioHandoffState,
} from "../src/contracts/messages.ts";

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith(".tsx")) return nextLoad(url, context);
    const source = readFileSync(fileURLToPath(url), "utf8");
    const out = ts.transpileModule(source, {
      fileName: fileURLToPath(url),
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ESNext,
      },
    });
    return { format: "module", shortCircuit: true, source: out.outputText };
  },
});

const WIRE_CHANNELS = [
  "x",
  "x-article",
  "substack",
  "substack-note",
  "linkedin",
  "linkedin-article",
  "medium",
  "bsky",
  "threads",
  "instagram",
  "reddit",
  "farcaster",
] as const;

const waitUntil = async <T>(fn: () => T | null | undefined, timeoutMs = 3000): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = fn();
    if (hit !== null && hit !== undefined) return hit;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error("Timed out waiting for condition: " + (globalThis.document?.body?.textContent ?? ""));
};

function readExtensionStateMsg(items: readonly unknown[]): {
  readonly version: string;
  readonly channels: readonly Readonly<Record<string, unknown>>[];
  readonly runs: readonly unknown[];
} | undefined {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const entry = items[i];
    if (
      isRecord(entry) &&
      entry.channel === "zupost-city-bridge" &&
      entry.direction === "from-extension" &&
      entry.type === "ZUPOST_EXTENSION_STATE" &&
      isRecord(entry.payload) &&
      typeof entry.payload.version === "string" &&
      Array.isArray(entry.payload.channels) &&
      Array.isArray(entry.payload.runs)
    ) {
      return {
        version: entry.payload.version,
        channels: entry.payload.channels.filter(isRecord),
        runs: entry.payload.runs,
      };
    }
  }
  return undefined;
}

test("parseOpenChannel and parseOpenStudioBridgeMessage validate wire channels and ignore unknown values", () => {
  for (const ch of WIRE_CHANNELS) {
    assert.equal(parseOpenChannel(ch), ch);
    const parsedTop = parseOpenStudioBridgeMessage({
      type: "ZUPOST_OPEN_SIDEPANEL",
      openChannels: true,
      channel: ch,
    });
    assert.equal(parsedTop?.openChannels, true);
    assert.equal(parsedTop?.channel, ch);

    const parsedNested = parseOpenStudioBridgeMessage({
      channel: "zupost-city-bridge",
      direction: "from-city",
      type: "ZUPOST_OPEN_SIDEPANEL",
      payload: { openChannels: true, channel: ch },
    });
    assert.equal(parsedNested?.openChannels, true);
    assert.equal(parsedNested?.channel, ch);
  }

  for (const bad of ["wechat-mp", "rednote", "youtube", "fb", "unknown", "", " x", "X", "<script>", 42, null, {}]) {
    assert.equal(parseOpenChannel(bad), undefined);
    const parsed = parseOpenStudioBridgeMessage({
      channel: "zupost-city-bridge",
      direction: "from-city",
      type: "ZUPOST_OPEN_SIDEPANEL",
      payload: { openChannels: true, channel: bad },
    });
    assert.equal(parsed?.openChannels, true);
    assert.equal(parsed?.channel, undefined);
  }

  const validHandoff = parseStudioHandoff({ handoffId: "h-1", openChannels: true, channel: "medium" });
  assert.equal(validHandoff?.openChannels, true);
  assert.equal(validHandoff?.channel, "medium");
  const badHandoff = parseStudioHandoff({ handoffId: "h-2", openChannels: true, channel: "evil" });
  assert.equal(badHandoff?.openChannels, true);
  assert.equal(badHandoff?.channel, undefined);
});

test("content script forwards openChannels and validated channel only for ZUPOST_OPEN_SIDEPANEL without synthesizing fromPath", async () => {
  const win = new Window({ url: "https://zuchiangmai.com/channels" });
  const runtimeSent: Readonly<Record<string, unknown>>[] = [];
  const saved = Object.getOwnPropertyDescriptors(globalThis);

  Object.defineProperty(globalThis, "window", { configurable: true, value: win });
  Object.defineProperty(globalThis, "document", { configurable: true, value: win.document });
  Object.defineProperty(globalThis, "CustomEvent", { configurable: true, value: win.CustomEvent });
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      runtime: {
        id: "zupost-ext",
        getManifest: () => ({ version: "0.3.1" }),
        onMessage: { addListener() {}, removeListener() {} },
        sendMessage: async (msg: unknown) => {
          if (isRecord(msg)) runtimeSent.push(msg);
          if (isRecord(msg) && msg.type === "GET_EXTENSION_STATE") {
            return { ok: true, state: { version: "0.3.1", channels: [], runs: [] } };
          }
          return { ok: true };
        },
      },
    },
  });

  try {
    Reflect.apply(content.main, content, []);
    win.dispatchEvent(
      new win.MessageEvent("message", {
        source: win,
        origin: "https://zuchiangmai.com",
        data: {
          channel: "zupost-city-bridge",
          direction: "from-city",
          type: "ZUPOST_OPEN_SIDEPANEL",
          reqId: "request-a",
          payload: { openChannels: true, channel: "substack" },
        },
      }),
    );
    win.dispatchEvent(
      new win.MessageEvent("message", {
        source: win,
        origin: "https://zuchiangmai.com",
        data: {
          channel: "zupost-city-bridge",
          direction: "from-city",
          type: "ZUPOST_OPEN_SIDEPANEL",
          payload: { openChannels: true, channel: "arbitrary-bad" },
        },
      }),
    );
    win.dispatchEvent(
      new win.MessageEvent("message", {
        source: win,
        origin: "https://zuchiangmai.com",
        data: {
          channel: "zupost-city-bridge",
          direction: "from-city",
          type: "ZUPOST_OPEN_STUDIO",
          payload: { openChannels: true, channel: "bsky", newDraft: true },
        },
      }),
    );
    const demoCity = buildDemoCityBundle();
    const demoSession = { ...demoCity.session, cityHost: "zuchiangmai.com" };
    win.dispatchEvent(
      new win.MessageEvent("message", {
        source: win,
        origin: "https://zuchiangmai.com",
        data: {
          channel: "zupost-city-bridge",
          direction: "from-city",
          type: "ZUPOST_QUEUE_BATCH",
          payload: {
            openChannels: true,
            channel: "reddit",
            draftIds: ["d-1"],
            bundle: { ...demoCity, session: demoSession },
          },
        },
      }),
    );

    const panelMsgs = await waitUntil(() => {
      const hits = runtimeSent.filter((m) => m.type === "OPEN_SIDEPANEL");
      return hits.length >= 2 ? hits : null;
    });
    assert.equal(panelMsgs[0]?.reqId, "request-a");
    assert.equal(panelMsgs[0]?.openChannels, true);
    assert.equal(panelMsgs[0]?.channel, "substack");
    assert.equal("fromPath" in (panelMsgs[0] ?? {}), false);
    assert.equal(panelMsgs[1]?.openChannels, true);
    assert.equal("channel" in (panelMsgs[1] ?? {}), false);
    assert.equal("fromPath" in (panelMsgs[1] ?? {}), false);

    const studioMsg = runtimeSent.find((m) => m.type === "OPEN_STUDIO");
    assert.ok(studioMsg);
    assert.equal("openChannels" in studioMsg, false);
    assert.equal("channel" in studioMsg, false);
    assert.equal(studioMsg.fromPath, "/channels");

    const batchMsg = await waitUntil(() => runtimeSent.find((m) => m.type === "QUEUE_BATCH"));
    assert.equal("openChannels" in batchMsg, false);
    assert.equal("channel" in batchMsg, false);
    Reflect.deleteProperty(chrome.runtime, "id");
    win.dispatchEvent(new win.MessageEvent("message", { source: win, origin: win.location.origin }));
    assert.equal(win.document.documentElement.dataset.zupostExtension, undefined);
    assert.equal(win.document.documentElement.dataset.zupostWorkspace, undefined);
    Reflect.set(chrome.runtime, "id", "reloaded");
    Reflect.apply(content.main, content, []);
    const previous = globalThis.zupostBridgeCleanup;
    Reflect.apply(content.main, content, []);
    previous?.();
    assert.equal(win.document.documentElement.dataset.zupostExtension, "0.3.1");
  } finally {
    globalThis.zupostBridgeCleanup?.();
    await win.happyDOM.close();
    for (const k of ["window", "document", "CustomEvent", "chrome"]) {
      const d = saved[k];
      if (d) Object.defineProperty(globalThis, k, d);
      else Reflect.deleteProperty(globalThis, k);
    }
  }
});

test("background OPEN_SIDEPANEL persists openChannels/channel without opening a tab and pushes saved channels back through storage.onChanged -> EXTENSION_STATE_UPDATED -> ZUPOST_EXTENSION_STATE", async () => {
  const storage: Record<string, unknown> = {};
  const session: Record<string, unknown> = {};
  const createdUrls: string[] = [];
  const postedToPage: unknown[] = [];
  const forwardedTabMsgs: unknown[] = [];
  let openedSidePanels = 0;
  let bgListener: ((req: ExtensionRequest, sender: object, done: (res: ExtensionResponse) => void) => void) | undefined;
  let storageChanged: ((changes: Readonly<Record<string, chrome.storage.StorageChange>>, area: string) => void) | undefined;
  let contentListener: ((msg: unknown, sender: object, sendResponse: (r: unknown) => void) => boolean) | undefined;
  let listenerTarget: "bg" | "content" = "bg";
  const noop = { addListener() {}, removeListener() {} };

  const win = new Window({ url: "https://zuchiangmai.com/channels" });
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  const origPost = win.postMessage.bind(win);
  Object.defineProperty(win, "postMessage", {
    configurable: true,
    value: (data: unknown) => {
      postedToPage.push(data);
      origPost(data, "*");
    },
  });

  const api = {
    runtime: {
      id: "zupost-test",
      onMessage: {
        addListener(fn: (msg: unknown, sender: object, done: (res: unknown) => void) => boolean | void) {
          if (listenerTarget === "bg") {
            bgListener = (req, sender, done) => {
              fn(req, sender, (res) => done(res as ExtensionResponse));
            };
          } else {
            contentListener = (msg, sender, done) => Boolean(fn(msg, sender, done));
          }
        },
        removeListener() {},
      },
      onMessageExternal: noop,
      onInstalled: noop,
      async sendMessage() {
        return { ok: true, state: { version: "0.3.1", channels: [], runs: [] } };
      },
      getManifest: () => ({ version: "0.3.1", host_permissions: ["https://zuchiangmai.com/*"] }),
      getURL: (p: string) => `chrome-extension://zupost-test/${p}`,
    },
    sidePanel: {
      async open() {
        openedSidePanels += 1;
      },
    },
    tabs: {
      onUpdated: noop,
      query: async ({ url }: { url?: string | string[] }) => {
        const patterns = Array.isArray(url) ? url : url ? [url] : [];
        if (patterns.some((p) => p.includes("/post"))) return [];
        return [{ id: 10, windowId: 5, url: "https://zuchiangmai.com/channels" }];
      },
      create: async ({ url }: { url: string }) => {
        createdUrls.push(url);
        return { id: 20, windowId: 5, url };
      },
      update: async () => ({ id: 20, windowId: 5 }),
      sendMessage: async (_tabId: number, msg: unknown) => {
        forwardedTabMsgs.push(msg);
        contentListener?.(msg, {}, () => {});
        return { ok: true };
      },
    },
    windows: { update: async () => {} },
    storage: {
      local: {
        get: async () => structuredClone(storage),
        set: async (u: Record<string, unknown>) => {
          Object.assign(storage, structuredClone(u));
        },
        remove: async (k: string) => {
          delete storage[k];
        },
      },
      session: {
        get: async () => structuredClone(session),
        set: async (u: Record<string, unknown>) => {
          Object.assign(session, structuredClone(u));
        },
      },
      onChanged: {
        addListener(fn: NonNullable<typeof storageChanged>) {
          storageChanged = fn;
        },
        removeListener() {},
      },
    },
  };

  Object.defineProperty(globalThis, "window", { configurable: true, value: win });
  Object.defineProperty(globalThis, "document", { configurable: true, value: win.document });
  Object.defineProperty(globalThis, "CustomEvent", { configurable: true, value: win.CustomEvent });
  Object.defineProperty(globalThis, "chrome", { configurable: true, value: api });

  try {
    await background.main?.();
    const bgOnMessage = bgListener;
    assert.ok(bgOnMessage);
    listenerTarget = "content";
    Reflect.apply(content.main, content, []);
    assert.ok(contentListener);

    const sendBg = (req: ExtensionRequest, sender: object = { tab: { id: 10, windowId: 5 } }) =>
      new Promise<ExtensionResponse>((resolve) => {
        bgOnMessage(req, sender, resolve);
      });

    const openRes = await sendBg({
      type: "OPEN_SIDEPANEL",
      openChannels: true,
      channel: "bsky",
      fromPath: "/channels",
    });
    assert.equal(openRes.ok, true);
    assert.equal(openedSidePanels, 1);
    assert.equal(createdUrls.length, 0);

    const cached = await sendBg({ type: "GET_CACHED_CITY" });
    assert.ok(cached.ok && "handoff" in cached);
    assert.equal(cached.handoff?.openChannels, true);
    assert.equal(cached.handoff?.channel, "bsky");

    await sendBg({ type: "CONSUME_STUDIO_HANDOFF", handoffId: cached.handoff?.handoffId });
    const afterConsume = await sendBg({ type: "GET_CACHED_CITY" });
    assert.ok(afterConsume.ok && "handoff" in afterConsume);
    assert.equal(afterConsume.handoff, null);

    const badReq: ExtensionRequest = JSON.parse(
      JSON.stringify({ type: "OPEN_SIDEPANEL", openChannels: true, channel: "invalid-ch" }),
    );
    const openBad = await sendBg(badReq);
    assert.equal(openBad.ok, true);
    assert.equal(createdUrls.length, 0);
    const cachedBad = await sendBg({ type: "GET_CACHED_CITY" });
    assert.ok(cachedBad.ok && "handoff" in cachedBad);
    assert.equal(cachedBad.handoff?.openChannels, true);
    assert.equal(cachedBad.handoff?.channel, undefined);

    const wsRes = await sendBg({
      type: "OPEN_WORKSPACE",
      cityHost: "zuchiangmai.com",
      openChannels: true,
      channel: "medium",
    });
    assert.equal(wsRes.ok, true);
    assert.equal(createdUrls[0], "https://zuchiangmai.com/post");
    const cachedWs = await sendBg({ type: "GET_CACHED_CITY" });
    assert.ok(cachedWs.ok && "handoff" in cachedWs);
    assert.equal(cachedWs.handoff?.openChannels, true);
    assert.equal(cachedWs.handoff?.channel, "medium");

    const draftRejected = await sendBg({
      type: "OPEN_SIDEPANEL",
      openChannels: true,
      channel: "x",
      draftId: "draft-needs-scope",
    });
    assert.equal(draftRejected.ok, false);

    const newAccount: ConnectedChannelAccount = {
      id: "bsky::alice.bsky.social",
      familyId: "bsky",
      defaultChannel: "bsky",
      handle: "alice.bsky.social",
      displayName: "Alice",
      kind: "primary",
      source: "browser",
      addedAt: 1000,
    };
    storage[STORAGE_CONNECTED_ACCOUNTS_KEY] = [newAccount];
    assert.ok(storageChanged);
    storageChanged({ [STORAGE_CONNECTED_ACCOUNTS_KEY]: { newValue: [newAccount] } }, "local");

    await waitUntil(() => {
      const hit = readExtensionStateMsg(postedToPage);
      return hit?.channels.some((c) => c.channel === "bsky" && c.handle === "alice.bsky.social") ? hit : null;
    });
    assert.ok(
      forwardedTabMsgs.some(
        (m) => isRecord(m) && m.type === "EXTENSION_STATE_UPDATED" && isRecord(m.state) && Array.isArray(m.state.channels) && m.state.channels.length === 1,
      ),
    );
    const finalState = readExtensionStateMsg(postedToPage);
    assert.equal(finalState?.version, "0.3.1");
    assert.equal(finalState?.channels[0]?.channel, "bsky");
    assert.equal(finalState?.channels[0]?.handle, "alice.bsky.social");

    const add = { type: "OPEN_SIDEPANEL", openChannels: true, channel: "x", reqId: "one" } as const;
    const panel = { id: api.runtime.id, url: api.runtime.getURL("sidepanel.html") };
    let windowId = 5;
    let tabId = -1;

    const pull = async () => {
      const result = await sendBg({ type: "GET_CHANNEL_FORM", windowId }, tabId < 0 ? panel : { ...panel, frameId: 0, tab: { id: tabId, windowId } });
      assert.ok(result.ok && "handoff" in result);
      return result.handoff;
    };
    await sendBg(add);
    const first = await pull();
    assert.equal(first?.channel, "x");
    assert.ok(first);
    const ready = { type: "CHANNEL_FORM_READY", windowId, handoffId: first.handoffId, channel: "x" } as const;
    windowId = 6;
    assert.equal(await pull(), null);
    assert.equal((await sendBg({ ...ready, windowId }, panel)).ok, false);
    windowId = 5;
    assert.equal((await sendBg({ ...ready, channel: "medium" }, panel)).ok, false);
    assert.equal((await sendBg(ready, panel)).ok, true);
    assert.equal((await sendBg(ready, panel)).ok, false);
    assert.ok(postedToPage.some(m => isRecord(m) && m.type === "ZUPOST_CHANNELS_RESULT" && m.reqId === "one" && m.status === "ready"));
    assert.equal(createdUrls.length, 1);
    api.sidePanel.open = async () => { throw Error("denied"); };
    await sendBg({ type: "OPEN_SIDEPANEL" });
    assert.equal(createdUrls.length, 1);
    await sendBg(add);
    assert.equal(createdUrls.length, 2);
    assert.equal(await pull(), null);
    tabId = 20;
    assert.equal((await pull())?.channel, "x");
    api.tabs.query = async () => [{ id: 20, windowId: 5, url: createdUrls[1]! }];
    api.sidePanel.open = () => { throw Error("sync"); };
    await sendBg({ ...add, reqId: "two" });
    assert.equal(createdUrls.length, 2);
    Reflect.deleteProperty(api, "sidePanel");
    api.tabs.query = async () => [];
    api.tabs.create = async () => { throw Error("private"); };
    assert.equal((await sendBg(add)).ok, false);
    assert.equal(await pull(), null);
  } finally {
    globalThis.zupostBridgeCleanup?.();
    await win.happyDOM.close();
    for (const k of ["window", "document", "CustomEvent", "chrome"]) {
      const d = saved[k];
      if (d) Object.defineProperty(globalThis, k, d);
      else Reflect.deleteProperty(globalThis, k);
    }
  }
});

test("SidePanelApp opens inline Channels view from handoff, pre-selects channel on cold and warm updates, saves and removes accounts", async () => {
  const ui = new Window({ url: "chrome-extension://zupost/sidepanel.html?lang=en" });
  const initialAccount: ConnectedChannelAccount = {
    id: "x::alice",
    familyId: "x",
    defaultChannel: "x-article",
    handle: "alice",
    displayName: "Alice X",
    kind: "primary",
    source: "browser",
    addedAt: 1,
  };
  const chromeStore: Record<string, unknown> = {
    [STORAGE_CONNECTED_ACCOUNTS_KEY]: [initialAccount],
  };
  const consumedIds: string[] = [];
  const listeners = new Set<(msg: unknown) => void>();
  const runtimeListener = (msg: unknown): void => {
    for (const listener of listeners) listener(msg);
  };
  const confirmations: string[] = [];
  let currentHandoff: StudioHandoffState | null = {
    handoffId: "h-ch-1",
    openChannels: true,
    channel: "substack",
    createdAt: 1,
  };

  const keys = [
    "window", "document", "navigator", "location", "localStorage", "HTMLElement",
    "HTMLInputElement", "HTMLSelectElement", "HTMLButtonElement", "Element", "Node", "Text", "Event", "MouseEvent",
  ] as const;
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  const nextGlobals: Record<string, unknown> = {
    ...Object.fromEntries(keys.map((k) => [k, ui[k]])),
    getComputedStyle: ui.getComputedStyle.bind(ui),
    requestAnimationFrame: ui.requestAnimationFrame.bind(ui),
    cancelAnimationFrame: ui.cancelAnimationFrame.bind(ui),
    chrome: {
      windows: { getCurrent: async () => ({ id: 5 }) },
      tabs: { getCurrent: async () => undefined },
      permissions: {
        contains: async () => true,
        request: async () => true,
      },
      storage: {
        local: {
          get: async () => structuredClone(chromeStore),
          set: async (u: Record<string, unknown>) => {
            Object.assign(chromeStore, structuredClone(u));
          },
          remove: async (k: string) => {
            delete chromeStore[k];
          },
        },
        onChanged: { addListener() {}, removeListener() {} },
      },
      runtime: {
        id: "zupost",
        onMessage: {
          addListener(fn: (msg: unknown) => void) {
            listeners.add(fn);
          },
          removeListener(fn: (msg: unknown) => void) { listeners.delete(fn); },
        },
        sendMessage: (req: ExtensionRequest, cb?: (res: ExtensionResponse) => void) => {
          let res: ExtensionResponse = { ok: true, runs: [] };
          if (req.type === "CHANNEL_FORM_READY") confirmations.push(req.channel);
          if (req.type === "GET_DELIVERIES") res = { ok: true, runs: [] };
          else if (req.type === "GET_CACHED_CITY") {
            res = {
              ok: true,
              connected: false,
              session: null,
              entities: [],
              events: [],
              drafts: [],
              posted: [],
              materials: [],
              handoff: currentHandoff,
            };
          } else if (req.type === "CONSUME_STUDIO_HANDOFF") {
            if (req.handoffId) consumedIds.push(req.handoffId);
            if (!req.handoffId || currentHandoff?.handoffId === req.handoffId) {
              currentHandoff = null;
            }
            res = { ok: true, handoff: null };
          }
          cb?.(res);
          return Promise.resolve(res);
        },
      },
    },
  };
  for (const [k, v] of Object.entries(nextGlobals)) {
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  }
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true, writable: true });

  const { createRoot } = await import("react-dom/client");
  const { SidePanelApp } = await import("../src/ui/SidePanelApp.tsx");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(createElement(SidePanelApp));
    });

    const selectEl = await waitUntil(() => host.querySelector<HTMLSelectElement>(".zp-sp-ch-form select"));
    assert.equal(selectEl.value, "substack");
    await waitUntil(() => (consumedIds.includes("h-ch-1") ? true : null));

    await act(async () => {
      currentHandoff = { handoffId: "h-ch-2", openChannels: true, channel: "bsky", createdAt: 2 };
      runtimeListener({ type: "STUDIO_HANDOFF_UPDATED", handoff: currentHandoff });
    });

    const warmSelect = await waitUntil(() => {
      const el = host.querySelector<HTMLSelectElement>(".zp-sp-ch-form select");
      return el?.value === "bsky" ? el : null;
    });
    assert.equal(warmSelect.value, "bsky");
    await waitUntil(() => (consumedIds.includes("h-ch-2") ? true : null));

    const handleInput = await waitUntil(() => host.querySelector<HTMLInputElement>(".zp-sp-ch-form input"));
    await act(async () => {
      Object.getOwnPropertyDescriptor(ui.HTMLInputElement.prototype, "value")?.set?.call(handleInput, "alice.bsky.social");
      handleInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      currentHandoff = { handoffId: "repeat", openChannels: true, channel: "bsky", createdAt: 3 };
      runtimeListener({ type: "STUDIO_HANDOFF_UPDATED", handoff: currentHandoff });
    });
    assert.equal(handleInput.value, "alice.bsky.social");
    const saveBtn = Array.from(host.querySelectorAll(".zp-sp-ch-form button")).find(
      (b): b is HTMLButtonElement => b instanceof HTMLButtonElement && b.textContent === "Save Channel",
    );
    assert.ok(saveBtn);
    await act(async () => {
      saveBtn.click();
    });

    await waitUntil(() => {
      const list = chromeStore[STORAGE_CONNECTED_ACCOUNTS_KEY];
      return Array.isArray(list) && list.length === 2 ? list : null;
    });
    const afterAdd = chromeStore[STORAGE_CONNECTED_ACCOUNTS_KEY] as readonly ConnectedChannelAccount[];
    assert.ok(afterAdd.some((a) => a.defaultChannel === "bsky" && a.handle === "alice.bsky.social"));

    const removeButtons = Array.from(host.querySelectorAll(".zp-sp-channels button")).filter(
      (b): b is HTMLButtonElement => b instanceof HTMLButtonElement && b.textContent === "Remove",
    );
    assert.equal(removeButtons.length, 2);
    await act(async () => {
      removeButtons[1]?.click();
    });

    await waitUntil(() => {
      const list = chromeStore[STORAGE_CONNECTED_ACCOUNTS_KEY];
      return Array.isArray(list) && list.length === 1 ? list : null;
    });
    const afterRemove = chromeStore[STORAGE_CONNECTED_ACCOUNTS_KEY] as readonly ConnectedChannelAccount[];
    assert.equal(afterRemove[0]?.defaultChannel, "x-article");

    const backBtn = Array.from(host.querySelectorAll(".zp-sp-channels-head button")).find(
      (b): b is HTMLButtonElement => b instanceof HTMLButtonElement && b.textContent === "← Back",
    );
    assert.ok(backBtn);
    await act(async () => {
      backBtn.click();
    });
    await waitUntil(() => (!host.querySelector(".zp-sp-channels") ? true : null));

    const openChannelsBtn = Array.from(host.querySelectorAll("button")).find(
      (b): b is HTMLButtonElement => b instanceof HTMLButtonElement && b.textContent?.trim() === "Channels",
    );
    assert.ok(openChannelsBtn);
    await act(async () => {
      openChannelsBtn.click();
    });
    await waitUntil(() => (host.querySelector(".zp-sp-channels") ? true : null));
    assert.equal(host.querySelector(".zp-sp-ch-form"), null);

    const backBtn2 = Array.from(host.querySelectorAll(".zp-sp-channels-head button")).find(
      (b): b is HTMLButtonElement => b instanceof HTMLButtonElement && b.textContent === "← Back",
    );
    assert.ok(backBtn2);
    await act(async () => {
      backBtn2.click();
    });
    await waitUntil(() => (!host.querySelector(".zp-sp-channels") ? true : null));
    await act(async () => {
      currentHandoff = { handoffId: "h-ch-3", openChannels: true, createdAt: 3 };
      runtimeListener({ type: "STUDIO_HANDOFF_UPDATED", handoff: currentHandoff });
    });
    await waitUntil(() => (host.querySelector(".zp-sp-channels") ? true : null));
    assert.equal(host.querySelector(".zp-sp-ch-form"), null);
    await waitUntil(() => (consumedIds.includes("h-ch-3") ? true : null));
    await act(async () => { host.querySelector<HTMLButtonElement>(".zp-sp-channels-head button")?.click(); });
    assert.equal(host.querySelector(".zp-sp-channels"), null);
    await act(async () => {
      currentHandoff = { handoffId: "warm-x", openChannels: true, channel: "x", createdAt: 4 };
      runtimeListener({ type: "STUDIO_HANDOFF_UPDATED", handoff: currentHandoff });
    });
    assert.equal(host.querySelector<HTMLSelectElement>(".zp-sp-ch-form select")?.value, "x");
    assert.equal(confirmations.at(-1), "x");
  } finally {
    await act(async () => {
      root.unmount();
    });
    await ui.happyDOM.close();
    for (const key of [...keys, "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "chrome", "IS_REACT_ACT_ENVIRONMENT"]) {
      const desc = saved[key];
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
