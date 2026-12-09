import { defineBackground } from "wxt/utils/define-background";
import type {
  CityIdentitySession,
  CityMaterialItem,
  UpsertReceiptRequest,
} from "../src/contracts/composer.ts";
import type {
  ClippedSnippet,
  ExtensionRequest,
  ExtensionResponse,
} from "../src/contracts/messages.ts";
import { SequentialRunner } from "../src/core/runner.ts";

const STORAGE_CLIPS_KEY = "zupost_clips_v1";
const STORAGE_CITY_KEY = "zupost_city_cache_v1";
const STORAGE_RECEIPTS_KEY = "zupost_receipts_v1";
const CITY_TAB_PATTERNS = ["https://zuchiangmai.com/*", "https://*.zuzalu.ink/*", "http://127.0.0.1/*"];
const DEFAULT_CITY_LOGIN_URL = "https://zuchiangmai.com/post";

interface CachedCityPayload {
  readonly session: CityIdentitySession;
  readonly materials: readonly CityMaterialItem[];
  readonly syncedAt?: number;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function isRecord(val: unknown): val is Readonly<Record<string, unknown>> {
  return typeof val === "object" && val !== null;
}

async function findCityTabs(): Promise<readonly chrome.tabs.Tab[]> {
  return chrome.tabs.query({ url: CITY_TAB_PATTERNS });
}

async function readBlobFromCityTab(cid: string): Promise<Uint8Array | undefined> {
  const tabs = await findCityTabs();
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    try {
      const resp: unknown = await chrome.tabs.sendMessage(tab.id, {
        type: "CITY_RPC_READ_BLOB",
        cid,
      });
      if (isRecord(resp) && resp.ok && isRecord(resp.data) && typeof resp.data.bytesBase64 === "string" && resp.data.bytesBase64.length > 0) {
        return base64ToBytes(resp.data.bytesBase64);
      }
    } catch {
      continue;
    }
  }
  return undefined;
}

async function upsertReceiptOnCityTab(
  req: UpsertReceiptRequest,
  fallbackNoteKey: string,
): Promise<{ readonly noteKey: string; readonly receiptCount: number } | null> {
  const tabs = await findCityTabs();
  const payload = {
    draftId: req.draftId,
    ...(req.noteKey ? { noteKey: req.noteKey } : {}),
    platform: req.channel,
    url: req.publishedUrl,
    ...(req.activeHandle ? { handle: req.activeHandle } : {}),
    ...(req.owner ? { owner: req.owner } : {}),
    ...(req.eventId ? { event: req.eventId } : {}),
    ...(req.sourceRefs ? { from: req.sourceRefs } : {}),
    archiveDraft: Boolean(req.archiveDraftWhenComplete),
  };
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    try {
      const resp: unknown = await chrome.tabs.sendMessage(tab.id, {
        type: "CITY_RPC_UPSERT_RECEIPT",
        payload,
      });
      if (
        isRecord(resp) &&
        resp.ok &&
        isRecord(resp.data) &&
        typeof resp.data.noteKey === "string" &&
        typeof resp.data.receiptCount === "number"
      ) {
        return {
          noteKey: resp.data.noteKey,
          receiptCount: resp.data.receiptCount,
        };
      }
    } catch {
      continue;
    }
  }
  void fallbackNoteKey;
  return null;
}

async function ensureCityBridgeInjected(tabId: number): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "CITY_PULL_STATE" });
  } catch {
    await chrome.scripting
      .executeScript({
        target: { tabId },
        files: ["content-scripts/zuchiangmai.js"],
      })
      .catch(() => {});
    await chrome.tabs.sendMessage(tabId, { type: "CITY_PULL_STATE" }).catch(() => {});
  }
}

async function pingCityTabsForState(): Promise<number> {
  const tabs = await findCityTabs();
  let pinged = 0;
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    await ensureCityBridgeInjected(tab.id);
    pinged += 1;
  }
  return pinged;
}

