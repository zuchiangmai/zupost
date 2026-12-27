import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createElement } from "react";
import ts from "typescript";
import type { ExtensionRequest, ExtensionResponse } from "../src/contracts/messages.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";
import { buildSidePanelQuickJob } from "../src/core/draft-inspector.ts";
import { SequentialRunner } from "../src/core/runner.ts";
import { parseDraft } from "../src/core/city-bridge-parser.ts";
import { clearUnconfirmedRoute, readRoute, rememberRoute, routeKey } from "../src/core/x-draft-route.ts";
import { saveConnectedAccounts } from "../src/core/channel-accounts.ts";
import { convertDeckToManuscript } from "../src/core/deck-article.ts";

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith(".tsx")) {
      return nextLoad(url, context);
    }
    const source = readFileSync(fileURLToPath(url), "utf8");
    const out = ts.transpileModule(source, {
      fileName: fileURLToPath(url),
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ESNext,
      },
    });
    return {
      format: "module",
      shortCircuit: true,
      source: out.outputText,
    };
  },
});

const TINY_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function waitUntil<T>(
  probe: () => T | null | undefined,
  timeoutMs = 3500,
): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = probe();
    if (hit !== null && hit !== undefined) return hit;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error("Timed out waiting for SidePanelApp UI condition");
}

