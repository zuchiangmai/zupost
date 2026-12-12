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
  isRecord,
  mergeCityDraftLists,
  parseCityStatePayload,
  parseDraft,
  parseSession,
  parseStudioHandoff,
  runOpenStudioHandoff,
} from "../src/core/city-bridge-parser.ts";
import { canAccessDelivery, sameCityScope } from "../src/core/city-scope.ts";
import { EMPTY_CITY_SESSION } from "../src/core/pol-bridge.ts";
import {
  createReceiptLedger,
  mergeLocalReceiptsIntoPosted,
  visibleReceipts,
  type StoredLocalReceipt,
} from "../src/core/receipt-ledger.ts";
import { SequentialRunner } from "../src/core/runner.ts";

const STORAGE_CLIPS_KEY = "zupost_clips_v1";
const STORAGE_CITY_KEY = "zupost_city_cache_v1";
const STORAGE_RECEIPTS_KEY = "zupost_receipts_v1";
const LOCAL_MEDIA_CACHE_NAME = "zupost-media-v1";
const STORAGE_HANDOFF_KEY = "zupost_studio_handoff_v1";
const BASE_CITY_TAB_PATTERNS = ["https://zuchiangmai.com/*", "https://*.zuzalu.ink/*"];

function getCityTabPatterns(): string[] {
  const hosts = chrome.runtime.getManifest().host_permissions ?? [];
  return hosts.includes("http://127.0.0.1/*")
    ? [...BASE_CITY_TAB_PATTERNS, "http://127.0.0.1/*"]
    : [...BASE_CITY_TAB_PATTERNS];
}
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

function readCachedCityPayload(rawEntry: unknown): CachedCityPayload | undefined {
  const parsed = parseCityStatePayload(rawEntry);
  if (!parsed) return undefined;
  const syncedAt =
    isRecord(rawEntry) && typeof rawEntry.syncedAt === "number" ? rawEntry.syncedAt : undefined;
  return {
    ...parsed,
    ...(syncedAt !== undefined ? { syncedAt } : {}),
  };
}

function isAuthenticatedSession(session: CityIdentitySession | null | undefined): boolean {
  return Boolean(session && session.viewerDid.trim().length > 0);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function cityOriginFromHost(cityHost: string | undefined): string {
  const clean = (cityHost ?? "").trim().replace(/\/+$/, "");
  if (!clean) return "https://zuchiangmai.com";
  if (clean.startsWith("https://") || clean.startsWith("http://")) return clean;
  if (clean.startsWith("127.0.0.1") || clean.startsWith("localhost")) return `http://${clean}`;
  return `https://${clean}`;
}

function normalizeMaterialUrls(
  materials: readonly CityMaterialItem[],
  cityHost: string | undefined,
): readonly CityMaterialItem[] {
  const origin = cityOriginFromHost(cityHost);
  return materials.map((item) => {
    let nextAsset = item.asset;
    if (nextAsset && nextAsset.source.kind === "url" && nextAsset.source.url.startsWith("/")) {
      nextAsset = {
        ...nextAsset,
        source: { kind: "url", url: `${origin}${nextAsset.source.url}` },
      };
    }
    let nextDocAsset = item.docAsset;
    if (nextDocAsset && nextDocAsset.source.kind === "url" && nextDocAsset.source.url.startsWith("/")) {
      nextDocAsset = {
        ...nextDocAsset,
        source: { kind: "url", url: `${origin}${nextDocAsset.source.url}` },
      };
    }
    const inferredThumbCid =
      item.thumbCid ??
      (nextAsset && (nextAsset.mime.startsWith("image/") || item.kind === "image") ? nextAsset.cid : undefined);
    const inferredThumbMime =
      item.thumbMime ??
      (nextAsset && (nextAsset.mime.startsWith("image/") || item.kind === "image") ? nextAsset.mime : undefined);
    return {
      ...item,
      ...(nextAsset ? { asset: nextAsset } : {}),
      ...(nextDocAsset ? { docAsset: nextDocAsset } : {}),
      ...(inferredThumbCid ? { thumbCid: inferredThumbCid } : {}),
      ...(inferredThumbMime ? { thumbMime: inferredThumbMime } : {}),
    };
  });
}

async function downscaleImageBytes(
  bytes: Uint8Array,
  mime: string,
  maxDim: number,
): Promise<{ readonly bytes: Uint8Array; readonly mime: string }> {
  if (
    maxDim <= 0 ||
    !mime.startsWith("image/") ||
    typeof createImageBitmap !== "function" ||
    typeof OffscreenCanvas === "undefined"
  ) {
    return { bytes, mime };
  }
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const blob = new Blob([safeCopy], { type: mime });
  const bitmap = await createImageBitmap(blob).catch(() => null);
  if (!bitmap) return { bytes, mime };
  try {
    const longest = Math.max(1, bitmap.width, bitmap.height);
    if (longest <= maxDim && bytes.byteLength <= 180_000) {
      return { bytes, mime };
    }
    const scale = Math.min(1, maxDim / longest);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return { bytes, mime };
    ctx.drawImage(bitmap, 0, 0, width, height);
    const outBlob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.8 });
    const outBuf = await outBlob.arrayBuffer();
    return { bytes: new Uint8Array(outBuf), mime: "image/jpeg" };
  } catch {
    return { bytes, mime };
  } finally {
    bitmap.close();
  }
}
async function findCityTabs(): Promise<readonly chrome.tabs.Tab[]> {
  return chrome.tabs.query({ url: getCityTabPatterns() });
}

