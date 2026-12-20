import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createElement } from "react";
import ts from "typescript";
import { createArticleFixture } from "../scripts/x-article-bundle.mjs";
import type { ExtensionRequest, ExtensionResponse } from "../src/contracts/messages.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";
import { SequentialRunner } from "../src/core/runner.ts";
import { evaluateInPage } from "./x-page-fixture.ts";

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil<T>(
  probe: () => T | null | undefined,
  timeoutMs = 3500,
): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = probe();
    if (hit !== null && hit !== undefined) return hit;
    await sleep(25);
  }
  throw new Error("Timed out waiting for UI condition.");
}

function mountSimulatedXPage(
  win: Window,
  state: { active: string },
  url: string,
  articles: ReturnType<typeof createArticleFixture>,
): void {
  win.happyDOM.setURL(url);
  const onPost = url.includes("/compose/post");
  win.document.body.innerHTML = [
    '<a data-testid="AppTabBar_Profile_Link" href="/' + state.active + '"></a>',
    '<button type="button" data-testid="SideNav_AccountSwitcher_Button">',
    '<div data-testid="UserAvatar-Container-' + state.active + '"></div></button>',
    onPost ? '<div data-testid="tweetTextarea_0" contenteditable="true" role="textbox"></div><input data-testid="fileInput" type="file" accept="image/*" multiple>' : "",
    '<div id="layers"></div>',
  ].join("");

  if (onPost) {
    const input = win.document.querySelector("input");
    input?.addEventListener("change", () => {
      const images = Array.from(input.files ?? [], () => '<img src="slide.png">').join("");
      input.insertAdjacentHTML("afterend", '<div data-testid="attachments">' + images + '</div>');
    });
    const tweetBox = win.document.querySelector('[data-testid="tweetTextarea_0"]');
    tweetBox?.addEventListener("paste", (event) => {
      if (!(event instanceof win.ClipboardEvent) || !event.clipboardData) return;
      const txt = event.clipboardData.getData("text/plain");
      if (!txt) return;
      event.preventDefault();
      tweetBox.textContent = `${state.active}: ${txt}`;
    });
  }

  const layers = win.document.getElementById("layers");
  win.document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]')?.addEventListener("click", () => {
    if (!layers) return;
    layers.innerHTML = [
      '<div data-testid="HoverCard"><div role="menu">',
      `<button type="button" data-testid="UserCell" aria-label="Switch to @alice"><div data-testid="UserAvatar-Container-alice"></div><span>Alice</span><span>@alice</span></button>`,
      `<button type="button" data-testid="UserCell" aria-label="Act as @cityhall"><div data-testid="UserAvatar-Container-cityhall"></div><span>ZuChiangMai</span><span>@cityhall</span></button>`,
      "</div></div>",
    ].join("");
    for (const row of layers.querySelectorAll('button[data-testid="UserCell"]')) {
      row.addEventListener("click", () => {
        const handle = row
          .querySelector("[data-testid^='UserAvatar-Container-']")
          ?.getAttribute("data-testid")
          ?.replace("UserAvatar-Container-", "");
        if (handle === "cityhall" && state.active !== "cityhall") {
          layers.innerHTML = [
            '<div data-testid="confirmationSheetDialog">',
            '<button type="button" data-testid="confirmationSheetConfirm">Switch accounts</button>',
            "</div>",
          ].join("");
          win.document.querySelector('[data-testid="confirmationSheetConfirm"]')?.addEventListener("click", () => {
            state.active = "cityhall";
            mountSimulatedXPage(win, state, "https://x.com/home", articles);
          });
        } else if (handle) {
          state.active = handle;
          mountSimulatedXPage(win, state, "https://x.com/home", articles);
        }
      });
    }
  });
  articles.mount(win, url);
  const list = "https://x.com/compose/articles";
  const follow = (parent: NonNullable<ReturnType<typeof win.document.querySelector>>, href: string) => {
    const link = win.document.createElement("a");
    link.href = href;
    link.style.visibility = "visible";
    link.getBoundingClientRect = () => new win.DOMRect(0, 0, 120, 36);
    link.addEventListener("click", (event) => {
      event.preventDefault();
      mountSimulatedXPage(win, state, href, articles);
    });
    parent.append(link);
  };
  if (url === "https://x.com/home") {
    const nav = win.document.createElement("nav");
    win.document.body.append(nav);
    follow(nav, list);
  } else if (url === list) {
    const main = win.document.querySelector("main");
    assert.ok(main);
    for (const saved of articles.savedArticles()) follow(main, saved);
  }
}

function mountSimulatedSubstackPage(win: Window, url: string): void {
  win.happyDOM.setURL(url);
  win.document.body.innerHTML = [
    '<a href="/publish/home">Dashboard</a>',
    '<textarea placeholder="Title"></textarea>',
    '<textarea placeholder="Add a subtitle"></textarea>',
    '<div class="ProseMirror" contenteditable="true" role="textbox"></div>',
  ].join("");
  const pm = win.document.querySelector(".ProseMirror");
  pm?.addEventListener("paste", (event) => {
    if (!(event instanceof win.ClipboardEvent) || !event.clipboardData) return;
    if (event.clipboardData.files.length > 0) {
      event.preventDefault();
      const file = event.clipboardData.files[0];
      if (!file) return;
      const sel = win.getSelection();
      const anchorEl =
        sel && sel.rangeCount > 0
          ? sel.anchorNode?.nodeType === win.Node.TEXT_NODE
            ? sel.anchorNode.parentElement
            : sel.anchorNode instanceof win.Element
              ? sel.anchorNode
              : null
          : null;
      const fig = win.document.createElement("figure");
      const img = win.document.createElement("img");
      img.alt = file.name;
      fig.appendChild(img);
      const topBlock = anchorEl?.closest(".ProseMirror > *");
      if (topBlock && topBlock.parentNode === pm) {
        if ((topBlock.textContent ?? "").trim() === "") {
          pm.replaceChild(fig, topBlock);
        } else {
          pm.insertBefore(fig, topBlock.nextSibling);
        }
      } else {
        pm.appendChild(fig);
      }
      return;
    }
    const html = event.clipboardData.getData("text/html");
    if (html) {
      event.preventDefault();
      pm.innerHTML = html;
    }
  });
}

