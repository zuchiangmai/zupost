import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Window } from "happy-dom";
import ts from "typescript";
import background from "../entrypoints/background.ts";
import { getComposerAdapter } from "../src/adapters/registry.ts";
import type { CityDraftSummary, ComposerContext } from "../src/contracts/composer.ts";
import type { ExtensionRequest, ExtensionResponse } from "../src/contracts/messages.ts";
import { saveConnectedAccounts } from "../src/core/channel-accounts.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";
import {
  buildSidePanelQuickJob,
  captureTabInspection,
  probeFilledComposerMainWorld,
} from "../src/core/draft-inspector.ts";
import { SequentialRunner } from "../src/core/runner.ts";
import { oldArticleQueue, validDirectArticles } from "../src/core/x-draft-history.ts";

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

type Handler = (request: ExtensionRequest, sender: object, done: (response: ExtensionResponse) => void) => void;

test("OPEN_SIDEPANEL opens Chrome Side Panel and stages Demos draft without opening a Studio tab", async () => {
  const city = buildDemoCityBundle();
  const baseDraft = city.drafts[0];
  assert.ok(baseDraft);
  const { edition: _omittedEdition, ...plainBase } = baseDraft;
  void _omittedEdition;
  const demosDraft = {
    ...plainBase,
    id: "demos-a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4",
    title: "Demos Illustrated Essay",
  };
  const storage: Record<string, unknown> = {};
  const session: Record<string, unknown> = {};
  const noop = { addListener() {} };
  let listener: Handler | undefined;
  let openedSidePanelWindow: number | undefined;
  let createdStudioTabs = 0;

  const chromeMock = {
    runtime: {
      id: "zupost-ext-test",
      onMessage: { addListener(fn: Handler) { listener = fn; } },
      onMessageExternal: noop,
      onInstalled: noop,
      async sendMessage() {},
      getManifest: () => ({ version: "0.2.11" }),
      getURL: (path: string) => `chrome-extension://zupost-ext-test/${path}`,
    },
    sidePanel: {
      async open(opts: { windowId: number }) {
        openedSidePanelWindow = opts.windowId;
      },
    },
    tabs: {
      onUpdated: noop,
      query: async () => [{ id: 11, windowId: 77 }],
      create: async () => {
        createdStudioTabs += 1;
        return { id: 99 };
      },
    },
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
  Object.defineProperty(globalThis, "chrome", { configurable: true, value: chromeMock });
  await background.main?.();

  const send = (req: ExtensionRequest, sender: object = { tab: { id: 11, windowId: 77 } }) =>
    new Promise<ExtensionResponse>((resolve) => {
      assert.ok(listener);
      listener(req, sender, resolve);
    });

  const opened = await send({
    type: "OPEN_SIDEPANEL",
    bundle: { ...city, drafts: [] },
    draftId: demosDraft.id,
    draft: demosDraft,
  });
  assert.equal(opened.ok, true);
  assert.equal(openedSidePanelWindow, 77);
  assert.equal(createdStudioTabs, 0);

  const cached = await send({ type: "GET_CACHED_CITY" });
  assert.ok(cached.ok && "drafts" in cached);
  assert.equal(cached.handoff?.draftId, demosDraft.id);
  assert.ok(cached.drafts.some((d) => d.id === demosDraft.id));

  const job = await buildSidePanelQuickJob({
    drafts: cached.drafts,
    draftId: demosDraft.id,
    session: city.session,
    accounts: [
      {
        id: "acc-substack",
        familyId: "substack",
        defaultChannel: "substack",
        handle: "zuchiangmai",
        displayName: "ZuChiangMai Substack",
        kind: "publication",
        subtarget: "zuchiangmai",
        addedAt: 1,
      },
      {
        id: "acc-x-thread",
        familyId: "x",
        defaultChannel: "x",
        handle: "alice",
        displayName: "@alice",
        kind: "primary",
        addedAt: 1,
      },
    ],
  });
  assert.ok(job);
  assert.equal(job.surface, "side-panel");
  assert.equal(job.draftId, demosDraft.id);
  assert.equal(job.targets.length, 2);
  assert.equal(job.canonicalSourceChannel, "substack");
});

test("probeFilledComposerMainWorld and SequentialRunner capture DOM audit plus visible tab screenshot", async () => {
  const win = new Window({ url: "https://zuchiangmai.substack.com/publish/post" });
  win.document.body.innerHTML = `
    <main>
      <textarea id="post-title">Longevity Roundtable Notes</textarea>
      <div class="ProseMirror" contenteditable="true">
        <h2>Key Takeaways</h2>
        <blockquote><strong>Evidence first</strong> in community trials.</blockquote>
        <p>Paragraph with inline figure below.</p>
        <figure><img src="blob:https://zuchiangmai.substack.com/fig-1" /></figure>
      </div>
      <div role="alert">Post length limit warning: -14</div>
    </main>
  `;
  const prevDoc = globalThis.document;
  Object.defineProperty(globalThis, "document", { configurable: true, value: win.document });
  try {
    const audit = probeFilledComposerMainWorld();
    assert.equal(audit.titleText, "Longevity Roundtable Notes");
    assert.ok(audit.bodyChars >= 40);
    assert.equal(audit.imageCount, 1);
    assert.equal(audit.hasRichBlocks, true);
    assert.equal(audit.warningText, "Post length limit warning: -14");
  } finally {
    Object.defineProperty(globalThis, "document", { configurable: true, value: prevDoc });
  }

  let failProbe = false;
  const fakeJpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/";
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      permissions: { contains: async () => true },
      scripting: {
        executeScript: async ({ func }: { func: unknown }) => [
          {
            result:
              func === probeFilledComposerMainWorld
                ? failProbe ? undefined : {
                    titleText: "Longevity Roundtable Notes",
                    bodyChars: 128,
                    imageCount: 2,
                    hasRichBlocks: true,
                  }
                : {
                    ok: true,
                    draftUrl: "https://zuchiangmai.substack.com/publish/post/123",
                  },
          },
        ],
      },
      tabs: {
        onUpdated: { addListener() {}, removeListener() {} },
        onRemoved: { addListener() {}, removeListener() {} },
        create: async ({ url }: { url: string }) => ({ id: 42, windowId: 9, active: true, status: "complete", url }),
        get: async (id: number) => ({
          id,
          windowId: 9,
          active: true,
          status: "complete",
          url: "https://zuchiangmai.substack.com/publish/post/123",
        }),
        update: async (id: number) => ({ id, windowId: 9, active: true }),
        remove: async () => {},
        group: async () => 3,
        captureVisibleTab: async () => fakeJpeg,
      },
      tabGroups: { update: async () => {} },
      windows: { update: async () => {} },
    },
  });

  const directSnap = await captureTabInspection({
    tabId: 42,
    channel: "substack",
    draftId: "demos-1234",
    draftUrl: "https://zuchiangmai.substack.com/publish/post/123",
  });
  assert.ok(directSnap);
  assert.equal(directSnap.screenshotDataUrl, fakeJpeg);
  assert.equal(directSnap.domAudit.imageCount, 2);

  const broadcasts: number[] = [];
  const runner = new SequentialRunner({
    captureInspection: (input) => captureTabInspection(input),
    onRunsChanged: (runs) => {
      const st = runs[0]?.states["t-sub"];
      if (st?.state === "draft-ready" && st.inspection?.screenshotDataUrl) {
        broadcasts.push(st.inspection.domAudit.imageCount);
      }
    },
    onReceipt: async () => ({ noteKey: "note-1", receiptCount: 1 }),
    readBlobBytes: async () => new Uint8Array([137, 80, 78, 71]),
  });

  const city = buildDemoCityBundle();
  const baseJob = await buildSidePanelQuickJob({
    drafts: [
      {
        id: "demos-1234",
        format: "article",
        title: "Longevity Roundtable Notes",
        lead: "Evidence first",
        plainText: "Paragraph with takeaways.",
        mediaCount: 0,
        updatedAt: 1,
      },
    ],
    draftId: "demos-1234",
    session: city.session,
    accounts: [
      {
        id: "t-sub",
        familyId: "substack",
        defaultChannel: "substack",
        handle: "zuchiangmai",
        displayName: "Substack",
        kind: "publication",
        subtarget: "zuchiangmai",
        addedAt: 1,
      },
    ],
  });
  assert.ok(baseJob);
  await runner.start(baseJob);
  await runner.settled();

  const runs = await runner.getRuns();
  const state = runs[0]?.states["t-sub"];
  assert.equal(state?.state, "draft-ready");
  if (state?.state === "draft-ready") {
    assert.equal(state.inspection?.screenshotDataUrl, fakeJpeg);
    assert.equal(state.inspection?.domAudit.bodyChars, 128);
    assert.equal(state.inspection?.domAudit.imageCount, 2);
  }
  assert.deepEqual(broadcasts, [2]);
  const wrong = await captureTabInspection({tabId:42, channel:"substack", draftId:"demos-1234", draftUrl:directSnap.draftUrl+"4"});
  assert.equal(wrong, undefined);
  failProbe = true;
  const ref = {runId:baseJob.jobId, targetId:"t-sub"};
  const second = (await runner.inspectTargetTab(ref))[0]?.states["t-sub"];
  assert.ok(second?.state === "draft-ready");
  assert.equal(second.inspection, undefined);
  failProbe = false;
  const retried = (await runner.inspectTargetTab(ref))[0]?.states["t-sub"];
  assert.ok(retried?.state === "draft-ready");
  assert.equal(retried.inspection?.domAudit.bodyChars,128);
});

