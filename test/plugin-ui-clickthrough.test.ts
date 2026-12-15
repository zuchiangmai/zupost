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

function mountSimulatedXPage(win: Window, state: { active: string }, url: string): void {
  win.happyDOM.setURL(url);
  const onArticles = url.includes("/compose/articles");
  const onPost = url.includes("/compose/post");

  const navHtml = onArticles
    ? `<a data-testid="AppTabBar_Profile_Link" href="/profile"></a>`
    : [
        `<a data-testid="AppTabBar_Profile_Link" href="/${state.active}"></a>`,
        '<button type="button" data-testid="SideNav_AccountSwitcher_Button">',
        `<div data-testid="UserAvatar-Container-${state.active}"></div></button>`,
      ].join("");

  const bodyEditorHtml = onArticles
    ? [
        '<textarea placeholder="Add a title" name="Article Title"></textarea>',
        '<div class="DraftEditor-root"><div class="DraftEditor-editorContainer">',
        '<div class="public-DraftEditor-content" contenteditable="true" role="textbox">',
        '<div data-contents="true"><div data-block="true" data-key="b0"><span data-offset-key="b0-0-0"><span data-text="true"></span></span></div></div>',
        "</div></div></div>",
        '<button type="button" id="toolbar-insert" aria-label="Insert">Insert</button>',
        '<input data-testid="fileInput" type="file" accept="image/png,image/jpeg" />',
        '<div role="status">Saved</div>',
      ].join("")
    : onPost
      ? '<div data-testid="tweetTextarea_0" contenteditable="true" role="textbox"></div><input data-testid="fileInput" type="file" accept="image/*" multiple>'
      : "";

  win.document.body.innerHTML = `${navHtml}${bodyEditorHtml}<div id="layers"></div>`;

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

  if (onArticles) {
    const editor = win.document.querySelector(".public-DraftEditor-content");
    const contents = win.document.querySelector("[data-contents='true']");
    if (editor instanceof win.HTMLElement && contents instanceof win.HTMLElement) {
      let internalSelectedBlock = contents.firstElementChild;
      let seq = 1;
      const makeBlock = (tag: string, textContent: string) => {
        const key = `b${seq++}`;
        const wrapper = win.document.createElement("div");
        wrapper.setAttribute("data-block", "true");
        wrapper.setAttribute("data-tag", tag);
        const span = win.document.createElement("span");
        span.setAttribute("data-offset-key", `${key}-0-0`);
        const leaf = win.document.createElement("span");
        leaf.setAttribute("data-text", "true");
        leaf.textContent = textContent;
        span.appendChild(leaf);
        wrapper.appendChild(span);
        return wrapper;
      };
      const syncSel = (): void => {
        if (win.document.activeElement !== editor) return;
        const sel = win.getSelection();
        if (!sel || sel.rangeCount === 0) return;
        const anchor = sel.anchorNode;
        if (!anchor || anchor.nodeType !== win.Node.TEXT_NODE) return;
        const blk = anchor.parentElement?.closest('[data-block="true"]');
        if (blk && contents.contains(blk)) internalSelectedBlock = blk;
      };
      editor.addEventListener("mouseup", syncSel);
      editor.addEventListener("keyup", syncSel);
      Object.defineProperty(win.document, "execCommand", {
        configurable: true,
        value: (cmd: string) => {
          syncSel();
          const sel = win.getSelection();
          if (!sel || sel.rangeCount === 0) return false;
          if (cmd === "delete") {
            sel.getRangeAt(0).deleteContents();
            return true;
          }
          return false;
        },
      });
      editor.addEventListener("paste", (event) => {
        if (!(event instanceof win.ClipboardEvent) || !event.clipboardData) return;
        if (event.clipboardData.files.length > 0) {
          event.preventDefault();
          return;
        }
        const html = event.clipboardData.getData("text/html");
        if (!html) return;
        event.preventDefault();
        contents.innerHTML = "";
        const tmp = win.document.createElement("div");
        tmp.innerHTML = html;
        for (const el of Array.from(tmp.children)) {
          contents.appendChild(makeBlock(el.tagName.toLowerCase(), (el.textContent ?? "").trim()));
        }
        internalSelectedBlock = contents.firstElementChild;
      });
      const insertBtn = win.document.getElementById("toolbar-insert");
      insertBtn?.addEventListener("click", () => {
        if (insertBtn instanceof win.HTMLElement) insertBtn.focus();
        const layers = win.document.getElementById("layers");
        if (!layers) return;
        layers.innerHTML =
          '<div role="menu"><div role="menuitem">Media<input id="inline-upload" type="file" accept="image/*" /></div></div>';
        const inlineInput = win.document.getElementById("inline-upload");
        if (inlineInput instanceof win.HTMLInputElement) {
          inlineInput.addEventListener("change", () => {
            const uploaded = inlineInput.files?.[0];
            if (!uploaded) return;
            const fig = win.document.createElement("figure");
            fig.setAttribute("data-block", "true");
            const img = win.document.createElement("img");
            img.alt = uploaded.name;
            fig.appendChild(img);
            const target = internalSelectedBlock ?? contents.firstElementChild;
            if (target && target.parentNode === contents) {
              if ((target.textContent ?? "").trim() === "") {
                contents.replaceChild(fig, target);
              } else {
                contents.insertBefore(fig, target.nextSibling);
              }
              internalSelectedBlock = fig;
            }
            layers.innerHTML = "";
          });
        }
      });
    }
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
            mountSimulatedXPage(win, state, "https://x.com/home");
          });
        } else if (handle) {
          state.active = handle;
          mountSimulatedXPage(win, state, "https://x.com/home");
        }
      });
    }
  });
}

