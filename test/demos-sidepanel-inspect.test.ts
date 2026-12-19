import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import background from "../entrypoints/background.ts";
import type { ExtensionRequest, ExtensionResponse } from "../src/contracts/messages.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";
import {
  buildSidePanelQuickJob,
  captureTabInspection,
  probeFilledComposerMainWorld,
} from "../src/core/draft-inspector.ts";
import { SequentialRunner } from "../src/core/runner.ts";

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
                ? {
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
});