test("buildSidePanelQuickJob with x-article passes validDirectArticles and succeeds in SequentialRunner", async (t: TestContext) => {
  const city = buildDemoCityBundle();
  const session = { ...city.session, xDraftApi: true };
  const job = await buildSidePanelQuickJob({
    drafts: [
      {
        id: "demos-x-article-1",
        format: "article",
        title: "Side Panel Direct X Essay",
        lead: "Field notes",
        plainText: "Full illustrated article body.",
        mediaCount: 0,
        updatedAt: 1,
      },
    ],
    draftId: "demos-x-article-1",
    session,
    accounts: [
      {
        id: "x::alice",
        familyId: "x",
        defaultChannel: "x-article",
        handle: "@alice",
        displayName: "@alice",
        kind: "primary",
        addedAt: 1,
      },
    ],
  });
  assert.ok(job);
  assert.equal(job.surface, "side-panel");
  assert.equal(job.directXArticles, true);
  assert.equal(validDirectArticles(job), true);
  assert.equal(oldArticleQueue(job, session), false);

  const adapter = getComposerAdapter("x-article");
  assert.ok(adapter);
  const editUrl = "https://x.com/compose/articles/edit/4242";
  const tabs = new Map<number, string>();
  let nextTabId = 50;
  const tabView = (id: number) => ({
    id,
    windowId: 5,
    active: true,
    status: "complete",
    url: tabs.get(id) ?? "https://x.com/home",
  });
  const prevChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      permissions: { contains: async () => true },
      cookies: { get: async () => ({ value: "token" }) },
      scripting: {
        executeScript: async () => [{ result: "alice" }],
      },
      tabs: {
        onUpdated: { addListener() {}, removeListener() {} },
        onRemoved: { addListener() {}, removeListener() {} },
        create: async ({ url }: { url: string }) => {
          const id = nextTabId++;
          tabs.set(id, url);
          return tabView(id);
        },
        update: async (id: number, props: { url?: string }) => {
          if (props.url) tabs.set(id, props.url);
          return tabView(id);
        },
        get: async (id: number) => tabView(id),
        remove: async (id: number) => {
          tabs.delete(id);
        },
        group: async () => 1,
        query: async () => [...tabs.keys()].map(tabView),
      },
      tabGroups: { update: async () => {} },
      windows: { update: async () => {} },
    },
  });
  t.after(() => {
    if (prevChrome) Object.defineProperty(globalThis, "chrome", prevChrome);
    else Reflect.deleteProperty(globalThis, "chrome");
  });
  const fillMock = t.mock.method(adapter, "fillDraft", async (ctx: ComposerContext) => {
    tabs.set(ctx.tabId, editUrl);
    ctx.onArticleOpened?.(editUrl);
    return { draftUrl: editUrl, activeHandle: "alice" };
  });

  const runner = new SequentialRunner({
    onReceipt: async () => ({ noteKey: "note-x-1", receiptCount: 1 }),
  });
  await runner.start(job);
  await runner.settled();

  assert.equal(fillMock.mock.callCount(), 1);
  const runs = await runner.getRuns();
  const state = runs[0]?.states["x::alice"];
  assert.equal(state?.state, "draft-ready");
  if (state?.state === "draft-ready") {
    assert.equal(state.draftUrl, editUrl);
    assert.equal(state.activeHandle, "alice");
  }
});