function mountSimulatedSubstackPage(win: Window, url: string): void {
  win.happyDOM.setURL(url);
  win.document.body.innerHTML = [
    '<a href="/publish/home">Dashboard</a>',
    '<textarea placeholder="Title"></textarea>',
    '<input type="file" id="cover-file" accept="image/*">',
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
        create: async (props: { readonly url: string }) => {
          const id = nextTabId++;
          const tabWin = new Window({ url: props.url });
          if (props.url.includes("substack.com")) {
            mountSimulatedSubstackPage(tabWin, props.url);
          } else {
            mountSimulatedXPage(tabWin, xState, props.url);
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
              mountSimulatedXPage(tabWin, xState, props.url);
            }
          }
          return { id, windowId: 1, status: "complete", url: tabWin.location.href };
        },
        remove: async (id: number) => {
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
    assert.equal(substackBlocks[0], "text");
    assert.deepEqual(
      substackBlocks.map((kind, idx) => (kind === "figure" ? idx : -1)).filter((idx) => idx >= 0),
      [2, 5],
      "Substack places inline figures and their captions after paragraph and after quote instead of dropping or top-stacking them",
    );
    assert.match(substackTab.document.querySelector(".ProseMirror")?.textContent ?? "", /开场演示/);
    assert.match(substackTab.document.querySelector(".ProseMirror")?.textContent ?? "", /七组参与者/);

    assert.equal(currentX(), "cityhall", "Runner automatically switched X from @alice to delegated @cityhall");

    const xArticleTab = Array.from(tabs.values()).find((w) => w.location.href.includes("/compose/articles"));
    assert.ok(xArticleTab, "X Article tab opened and filled under @cityhall");
    const xDraftBlocks = Array.from(
      xArticleTab.document.querySelector("[data-contents='true']")?.children ?? [],
    ).map((el) => (el.tagName.toLowerCase() === "figure" ? "figure" : "text"));
    assert.equal(
      xDraftBlocks[0],
      "text",
      "X Articles Draft.js keeps opening prose above inline figures rather than stacking figures at index 0",
    );
    assert.equal(xDraftBlocks.filter((k) => k === "figure").length, 2);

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

    const deckConvertBtn = await waitUntil(() => {
      const btn = host.querySelector(".zp-mat-tile.kind-deck .zp-mat-quick-btn");
      return btn instanceof HTMLElement ? btn : null;
    });
    deckConvertBtn.click();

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