export default defineBackground(() => {
  const runner = new SequentialRunner({
    readBlobBytes: async (cid) => readBlobFromCityTab(cid),
    onReceipt: async (req: UpsertReceiptRequest) => {
      const raw = await chrome.storage.local.get(STORAGE_RECEIPTS_KEY);
      const prevList = Array.isArray(raw[STORAGE_RECEIPTS_KEY]) ? raw[STORAGE_RECEIPTS_KEY] : [];
      const fallbackKey = req.noteKey ?? `note-${req.draftId}`;
      const cityResult = await upsertReceiptOnCityTab(req, fallbackKey);
      const noteKey = cityResult?.noteKey ?? fallbackKey;
      const nextList = [...prevList, { ...req, noteKey }];
      await chrome.storage.local.set({ [STORAGE_RECEIPTS_KEY]: nextList });

      if (cityResult) return cityResult;
      const matchingCount = nextList.filter(
        (item) => isRecord(item) && item.noteKey === noteKey,
      ).length;
      return { noteKey, receiptCount: matchingCount };
    },
  });

  chrome.runtime.onInstalled.addListener(() => {
    chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
    const isZh = chrome.i18n?.getUILanguage?.().toLowerCase().startsWith("zh") ?? true;
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: "zupost-clip-selection",
        title: isZh ? "保存到 ZuPost 草稿" : "Save to ZuPost Draft",
        contexts: ["selection"],
      });
    });
  });

  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    if (info.menuItemId !== "zupost-clip-selection" || !info.selectionText) return;
    const raw = await chrome.storage.local.get(STORAGE_CLIPS_KEY);
    const prev: ClippedSnippet[] = Array.isArray(raw[STORAGE_CLIPS_KEY]) ? raw[STORAGE_CLIPS_KEY] : [];
    const entry: ClippedSnippet = {
      id: `clip-${Date.now()}`,
      text: info.selectionText.trim().slice(0, 1400),
      sourceUrl: tab?.url ?? "",
      sourceTitle: tab?.title ?? "Web Clip",
      capturedAt: Date.now(),
    };
    await chrome.storage.local.set({ [STORAGE_CLIPS_KEY]: [entry, ...prev].slice(0, 40) });
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url) {
      void runner.handleTabUpdated(tabId, changeInfo.url);
    }
  });

  async function handleRequest(req: ExtensionRequest): Promise<ExtensionResponse> {
    switch (req.type) {
      case "PING":
        return {
          ok: true,
          version: chrome.runtime.getManifest().version,
          extensionId: chrome.runtime.id,
        };
      case "PROBE_SESSIONS":
        return { ok: true, sessions: await runner.probeSessions(req.channels) };
      case "START_DELIVERY": {
        const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true });
        const winId = activeTabs[0]?.windowId;
        if (winId !== undefined) {
          chrome.sidePanel?.open?.({ windowId: winId }).catch(() => {});
        }
        const run = await runner.start(req.job);
        return { ok: true, run };
      }
      case "RETRY_CHANNEL":
        return { ok: true, run: await runner.retryChannel(req.channel) };
      case "FOCUS_CHANNEL_TAB":
        await runner.focusChannelTab(req.channel);
        return { ok: true, run: runner.getState() };
      case "GET_DELIVERY_STATE":
        return { ok: true, run: runner.getState() };
      case "OPEN_STUDIO": {
        const params = new URLSearchParams();
        if (req.eventId) params.set("event", req.eventId);
        if (req.draftId) params.set("draft", req.draftId);
        const query = params.toString();
        const url = chrome.runtime.getURL(`studio.html${query ? `?${query}` : ""}`);
        await chrome.tabs.create({ url });
        return { ok: true, run: runner.getState() };
      }
      case "GET_CLIPS": {
        const raw = await chrome.storage.local.get(STORAGE_CLIPS_KEY);
        const clips: ClippedSnippet[] = Array.isArray(raw[STORAGE_CLIPS_KEY]) ? raw[STORAGE_CLIPS_KEY] : [];
        return { ok: true, clips };
      }
      case "CLEAR_CLIP": {
        const raw = await chrome.storage.local.get(STORAGE_CLIPS_KEY);
        const prev: ClippedSnippet[] = Array.isArray(raw[STORAGE_CLIPS_KEY]) ? raw[STORAGE_CLIPS_KEY] : [];
        const next = prev.filter((c) => c.id !== req.id);
        await chrome.storage.local.set({ [STORAGE_CLIPS_KEY]: next });
        return { ok: true, clips: next };
      }
      case "BRIDGE_SYNC_CITY": {
        const payload: CachedCityPayload = {
          session: req.session,
          materials: req.materials,
          syncedAt: Date.now(),
        };
        await chrome.storage.local.set({ [STORAGE_CITY_KEY]: payload });
        chrome.runtime
          .sendMessage({
            type: "CITY_STATE_UPDATED",
            session: req.session,
            materials: req.materials,
          })
          .catch(() => {});
        return { ok: true, session: req.session, materials: req.materials, connected: true };
      }
      case "GET_CACHED_CITY": {
        const raw = await chrome.storage.local.get(STORAGE_CITY_KEY);
        const cached = raw[STORAGE_CITY_KEY] as CachedCityPayload | undefined;
        return {
          ok: true,
          session: cached?.session ?? null,
          materials: cached?.materials ?? [],
          connected: Boolean(cached?.session),
        };
      }
      case "OPEN_CITY_LOGIN": {
        const targetUrl = req.cityUrl ?? DEFAULT_CITY_LOGIN_URL;
        const tabs = await findCityTabs();
        const postTab = tabs.find((t) => t.id !== undefined && typeof t.url === "string" && t.url.includes("/post"));
        if (postTab && postTab.id !== undefined) {
          await chrome.tabs.update(postTab.id, { active: true });
          if (postTab.windowId !== undefined) {
            await chrome.windows.update(postTab.windowId, { focused: true }).catch(() => {});
          }
          await ensureCityBridgeInjected(postTab.id);
          return { ok: true, openedTabId: postTab.id };
        }
        const created = await chrome.tabs.create({ url: targetUrl, active: true });
        return { ok: true, openedTabId: created.id ?? -1 };
      }
      case "REFRESH_CITY_BRIDGE": {
        await pingCityTabsForState();
        await new Promise((r) => setTimeout(r, 350));
        const raw = await chrome.storage.local.get(STORAGE_CITY_KEY);
        const cached = raw[STORAGE_CITY_KEY] as CachedCityPayload | undefined;
        return {
          ok: true,
          session: cached?.session ?? null,
          materials: cached?.materials ?? [],
          connected: Boolean(cached?.session),
        };
      }
    }
  }

  chrome.runtime.onMessage.addListener((message: ExtensionRequest, _sender, sendResponse) => {
    void handleRequest(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : "Request failed." }));
    return true;
  });

  chrome.runtime.onMessageExternal.addListener((message: ExtensionRequest, _sender, sendResponse) => {
    void handleRequest(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : "Request failed." }));
    return true;
  });
});