async function flushPanel() {
  for (let i = 0; i < 8; i++) await new Promise<void>((resolve) => setImmediate(resolve));
}

type PushListener = (msg: object) => void;
async function mountPanel(t: TestContext, sendMessage: (req: ExtensionRequest, cb?: (res: ExtensionResponse) => void) => void) {
  const ui = new Window({ url: "chrome-extension://zupost/sidepanel.html?lang=en" });
  const pushListeners = new Set<PushListener>();
  const domKeys = [
    "window",
    "document",
    "navigator",
    "location",
    "localStorage",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLSelectElement",
    "HTMLButtonElement",
    "Element",
    "Node",
    "Text",
    "Event",
    "MouseEvent",
  ] as const;
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  const nextGlobals: Record<string, unknown> = {
    ...Object.fromEntries(domKeys.map((k) => [k, ui[k]])),
    getComputedStyle: ui.getComputedStyle.bind(ui),
    requestAnimationFrame: ui.requestAnimationFrame.bind(ui),
    cancelAnimationFrame: ui.cancelAnimationFrame.bind(ui),
    chrome: {
      permissions: {
        contains: async () => true,
        request: async () => true,
      },
      runtime: {
        id: "zupost",
        onMessage: {
          addListener(fn: PushListener) {
            pushListeners.add(fn);
          },
          removeListener(fn: PushListener) {
            pushListeners.delete(fn);
          },
        },
        sendMessage,
      },
    },
  };
  for (const [key, value] of Object.entries(nextGlobals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }

  const { SidePanelApp } = await import("../src/ui/SidePanelApp.tsx");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    await ui.happyDOM.waitUntilComplete();
    await ui.happyDOM.close();
    for (const key of [...domKeys, "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "chrome"]) {
      const desc = saved[key];
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  root.render(createElement(StrictMode, null, createElement(SidePanelApp)));
  return { host, pushListeners };
}

test("SidePanelApp waits for pending handoff draft, auto-selects newly connected accounts, and surfaces START_DELIVERY errors", async (t) => {
  const city = buildDemoCityBundle();
  const olderDraft: CityDraftSummary = {
    id: "old-draft-1",
    format: "article",
    title: "Older Archive Note",
    lead: "",
    plainText: "Older body",
    mediaCount: 0,
    updatedAt: 1,
  };
  const handedOffDraft: CityDraftSummary = {
    id: "demos-pending-99",
    format: "article",
    title: "Handed Off Essay",
    lead: "",
    plainText: "Freshly staged essay body",
    mediaCount: 0,
    updatedAt: 2,
  };

  const startedDraftIds: string[] = [];
  let cachedDrafts: readonly CityDraftSummary[] = [olderDraft];
  let handoffState: { readonly handoffId: string; readonly draftId: string; readonly createdAt: number } | null = {
    handoffId: "h-pending-99",
    draftId: handedOffDraft.id,
    createdAt: 10,
  };

  const emptySession = { ...city.session, expectedHandles: {} };
  const reply = (req: ExtensionRequest): ExtensionResponse => {
    if (req.type === "GET_DELIVERIES") return { ok: true, runs: [] };
    if (req.type === "GET_CACHED_CITY") {
      return {
        ok: true,
        connected: true,
        session: emptySession,
        entities: [],
        events: city.events,
        drafts: cachedDrafts,
        posted: [],
        materials: [],
        handoff: handoffState,
      };
    }
    if (req.type === "CONSUME_STUDIO_HANDOFF") {
      handoffState = null;
      return { ok: true, handoff: null };
    }
    if (req.type === "START_DELIVERY") {
      startedDraftIds.push(req.job.draftId ?? "");
      return { ok: false, error: "Check the existing X draft before starting another delivery." };
    }
    return { ok: false, error: "Unexpected request" };
  };

  const { host, pushListeners } = await mountPanel(t, (req, cb) => cb?.(reply(req)));
  const waitUntil = async <T>(fn: () => T | null | undefined, timeoutMs = 3000): Promise<T> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const hit = fn();
      if (hit !== null && hit !== undefined) return hit;
      await new Promise((r) => setTimeout(r, 15));
    }
    throw new Error("Timed out waiting for SidePanelApp state: " + (host.textContent ?? ""));
  };

  const pendingSelect = await waitUntil(() => {
    const sel = host.querySelector('select[aria-label="Choose Draft"]');
    return sel instanceof HTMLSelectElement && sel.value === handedOffDraft.id ? sel : null;
  });
  assert.ok(host.textContent?.includes("Syncing…"));
  assert.equal(
    Array.from(pendingSelect.options).some((opt) => opt.value === olderDraft.id),
    true,
  );
  assert.equal(host.querySelector(".zp-sp-focus-card .zp-cta"), null);

  cachedDrafts = [olderDraft, handedOffDraft];
  for (const fn of pushListeners) {
    fn({
      type: "CITY_STATE_UPDATED",
      session: emptySession,
      entities: [],
      events: city.events,
      drafts: cachedDrafts,
      posted: [],
      materials: [],
    });
  }
  await waitUntil(() => (host.textContent?.includes("Handed Off Essay") ? true : null));
  assert.ok(
    host.textContent?.includes("Add at least one publishing channel first."),
    "got: " + (host.textContent ?? ""),
  );

  saveConnectedAccounts([
    {
      id: "x::alice",
      entityId: city.session.activeEntityId,
      familyId: "x",
      defaultChannel: "x-article",
      handle: "alice",
      displayName: "@alice",
      kind: "primary",
      addedAt: 1,
    },
  ]);
  window.dispatchEvent(new Event("storage"));

  const checkbox = await waitUntil(() => {
    const el = host.querySelector('input[type="checkbox"]');
    return el instanceof HTMLInputElement && el.checked ? el : null;
  });
  assert.equal(checkbox.checked, true);

  const prepareBtn = await waitUntil(() => {
    const btn = host.querySelector(".zp-sp-focus-card .zp-cta");
    return btn instanceof HTMLButtonElement && !btn.disabled ? btn : null;
  });
  prepareBtn.click();

  const notice = await waitUntil(() => {
    const el = host.querySelector('[role="status"].zp-sp-notice');
    return el?.textContent?.includes("Check the existing X draft") ? el.textContent : null;
  });
  assert.equal(notice, "Check the existing X draft before starting another delivery.");
  assert.deepEqual(startedDraftIds, [handedOffDraft.id]);
});

for (const withheld of ["GET_CACHED_CITY", "GET_DELIVERIES"] as const) {
  test("SidePanelApp recovers from a stalled " + withheld + " without sending a draft", async (t) => {
    const city = buildDemoCityBundle();
    const requests: string[] = [];
    const late: Array<() => void> = [];
    let blocked = true;
    const { host } = await mountPanel(t, (req, cb) => {
      requests.push(req.type);
      const response: ExtensionResponse = req.type === "GET_CACHED_CITY" ? {
        ok: true, connected: true, session: city.session, entities: city.entities, events: [],
        drafts: [{ id: "essay", title: blocked ? "Previous essay" : "Current essay", format: "article",
          lead: "", plainText: "Text", mediaCount: 0, updatedAt: 1 }], posted: [], materials: [], handoff: null,
      } : { ok: true, runs: [] };
      if (blocked && req.type === withheld) late.push(() => cb?.(response));
      else cb?.(response);
    });
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    try {
      await flushPanel();
      assert.equal(late.length, 1);
      t.mock.timers.tick(5100);
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("online"));
      await flushPanel();
      assert.equal(late.length, 1, "polls must not supersede a slow read");
      t.mock.timers.tick(7000);
      await Promise.resolve();
      t.mock.timers.tick(400);
      assert.equal(late.length, 1, "a poll due before React cleanup must respect the timeout");
      await flushPanel();
      const retry = Array.from(host.querySelectorAll("button")).find((btn) => btn.textContent === "Retry");
      assert.ok(retry, host.textContent ?? "");
      assert.ok(host.querySelector("[hidden][inert] .zp-sp-focus-card"));
      assert.equal(host.querySelector(".zp-sp-retry [role=status]")?.textContent, "Couldn’t refresh drafts.");
      t.mock.timers.tick(5000);
      await flushPanel();
      assert.equal(late.length, 1);
      blocked = false;
      retry.click();
      retry.click();
      await flushPanel();
      assert.match(host.textContent ?? "", /Current essay/);
      late.shift()?.();
      await flushPanel();
      assert.doesNotMatch(host.textContent ?? "", /Previous essay|Retry|Loading…/);
      const reads = ["GET_DELIVERIES", "GET_CACHED_CITY"];
      assert.deepEqual(requests.toSorted(), [...reads, ...reads].sort());
      t.mock.timers.tick(2500);
      await flushPanel();
      assert.deepEqual(requests.toSorted(), [...reads, ...reads, ...reads].sort());
    } finally {
      t.mock.timers.reset();
    }
  });
}

