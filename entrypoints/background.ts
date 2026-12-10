import { defineBackground } from "wxt/utils/define-background";
import type {
  CityDraftSummary,
  CityEntityOption,
  CityEventOption,
  CityIdentitySession,
  CityMaterialItem,
  CityPostedNote,
  UpsertReceiptRequest,
} from "../src/contracts/composer.ts";
import type {
  ClippedSnippet,
  ExtensionRequest,
  ExtensionResponse,
} from "../src/contracts/messages.ts";
import {
  mergeLocalReceiptsIntoPosted,
  type StoredLocalReceipt,
} from "../src/core/receipt-ledger.ts";
import { SequentialRunner } from "../src/core/runner.ts";

const STORAGE_CLIPS_KEY = "zupost_clips_v1";
const STORAGE_CITY_KEY = "zupost_city_cache_v1";
const STORAGE_RECEIPTS_KEY = "zupost_receipts_v1";
const CITY_TAB_PATTERNS = ["https://zuchiangmai.com/*", "https://*.zuzalu.ink/*", "http://127.0.0.1/*"];
const DEFAULT_CITY_LOGIN_URL = "https://zuchiangmai.com/post";

interface CachedCityPayload {
  readonly session: CityIdentitySession;
  readonly entities: readonly CityEntityOption[];
  readonly events: readonly CityEventOption[];
  readonly drafts: readonly CityDraftSummary[];
  readonly posted: readonly CityPostedNote[];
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

async function readBlobFromCityTab(
  cid: string,
  opts?: { readonly mime?: string; readonly maxDim?: number },
): Promise<{ readonly bytesBase64: string; readonly mime: string } | undefined> {
  const tabs = await findCityTabs();
  const ordered = [...tabs].sort((a, b) => {
    const aPost = typeof a.url === "string" && a.url.includes("/post") ? 0 : 1;
    const bPost = typeof b.url === "string" && b.url.includes("/post") ? 0 : 1;
    return aPost - bPost;
  });
  for (const tab of ordered) {
    if (tab.id === undefined) continue;
    try {
      const resp: unknown = await chrome.tabs.sendMessage(tab.id, {
        type: "CITY_RPC_READ_BLOB",
        cid,
        ...(opts?.mime ? { mime: opts.mime } : {}),
        ...(opts?.maxDim ? { maxDim: opts.maxDim } : {}),
      });
      if (
        isRecord(resp) &&
        resp.ok &&
        isRecord(resp.data) &&
        typeof resp.data.bytesBase64 === "string" &&
        resp.data.bytesBase64.length > 0
      ) {
        return {
          bytesBase64: resp.data.bytesBase64,
          mime: typeof resp.data.mime === "string" ? resp.data.mime : opts?.mime ?? "image/jpeg",
        };
      }
    } catch {
      continue;
    }
  }
  return undefined;
}

async function upsertReceiptOnCityTab(
  req: UpsertReceiptRequest,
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

async function readLocalReceipts(): Promise<readonly StoredLocalReceipt[]> {
  const raw = await chrome.storage.local.get(STORAGE_RECEIPTS_KEY);
  const list = Array.isArray(raw[STORAGE_RECEIPTS_KEY]) ? raw[STORAGE_RECEIPTS_KEY] : [];
  return list.filter(
    (item): item is StoredLocalReceipt =>
      isRecord(item) &&
      typeof item.noteKey === "string" &&
      typeof item.channel === "string" &&
      typeof item.publishedUrl === "string",
  );
}

export default defineBackground(() => {
  const runner = new SequentialRunner({
    readBlobBytes: async (cid) => {
      const res = await readBlobFromCityTab(cid);
      return res ? base64ToBytes(res.bytesBase64) : undefined;
    },
    onReceipt: async (req: UpsertReceiptRequest) => {
      const prevList = await readLocalReceipts();
      const fallbackKey = req.noteKey ?? `note-${req.draftId}`;
      const cityResult = await upsertReceiptOnCityTab(req);
      const noteKey = cityResult?.noteKey ?? fallbackKey;
      const storedEntry: StoredLocalReceipt = { ...req, noteKey };
      const nextList = [...prevList, storedEntry];
      await chrome.storage.local.set({ [STORAGE_RECEIPTS_KEY]: nextList });

      const cityRaw = await chrome.storage.local.get(STORAGE_CITY_KEY);
      const cached = cityRaw[STORAGE_CITY_KEY] as CachedCityPayload | undefined;
      if (cached) {
        const mergedPosted = mergeLocalReceiptsIntoPosted(cached.posted, nextList);
        chrome.runtime
          .sendMessage({
            type: "CITY_STATE_UPDATED",
            ...cached,
            posted: mergedPosted,
          })
          .catch(() => {});
      }

      if (cityResult) return cityResult;
      const matchingCount = nextList.filter((item) => item.noteKey === noteKey).length;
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
      case "CONFIRM_CHANNEL_PUBLISHED":
        return {
          ok: true,
          run: await runner.confirmChannelPublished(req.channel, req.publishedUrl),
        };
      case "GET_DELIVERY_STATE":
        return { ok: true, run: runner.getState() };
      case "OPEN_STUDIO": {
        const baseUrl = chrome.runtime.getURL("studio.html");
        const params = new URLSearchParams();
        if (req.eventId) params.set("event", req.eventId);
        if (req.draftId) params.set("draft", req.draftId);
        if (req.clipText) params.set("clip", req.clipText.slice(0, 600));
        const query = params.toString();
        const fullUrl = `${baseUrl}${query ? `?${query}` : ""}`;

        if (!query) {
          const existingTabs = await chrome.tabs.query({ url: `${baseUrl}*` });
          const hit = existingTabs.find((t) => t.id !== undefined);
          if (hit && hit.id !== undefined) {
            await chrome.tabs.update(hit.id, { active: true });
            if (hit.windowId !== undefined) {
              await chrome.windows.update(hit.windowId, { focused: true }).catch(() => {});
            }
            return { ok: true, run: runner.getState() };
          }
        }
        await chrome.tabs.create({ url: fullUrl });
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
        const localReceipts = await readLocalReceipts();
        const mergedPosted = mergeLocalReceiptsIntoPosted(req.posted ?? [], localReceipts);
        const payload: CachedCityPayload = {
          session: req.session,
          entities: req.entities ?? [],
          events: req.events ?? [],
          drafts: req.drafts ?? [],
          posted: mergedPosted,
          materials: req.materials,
          syncedAt: Date.now(),
        };
        await chrome.storage.local.set({ [STORAGE_CITY_KEY]: payload });
        chrome.runtime
          .sendMessage({
            type: "CITY_STATE_UPDATED",
            ...payload,
          })
          .catch(() => {});
        return {
          ok: true,
          session: payload.session,
          entities: payload.entities,
          events: payload.events,
          drafts: payload.drafts,
          posted: payload.posted,
          materials: payload.materials,
          connected: true,
        };
      }
      case "GET_CACHED_CITY": {
        const [raw, localReceipts] = await Promise.all([
          chrome.storage.local.get(STORAGE_CITY_KEY),
          readLocalReceipts(),
        ]);
        const cached = raw[STORAGE_CITY_KEY] as CachedCityPayload | undefined;
        const mergedPosted = mergeLocalReceiptsIntoPosted(cached?.posted ?? [], localReceipts);
        return {
          ok: true,
          session: cached?.session ?? null,
          entities: cached?.entities ?? [],
          events: cached?.events ?? [],
          drafts: cached?.drafts ?? [],
          posted: mergedPosted,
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
        const [raw, localReceipts] = await Promise.all([
          chrome.storage.local.get(STORAGE_CITY_KEY),
          readLocalReceipts(),
        ]);
        const cached = raw[STORAGE_CITY_KEY] as CachedCityPayload | undefined;
        const mergedPosted = mergeLocalReceiptsIntoPosted(cached?.posted ?? [], localReceipts);
        return {
          ok: true,
          session: cached?.session ?? null,
          entities: cached?.entities ?? [],
          events: cached?.events ?? [],
          drafts: cached?.drafts ?? [],
          posted: mergedPosted,
          materials: cached?.materials ?? [],
          connected: Boolean(cached?.session),
        };
      }
      case "READ_CITY_THUMB": {
        const blob = await readBlobFromCityTab(req.cid, {
          ...(req.mime ? { mime: req.mime } : {}),
          maxDim: req.maxDim ?? 320,
        });
        if (!blob) return { ok: false, error: "Thumbnail unavailable." };
        return { ok: true, dataUrl: `data:${blob.mime};base64,${blob.bytesBase64}` };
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
