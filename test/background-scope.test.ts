import test from "node:test";
import assert from "node:assert/strict";
import background from "../entrypoints/background.ts";
import type { ExtensionRequest, ExtensionResponse } from "../src/contracts/messages.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";

type Handler = (request: ExtensionRequest, sender: object, done: (response: ExtensionResponse) => void) => void;

async function install() {
  const city = { ...buildDemoCityBundle(), materials: [], posted: [] };
  const otherSession = { ...city.session, viewerDid: "did:zu:second" };
  const storage: Record<string, unknown> = {};
  const session: Record<string, unknown> = {
    zupost_deliveries_v1: [city.session, otherSession].map(({ viewerDid, cityDid, cityHost }) => ({
      job: { jobId: viewerDid, authorDid: viewerDid, cityDid, cityHost, targets: [] },
      states: {}, receiptCount: 0, startedAt: 1,
    })),
  };
  const noop = { addListener() {} };
  let listener: Handler | undefined;
  let external: Handler | undefined;
  const chrome = {
    runtime: {
      id: "fixture",
      onMessage: { addListener(fn: Handler) { listener = fn; } },
      onMessageExternal: { addListener(fn: Handler) { external = fn; } },
      onInstalled: noop, async sendMessage() {}, getManifest: () => ({}),
      getURL: (path: string) => "chrome-extension://fixture/" + path,
    },
    tabs: { onUpdated: noop, query: async () => [], create: async () => ({ id: 5 }) },
    storage: {
      local: {
        get: async () => structuredClone(storage),
        async set(update: Record<string, unknown>) { Object.assign(storage, structuredClone(update)); },
        async remove(key: string) { delete storage[key]; },
      },
      session: {
        get: async () => structuredClone(session),
        async set(update: Record<string, unknown>) { Object.assign(session, structuredClone(update)); },
      },
    },
  };
  Object.defineProperty(globalThis, "chrome", { configurable: true, value: chrome });
  await background.main?.();
  const send = (req: ExtensionRequest, fromSite = false, sender: object = {}) => new Promise<ExtensionResponse>((resolve) => {
    const callback = fromSite ? external : listener;
    assert.ok(callback);
    callback(req, sender, resolve);
  });
  return { send, city, otherSession };
}

test("concurrent Pol handoffs retain both drafts and logout removes the pending target", async () => {
  const { send, city, otherSession } = await install();
  const base = city.drafts[0];
  assert.ok(base);
  await Promise.all(["first", "second"].map((id) =>
    send({ type: "OPEN_STUDIO", bundle: { ...city, drafts: [] }, draftId: id, draft: { ...base, id } }),
  ));
  const current = await send({ type: "GET_CACHED_CITY" });
  assert.ok(current.ok && "drafts" in current);
  assert.deepEqual(current.drafts.map((draft) => draft.id).sort(), ["first", "second"]);
  assert.equal(current.handoff?.draftId, "second");
  const switched = await send({ type: "BRIDGE_SYNC_CITY", ...city, session: otherSession, drafts: [] });
  assert.ok(switched.ok && "drafts" in switched);
  assert.deepEqual(switched.drafts, []);
  assert.equal(switched.handoff, null);
  const restored = await send({ type: "GET_CACHED_CITY" });
  assert.ok(restored.ok && "drafts" in restored);
  assert.equal(restored.handoff, null);
});

test("runner commands only return the current viewer's runs and websites cannot issue delivery commands", async () => {
  const { send, city } = await install();
  await send({ type: "BRIDGE_SYNC_CITY", ...city });
  const paused = await send({ type: "PAUSE_DELIVERY", runId: city.session.viewerDid });
  assert.ok(paused.ok && "runs" in paused);
  assert.deepEqual(paused.runs.map(({ job }) => job.authorDid), [city.session.viewerDid]);
  const external = await send({ type: "END_DELIVERY", runId: city.session.viewerDid }, true);
  assert.equal(external.ok, false);
  const current = await send({ type: "GET_DELIVERIES" });
  assert.ok(current.ok && "runs" in current);
  assert.equal(current.runs.length, 1);
});

test("untrusted webpage senders cannot start directXArticles deliveries with side-panel surface", async () => {
  const { send, city } = await install();
  await send({ type: "BRIDGE_SYNC_CITY", ...city });
  const spoofedStart: ExtensionRequest = {
    type: "START_DELIVERY",
    job: {
      jobId: "spoof-sidepanel-direct",
      origin: "extension",
      surface: "side-panel",
      directXArticles: true,
      cityHost: city.session.cityHost,
      ...(city.session.cityDid ? { cityDid: city.session.cityDid } : {}),
      authorDid: city.session.viewerDid,
      entityId: city.session.activeEntityId,
      draftId: "draft-1",
      contentCid: "cid-1",
      targets: [{ id: "x::alice", channel: "x-article", expectedHandle: "@alice" }],
      work: {
        kind: "article",
        title: "Spoofed",
        cleanHtml: "<p>Spoofed</p>",
        plainText: "Spoofed",
        figures: [],
        links: [],
      },
    },
  };

  const externalAttempt = await send(spoofedStart, true, {
    url: "https://zuchiangmai.com/post",
    origin: "https://zuchiangmai.com",
  });
  assert.equal(externalAttempt.ok, false);

  for (const untrustedSender of [
    {},
    { id: "fixture", frameId: 0, url: "https://zuchiangmai.com/post", tab: { id: 7 } },
    { id: "fixture", frameId: 1, url: "chrome-extension://fixture/sidepanel.html" },
    { id: "other-ext", frameId: 0, url: "chrome-extension://fixture/sidepanel.html" },
  ]) {
    const res = await send(spoofedStart, false, untrustedSender);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.match(res.error, /Studio/);
    }
  }

  const current = await send({ type: "GET_DELIVERIES" });
  assert.ok(current.ok && "runs" in current);
  assert.equal(current.runs.length, 1);
});