test("SidePanelApp blocks a stale draft during read failures and restores the selection after recovery", async (t) => {
  const city = buildDemoCityBundle();
  const requests: string[] = [];
  let fail = "";
  const { host } = await mountPanel(t, (req, cb) => {
    requests.push(req.type);
    if (fail === req.type) cb?.({ ok: false, error: "Read failed" });
    else if (req.type === "GET_CACHED_CITY") cb?.({
      ok: true, connected: true, session: city.session, entities: city.entities, events: [],
      drafts: ["First", "Second"].map((title) => ({ id: title, title, format: "article", lead: "",
        plainText: "Text", mediaCount: 0, updatedAt: 1 })), posted: [], materials: [], handoff: null,
    });
    else cb?.({ ok: true, runs: [] });
  });
  await flushPanel();
  const select = host.querySelector<HTMLSelectElement>('select[aria-label="Choose Draft"]');
  assert.ok(select);
  select.value = "Second";
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await flushPanel();
  for (const missing of ["GET_DELIVERIES", "GET_CACHED_CITY"]) {
    fail = missing;
    window.dispatchEvent(new Event("online"));
    await flushPanel();
    assert.ok(select.closest("[hidden][inert]"));
    const retry = host.querySelector(".zp-sp-retry button");
    assert.ok(retry instanceof HTMLButtonElement);
    fail = "";
    retry.click();
    await flushPanel();
    assert.equal(host.querySelector(".zp-sp-retry"), null);
    assert.equal(select.closest("[hidden]"), null);
    assert.equal(host.querySelector<HTMLSelectElement>('select[aria-label="Choose Draft"]')?.value, "Second");
  }
  assert.deepEqual([...new Set(requests)].sort(), ["GET_CACHED_CITY", "GET_DELIVERIES"]);
});

