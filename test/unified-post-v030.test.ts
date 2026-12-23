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
import type { CityBridgeBundle, CityDraftSummary } from "../src/contracts/composer.ts";
import type { ExtensionRequest, ExtensionResponse } from "../src/contracts/messages.ts";
import {
  type ConnectedChannelAccount,
  dedupeAccountsForWorkKind,
  mergeCityAndBrowserAccounts,
  resolveDefaultEntityScope,
} from "../src/core/channel-accounts.ts";
import { parseOpenStudioBridgeMessage, runOpenStudioHandoff } from "../src/core/city-bridge-parser.ts";
import {
  DEFAULT_CITY_HOST,
  cityOriginPattern,
  cityWorkspaceUrl,
  isBuiltInCityHost,
  mergeDefaultCity,
  normalizeCityHost,
  removeCityEntry,
  upsertCityEntry,
} from "../src/core/city-registry.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";
import { buildExtensionStatePayload } from "../src/core/extension-state.ts";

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

const waitUntil = async <T>(fn: () => T | null | undefined, timeoutMs = 3000): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = fn();
    if (hit !== null && hit !== undefined) return hit;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error("Timed out waiting for condition: " + (globalThis.document?.body?.textContent ?? ""));
};

test("mergeCityAndBrowserAccounts hydrates Pol schedulableAccounts and expectedHandles, skips fb, honors browser overrides, and dedupes Recap X to x-article only", () => {
  const base = buildDemoCityBundle();
  const bundle: CityBridgeBundle = {
    ...base,
    session: {
      ...base.session,
      activeEntityId: "city:main",
      activeEntityName: "ZuChiangMai",
      activeEntityKind: "city",
      xDraftApi: true,
    },
    entities: [
      {
        id: "me:did:zu:alice",
        kind: "me",
        name: "Alice",
        expectedHandles: {
          x: "@alice",
          ins: "alice.ig",
          fb: "alice.fb",
          substack: "alice.substack.com",
          medium: "alice-medium",
          linkedin: "alice-li",
          bsky: "alice.bsky.social",
          threads: "alice.threads",
          farcaster: "alice.fc",
          reddit: "alice-r",
        },
      },
      {
        id: "city:main",
        kind: "city",
        name: "ZuChiangMai",
        expectedHandles: {},
      },
    ],
    schedulableAccounts: [
      {
        platform: "x",
        id: "x-sched-1",
        owner: "me",
        handle: "alice",
        name: "Alice X",
        entityIds: ["me:did:zu:alice"],
      },
      {
        platform: "fb",
        id: "fb-1",
        owner: "me",
        handle: "alice.fb",
        name: "Alice FB",
        entityIds: ["me:did:zu:alice"],
      },
    ],
  };

  const browserAccounts: readonly ConnectedChannelAccount[] = [
    {
      id: "me:did:zu:alice::x::alice",
      entityId: "me:did:zu:alice",
      familyId: "x",
      defaultChannel: "x-article",
      handle: "alice",
      displayName: "Alice Custom Label",
      kind: "primary",
      xDraftVia: "browser",
      source: "browser",
      addedAt: 100,
    },
    {
      id: "me:did:zu:alice::substack::alice",
      entityId: "me:did:zu:alice",
      familyId: "substack",
      defaultChannel: "substack",
      handle: "alice",
      displayName: "Alice Journal",
      kind: "publication",
      subtarget: "alice-custom",
      source: "browser",
      addedAt: 101,
    },
  ];

  const merged = mergeCityAndBrowserAccounts(bundle, browserAccounts);
  assert.equal(merged.some((acc) => acc.defaultChannel === "fb" || acc.familyId === "fb"), false);

  const xArticle = merged.find((acc) => acc.entityId === "me:did:zu:alice" && acc.defaultChannel === "x-article");
  const xShort = merged.find((acc) => acc.entityId === "me:did:zu:alice" && acc.defaultChannel === "x");
  assert.ok(xArticle);
  assert.ok(xShort);
  assert.equal(xArticle.displayName, "Alice Custom Label");
  assert.equal(xArticle.xDraftVia, "browser");
  assert.equal(xArticle.source, "browser");
  assert.equal(xShort.source, "city");

  const substack = merged.find((acc) => acc.entityId === "me:did:zu:alice" && acc.defaultChannel === "substack");
  assert.ok(substack);
  assert.equal(substack.subtarget, "alice-custom");
  assert.equal(substack.displayName, "Alice Journal");

  assert.equal(
    merged.some((acc) => acc.defaultChannel === "instagram" && acc.handle === "alice.ig"),
    true,
  );
  assert.equal(
    merged.filter((acc) => acc.entityId === "me:did:zu:alice" && acc.defaultChannel === "x-article").length,
    1,
  );

  assert.equal(
    resolveDefaultEntityScope(bundle.session, bundle.entities, merged),
    "all",
    "defaults to all when activeEntityId has zero accounts while another entity has accounts",
  );

  const recapAccounts = dedupeAccountsForWorkKind(merged, "recap");
  assert.equal(recapAccounts.some((acc) => acc.defaultChannel === "x" || acc.defaultChannel === "x-long"), false);
  assert.equal(recapAccounts.filter((acc) => acc.defaultChannel === "x-article").length, 1);

  const xCityOnly = mergeCityAndBrowserAccounts(bundle, []);
  const hydratedXArt = xCityOnly.find((acc) => acc.defaultChannel === "x-article");
  assert.equal(hydratedXArt?.xDraftVia, "post");
});