async function sendBlobRequestToTab(
  tabId: number,
  cid: string,
  opts?: { readonly mime?: string; readonly maxDim?: number },
): Promise<{ readonly bytesBase64: string; readonly mime: string } | undefined> {
  const message = {
    type: "CITY_RPC_READ_BLOB",
    cid,
    ...(opts?.mime ? { mime: opts.mime } : {}),
    ...(opts?.maxDim ? { maxDim: opts.maxDim } : {}),
  };
  let resp: unknown;
  try {
    resp = await chrome.tabs.sendMessage(tabId, message);
  } catch {
    await ensureCityBridgeInjected(tabId);
    resp = await chrome.tabs.sendMessage(tabId, message).catch(() => undefined);
  }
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
  return undefined;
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
    const hit = await sendBlobRequestToTab(tab.id, cid, opts);
    if (hit) return hit;
  }
  return undefined;
}

async function readCachedLocalMediaBytes(cid: string): Promise<Uint8Array | undefined> {
  if (typeof caches === "undefined") return undefined;
  try {
    const store = await caches.open(LOCAL_MEDIA_CACHE_NAME);
    const hit = await store.match(`https://zupost.local/media/${encodeURIComponent(cid)}`);
    if (!hit) return undefined;
    const buf = await hit.arrayBuffer();
    return buf.byteLength > 0 ? new Uint8Array(buf) : undefined;
  } catch {
    return undefined;
  }
}

async function writeCachedLocalMediaBytes(cid: string, bytes: Uint8Array, mime: string): Promise<boolean> {
  if (!cid || bytes.byteLength === 0 || typeof caches === "undefined") return false;
  try {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const store = await caches.open(LOCAL_MEDIA_CACHE_NAME);
    await store.put(
      `https://zupost.local/media/${encodeURIComponent(cid)}`,
      new Response(new Blob([copy], { type: mime }), { headers: { "content-type": mime } }),
    );
    return true;
  } catch {
    return false;
  }
}