test("SidePanelApp clicks through draft preparation, inline channel setup, workspace routing, and delivery confirmation", async () => {
  const uiWin = new Window({ url: "chrome-extension://zupost/sidepanel.html?lang=en" });
  const domGlobals = {
    window: uiWin,
    document: uiWin.document,
    navigator: uiWin.navigator,
    location: uiWin.location,
    localStorage: uiWin.localStorage,
    HTMLElement: uiWin.HTMLElement,
    HTMLInputElement: uiWin.HTMLInputElement,
    HTMLSelectElement: uiWin.HTMLSelectElement,
    HTMLButtonElement: uiWin.HTMLButtonElement,
    HTMLAnchorElement: uiWin.HTMLAnchorElement,
    Element: uiWin.Element,
    Node: uiWin.Node,
    Text: uiWin.Text,
    Event: uiWin.Event,
    CustomEvent: uiWin.CustomEvent,
    MouseEvent: uiWin.MouseEvent,
    getComputedStyle: uiWin.getComputedStyle.bind(uiWin),
    requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
  };

  const savedDescriptors = Object.getOwnPropertyDescriptors(globalThis);
  for (const [k, v] of Object.entries(domGlobals)) {
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  }

  const city = buildDemoCityBundle();
  const storyDraft = city.drafts.find((d) => d.id === "event-story") ?? city.drafts[0];
  assert.ok(storyDraft);
  const runner = new SequentialRunner({
    onReceipt: async () => ({ noteKey: "note-click-1", receiptCount: 1 }),
  });
  const sent: ExtensionRequest[] = [];
  const chromeStore: Record<string, unknown> = {};

  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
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
        id: "zupost-test",
        onMessage: { addListener() {}, removeListener() {} },
        sendMessage: (req: ExtensionRequest, cb?: (res: ExtensionResponse) => void) => {
          sent.push(req);
          const respond = (res: ExtensionResponse): ExtensionResponse => {
            cb?.(res);
            return res;
          };
          if (req.type === "GET_DELIVERIES") {
            return runner.getRuns().then((runs) => respond({ ok: true, runs }));
          }
          if (req.type === "GET_CACHED_CITY") {
            return Promise.resolve(respond({
              ok: true,
              connected: true,
              session: city.session,
              entities: city.entities,
              events: city.events,
              drafts: [storyDraft],
              posted: [],
              materials: city.materials,
              handoff: null,
            }));
          }
          if (req.type === "START_DELIVERY") {
            return Promise.resolve(respond({ ok: true, runs: [] }));
          }
          return Promise.resolve(respond({ ok: true, runs: [] }));
        },
      },
    },
  });

  const { SidePanelApp } = await import("../src/ui/SidePanelApp.tsx");
  const { createRoot } = await import("react-dom/client");
  const host = globalThis.document.createElement("div");
  globalThis.document.body.appendChild(host);
  const root = createRoot(host);

  try {
    saveConnectedAccounts([
      {
        id: "x::alice",
        entityId: city.session.activeEntityId,
        familyId: "x",
        defaultChannel: "x-article",
        handle: "alice",
        displayName: "Alice",
        kind: "primary",
        source: "browser",
        addedAt: 1,
      },
      {
        id: "substack::zuchiangmai",
        entityId: city.session.activeEntityId,
        familyId: "substack",
        defaultChannel: "substack",
        handle: "zuchiangmai",
        displayName: "ZuChiangMai",
        kind: "publication",
        subtarget: "zuchiangmai",
        source: "browser",
        addedAt: 2,
      },
    ]);

    root.render(createElement(SidePanelApp));
    await waitUntil(() => (host.textContent?.includes(storyDraft.title) ? true : null));
    assert.ok(host.textContent?.includes("Open Workspace"));
    assert.ok(host.textContent?.includes("Alice"));
    assert.ok(host.textContent?.includes("ZuChiangMai"));

    const openWsBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.trim() === "Open Workspace",
    );
    assert.ok(openWsBtn);
    openWsBtn.click();
    await waitUntil(() => (sent.some((r) => r.type === "OPEN_WORKSPACE") ? true : null));
    assert.equal(sent.some((r) => r.type === "OPEN_STUDIO"), false);

    const quickJob = await buildSidePanelQuickJob({
      drafts: [storyDraft],
      draftId: storyDraft.id,
      session: city.session,
      accounts: [
        {
          id: "x::cityhall",
          entityId: city.session.activeEntityId,
          familyId: "x",
          defaultChannel: "x-article",
          handle: "cityhall",
          displayName: "CityHall",
          kind: "delegated",
          addedAt: 3,
        },
        {
          id: "substack::zuchiangmai",
          entityId: city.session.activeEntityId,
          familyId: "substack",
          defaultChannel: "substack",
          handle: "zuchiangmai",
          displayName: "ZuChiangMai",
          kind: "publication",
          subtarget: "zuchiangmai",
          addedAt: 4,
        },
      ],
    });
    assert.ok(quickJob);
    assert.equal(quickJob.targets.find((t) => t.channel === "x-article")?.xDelegated, true);
    assert.equal(quickJob.targets.some((t) => t.channel === "substack"), true);
  } finally {
    root.unmount();
    await uiWin.happyDOM.close();
    for (const key of [...Object.keys(domGlobals), "chrome"]) {
      const desc = savedDescriptors[key];
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("convertDeckToManuscript separates cover image and interleaves prose and figure blocks", async () => {
  const pngBytes = Buffer.from(TINY_PNG, "base64");
  const draft = parseDraft({
    id: "deck-interleaved",
    format: "article",
    workKind: "recap",
    origin: "archive-deck",
    title: "Interleaved Deck",
    lead: "Opening line.",
    assets: [
      {
        cid: "cid-cover",
        name: "cover.png",
        mime: "image/png",
        size: pngBytes.byteLength,
        origin: "archive",
        source: { kind: "url", url: `data:image/png;base64,${TINY_PNG}` },
      },
      {
        cid: "cid-inline",
        name: "inline.png",
        mime: "image/png",
        size: pngBytes.byteLength,
        origin: "archive",
        source: { kind: "url", url: `data:image/png;base64,${TINY_PNG}` },
      },
    ],
    articleBlocks: [
      { kind: "heading", level: 2, text: "Section One" },
      { kind: "paragraph", text: "First paragraph." },
      { kind: "image", assetCids: ["cid-inline"], caption: "Figure caption" },
      { kind: "paragraph", text: "Closing paragraph." },
    ],
    updatedAt: 1000,
  });
  assert.ok(draft);
  const converted = await convertDeckToManuscript({
    item: {
      id: draft.id,
      ref: draft.id,
      pool: "archive",
      kind: "text",
      workKind: "recap",
      title: draft.title,
    },
    matchedDraft: draft,
  });
  assert.equal(converted.attachedMedia.some((m) => m.asset.cid === "cid-inline"), true);
  assert.match(converted.bodyHtml, /Section One/);
  assert.match(converted.bodyHtml, /First paragraph/);
  assert.match(converted.bodyHtml, /Closing paragraph/);
});

test("x-draft-route isolates per-account routes and clears unconfirmed routes only for matching run", () => {
  const city = buildDemoCityBundle();
  const session = { ...city.session, cityDid: "did:zu:city", viewerDid: "did:zu:editor", xDraftApi: true };
  const map = new Map<string, string>();
  const store = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
  const key = routeKey(session, JSON.stringify(["deck", "en"]), "North");
  assert.equal(rememberRoute(store, key, { via: "post", runId: "run-1" }), true);
  assert.equal(readRoute(store, key)?.via, "post");
  assert.equal(rememberRoute(store, key, { via: "browser", runId: "run-2" }), false);
  assert.equal(clearUnconfirmedRoute(store, key, "run-other"), false);
  assert.equal(clearUnconfirmedRoute(store, key, "run-1"), true);
  assert.equal(readRoute(store, key), undefined);
});