test("city-registry validates custom hosts, strips ports for origin patterns, and preserves default city", () => {
  assert.deepEqual(normalizeCityHost("city.example.org"), { host: "city.example.org", protocol: "https" });
  assert.deepEqual(normalizeCityHost("https://city.example.org/post"), { host: "city.example.org", protocol: "https" });
  assert.deepEqual(normalizeCityHost("http://127.0.0.1:8787"), { host: "127.0.0.1:8787", protocol: "http" });
  assert.equal(normalizeCityHost("http://city.example.org"), null);
  assert.equal(normalizeCityHost("https://*.example.org"), null);
  assert.equal(normalizeCityHost("ftp://city.example.org"), null);
  assert.equal(cityOriginPattern({ host: "127.0.0.1:8787", protocol: "http" }), "http://127.0.0.1/*");
  assert.equal(cityWorkspaceUrl("city.example.org", { fromPath: "/archive?tab=recaps" }), "https://city.example.org/post?from=%2Farchive%3Ftab%3Drecaps");
  assert.equal(isBuiltInCityHost("zuchiangmai.com"), true);
  assert.equal(isBuiltInCityHost("alpha.zuzalu.ink"), true);
  assert.equal(isBuiltInCityHost("city.example.org"), false);

  const added = upsertCityEntry(mergeDefaultCity([]), { host: "city.example.org", label: "city", protocol: "https" });
  assert.equal(added.length, 2);
  const removed = removeCityEntry(added, DEFAULT_CITY_HOST);
  assert.equal(removed.some((c) => c.host === DEFAULT_CITY_HOST), true);
  assert.equal(removeCityEntry(added, "city.example.org").length, 1);
});