async function fetchBlobFromCityHttp(
  cid: string,
  mime?: string,
): Promise<{ readonly bytes: Uint8Array; readonly mime: string } | undefined> {
  const raw = await chrome.storage.local.get(STORAGE_CITY_KEY);
  const cached = raw[STORAGE_CITY_KEY] as CachedCityPayload | undefined;
  const origin = cityOriginFromHost(cached?.session.cityHost);
  try {
    const raslRes = await fetch(`${origin}/.well-known/rasl/${encodeURIComponent(cid)}`);
    if (raslRes.ok) {
      const buf = await raslRes.arrayBuffer();
      if (buf.byteLength > 0) {
        const bytes = new Uint8Array(buf);
        const agePrefix = "age-encryption.org/v1";
        const isAge =
          bytes.byteLength >= agePrefix.length &&
          Array.from(agePrefix).every((ch, idx) => bytes[idx] === ch.charCodeAt(0));
        if (!isAge) {
          return { bytes, mime: mime ?? "application/octet-stream" };
        }
      }
    }
  } catch {}
  const lowMime = (mime ?? "").toLowerCase();
  const isPdf = lowMime.includes("pdf");
  const isPptx = lowMime.includes("presentation") || lowMime.includes("powerpoint") || lowMime.endsWith("pptx");
  const exts = isPdf ? ["pdf"] : isPptx ? ["pptx", "pdf"] : lowMime.includes("png") ? ["png", "jpg"] : ["jpg", "png"];
  for (const ext of exts) {
    try {
      const url = `${origin}/.well-known/pol-social/media/${encodeURIComponent(cid)}.${ext}`;
      const res = await fetch(url);
      if (!res.ok) continue;
      const contentType = res.headers.get("content-type") ?? mime ?? "image/jpeg";
      const okType =
        contentType.startsWith("image/") ||
        contentType.startsWith("video/") ||
        contentType.includes("pdf") ||
        contentType.includes("presentation") ||
        contentType.includes("powerpoint") ||
        ((isPdf || isPptx) && contentType.startsWith("application/octet-stream"));
      if (!okType) continue;
      const buf = await res.arrayBuffer();
      if (buf.byteLength > 0) {
        return { bytes: new Uint8Array(buf), mime: contentType };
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
    ...(req.draftId.length <= 128 ? { draftId: req.draftId } : {}),
    cityHost: req.cityHost,
    cityDid: req.cityDid,
    viewerDid: req.viewerDid,
    ...(req.title ? { title: req.title.slice(0, 300) } : {}),
    ...(req.excerpt ? { text: req.excerpt.slice(0, 20000) } : {}),
    ...(req.noteKey ? { noteKey: req.noteKey } : {}),
    platform: req.channel,
    url: req.publishedUrl,
    ...(req.activeHandle ? { handle: req.activeHandle } : {}),
    ...(req.owner ? { owner: req.owner } : {}),
    ...(req.eventId && req.eventId.length <= 600 ? { event: req.eventId } : {}),
    from: [...new Set([...(req.sourceRefs ?? []), ...(req.draftId.length > 128 ? [req.draftId] : [])])]
      .filter((ref) => ref.length <= 600).slice(0, 40),
    archiveDraft: Boolean(req.archiveDraftWhenComplete),
  };
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    try {
      if (!tab.url || new URL(tab.url).host !== req.cityHost) continue;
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
  let handoffSeq = 0;

  const ledger = createReceiptLedger({
    read: readLocalReceipts,
    write: (entries) => chrome.storage.local.set({ [STORAGE_RECEIPTS_KEY]: entries }),
    deliver: upsertReceiptOnCityTab,
  });

  const runner = new SequentialRunner({
    readBlobBytes: async (cid) => {
      const localBytes = await readCachedLocalMediaBytes(cid);
      if (localBytes) return localBytes;
      const res = await readBlobFromCityTab(cid);
      if (res) {
        const bytes = base64ToBytes(res.bytesBase64);
        void writeCachedLocalMediaBytes(cid, bytes, res.mime);
        return bytes;
      }
      const httpFallback = await fetchBlobFromCityHttp(cid);
      if (httpFallback) {
        void writeCachedLocalMediaBytes(cid, httpFallback.bytes, httpFallback.mime);
        return httpFallback.bytes;
      }
      return undefined;
    },
    onReceipt: async (req: UpsertReceiptRequest) => {
      const result = await ledger.record(req);
      const entries = await readLocalReceipts();
      const cityRaw = await chrome.storage.local.get(STORAGE_CITY_KEY);
      const cached = readCachedCityPayload(cityRaw[STORAGE_CITY_KEY]);
      if (cached && sameCityScope(req, cached.session)) {
        const posted = mergeLocalReceiptsIntoPosted(cached.posted, visibleReceipts(entries, cached.session));
        chrome.runtime.sendMessage({ type: "CITY_STATE_UPDATED", ...cached, posted }).catch(() => {});
      }
      return result;
    },
  });

  chrome.runtime.onInstalled.addListener(() => {
    chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
    const isZh = chrome.i18n?.getUILanguage?.().toLowerCase().startsWith("zh") ?? false;
    const menuTitle =
      chrome.i18n?.getMessage?.("contextSaveClip") ||
      (isZh ? "保存到 ZuPost 草稿" : "Save to ZuPost Draft");
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: "zupost-clip-selection",
        title: menuTitle,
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

  const WATCHED_AUTH_COOKIES = new Set([
    "auth_token",
    "twid",
    "substack.sid",
    "li_at",
    "sid",
    "sessionid",
    "reddit_session",
  ]);
  let cookieDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  chrome.cookies?.onChanged?.addListener((changeInfo) => {
    if (!WATCHED_AUTH_COOKIES.has(changeInfo.cookie.name)) return;
    if (cookieDebounceTimer) clearTimeout(cookieDebounceTimer);
    cookieDebounceTimer = setTimeout(() => {
      cookieDebounceTimer = null;
      chrome.runtime.sendMessage({ type: "CHANNEL_SESSIONS_CHANGED" }).catch(() => {});
    }, 450);
  });

  async function handleRequest(req: ExtensionRequest): Promise<ExtensionResponse> {
    if (req.type === "START_DELIVERY" || req.type === "RETRY_CHANNEL" || req.type === "CONFIRM_CHANNEL_PUBLISHED" ||
        req.type === "SKIP_CHANNEL" || req.type === "GET_DELIVERY_STATE" || req.type === "FOCUS_CHANNEL_TAB") {
      const job = req.type === "START_DELIVERY" ? req.job : runner.getState()?.job;
      if (job) {
        const raw = await chrome.storage.local.get(STORAGE_CITY_KEY);
        const stored: unknown = raw[STORAGE_CITY_KEY];
        const session = isRecord(stored) ? parseSession(stored.session) : null;
        if (!canAccessDelivery(job, session ?? undefined)) {
          return req.type === "GET_DELIVERY_STATE"
            ? { ok: true, run: null }
            : { ok: false, error: "Reconnect the original city and account to continue." };
        }
      }
    }
    switch (req.type) {
      case "PING":
        return {
          ok: true,
          version: chrome.runtime.getManifest().version,
          extensionId: chrome.runtime.id,
        };
      case "PROBE_SESSIONS":
        return { ok: true, sessions: await runner.probeSessions(req.channels) };
      case "DISCOVER_PLATFORM_ACCOUNTS": {
        const discovered = await runner.discoverPlatformAccounts(
          req.familyId,
          Boolean(req.openTabIfMissing),
        );
        return { ok: true, ...discovered };
      }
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
        return {
          ok: true,
          run: await runner.retryChannel(
            req.channel,
            req.ignoreExpectedHandle ? { ignoreExpectedHandle: true } : undefined,
          ),
        };
      case "SKIP_CHANNEL":
        return { ok: true, run: await runner.skipChannel(req.channel) };
      case "FOCUS_CHANNEL_TAB":
        await runner.focusChannelTab(req.channel);
        return { ok: true, run: runner.getState() };
      case "CONFIRM_CHANNEL_PUBLISHED":
        return {
          ok: true,
          run: await runner.confirmChannelPublished(req.channel, req.publishedUrl),
        };
      case "OPEN_CHANNEL_URL": {
        const created = await chrome.tabs.create({ url: req.url, active: true });
        return { ok: true, openedTabId: created.id ?? -1 };
      }
      case "GET_DELIVERY_STATE":
        return { ok: true, run: runner.getState() };
      case "OPEN_STUDIO": {
        await runOpenStudioHandoff(req, {
          defaultSession: EMPTY_CITY_SESSION,
          studioBaseUrl: chrome.runtime.getURL("studio.html"),
          nextHandoffId: () => `handoff-${Date.now()}-${++handoffSeq}`,
          nowMs: () => Date.now(),
          readCityCache: async () => {
            const rawCity = await chrome.storage.local.get(STORAGE_CITY_KEY);
            return readCachedCityPayload(rawCity[STORAGE_CITY_KEY]);
          },
          writeCityCache: async (nextCity) => {
            await chrome.storage.local.set({ [STORAGE_CITY_KEY]: nextCity });
          },
          writeHandoff: async (handoff) => {
            await chrome.storage.local.set({ [STORAGE_HANDOFF_KEY]: handoff });
          },
          broadcastCityState: (nextCity) => {
            chrome.runtime
              .sendMessage({
                type: "CITY_STATE_UPDATED",
                ...nextCity,
              })
              .catch(() => {});
          },
          broadcastHandoff: (handoff) => {
            chrome.runtime
              .sendMessage({
                type: "STUDIO_HANDOFF_UPDATED",
                handoff,
              })
              .catch(() => {});
          },
          queryStudioTabs: async (pattern) => chrome.tabs.query({ url: pattern }),
          updateTab: async (tabId, props) => {
            await chrome.tabs.update(tabId, props);
          },
          focusWindow: async (windowId) => {
            await chrome.windows.update(windowId, { focused: true }).catch(() => {});
          },
          createTab: async (url) => {
            await chrome.tabs.create({ url, active: true });
          },
        });
        return { ok: true, run: runner.getState() };
      }
      case "CONSUME_STUDIO_HANDOFF": {
        const raw = await chrome.storage.local.get(STORAGE_HANDOFF_KEY);
        const current = parseStudioHandoff(raw[STORAGE_HANDOFF_KEY]);
        if (!current) {
          return { ok: true, handoff: null };
        }
        if (!req.handoffId || current.handoffId === req.handoffId) {
          await chrome.storage.local.remove(STORAGE_HANDOFF_KEY);
          return { ok: true, handoff: null };
        }
        return { ok: true, handoff: current };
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
        const localReceipts = await ledger.retry(req.session);
        const rawPrev = await chrome.storage.local.get([STORAGE_CITY_KEY, STORAGE_HANDOFF_KEY]);
        const prevCity = readCachedCityPayload(rawPrev[STORAGE_CITY_KEY]);
        const handoff = parseStudioHandoff(rawPrev[STORAGE_HANDOFF_KEY]);
        const normalizedDrafts = (req.drafts ?? []).map((d) => parseDraft(d) ?? d);
        const mergedDrafts = mergeCityDraftLists(
          sameCityScope(req.session, prevCity?.session) ? prevCity?.drafts ?? [] : [],
          normalizedDrafts,
        );
        const mergedPosted = mergeLocalReceiptsIntoPosted(req.posted ?? [], localReceipts);
        const normalizedMaterials = normalizeMaterialUrls(req.materials, req.session.cityHost);
        const payload: CachedCityPayload = {
          session: req.session,
          entities: req.entities ?? [],
          events: req.events ?? [],
          drafts: mergedDrafts,
          posted: mergedPosted,
          materials: normalizedMaterials,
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
          connected: isAuthenticatedSession(payload.session),
          handoff,
        };
      }
      case "GET_CACHED_CITY": {
        const [raw, localReceipts] = await Promise.all([
          chrome.storage.local.get([STORAGE_CITY_KEY, STORAGE_HANDOFF_KEY]),
          readLocalReceipts(),
        ]);
        const cached = readCachedCityPayload(raw[STORAGE_CITY_KEY]);
        const handoff = parseStudioHandoff(raw[STORAGE_HANDOFF_KEY]);
        const mergedPosted = mergeLocalReceiptsIntoPosted(cached?.posted ?? [], visibleReceipts(localReceipts, cached?.session));
        const normalizedMaterials = normalizeMaterialUrls(cached?.materials ?? [], cached?.session.cityHost);
        return {
          ok: true,
          session: cached?.session ?? null,
          entities: cached?.entities ?? [],
          events: cached?.events ?? [],
          drafts: cached?.drafts ?? [],
          posted: mergedPosted,
          materials: normalizedMaterials,
          connected: isAuthenticatedSession(cached?.session),
          handoff,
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
          chrome.storage.local.get([STORAGE_CITY_KEY, STORAGE_HANDOFF_KEY]),
          readLocalReceipts(),
        ]);
        const cached = readCachedCityPayload(raw[STORAGE_CITY_KEY]);
        const handoff = parseStudioHandoff(raw[STORAGE_HANDOFF_KEY]);
        const mergedPosted = mergeLocalReceiptsIntoPosted(cached?.posted ?? [], visibleReceipts(localReceipts, cached?.session));
        const normalizedMaterials = normalizeMaterialUrls(cached?.materials ?? [], cached?.session.cityHost);
        return {
          ok: true,
          session: cached?.session ?? null,
          entities: cached?.entities ?? [],
          events: cached?.events ?? [],
          drafts: cached?.drafts ?? [],
          posted: mergedPosted,
          materials: normalizedMaterials,
          connected: isAuthenticatedSession(cached?.session),
          handoff,
        };
      }
      case "READ_CITY_THUMB": {
        const targetDim = req.maxDim ?? 360;
        const tabBlob = await readBlobFromCityTab(req.cid, {
          ...(req.mime ? { mime: req.mime } : {}),
          maxDim: targetDim,
        });
        if (tabBlob) {
          if (tabBlob.bytesBase64.length > 240_000 && tabBlob.mime.startsWith("image/")) {
            const rawBytes = base64ToBytes(tabBlob.bytesBase64);
            const scaled = await downscaleImageBytes(rawBytes, tabBlob.mime, targetDim);
            return { ok: true, dataUrl: `data:${scaled.mime};base64,${bytesToBase64(scaled.bytes)}` };
          }
          return { ok: true, dataUrl: `data:${tabBlob.mime};base64,${tabBlob.bytesBase64}` };
        }
        const httpBlob = await fetchBlobFromCityHttp(req.cid, req.mime);
        if (httpBlob) {
          const scaled = await downscaleImageBytes(httpBlob.bytes, httpBlob.mime, targetDim);
          return { ok: true, dataUrl: `data:${scaled.mime};base64,${bytesToBase64(scaled.bytes)}` };
        }
        return { ok: false, error: "Thumbnail unavailable." };
      }
      case "READ_CITY_BLOB": {
        const localBytes = await readCachedLocalMediaBytes(req.cid);
        if (localBytes) {
          return {
            ok: true,
            cachedInMediaStore: true,
            mime: req.mime ?? "application/octet-stream",
          };
        }
        const tabBlob = await readBlobFromCityTab(
          req.cid,
          req.mime ? { mime: req.mime } : undefined,
        );
        if (tabBlob) {
          const decoded = base64ToBytes(tabBlob.bytesBase64);
          const stored = await writeCachedLocalMediaBytes(req.cid, decoded, tabBlob.mime);
          if (stored) {
            return {
              ok: true,
              cachedInMediaStore: true,
              mime: tabBlob.mime,
            };
          }
          return {
            ok: true,
            bytesBase64: tabBlob.bytesBase64,
            mime: tabBlob.mime,
          };
        }
        const httpBlob = await fetchBlobFromCityHttp(req.cid, req.mime);
        if (httpBlob) {
          const stored = await writeCachedLocalMediaBytes(req.cid, httpBlob.bytes, httpBlob.mime);
          if (stored) {
            return {
              ok: true,
              cachedInMediaStore: true,
              mime: httpBlob.mime,
            };
          }
          return {
            ok: true,
            bytesBase64: bytesToBase64(httpBlob.bytes),
            mime: httpBlob.mime,
          };
        }
        return { ok: false, error: "Blob unavailable." };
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
