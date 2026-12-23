import test from "node:test";
import assert from "node:assert/strict";
import background from "../entrypoints/background.ts";
import type { ExtensionRequest, ExtensionResponse } from "../src/contracts/messages.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";

test("the extension retries stored receipt RPCs after same-account sync, sends provenance and isolates cached drafts", async () => {
  const city = buildDemoCityBundle();
  const entry = {
    cityHost: city.session.cityHost,
    cityDid: city.session.cityDid,
    viewerDid: city.session.viewerDid,
    noteKey: "stored-note", draftId: "event-story", channel: "x",
    publishedUrl: "https://x.com/alice/status/21", owner: "city", eventId: "ev-demo",
    title: "Story", excerpt: "Summary", sourceRefs: ["arc:p5", "arc:p6"], pending: true,
    publishedAt: 100, archiveDraftWhenComplete: false,
  };
  const storage: Record<string, unknown> = { zupost_receipts_v1: [entry] };
  const messages: Array<{ tab: number; type: string; payload: Record<string, unknown> }> = [];
  let listener: ((request: ExtensionRequest, sender: object, done: (response: ExtensionResponse) => void) => void) | undefined;
  const dispatch = (req: ExtensionRequest) => new Promise<ExtensionResponse>((resolve) => {
    assert.ok(listener);
    listener(req, {}, resolve);
  });
  const noop = { addListener() {} };
  let online = false;
  const api = {
    runtime: {
      onMessage: { addListener(callback: typeof listener) { listener = callback; } },
      onMessageExternal: noop, onInstalled: noop,
      async sendMessage() {}, getManifest: () => ({}),
    },
    tabs: {
      onUpdated: noop,
      query: async () => [{ id: 1, url: "https://other.zuzalu.ink/post" }, { id: 2, url: "https://zuchiangmai.com/post" }],
      async sendMessage(tab: number, msg: { type: string; payload: Record<string, unknown> }) {
        messages.push({ tab, ...msg });
        return online ? { ok: true, data: { noteKey: "stored-note", receiptCount: 1 } } : { ok: false };
      },
    },
    contextMenus: { onClicked: noop },
    storage: { local: {
      get: async () => structuredClone(storage),
      async set(update: Record<string, unknown>) { Object.assign(storage, structuredClone(update)); },
    } },
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  Object.defineProperty(globalThis, "chrome", { configurable: true, value: api });
  try {
    await background.main?.();
    const sync: ExtensionRequest = { type: "BRIDGE_SYNC_CITY", ...city, posted: [] };
    const offline = await dispatch(sync);
    assert.ok(offline.ok && "posted" in offline);
    assert.equal(offline.posted[0]?.receipts[0]?.pending, true);
    const receiptMessages = () => messages.filter((m) => m.type === "CITY_RPC_UPSERT_RECEIPT");
    assert.equal(receiptMessages().length, 1);
    assert.equal(receiptMessages()[0]?.tab, 2);
    assert.equal(receiptMessages()[0]?.type, "CITY_RPC_UPSERT_RECEIPT");
    assert.deepEqual(receiptMessages()[0]?.payload, {
      cityHost: entry.cityHost, cityDid: entry.cityDid, viewerDid: entry.viewerDid, noteKey: entry.noteKey,
      draftId: entry.draftId, platform: "x", url: entry.publishedUrl, title: entry.title, text: entry.excerpt,
      event: entry.eventId, from: entry.sourceRefs, owner: "city", archiveDraft: false,
    });
    online = true;
    const other = await dispatch({ ...sync, session: { ...city.session, viewerDid: "did:zu:bob" }, drafts: [] });
    assert.ok(other.ok && "posted" in other);
    assert.deepEqual(other.drafts, []);
    assert.deepEqual(other.posted, []);
    assert.equal(receiptMessages().length, 1);
    const restored = await dispatch(sync);
    assert.ok(restored.ok && "posted" in restored);
    assert.equal(restored.posted[0]?.receipts[0]?.pending, undefined);
    await dispatch(sync);
    assert.equal(receiptMessages().length, 2);
    assert.deepEqual(storage.zupost_receipts_v1, [{ ...entry, pending: false }]);
  } finally {
    if (original) Object.defineProperty(globalThis, "chrome", original);
    else Reflect.deleteProperty(globalThis, "chrome");
  }
});