test("background OPEN_WORKSPACE, OPEN_STUDIO, and QUEUE_BATCH route to <city>/post, never studio.html, and broadcast ZUPOST_EXTENSION_STATE", async () => {
  const city = buildDemoCityBundle();
  const baseDraft = city.drafts[0];
  assert.ok(baseDraft);
  const d1: CityDraftSummary = { ...baseDraft, id: "batch-1", title: "Batch Recap", workKind: "recap" };
  const d2: CityDraftSummary = { ...baseDraft, id: "batch-2", title: "Batch Essay", workKind: "article" };

  const storage: Record<string, unknown> = {};
  const session: Record<string, unknown> = {};
  const createdUrls: string[] = [];
  const updatedTabs: { id: number; url?: string; active?: boolean }[] = [];
  const tabMessages: { tabId: number; msg: unknown }[] = [];
  const registeredScripts: unknown[] = [];
  let openedSidePanel = 0;
  let listener: ((req: ExtensionRequest, sender: object, done: (res: ExtensionResponse) => void) => void) | undefined;
  const noop = { addListener() {}, removeListener() {} };

  const existingPostTabs: { id: number; windowId: number; url: string }[] = [];
  const api = {
    runtime: {
      id: "zupost-test",
      onMessage: {
        addListener(fn: typeof listener) {
          listener = fn;
        },
      },
      onMessageExternal: noop,
      onInstalled: noop,
      async sendMessage() {},
      getManifest: () => ({ version: "0.3.0", host_permissions: ["https://zuchiangmai.com/*"] }),
      getURL: (p: string) => `chrome-extension://zupost-test/${p}`,
    },
    sidePanel: {
      async open() {
        openedSidePanel += 1;
      },
    },
    permissions: {
      contains: async () => true,
    },
    scripting: {
      registerContentScripts: async (scripts: unknown[]) => {
        registeredScripts.push(...scripts);
      },
      unregisterContentScripts: async () => {},
      executeScript: async () => [],
    },
    tabs: {
      onUpdated: noop,
      query: async ({ url }: { url?: string | string[] }) => {
        const patterns = Array.isArray(url) ? url : url ? [url] : [];
        if (patterns.some((p) => p.includes("/post"))) return existingPostTabs;
        return [{ id: 10, windowId: 1, url: "https://zuchiangmai.com/post" }];
      },
      create: async ({ url }: { url: string }) => {
        createdUrls.push(url);
        const tab = { id: 20 + createdUrls.length, windowId: 1, url };
        existingPostTabs.push(tab);
        return tab;
      },
      update: async (id: number, props: { url?: string; active?: boolean }) => {
        updatedTabs.push({ id, ...props });
        return { id, windowId: 1 };
      },
      sendMessage: async (tabId: number, msg: unknown) => {
        tabMessages.push({ tabId, msg });
        return { ok: true };
      },
    },
    windows: {
      update: async () => {},
    },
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
      onChanged: noop,
    },
  };

  Object.defineProperty(globalThis, "chrome", { configurable: true, value: api });
  await background.main?.();
  const send = (req: ExtensionRequest, sender: object = { tab: { id: 10, windowId: 1 } }) =>
    new Promise<ExtensionResponse>((resolve) => {
      assert.ok(listener);
      listener(req, sender, resolve);
    });

  await send({ type: "BRIDGE_SYNC_CITY", ...city, drafts: [d1, d2] });
  const extStateRes = await send({ type: "GET_EXTENSION_STATE" });
  assert.ok(extStateRes.ok && "state" in extStateRes);
  assert.equal(extStateRes.state.version, "0.3.0");
  assert.ok(extStateRes.state.channels.length > 0);
  assert.ok(tabMessages.some((m) => (m.msg as { type?: string }).type === "EXTENSION_STATE_UPDATED"));

  const openRes = await send({
    type: "OPEN_STUDIO",
    bundle: { ...city, drafts: [d1, d2] },
    draftId: d1.id,
    draft: d1,
    fromPath: "/events/ev-1?tab=recaps",
  });
  assert.equal(openRes.ok, true);
  assert.equal(createdUrls[0], "https://zuchiangmai.com/post?from=%2Fevents%2Fev-1%3Ftab%3Drecaps");
  assert.equal(createdUrls.some((u) => u.includes("studio.html")), false);
  assert.ok(openedSidePanel >= 1);

  const openAgain = await send({ type: "OPEN_WORKSPACE", cityHost: "zuchiangmai.com" });
  assert.equal(openAgain.ok, true);
  assert.equal(createdUrls.length, 1);
  assert.equal(updatedTabs.length, 1);
  assert.equal(updatedTabs[0]?.active, true);

  const batchMsg = parseOpenStudioBridgeMessage({
    type: "ZUPOST_QUEUE_BATCH",
    drafts: [d1, d2],
    autoQueue: true,
    fromPath: "/archive",
  });
  assert.ok(batchMsg);
  assert.deepEqual(batchMsg.draftIds, ["batch-1", "batch-2"]);
  assert.equal(batchMsg.autoQueue, true);
  assert.equal(batchMsg.fromPath, "/archive");

  const batchRes = await send({
    type: "QUEUE_BATCH",
    drafts: [d1, d2],
    draftIds: ["batch-1", "batch-2"],
    autoQueue: true,
    bundle: { ...city, drafts: [d1, d2] },
  });
  assert.equal(batchRes.ok, true);
  const cached = await send({ type: "GET_CACHED_CITY" });
  assert.ok(cached.ok && "handoff" in cached);
  assert.deepEqual(cached.handoff?.draftIds, ["batch-1", "batch-2"]);
  assert.equal(cached.handoff?.autoQueue, true);

  const regRes = await send(
    { type: "REGISTER_CITY_CONTENT_SCRIPT", cityHost: "city.example.org", protocol: "https" },
    { id: "zupost-test", frameId: 0, url: "chrome-extension://zupost-test/sidepanel.html" },
  );
  assert.ok(regRes.ok && "registered" in regRes && regRes.registered === true);
  assert.equal(registeredScripts.length, 1);

  const workspaceHandoff = await runOpenStudioHandoff(
    { type: "OPEN_WORKSPACE", cityHost: "zuchiangmai.com" },
    {
      defaultSession: city.session,
      studioBaseUrl: "https://zuchiangmai.com/post",
      nextHandoffId: () => "h-ws-1",
      nowMs: () => 1,
      readCityCache: async () => city,
      writeCityCache: async () => {},
      writeHandoff: async () => {},
      broadcastCityState: () => {},
      broadcastHandoff: () => {},
      queryStudioTabs: async () => [{ id: 55, windowId: 2, url: "https://zuchiangmai.com/post" }],
      updateTab: async () => {},
      focusWindow: async () => {},
      createTab: async () => {
        throw new Error("Should reuse existing /post tab");
      },
    },
  );
  assert.equal(workspaceHandoff.reusedTabId, 55);
  assert.equal(workspaceHandoff.fullUrl, "https://zuchiangmai.com/post");
});