test("Plugin UI simulated clicks: StudioApp + SidePanelApp click through illustrated article import, multi-X binding, draft preparation, and automatic X account switching", async () => {
  const uiWin = new Window({ url: "chrome-extension://zupost/studio.html" });
  const domGlobals = {
    window: uiWin,
    document: uiWin.document,
    navigator: uiWin.navigator,
    location: uiWin.location,
    localStorage: uiWin.localStorage,
    HTMLElement: uiWin.HTMLElement,
    HTMLInputElement: uiWin.HTMLInputElement,
    HTMLTextAreaElement: uiWin.HTMLTextAreaElement,
    HTMLButtonElement: uiWin.HTMLButtonElement,
    HTMLAnchorElement: uiWin.HTMLAnchorElement,
    Element: uiWin.Element,
    Node: uiWin.Node,
    Text: uiWin.Text,
    DOMParser: uiWin.DOMParser,
    MutationObserver: uiWin.MutationObserver,
    Event: uiWin.Event,
    CustomEvent: uiWin.CustomEvent,
    MouseEvent: uiWin.MouseEvent,
    KeyboardEvent: uiWin.KeyboardEvent,
    ClipboardEvent: uiWin.ClipboardEvent,
    DataTransfer: uiWin.DataTransfer,
    getComputedStyle: uiWin.getComputedStyle.bind(uiWin),
    requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
  };

  const savedDescriptors = Object.getOwnPropertyDescriptors(globalThis);
  for (const [k, v] of Object.entries(domGlobals)) {
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  }

  const xState: { active: string } = { active: "alice" };
  const currentX = (): string => xState.active;
  const articles = createArticleFixture(xState);
  const readbacks: string[] = [];
  const backgroundTabs = new Set<number>();
  const tabs = new Map<number, Window>();
  let nextTabId = 500;

  const rawBundle = buildDemoCityBundle();
  const pngUrl = `data:image/png;base64,${TINY_PNG}`;
  const seededMaterials = rawBundle.materials.map((m) =>
    m.asset
      ? {
          ...m,
          asset: {
            ...m.asset,
            mime: "image/png",
            source: { kind: "url" as const, url: pngUrl },
          },
        }
      : m,
  );
  const coverAsset = seededMaterials.find((m) => m.asset?.cid === "cid-p1")?.asset;
  assert.ok(coverAsset);
  const seededDrafts = rawBundle.drafts.map((d) =>
    d.id === "event-story" && d.articleBlocks
      ? {
          ...d,
          workKind: "article" as const,
          assets: [
            coverAsset,
            ...(d.assets ?? []).map((a) => ({
              ...a,
              mime: "image/png",
              source: { kind: "url" as const, url: pngUrl },
            })),
          ],
          assetCids: [coverAsset.cid, ...(d.assetCids ?? [])],
          articleBlocks: [
            { kind: "image" as const, cover: true, assetCids: [coverAsset.cid], caption: "主会场封面" },
            ...d.articleBlocks,
          ],
        }
      : d,
  );
  const demoBundle = {
    ...rawBundle,
    materials: seededMaterials,
  };
  const zcmEntity =
    demoBundle.entities.find((e) => e.id === "city:zuchiangmai") ?? demoBundle.entities[0]!;
  const citySession = {
    ...demoBundle.session,
    activeEntityId: zcmEntity.id,
    activeEntityKind: zcmEntity.kind,
    activeEntityName: zcmEntity.name,
    expectedHandles: zcmEntity.expectedHandles,
  };

  const runtimeListeners = new Set<(msg: unknown) => void>();
  const runner = new SequentialRunner({
    onReceipt: async () => ({ noteKey: "note-ui-click", receiptCount: 1 }),
    readBlobBytes: async () => Uint8Array.from(Buffer.from(TINY_PNG, "base64")),
  });

  const handleRequest = async (req: ExtensionRequest): Promise<ExtensionResponse> => {
    switch (req.type) {
      case "PING":
        return { ok: true, version: "0.2.0", extensionId: "zupost" };
      case "GET_CACHED_CITY":
      case "REFRESH_CITY_BRIDGE":
        return {
          ok: true,
          session: citySession,
          entities: demoBundle.entities,
          events: demoBundle.events,
          drafts: seededDrafts,
          posted: demoBundle.posted,
          materials: demoBundle.materials,
          connected: true,
          handoff: null,
        };
      case "CONSUME_STUDIO_HANDOFF":
        return { ok: true, handoff: null };
      case "READ_CITY_THUMB":
        return { ok: true, dataUrl: `data:image/png;base64,${TINY_PNG}` };
      case "READ_CITY_BLOB":
        return { ok: true, bytesBase64: TINY_PNG, mime: "image/png" };
      case "PROBE_SESSIONS":
        return {
          ok: true,
          sessions: req.channels.map((ch) => ({
            channel: ch,
            signedIn: true,
            permissionGranted: true,
            ...(ch === "x" || ch === "x-article" || ch === "x-long"
              ? { activeHandle: xState.active }
              : ch === "substack" || ch === "substack-note"
                ? { activeHandle: "zuchiangmai" }
                : {}),
          })),
        };
      case "DISCOVER_PLATFORM_ACCOUNTS":
        if (req.familyId === "x") {
          return {
            ok: true,
            signedIn: true,
            accounts: [
              {
                familyId: "x",
                handle: "alice",
                displayName: "Alice",
                kind: "primary",
                isActive: xState.active === "alice",
              },
              {
                familyId: "x",
                handle: "cityhall",
                displayName: "ZuChiangMai",
                kind: "delegated",
                isActive: xState.active === "cityhall",
              },
            ],
          };
        }
        if (req.familyId === "substack") {
          return {
            ok: true,
            signedIn: true,
            accounts: [
              {
                familyId: "substack",
                handle: "zuchiangmai",
                displayName: "ZuChiangMai Substack",
                subtarget: "zuchiangmai",
                kind: "publication",
                isActive: true,
              },
            ],
          };
        }
        return { ok: true, signedIn: false, accounts: [] };
      case "START_DELIVERY":
        return { ok: true, runs: await runner.start(req.job) };
      case "GET_DELIVERIES":
        return { ok: true, runs: await runner.getRuns() };
      case "CONFIRM_TARGET_PUBLISHED":
        return { ok: true, runs: await runner.confirmTargetPublished(req.ref, req.publishedUrl) };
      case "SKIP_TARGET":
        return { ok: true, runs: await runner.skipTarget(req.ref) };
      case "RETRY_TARGET":
        return { ok: true, runs: await runner.retryTarget(req.ref) };
      case "FOCUS_TARGET_TAB":
        return { ok: true, runs: await runner.focusTargetTab(req.ref) };
      case "INSPECT_TARGET_TAB":
        return { ok: true, runs: await runner.inspectTargetTab(req.ref) };
      case "PAUSE_DELIVERY":
        return { ok: true, runs: await runner.pauseRun(req.runId) };
      case "END_DELIVERY":
        return { ok: true, runs: await runner.endRun(req.runId) };
      default:
        return { ok: false, error: "Unhandled test message." };
    }
  };

  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      permissions: {
        contains: async () => true,
        request: async () => true,
      },
      storage: {
        local: {
          get: async () => ({}),
          set: async () => undefined,
          remove: async () => undefined,
        },
        onChanged: { addListener: () => {}, removeListener: () => {} },
      },
      runtime: {
        id: "zupost",
        lastError: undefined,
        getURL: (p: string) => `chrome-extension://zupost/${p}`,
        sendMessage: (req: ExtensionRequest, cb?: (resp: ExtensionResponse) => void) => {
          const p = handleRequest(req);
          if (cb) {
            void p.then(cb);
            return undefined;
          }
          return p;
        },
        onMessage: {
          addListener: (fn: (msg: unknown) => void) => runtimeListeners.add(fn),
          removeListener: (fn: (msg: unknown) => void) => runtimeListeners.delete(fn),
        },
      },
      scripting: {
        executeScript: async (input: {
          readonly target: { readonly tabId: number };
          readonly func: () => unknown;
          readonly args?: readonly unknown[];
        }) => {
          const tabWin = tabs.get(input.target.tabId);
          if (!tabWin) throw new Error("Missing tab.");
          return [{ result: await evaluateInPage(tabWin, input.func.toString(), input.args ?? []) }];
        },
      },
      tabs: {
        create: async (props: { readonly url: string; readonly active?: boolean }) => {
          const id = nextTabId++;
          if (props.active === false) backgroundTabs.add(id);
          const tabWin = new Window({ url: props.url });
          if (props.url.includes("substack.com")) {
            mountSimulatedSubstackPage(tabWin, props.url);
          } else {
            mountSimulatedXPage(tabWin, xState, props.url, articles);
          }
          tabs.set(id, tabWin);
          return { id, windowId: 1, status: "complete", url: tabWin.location.href };
        },
        get: async (id: number) => {
          const tabWin = tabs.get(id);
          if (!tabWin) throw new Error("Missing tab.");
          return { id, windowId: 1, status: "complete", url: tabWin.location.href };
        },
        query: async () => [],
        update: async (id: number, props: { readonly url?: string }) => {
          const tabWin = tabs.get(id);
          if (!tabWin) throw new Error("Missing tab.");
          if (props.url) {
            if (props.url.includes("substack.com")) {
              mountSimulatedSubstackPage(tabWin, props.url);
            } else {
              mountSimulatedXPage(tabWin, xState, props.url, articles);
            }
          }
          return { id, windowId: 1, status: "complete", url: tabWin.location.href };
        },
        remove: async (id: number) => {
          const url = tabs.get(id)?.location.href;
          if (backgroundTabs.delete(id) && url?.includes("/compose/articles/edit/")) readbacks.push(url);
          tabs.delete(id);
        },
        group: async () => 1,
        onUpdated: { addListener: () => {}, removeListener: () => {} },
      },
      tabGroups: { update: async () => undefined },
    },
  });

  const studioHost = globalThis.document.createElement("div");
  const sidePanelHost = globalThis.document.createElement("div");
  globalThis.document.body.appendChild(studioHost);
  globalThis.document.body.appendChild(sidePanelHost);

  const [{ StudioApp }, { SidePanelApp }] = await Promise.all([
    import("../src/ui/StudioApp.tsx"),
    import("../src/ui/SidePanelApp.tsx"),
  ]);

  const { createRoot } = await import("react-dom/client");
  const studioRoot = createRoot(studioHost);
  const sidePanelRoot = createRoot(sidePanelHost);

  try {
    studioRoot.render(createElement(StudioApp));

    const storyCard = await waitUntil(() =>
      Array.from(studioHost.querySelectorAll(".zp-draft-card")).find((card) =>
        (card.textContent ?? "").includes("Demo Day 的七个现场实验"),
      ),
    );
    storyCard.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    const proseMirror = await waitUntil(() => {
      const pm = studioHost.querySelector(".ProseMirror");
      return pm && pm.querySelectorAll("img").length >= 2 ? pm : null;
    });

    assert.ok(studioHost.querySelector(".zp-cover-box"), "Cover image renders in dedicated cover box");
    const editorBlockTags = Array.from(proseMirror.children).map((el) => {
      const tag = el.tagName.toLowerCase();
      if (tag === "figure") {
        const cid = el.querySelector("img")?.getAttribute("data-cid") ?? "";
        return `figure:${cid}`;
      }
      return tag;
    });
    assert.deepEqual(
      editorBlockTags,
      ["h2", "p", "figure:cid-p5", "blockquote", "figure:cid-p6", "p"],
      "Studio editor separates cover and interleaves prose with inline figures instead of stacking images on top",
    );

    const goDistributeBtn = studioHost.querySelector(".zp-bar .zp-cta");
    assert.ok(goDistributeBtn instanceof HTMLElement);
    goDistributeBtn.click();

    const connectBtn = await waitUntil(() => {
      const btn =
        studioHost.querySelector(".zp-run-card .zp-cta") ??
        studioHost.querySelector(".zp-dist-add-ch");
      return btn instanceof HTMLElement ? btn : null;
    });
    connectBtn.click();

    const xTile = await waitUntil(() =>
      Array.from(studioHost.querySelectorAll(".zp-connect-tile")).find(
        (el) => el.querySelector(".zp-connect-tile-name")?.textContent === "X",
      ),
    );
    if (xTile instanceof HTMLElement) xTile.click();

    const discoverRowsX = await waitUntil(() => {
      const rows = Array.from(studioHost.querySelectorAll(".zp-discover-row"));
      return rows.length === 2 ? rows : null;
    });
    for (const row of [...discoverRowsX].reverse()) {
      const btn = row.querySelector(".zp-chset-action-btn");
      if (btn instanceof HTMLElement) btn.click();
    }

    const modalBackBtn = studioHost.querySelector(".zp-connect-modal-head .zp-link-btn");
    assert.ok(modalBackBtn instanceof HTMLElement);
    modalBackBtn.click();

    const substackTile = await waitUntil(() =>
      Array.from(studioHost.querySelectorAll(".zp-connect-tile")).find(
        (el) => el.querySelector(".zp-connect-tile-name")?.textContent === "Substack",
      ),
    );
    if (substackTile instanceof HTMLElement) substackTile.click();

    const substackBindBtn = await waitUntil(() => {
      const btn = studioHost.querySelector(".zp-discover-row .zp-chset-action-btn");
      return btn instanceof HTMLElement ? btn : null;
    });
    substackBindBtn.click();

    const closeModalBtn = studioHost.querySelector(".zp-connect-close");
    assert.ok(closeModalBtn instanceof HTMLElement);
    closeModalBtn.click();

    const accountRows = await waitUntil(() => {
      const rows = Array.from(studioHost.querySelectorAll(".zp-ch-row"));
      return rows.length === 3 ? rows : null;
    });

    const checkedBoxes = studioHost.querySelectorAll(".zp-ch-box.on");
    assert.equal(checkedBoxes.length, 3, "Both X accounts and Substack stay checked simultaneously");

    const aliceRow = accountRows.find((r) => (r.textContent ?? "").includes("Alice"));
    assert.ok(aliceRow instanceof HTMLElement);
    aliceRow.click();

    const shortFmtBtn = await waitUntil(() =>
      Array.from(studioHost.querySelectorAll(".zp-fmt-row .zp-seg-btn")).find((b) =>
        /thread|post|短帖|串推|帖子|推文/i.test(b.textContent ?? "") && !/article|长文/i.test(b.textContent ?? ""),
      ),
    );
    if (shortFmtBtn instanceof HTMLElement) shortFmtBtn.click();

    await sleep(30);
    const preview = studioHost.querySelector(".zp-pc-textarea");
    assert.ok(preview instanceof HTMLTextAreaElement);
    const original = preview.value;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    assert.ok(setter);
    preview.focus();
    setter.call(preview, "Only for Alice");
    preview.dispatchEvent(new Event("input", { bubbles: true }));
    preview.dispatchEvent(new Event("change", { bubbles: true }));
    await waitUntil(() => Array.from(studioHost.querySelectorAll(".zp-fmt-row button")).some(b => b.textContent === "Reset") ? true : null);
    const remove = studioHost.querySelector(".zp-attach-rm");
    assert.ok(remove instanceof HTMLElement);
    remove.click();
    const cityRow = accountRows.find(r => r.textContent?.includes("X Article"));
    assert.ok(cityRow instanceof HTMLElement);
    cityRow.click();
    await waitUntil(() => studioHost.querySelector(".zp-ap-body"));
    const thread = Array.from(studioHost.querySelectorAll(".zp-fmt-row button")).find(b => b.textContent === "Thread");
    assert.ok(thread instanceof HTMLElement);
    thread.click();
    const cityText = await waitUntil(() => studioHost.querySelector(".zp-pc-textarea"));
    assert.ok(cityText instanceof HTMLTextAreaElement);
    assert.equal(cityText.value, original, "a second X account must never inherit Alice's copy");
    assert.equal(studioHost.querySelectorAll(".zp-attach-rm").length, 3);
    const article = Array.from(studioHost.querySelectorAll(".zp-fmt-row button")).find(b => b.textContent === "X Article");
    assert.ok(article instanceof HTMLElement);
    article.click();
    await waitUntil(() => studioHost.querySelector(".zp-ap-body"));
    aliceRow.click();
    const aliceText = await waitUntil(() => studioHost.querySelector(".zp-pc-textarea"));
    assert.ok(aliceText instanceof HTMLTextAreaElement);
    assert.equal(aliceText.value, "Only for Alice");
    assert.equal(studioHost.querySelectorAll(".zp-attach-rm").length, 2);

    const prepareCta = studioHost.querySelector(".zp-dist-cta-box .zp-cta");
    assert.ok(prepareCta instanceof HTMLElement);
    prepareCta.click();

    await waitUntil(() => (tabs.size >= 1 ? true : null), 5000);
    await runner.settled();

    const substackTab = Array.from(tabs.values()).find((w) => w.location.href.includes("substack.com"));
    assert.ok(substackTab, "Substack draft tab opened");
    const substackBlocks = Array.from(
      substackTab.document.querySelector(".ProseMirror")?.children ?? [],
    ).map((el) => (el.tagName.toLowerCase() === "figure" ? "figure" : "text"));
    assert.equal(substackBlocks[0], "figure");
    assert.deepEqual(
      substackBlocks.map((kind, idx) => (kind === "figure" ? idx : -1)).filter((idx) => idx >= 0),
      [0, 3, 6],
      "Substack places leading hero cover at block 0 and inline figures with their captions after paragraph and after quote",
    );
    assert.match(substackTab.document.querySelector(".ProseMirror")?.textContent ?? "", /开场演示/);
    assert.match(substackTab.document.querySelector(".ProseMirror")?.textContent ?? "", /七组参与者/);

    assert.equal(currentX(), "cityhall", "Runner automatically switched X from @alice to delegated @cityhall");

    const xArticleTab = Array.from(tabs.values()).find((w) => w.location.href.includes("/compose/articles"));
    assert.ok(xArticleTab, "X Article tab opened and filled under @cityhall");
    assert.deepEqual(articles.violations, []);
    assert.ok(readbacks.includes(xArticleTab.location.href), "X article was checked in a fresh tab before the switch");
    const xTitle = xArticleTab.document.querySelector('[data-article-part="title"]');
    assert.ok(xTitle instanceof xArticleTab.HTMLTextAreaElement);
    assert.equal(xTitle.value, seededDrafts.find((draft) => draft.id === "event-story")?.title);
    assert.ok(xArticleTab.document.querySelector('[data-article-part="cover"] img'));
    const xDraftBlocks = Array.from(
      xArticleTab.document.querySelector('[data-article-part="body"]')?.children ?? [],
    ).map((el) => el.querySelector("img") ? "figure" : "text");
    assert.equal(xDraftBlocks[0], "text", "X keeps opening prose above inline figures");
    assert.equal(xDraftBlocks.filter((k) => k === "figure").length, 2);
    const run = (await runner.getRuns()).at(-1);
    const articleTarget = run?.job.targets.find((target) => target.channel === "x-article");
    assert.ok(run && articleTarget);
    assert.equal(articleTarget.xDelegated, true);
    const savedArticle = run.states[articleTarget.id];
    assert.equal(savedArticle?.state, "draft-ready");
    assert.equal(savedArticle.activeHandle, "cityhall");
    assert.equal(savedArticle.draftUrl, xArticleTab.location.href);
    assert.deepEqual(
      Array.from(xArticleTab.document.querySelectorAll('[data-article-part="body"] textarea'),
        (caption) => caption instanceof xArticleTab.HTMLTextAreaElement ? caption.value : ""),
      ["开场演示", "七组参与者"],
    );

    const xPostTab = Array.from(tabs.values()).find((w) => w.location.href.includes("/compose/post"));
    assert.ok(xPostTab, "Second X tab (@alice) opened on /compose/post up front without waiting for publish");
    assert.match(
      xPostTab.document.querySelector('[data-testid="tweetTextarea_0"]')?.textContent ?? "",
      /^alice:\s*Only for Alice/,
    );

    const mediaInput = xPostTab.document.querySelector('[data-testid="fileInput"]');
    assert.ok(mediaInput instanceof xPostTab.HTMLInputElement);
    assert.equal(mediaInput.files?.length, 2);
    substackTab.happyDOM.setURL("https://zuchiangmai.substack.com/p/offline-mesh");
    xArticleTab.happyDOM.setURL("https://x.com/home");
    xArticleTab.document.body.innerHTML = [
      '<a data-testid="AppTabBar_Profile_Link" href="/cityhall"></a>',
      '<div data-testid="toast"><a href="https://x.com/cityhall/status/1998877665544332211">View</a></div>',
    ].join("");

    sidePanelRoot.render(createElement(SidePanelApp));

    const confirmFirstBtn = await waitUntil(() => {
      const btn = sidePanelHost.querySelector(".zp-confirm-link button");
      return btn instanceof HTMLElement ? btn : null;
    });
    confirmFirstBtn.click();

    await sleep(80);
    await runner.settled();

    const openNextDraftBtn = await waitUntil(() => {
      const btn = sidePanelHost.querySelector(".zp-sp-focus-card .zp-cta");
      return btn instanceof HTMLElement && /alice/i.test(btn.textContent ?? "") ? btn : null;
    });
    openNextDraftBtn.click();
    await waitUntil(
      () =>
        currentX() === "alice" &&
        /^alice:/.test(xPostTab.document.querySelector('[data-testid="tweetTextarea_0"]')?.textContent ?? "")
          ? true
          : null,
      8000,
    );
    await runner.settled();

    assert.equal(currentX(), "alice", "Focusing @alice draft automatically switches X back from @cityhall to @alice");

    const tweetText = xPostTab.document.querySelector('[data-testid="tweetTextarea_0"]')?.textContent ?? "";
    assert.match(tweetText, /^alice:\s*Only for Alice/);
    const pauseButton = await waitUntil(() => studioHost.querySelector(".zp-dist-cta-box button.zp-ghost"));
    assert.ok(pauseButton instanceof HTMLElement);
    pauseButton.click();
    await waitUntil(() => studioHost.querySelector(".zp-dist-cta-box button.zp-cta"));
    assert.equal((await runner.getRuns()).at(-1)?.paused, true);
    await waitUntil(() => sidePanelHost.textContent?.includes("Paused.") ? true : null, 5000);
    assert.equal(sidePanelHost.querySelector(".zp-sp-focus-card .zp-cta"), null);
    const resume = studioHost.querySelector(".zp-dist-cta-box button.zp-cta");
    assert.ok(resume instanceof HTMLElement);
    resume.click();
    await waitUntil(() => studioHost.querySelector(".zp-dist-cta-box button.zp-ghost"));
    await runner.settled();
    const resumed = (await runner.getRuns()).at(-1);
    assert.equal(resumed?.paused, false);
    assert.equal(resumed?.job.targets.filter((target) => target.expectedHandle === "alice").length, 1);
    assert.ok(Object.values(resumed.states).some((state) => state.state === "published"));
    assert.deepEqual(articles.violations, []);
  } finally {
    await runner.settled().catch(() => {});
    studioRoot.unmount();
    sidePanelRoot.unmount();
    for (const tabWin of tabs.values()) {
      await tabWin.happyDOM.close();
    }
    await uiWin.happyDOM.close();
    for (const key of [...Object.keys(domGlobals), "chrome"]) {
      const desc = savedDescriptors[key];
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("Studio saves only the selected edition via Post, retains per-account receipts and resumes only a confirmed missing draft", async () => {
  const ui = new Window({ url: "chrome-extension://zupost/studio.html?draft=deck&article=en" });
  const { saveConnectedAccounts } = await import("../src/core/channel-accounts.ts");
  const { parseDraft } = await import("../src/core/city-bridge-parser.ts");
  const city = buildDemoCityBundle();
  const session = { ...city.session, cityDid: "did:zu:city", viewerDid: "did:zu:editor", xDraftApi: true };
  const entityId = session.activeEntityId;
  const accounts = ["North", "East", "West"].map((handle, index) => ({
    id: "account-" + (index + 1), name: handle, handle,
    owner: index === 0 ? "city" as const : index === 1 ? "delegated" as const : "me" as const,
    ...(index === 1 ? {holder:"did:zu:team"} : {}),
    platform: "x" as const, entityIds: [index === 0 ? entityId : index === 1 ? "delegated:team" : "me:editor"],
  }));
  const asset = (cid: string) => ({
    cid, name: cid, mime: "image/png", origin: "archive", size: 70,
    source: { kind: "url", url: "data:image/png;base64," + TINY_PNG },
  });
  const en = {
    title: "Selected edition", lead: "Introduction", assets: [asset("photo")],
    blocks: [
      { kind: "heading", text: "Heading" },
      { kind: "image", slide: 2, caption: "Slide" },
      { kind: "paragraph", text: "Body" },
      { kind: "image", assetCids: ["photo"], caption: "Photo" },
    ],
  };
  const draft = parseDraft({
    id: "deck", title: "Deck", format: "article", origin: "archive-deck", plainText: "Old", updatedAt: 1,
    assets: [asset("cover"), asset("slide")], articleLangs: ["original", "en"],
    deckManuscripts: { original: { ...en, title: "Other edition" }, en },
  });
  assert.ok(draft);
  const material = { ref: "deck", id: "deck", kind: "deck" as const, pool: "archive" as const, title: "Deck", deckPages: 2, at: 1 };
  const requests: Extract<ExtensionRequest, { type: "SAVE_X_DRAFT" }>["req"][] = [];
  const unexpected: string[] = [];
  const directJobs: Extract<ExtensionRequest, { type: "START_DELIVERY" }>["job"][] = [];
  let authorized = accounts.slice(1);
  function reply(message: ExtensionRequest): ExtensionResponse {
    switch (message.type) {
      case "GET_CACHED_CITY":
        return { ...city, ok: true, connected: true, session, drafts: [draft!], materials: [material], schedulableAccounts: authorized };
      case "GET_DELIVERIES": return { ok: true, runs: [{
        paused: true, startedAt: 1, receiptCount: 0,
        job: {
          origin: "extension", surface: "studio", jobId: "legacy", cityHost: session.cityHost,
          cityDid: session.cityDid, authorDid: session.viewerDid, entityId, draftId: "previous-id",
          contentCid: "old", targets: [{ id: "old-east", channel: "x-article", expectedHandle: "@east" }],
          work: { kind: "article", title: en.title, cleanHtml: "<p>Old</p>", plainText: "Old", figures: [], links: [] },
        },
        states: { "old-east": { state: "stopped", code: "dom-changed", detail: "Filling the draft timed out." } },
      }] };
      case "PROBE_SESSIONS": return { ok: true, sessions: [] };
      case "START_DELIVERY": directJobs.push(message.job);return { ok:true, runs: [] };
      case "SAVE_X_DRAFT": {
        const { expectedHandle: handle, target: { account } } = message.req;
        requests.push(message.req);
        if (handle === "West" && requests.filter((r) => r.expectedHandle === handle).length === 1) {
          return { ok: false, error: "timeout" };
        }
        const id = "888" + account.slice(-1);
        return { ok: true, draft: { id, account, handle, url: "https://x.com/compose/articles/edit/" + id } };
      }
      default:
        unexpected.push(message.type);
        return { ok: false, error: "Unexpected message" };
    }
  }
  const runtime = {
    id: "zupost", onMessage: { addListener() {}, removeListener() {} },
    sendMessage(message: ExtensionRequest, cb?: (response: ExtensionResponse) => void) {
      const response = reply(message);
      return cb ? cb(response) : Promise.resolve(response);
    },
  };
  const keys = [
    "window", "document", "navigator", "location", "localStorage", "HTMLElement", "HTMLInputElement",
    "HTMLTextAreaElement", "HTMLButtonElement", "HTMLAnchorElement", "Element", "Node", "Text", "DOMParser",
    "MutationObserver", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "ClipboardEvent", "DataTransfer",
  ] as const;
  const globals = {
    ...Object.fromEntries(keys.map((key) => [key, ui[key]])), chrome: { runtime },
    getComputedStyle: ui.getComputedStyle.bind(ui),
    requestAnimationFrame: ui.requestAnimationFrame.bind(ui),
    cancelAnimationFrame: ui.cancelAnimationFrame.bind(ui),
  };
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  try {
    saveConnectedAccounts(accounts.slice(0, 2).map(({ handle }, i) => ({
      id: "x::" + handle.toLowerCase(), familyId: "x", defaultChannel: "x-article",
      kind: "multi", handle, displayName: handle, entityId, ...(i === 1 ? { xDraftVia: "post" as const } : {}), addedAt: i + 1,
    })));
    const { StudioApp } = await import("../src/ui/StudioApp.tsx");
    const { createRoot } = await import("react-dom/client");
    const host = document.body.appendChild(document.createElement("div"));
    const statuses = () => Array.from(host.querySelectorAll(".zp-ch-status"), (el) => el.textContent);
    let manual = localStorage.getItem("zupost_connected_accounts_v1");
    const assertUnselected = async () => {
      const rows = Array.from(host.querySelectorAll<HTMLDivElement>(".zp-ch-row"));
      for (const row of rows.slice(1)) {
        assert.equal(row.querySelector(".zp-ch-check-hit")?.getAttribute("aria-pressed"),"false");
        row.click();
        await waitUntil(() => row.classList.contains("active") ? true : null);
        assert.equal(host.querySelector(".zp-fmt-row .zp-seg-btn"),null);
        const single = host.querySelector<HTMLButtonElement>(".zp-pc-foot .zp-link-btn");
        assert.ok(single?.disabled);
        single.click();
      }
    };
    const created = () => statuses().filter((s) => s?.includes("Draft created")).length;
    const disconnected = createRoot(host);
    try {
      disconnected.render(createElement(StudioApp));
      await waitUntil(() => host.querySelectorAll(".ProseMirror img").length === 2 ? true : null);
      host.querySelector<HTMLButtonElement>(".zp-bar .zp-cta")?.click();
      await waitUntil(() => statuses().length === 3 ? true : null);
      assert.match(statuses()[0] ?? "", /Save directly in X/);
      assert.equal(requests.length, 0);
      const before = new Set(Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)));
      for (const row of host.querySelectorAll<HTMLButtonElement>('.zp-ch-check-hit[aria-pressed="false"]')) row.click();
      const mixed=await waitUntil(() => host.querySelector<HTMLButtonElement>(".zp-dist-cta-box .zp-cta:not(:disabled)"));
      await waitUntil(() => mixed.textContent?.includes("3 X Accounts") ? true : null);
      mixed.click();
      await waitUntil(() => directJobs.length===1 && !mixed.disabled ? true : null);
      const direct = directJobs[0];
      assert.ok(direct?.directXArticles);
      assert.deepEqual(direct.targets.map(t=>t.expectedHandle),["North"]);
      assert.equal(direct.work.kind, "article");
      assert.equal(direct.work.title,en.title);
      assert.deepEqual(requests.map(r=>r.expectedHandle),["West"]);
      mixed.click();
      await sleep(50);
      await waitUntil(()=>statuses()[0]?.includes("Check whether X saved") && !mixed.disabled ? true : null);
      assert.equal(directJobs.length,1);
      assert.equal(requests.length,1);
      requests.length=0;
      for (let i=localStorage.length-1;i>=0;i--) {
        const key=localStorage.key(i);
        if(key?.startsWith("zupost.x") && !before.has(key))localStorage.removeItem(key);
      }
    } finally {
      disconnected.unmount();
      authorized = accounts;
      saveConnectedAccounts(accounts.slice(0, 2).map(({ handle }, i) => ({
        id: "x::" + handle.toLowerCase(), familyId: "x", defaultChannel: "x-article",
        kind: "multi", handle, displayName: handle, entityId, xDraftVia: "post" as const, addedAt: i + 1,
      })));
      manual = localStorage.getItem("zupost_connected_accounts_v1");
    }
    for (const cycle of [0, 1, 2]) {
      const root = createRoot(host);
      try {
        root.render(createElement(StudioApp));
        await waitUntil(() => host.querySelectorAll(".ProseMirror img").length === 2 ? true : null);
        assert.equal(JSON.parse(localStorage.getItem("zupost_local_drafts_v2") ?? "[]").length, 1);
        host.querySelector<HTMLButtonElement>(".zp-bar .zp-cta")?.click();
        await waitUntil(() => statuses().length === 3 ? true : null);
        assert.equal(created(), cycle === 0 ? 0 : cycle === 1 ? 2 : 3);
        await assertUnselected();
        if (cycle === 0) {
          host.querySelector<HTMLButtonElement>(".zp-ch-check-hit")?.click();
          const first = await waitUntil(() => host.querySelector<HTMLButtonElement>(".zp-dist-cta-box .zp-cta:not(:disabled)"));
          assert.match(first.textContent ?? "", /1 X Accounts/);
          first.click();
          await waitUntil(() => created() === 1 && !first.disabled ? true : null);
          assert.deepEqual(requests.map(r=>r.expectedHandle),["North"]);
        }
        for (const button of host.querySelectorAll<HTMLButtonElement>('.zp-ch-check-hit[aria-pressed="false"]')) {
          button.click();
        }
        const save = await waitUntil(() => host.querySelector<HTMLButtonElement>(".zp-dist-cta-box .zp-cta:not(:disabled)"));
        assert.match(save.textContent ?? "", /3 X Accounts/);
        save.click();
        await sleep(25);
        if (cycle === 0) {
          await waitUntil(() => !save.disabled && statuses()[2]?.includes("Check whether X saved") ? true : null);
          assert.deepEqual(requests.map((r) => r.expectedHandle), ["North", "West"]);
          assert.match(statuses()[1] ?? "", /Check whether X saved/);
          const row = host.querySelectorAll(".zp-ch-row")[1];
          const resume = Array.from(row?.querySelectorAll("button") ?? []).find((b) => b.textContent?.includes("Resume missing"));
          assert.ok(resume && !resume.disabled);
          resume.click();
        }
        await waitUntil(() => created() === (cycle === 2 ? 3 : 2) && !save.disabled ? true : null);
        assert.equal(requests.length, cycle === 2 ? 4 : 3);
        assert.equal(created(), cycle === 2 ? 3 : 2);
        if (cycle !== 2) assert.match(statuses()[2] ?? "", /Check whether X saved/);
        if (cycle === 1) {
          const resume = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes("Resume missing"));
          assert.ok(resume && !resume.disabled);
          resume.click();
          await waitUntil(() => created() === 3 ? true : null);
        }
      } finally {
        root.unmount();
      }
    }
    assert.deepEqual(unexpected, []);
    ui.happyDOM.setURL("chrome-extension://zupost/studio.html?screen=editor&clip=Local");
    const localRoot = createRoot(host);
    try {
      localRoot.render(createElement(StudioApp));
      const distribute = await waitUntil(() => host.querySelector<HTMLButtonElement>(".zp-bar .zp-cta:not(:disabled)"));
      distribute.click();
      await waitUntil(() => statuses().length === 3 ? true : null);
      await assertUnselected();
    } finally {
      localRoot.unmount();
    }
    assert.equal(localStorage.getItem("zupost_connected_accounts_v1"),manual);
    assert.deepEqual(requests.map((r) => r.expectedHandle).sort(), ["East", "North", "West", "West"]);
    for (const { expectedHandle, target, article } of requests) {
      const selected = accounts.find((account) => account.handle === expectedHandle);
      assert.equal(target.account, selected?.id);
      assert.equal(target.owner, selected?.owner);
      assert.equal(target.holder, selected?.holder);
      assert.equal(article.title, en.title);
      assert.equal(article.lead, en.lead);
      assert.equal(article.cover?.cid, "cover");
      assert.deepEqual(article.blocks.map((b) => b.kind === "image"
        ? [b.media.cid, b.caption, b.media.bytesBase64] : [b.kind, b.text]), [
        ["heading", "Heading"], ["slide", "Slide", TINY_PNG], ["paragraph", "Body"], ["photo", "Photo", TINY_PNG],
      ]);
    }
  } finally {
    await ui.happyDOM.close();
    for (const key of Object.keys(globals)) {
      const desc = saved[key];
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("Plugin UI simulated clicks: Assets tab Deck Convert-to-Article and multi-material Write-with-Picked keep cover separated and body blocks interleaved", async () => {
  const uiWin = new Window({ url: "http://127.0.0.1:19481/studio.html?demo=1" });
  const domGlobals = {
    window: uiWin,
    document: uiWin.document,
    navigator: uiWin.navigator,
    location: uiWin.location,
    localStorage: uiWin.localStorage,
    HTMLElement: uiWin.HTMLElement,
    HTMLInputElement: uiWin.HTMLInputElement,
    HTMLTextAreaElement: uiWin.HTMLTextAreaElement,
    HTMLButtonElement: uiWin.HTMLButtonElement,
    HTMLAnchorElement: uiWin.HTMLAnchorElement,
    Element: uiWin.Element,
    Node: uiWin.Node,
    Text: uiWin.Text,
    DOMParser: uiWin.DOMParser,
    MutationObserver: uiWin.MutationObserver,
    Event: uiWin.Event,
    CustomEvent: uiWin.CustomEvent,
    MouseEvent: uiWin.MouseEvent,
    KeyboardEvent: uiWin.KeyboardEvent,
    ClipboardEvent: uiWin.ClipboardEvent,
    DataTransfer: uiWin.DataTransfer,
    getComputedStyle: uiWin.getComputedStyle.bind(uiWin),
    requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
  };

  const savedDescriptors = Object.getOwnPropertyDescriptors(globalThis);
  for (const [k, v] of Object.entries(domGlobals)) {
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  }
  Reflect.deleteProperty(globalThis, "chrome");

  const host = globalThis.document.createElement("div");
  globalThis.document.body.appendChild(host);
  const { StudioApp } = await import("../src/ui/StudioApp.tsx");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(host);

  try {
    root.render(createElement(StudioApp));

    const navButtons = await waitUntil(() => {
      const items = Array.from(host.querySelectorAll(".zp-nav-item"));
      return items.length >= 3 ? items : null;
    });
    const assetsNavBtn = navButtons[2];
    assert.ok(assetsNavBtn instanceof HTMLElement);
    assetsNavBtn.click();

    const recapImportBtn = await waitUntil(() => {
      const btn = host.querySelector(".zp-mat-tile.work-recap .zp-mat-quick-btn");
      return btn instanceof HTMLElement ? btn : null;
    });
    assert.equal(
      host.querySelector(".zp-mat-tile.work-replay .zp-mat-quick-btn"),
      null,
      "Replay card never exposes a quick-convert-to-article button",
    );
    recapImportBtn.click();

    const deckEditor = await waitUntil(() => {
      const pm = host.querySelector(".ProseMirror");
      return pm && pm.querySelectorAll("img").length >= 3 ? pm : null;
    });

    assert.ok(host.querySelector(".zp-cover-box"), "Deck slide 1 becomes dedicated cover");
    const deckCids = Array.from(deckEditor.querySelectorAll("img")).map((img) =>
      img.getAttribute("data-cid"),
    );
    assert.equal(deckCids.includes("cid-deck1-s1"), false, "Slide 1 cover is not duplicated inside prose body");
    assert.deepEqual(deckCids, ["cid-deck1-s2", "cid-deck1-s3", "cid-deck1-s4"]);
    const firstDeckChild = deckEditor.firstElementChild?.tagName.toLowerCase();
    assert.notEqual(firstDeckChild, "figure", "Opening chapter heading/prose precedes inline deck figures");

    const backHubBtn = host.querySelector(".zp-bar .zp-ghost");
    assert.ok(backHubBtn instanceof HTMLElement);
    backHubBtn.click();

    const assetsNavAgain = await waitUntil(() => {
      const items = Array.from(host.querySelectorAll(".zp-nav-item"));
      return items[2] instanceof HTMLElement ? items[2] : null;
    });
    assetsNavAgain.click();

    const tiles = await waitUntil(() => {
      const all = Array.from(host.querySelectorAll(".zp-mat-tile"));
      return all.length >= 6 ? all : null;
    });
    const imageTiles = tiles.filter((el) => el.classList.contains("kind-image"));
    const textTiles = tiles.filter(
      (el) => el.classList.contains("kind-note") || el.classList.contains("kind-text") || el.classList.contains("kind-audio"),
    );
    assert.ok(imageTiles.length >= 2 && textTiles.length >= 2);

    const pickOrder = [imageTiles[0]!, textTiles[0]!, imageTiles[1]!, textTiles[1]!];
    for (const tile of pickOrder) {
      const pickBtn = tile.querySelector(".zp-pick-hit");
      assert.ok(pickBtn instanceof HTMLElement);
      assert.equal(tile.getAttribute("role"), null);
      assert.ok(tile.querySelector("button.zp-mat-primary"));
      assert.equal(pickBtn.tagName, "BUTTON");
      assert.equal(pickBtn.getAttribute("aria-pressed"), "false");
      assert.equal(pickBtn.closest("[role=button]"), null);
      pickBtn.click();
    }

    const writeWithPickedBtn = await waitUntil(() => {
      const btn = host.querySelector(".zp-float-dock .zp-cta");
      return btn instanceof HTMLElement ? btn : null;
    });
    writeWithPickedBtn.click();

    const pickedEditor = await waitUntil(() => {
      const pm = host.querySelector(".ProseMirror");
      return pm && pm.children.length >= 3 && pm !== deckEditor ? pm : null;
    });

    assert.ok(host.querySelector(".zp-cover-box"), "First picked image becomes dedicated cover");
    const pickedTags = Array.from(pickedEditor.children).map((el) => el.tagName.toLowerCase());
    assert.notEqual(pickedTags[0], "figure", "Body begins with first picked note rather than top-stacked photos");
    assert.equal(
      pickedEditor.querySelectorAll("img").length,
      1,
      "Only the second picked image renders inline while the first stays in cover box",
    );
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

test("Studio defaults all X accounts to direct browser mode even when Post has matching X handles and recovers unconfirmed Post routes", async () => {
  const ui = new Window({ url: "chrome-extension://zupost/studio.html?draft=deck&article=en" });
  const { saveConnectedAccounts } = await import("../src/core/channel-accounts.ts");
  const { parseDraft } = await import("../src/core/city-bridge-parser.ts");
  const { routeKey } = await import("../src/core/x-draft-route.ts");
  const city = buildDemoCityBundle();
  const session = { ...city.session, cityDid: "did:zu:city", viewerDid: "did:zu:editor", xDraftApi: true };
  const entityId = session.activeEntityId;
  const authorized = [
    { id: "account-1", name: "North", handle: "North", owner: "me" as const, platform: "x" as const, entityIds: ["me:editor"] },
    { id: "account-2", name: "West", handle: "West", owner: "city" as const, platform: "x" as const, entityIds: [entityId] },
  ];
  const asset = (cid: string) => ({
    cid, name: cid, mime: "image/png", origin: "archive", size: 70,
    source: { kind: "url", url: "data:image/png;base64," + TINY_PNG },
  });
  const en = {
    title: "Default Direct", lead: "Lead", assets: [],
    blocks: [{ kind: "paragraph", text: "Direct body" }],
  };
  const draft = parseDraft({
    id: "deck", title: "Deck", format: "article", origin: "archive-deck", plainText: "Old", updatedAt: 1,
    assets: [asset("cover")], articleLangs: ["en"], deckManuscripts: { en },
  });
  assert.ok(draft);
  const material = { ref: "deck", id: "deck", kind: "deck" as const, pool: "archive" as const, title: "Deck", deckPages: 1, at: 1 };
  const directJobs: Extract<ExtensionRequest, { type: "START_DELIVERY" }>["job"][] = [];
  const postRequests: Extract<ExtensionRequest, { type: "SAVE_X_DRAFT" }>["req"][] = [];
  const runtime = {
    id: "zupost",
    onMessage: { addListener() {}, removeListener() {} },
    sendMessage(message: ExtensionRequest, cb?: (response: ExtensionResponse) => void) {
      let response: ExtensionResponse = { ok: true, runs: [] };
      if (message.type === "GET_CACHED_CITY") {
        response = { ...city, ok: true, connected: true, session, drafts: [draft], materials: [material], schedulableAccounts: authorized };
      } else if (message.type === "PROBE_SESSIONS") {
        response = { ok: true, sessions: [{ channel: "x-article", signedIn: true, activeHandle: "North", permissionGranted: true }] };
      } else if (message.type === "START_DELIVERY") {
        directJobs.push(message.job);
        response = { ok: true, runs: [] };
      } else if (message.type === "SAVE_X_DRAFT") {
        postRequests.push(message.req);
        response = { ok: false, error: "Unexpected Post call" };
      }
      return cb ? cb(response) : Promise.resolve(response);
    },
  };
  const keys = [
    "window", "document", "navigator", "location", "localStorage", "HTMLElement", "HTMLInputElement",
    "HTMLTextAreaElement", "HTMLButtonElement", "HTMLAnchorElement", "Element", "Node", "Text", "DOMParser",
    "MutationObserver", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "ClipboardEvent", "DataTransfer",
  ] as const;
  const globals = {
    ...Object.fromEntries(keys.map((key) => [key, ui[key]])),
    chrome: { runtime },
    getComputedStyle: ui.getComputedStyle.bind(ui),
    requestAnimationFrame: ui.requestAnimationFrame.bind(ui),
    cancelAnimationFrame: ui.cancelAnimationFrame.bind(ui),
  };
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  try {
    saveConnectedAccounts([
      { id: "x::north", familyId: "x", defaultChannel: "x-article", kind: "primary", handle: "North", displayName: "North", entityId, addedAt: 1 },
      { id: "x::south", familyId: "x", defaultChannel: "x-article", kind: "delegated", handle: "South", displayName: "South", entityId, addedAt: 2 },
    ]);
    const legacyKey = routeKey(session, JSON.stringify(["deck", "en"]), "North");
    localStorage.setItem(legacyKey, JSON.stringify({ via: "post", runId: "legacy-post-job" }));
    const { StudioApp } = await import("../src/ui/StudioApp.tsx");
    const { createRoot } = await import("react-dom/client");
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    try {
      root.render(createElement(StudioApp));
      await waitUntil(() => host.querySelector(".ProseMirror") ? true : null);
      host.querySelector<HTMLButtonElement>(".zp-bar .zp-cta")?.click();
      await waitUntil(() => host.querySelectorAll(".zp-ch-row").length === 2 ? true : null);
      const statuses = Array.from(host.querySelectorAll(".zp-ch-status"), (el) => el.textContent ?? "");
      assert.equal(statuses.length, 2);
      assert.match(statuses[0] ?? "", /Check whether X saved/);
      assert.match(statuses[1] ?? "", /Save directly in X/);
      for (const btn of host.querySelectorAll<HTMLButtonElement>('.zp-ch-check-hit[aria-pressed="false"]')) btn.click();
      const cta = await waitUntil(() => host.querySelector<HTMLButtonElement>(".zp-dist-cta-box .zp-cta:not(:disabled)"));
      cta.click();
      await waitUntil(() => directJobs.length === 1 && !cta.disabled ? true : null);
      assert.equal(postRequests.length, 0);
      assert.deepEqual(directJobs[0]?.targets.map((target) => target.expectedHandle), ["South"]);
      const northRow = host.querySelectorAll(".zp-ch-row")[0];
      const resumeBtn = Array.from(northRow?.querySelectorAll("button") ?? []).find((btn) =>
        btn.textContent?.includes("Resume missing"),
      );
      assert.ok(resumeBtn && !resumeBtn.disabled);
      resumeBtn.click();
      await waitUntil(() => directJobs.length === 2 ? true : null);
      assert.equal(postRequests.length, 0);
      assert.deepEqual(directJobs[1]?.targets.map((target) => target.expectedHandle), ["North"]);
      assert.equal(JSON.parse(localStorage.getItem(legacyKey) ?? "{}").via, "browser");
    } finally {
      root.unmount();
    }
  } finally {
    await ui.happyDOM.close();
    for (const key of Object.keys(globals)) {
      const desc = saved[key];
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
