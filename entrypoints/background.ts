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

interface CachedCityPayload {
  readonly session: CityIdentitySession;
  readonly materials: readonly CityMaterialItem[];
}

export default defineBackground(() => {
  const runner = new SequentialRunner(async (req: UpsertReceiptRequest) => {
    const raw = await chrome.storage.local.get(STORAGE_RECEIPTS_KEY);
    const prevList = Array.isArray(raw[STORAGE_RECEIPTS_KEY]) ? raw[STORAGE_RECEIPTS_KEY] : [];
    const noteKey = req.noteKey ?? `note-${req.draftId}`;
    const nextList = [...prevList, { ...req, noteKey }];
    await chrome.storage.local.set({ [STORAGE_RECEIPTS_KEY]: nextList });

    const cityTabs = await chrome.tabs.query({
      url: ["https://zuchiangmai.com/*", "https://*.zuzalu.ink/*", "http://127.0.0.1/*"],
    });
    for (const tab of cityTabs) {
      if (tab.id !== undefined) {
        chrome.tabs.sendMessage(tab.id, { type: "ZUPOST_RECEIPT_UPSERT", payload: { ...req, noteKey } }).catch(() => {});
      }
    }

    const matchingCount = nextList.filter(
      (item) => typeof item === "object" && item !== null && "noteKey" in item && item.noteKey === noteKey,
    ).length;
    return { noteKey, receiptCount: matchingCount };
  });

  chrome.runtime.onInstalled.addListener(() => {
    chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: "zupost-clip-selection",
        title: "Save to ZuPost Draft",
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
        const payload: CachedCityPayload = { session: req.session, materials: req.materials };
        await chrome.storage.local.set({ [STORAGE_CITY_KEY]: payload });
        return { ok: true, session: req.session, materials: req.materials };
      }
      case "GET_CACHED_CITY": {
        const raw = await chrome.storage.local.get(STORAGE_CITY_KEY);
        const cached = raw[STORAGE_CITY_KEY] as CachedCityPayload | undefined;
        return {
          ok: true,
          session: cached?.session ?? null,
          materials: cached?.materials ?? [],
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