test("content script sets zupostWorkspace=post, emits ZUPOST_EXTENSION_STATE, and forwards ZUPOST_QUEUE_BATCH with fromPath", async () => {
  const win = new Window({ url: "https://zuchiangmai.com/events/salon-1?tab=recaps" });
  const posted: unknown[] = [];
  const runtimeSent: unknown[] = [];
  const statePayload = buildExtensionStatePayload({
    version: "0.3.0",
    browserAccounts: [
      {
        id: "x::alice",
        familyId: "x",
        defaultChannel: "x-article",
        handle: "alice",
        displayName: "Alice",
        kind: "primary",
        source: "browser",
        addedAt: 1,
      },
    ],
    runs: [],
  });
  let runtimeListener: ((msg: unknown, sender: object, sendResponse: (r: unknown) => void) => boolean) | undefined;

  const saved = Object.getOwnPropertyDescriptors(globalThis);
  const origPost = win.postMessage.bind(win);
  Object.defineProperty(win, "postMessage", {
    configurable: true,
    value: (data: unknown) => {
      posted.push(data);
      origPost(data, "*");
    },
  });
  Object.defineProperty(globalThis, "window", { configurable: true, value: win });
  Object.defineProperty(globalThis, "document", { configurable: true, value: win.document });
  Object.defineProperty(globalThis, "CustomEvent", { configurable: true, value: win.CustomEvent });
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      runtime: {
        id: "zupost-ext",
        getManifest: () => ({ version: "0.3.0" }),
        onMessage: {
          addListener(fn: typeof runtimeListener) {
            runtimeListener = fn;
          },
          removeListener() {},
        },
        sendMessage: async (msg: unknown) => {
          runtimeSent.push(msg);
          if ((msg as { type?: string }).type === "GET_EXTENSION_STATE") {
            return { ok: true, state: statePayload };
          }
          return { ok: true };
        },
      },
    },
  });

  try {
    Reflect.apply(content.main, content, []);
    assert.equal(win.document.documentElement.dataset.zupostExtension, "0.3.0");
    assert.equal(win.document.documentElement.dataset.zupostEditions, "1");
    assert.equal(win.document.documentElement.dataset.zupostWorkspace, "post");

    await waitUntil(() =>
      posted.some((m) => (m as { type?: string }).type === "ZUPOST_EXTENSION_STATE") ? true : null,
    );
    const extMsg = posted.find((m) => (m as { type?: string }).type === "ZUPOST_EXTENSION_STATE") as {
      channel: string;
      direction: string;
      type: string;
      payload: { version: string; channels: readonly unknown[]; runs: readonly unknown[] };
    };
    assert.equal(extMsg.channel, "zupost-city-bridge");
    assert.equal(extMsg.direction, "from-extension");
    assert.equal(extMsg.payload.version, "0.3.0");
    assert.equal(extMsg.payload.channels.length, 1);
    assert.deepEqual(extMsg.payload.runs, []);

    const city = buildDemoCityBundle();
    const d1 = city.drafts[0];
    assert.ok(d1);
    const session = { ...city.session, cityHost: "zuchiangmai.com" };
    win.dispatchEvent(
      new win.MessageEvent("message", {
        source: win,
        origin: "https://zuchiangmai.com",
        data: {
          channel: "zupost-city-bridge",
          direction: "from-city",
          type: "ZUPOST_QUEUE_BATCH",
          draftIds: [d1.id],
          bundle: { ...city, session },
        },
      }),
    );

    await waitUntil(() =>
      runtimeSent.some((m) => (m as { type?: string }).type === "QUEUE_BATCH") ? true : null,
    );
    const qb = runtimeSent.find((m) => (m as { type?: string }).type === "QUEUE_BATCH") as {
      fromPath?: string;
      autoQueue?: boolean;
      draftIds?: readonly string[];
    };
    assert.equal(qb.fromPath, "/events/salon-1?tab=recaps");
    assert.equal(qb.autoQueue, true);
    assert.deepEqual(qb.draftIds, [d1.id]);

    assert.ok(runtimeListener);
    runtimeListener(
      {
        type: "EXTENSION_STATE_UPDATED",
        state: { ...statePayload, version: "0.3.0-live" },
      },
      {},
      () => {},
    );
    assert.equal(
      posted.some((m) => (m as { type?: string; payload?: { version?: string } }).type === "ZUPOST_EXTENSION_STATE" && (m as { payload?: { version?: string } }).payload?.version === "0.3.0-live"),
      true,
    );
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

test("SidePanelApp renders City Switcher Trust Domain card, inline Channels view saving to chrome.storage.local, and Batch Queue Recap card", async () => {
  const ui = new Window({ url: "chrome-extension://zupost/sidepanel.html?lang=en" });
  const city = buildDemoCityBundle();
  const recapDraft: CityDraftSummary = {
    ...city.drafts[0]!,
    id: "recap-batch-1",
    title: "Weekly Recap",
    workKind: "recap",
    format: "article",
  };
  const chromeStore: Record<string, unknown> = {};
  const sentReqs: ExtensionRequest[] = [];
  const requestedOrigins: string[] = [];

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
      permissions: {
        contains: async ({ origins }: { origins: string[] }) => !origins.some((o) => o.includes("city.example.org") || o.includes("x.com")),
        request: async ({ origins }: { origins: string[] }) => {
          requestedOrigins.push(...origins);
          return true;
        },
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
        onMessage: { addListener() {}, removeListener() {} },
        sendMessage: (req: ExtensionRequest, cb?: (res: ExtensionResponse) => void) => {
          sentReqs.push(req);
          let res: ExtensionResponse = { ok: true, runs: [] };
          if (req.type === "GET_DELIVERIES") res = { ok: true, runs: [] };
          else if (req.type === "GET_CACHED_CITY") {
            res = {
              ok: true,
              connected: true,
              session: { ...city.session, activeEntityId: "city:empty" },
              entities: [
                { id: "city:empty", kind: "city", name: "ZuChiangMai", expectedHandles: {} },
                { id: "me:alice", kind: "me", name: "Alice", expectedHandles: { x: "alice" } },
              ],
              events: [],
              drafts: [recapDraft],
              posted: [],
              materials: [],
              handoff: {
                handoffId: "h-batch-1",
                draftId: recapDraft.id,
                draftIds: [recapDraft.id],
                autoQueue: true,
                createdAt: 1,
              },
            };
          } else if (req.type === "CONSUME_STUDIO_HANDOFF") res = { ok: true, handoff: null };
          else if (req.type === "REGISTER_CITY_CONTENT_SCRIPT") res = { ok: true, registered: true };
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

    await waitUntil(() => (host.textContent?.includes("Weekly Recap") ? true : null));
    assert.ok(host.textContent?.includes("Recap · X Article only"));
    assert.ok(host.textContent?.includes("Grant & Start (1)"));

    const addCityBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes("+ Add City"));
    assert.ok(addCityBtn);
    await act(async () => {
      addCityBtn.click();
    });
    const cityInput = await waitUntil(() => host.querySelector<HTMLInputElement>('input[placeholder*="city.example.org"]'));
    await act(async () => {
      Object.getOwnPropertyDescriptor(ui.HTMLInputElement.prototype, "value")?.set?.call(cityInput, "city.example.org");
      cityInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const createBtn = Array.from(host.querySelectorAll(".zp-sp-city-add button")).find(
      (b): b is HTMLButtonElement => b instanceof HTMLButtonElement && b.textContent === "Create",
    );
    assert.ok(createBtn);
    await act(async () => {
      createBtn.click();
    });

    await waitUntil(() => (host.textContent?.includes("Trust city.example.org") ? true : null));
    const allowBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes("Allow city.example.org"));
    assert.ok(allowBtn);
    await act(async () => {
      allowBtn.click();
    });

    await waitUntil(() =>
      sentReqs.some((r) => r.type === "REGISTER_CITY_CONTENT_SCRIPT" && r.cityHost === "city.example.org") ? true : null,
    );
    assert.ok(requestedOrigins.includes("https://city.example.org/*"));

    const chBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Channels");
    assert.ok(chBtn);
    await act(async () => {
      chBtn.click();
    });
    const addChBtn = await waitUntil(() =>
      Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes("+ Add Channel")),
    );
    await act(async () => {
      addChBtn.click();
    });
    const handleInput = await waitUntil(() => host.querySelector<HTMLInputElement>('input[placeholder="@alice"]'));
    await act(async () => {
      Object.getOwnPropertyDescriptor(ui.HTMLInputElement.prototype, "value")?.set?.call(handleInput, "@bob_writer");
      handleInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const saveChBtn = Array.from(host.querySelectorAll(".zp-sp-ch-form button")).find(
      (b): b is HTMLButtonElement => b instanceof HTMLButtonElement && b.textContent === "Save Channel",
    );
    assert.ok(saveChBtn);
    await act(async () => {
      saveChBtn.click();
    });

    await waitUntil(() => Array.isArray(chromeStore.zupost_connected_accounts_v1) ? true : null);
    const savedAccounts = chromeStore.zupost_connected_accounts_v1 as readonly ConnectedChannelAccount[];
    assert.ok(savedAccounts.some((a) => a.handle === "bob_writer" && a.defaultChannel === "x-article"));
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