test("the linked original is announced by account and number, including after a read retry", async (t) => {
  const city = buildDemoCityBundle();
  const session = { ...city.session, activeEntityId: "me", activeEntityKind: "me" as const };
  const account = { owner: "me" as const, platform: "x" as const, handle: "alice" };
  const lock = { ...account, account: "local-alice", lang: "en", draftId: "english", updatedAt: 10 };
  const draft: CityDraftSummary = {
    id: "english", entityId: "me", owner: "me", format: "article", workKind: "recap",
    lang: "en", title: "A table", lead: "Intro", plainText: "One empty seat.", mediaCount: 0, updatedAt: 10,
    articleBlocks: [{ kind: "paragraph", text: "One empty seat." }],
    targetEditions: [lock], editionIds: ["english"],
  };
  let online = true;
  const { host } = await mountPanel(t, (req, cb) => {
    if (!online) cb?.({ ok: false, error: "Busy" });
    else if (req.type === "GET_CACHED_CITY") cb?.({
      ok: true, connected: true, session, entities: [], events: [], drafts: [draft], posted: [], materials: [], handoff: null,
      schedulableAccounts: [{ ...account, id: "local-alice", name: "alice", entityIds: ["me"] }],
    });
    else if (req.type === "GET_DELIVERIES") cb?.({ ok: true, runs: [] });
    else assert.fail("Linking an existing article must never start delivery.");
  });
  const url = "https://x.com/compose/articles/edit/9000";
  let match = true;
  Object.assign(chrome, {
    tabs: { getCurrent: async () => undefined, query: async () => [{ id: 4, active: true, url }] },
    scripting: { executeScript: async () => match ? [{ result: { ok: true, originalTitle: "Original title",
      original: { url, signature: "a".repeat(64) } } }] : [] },
  });
  saveConnectedAccounts([{ id: "local-alice", entityId: "me", familyId: "x", defaultChannel: "x-article",
    handle: "alice", displayName: "alice", kind: "primary", addedAt: 1 }]);
  await flushPanel();
  const link = host.querySelector(".zp-original");
  assert.ok(link instanceof HTMLButtonElement, host.textContent ?? "");
  link.click();
  await flushPanel();
  const announcement = link.getAttribute("aria-label") ?? "";
  assert.equal(announcement, "Original title · #9000 · alice");
  online = false;
  window.dispatchEvent(new Event("online"));
  await flushPanel();
  assert.ok(link.closest("[inert]"));
  online = true;
  const retry = host.querySelector(".zp-sp-retry button");
  assert.ok(retry instanceof HTMLButtonElement);
  retry.click();
  await flushPanel();
  assert.equal(host.querySelector(".zp-original")?.getAttribute("aria-label"), announcement);
  match = false;
  link.click();
  await flushPanel();
  assert.doesNotMatch(link.textContent ?? "", /✓/);
  assert.doesNotMatch(link.getAttribute("aria-label") ?? "", /#9000/);
  assert.ok(host.querySelector(".zp-locked .zp-cta:disabled"));
});
