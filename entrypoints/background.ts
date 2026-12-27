import { hasTargetEditions } from "../src/core/target-edition.ts";
import { withDeadline } from "../src/core/scripting-deadline.ts";
import { DRAFT_WAIT_MS, matchesDraftRoute, UNCONFIRMED_DRAFT, verifiedDraftReceipt } from "../src/core/x-draft-rpc.ts";
import { defineBackground } from "wxt/utils/define-background";
import type {
  PublishJob,
  CityDraftSummary,
  CityEntityOption,
  CityEventOption,
  CityIdentitySession,
  CityMaterialItem,
  CityPostedNote,
  CitySchedulableAccount,
  EditorialSuggestRequest,
  ServerScheduleRequest,
  ServerScheduleResult,
  UpsertReceiptRequest,
} from "../src/contracts/composer.ts";
import type {
  ActiveDeliveryRun,
  StudioHandoffState,
  ExtensionRequest,
  ExtensionResponse,
} from "../src/contracts/messages.ts";
import {
  cityCreditContextFromSession,
  isRecord,
  mergeCityDraftLists,
  parseCityStatePayload,
  parseDraft,
  parseOpenChannel,
  parseSession,
  parseStoredSuggestion,
  parseStudioHandoff,
  runOpenStudioHandoff,
  serializeWireCreators,
} from "../src/core/city-bridge-parser.ts";
import {
  loadConnectedAccountsFromStorage,
  STORAGE_CONNECTED_ACCOUNTS_KEY,
} from "../src/core/channel-accounts.ts";
import {
  cityEntryFromSession,
  cityOriginFromEntry,
  cityOriginPattern,
  cityWorkspaceUrl,
  DEFAULT_CITY_HOST,
  isBuiltInCityHost,
  loadActiveCityHost,
  loadCityRegistry,
  normalizeCityHost,
  saveCityRegistry,
  upsertCityEntry,
} from "../src/core/city-registry.ts";
import { buildExtensionStatePayload } from "../src/core/extension-state.ts";
import type { StoredSuggestion } from "../src/core/manuscript-loro.ts";
import { automaticJob, canQueueFill, matchesAccount, readFillRules, serializedFills } from "../src/core/auto-fill.ts";
import { canAccessDelivery, cityScopeKey, sameCityScope } from "../src/core/city-scope.ts";
import { EMPTY_CITY_SESSION } from "../src/core/pol-bridge.ts";
import {
  createReceiptLedger,
  mergeLocalReceiptsIntoPosted,
  visibleReceipts,
  type StoredLocalReceipt,
} from "../src/core/receipt-ledger.ts";
import { oldArticleQueue } from "../src/core/x-draft-history.ts";
import { SequentialRunner } from "../src/core/runner.ts";
import { captureTabInspection } from "../src/core/draft-inspector.ts";

const STORAGE_DELIVERIES_KEY = "zupost_deliveries_v1";
const STORAGE_CITY_KEY = "zupost_city_cache_v1";
const STORAGE_RECEIPTS_KEY = "zupost_receipts_v1";
const LOCAL_MEDIA_CACHE_NAME = "zupost-media-v1";
const STORAGE_HANDOFF_KEY = "zupost_studio_handoff_v1";
const BASE_CITY_TAB_PATTERNS = ["https://zuchiangmai.com/*", "https://*.zuzalu.ink/*", "https://polis.exe.xyz/*"];

function getCityTabPatterns(): string[] {
  const hosts = chrome.runtime.getManifest().host_permissions ?? [];
  return hosts.includes("http://127.0.0.1/*")
    ? [...BASE_CITY_TAB_PATTERNS, "http://127.0.0.1/*"]
    : [...BASE_CITY_TAB_PATTERNS];
}

async function getAllCityTabPatterns(): Promise<string[]> {
  const patterns = new Set(getCityTabPatterns());
  const registry = await loadCityRegistry().catch(() => []);
  for (const entry of registry) {
    if (isBuiltInCityHost(entry.host)) {
      patterns.add(cityOriginPattern(entry));
      continue;
    }
    const origin = cityOriginPattern(entry);
    const allowed = await chrome.permissions?.contains?.({ origins: [origin] }).catch(() => false);
    if (allowed) patterns.add(origin);
  }
  return [...patterns];
}
const DEFAULT_CITY_LOGIN_URL = "https://zuchiangmai.com/post";

interface CachedCityPayload {
  readonly session: CityIdentitySession;
  readonly entities: readonly CityEntityOption[];
  readonly events: readonly CityEventOption[];
  readonly drafts: readonly CityDraftSummary[];
  readonly posted: readonly CityPostedNote[];
  readonly materials: readonly CityMaterialItem[];
  readonly schedulableAccounts?: readonly CitySchedulableAccount[];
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
  const patterns = await getAllCityTabPatterns();
  return chrome.tabs.query({ url: patterns });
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
  const wireCreator = serializeWireCreators(req.creator, req.cityDid ? { cityDid: req.cityDid } : undefined);
  const cleanCreditText = req.creditText?.trim() ? req.creditText.trim().slice(0, 2000) : undefined;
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
    ...(req.workKind ? { workKind: req.workKind } : {}),
    ...(wireCreator ? { creator: wireCreator } : {}),
    ...(cleanCreditText ? { creditText: cleanCreditText } : {}),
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

async function callOrderedCityTabRpc(
  cityHost: string,
  message: Readonly<Record<string, unknown>>,
): Promise<Readonly<Record<string, unknown>> | null> {
  const tabs = await findCityTabs();
  const ordered = [...tabs].sort((a, b) => {
    const aPost = typeof a.url === "string" && a.url.includes("/post") ? 0 : 1;
    const bPost = typeof b.url === "string" && b.url.includes("/post") ? 0 : 1;
    return aPost - bPost;
  });
  for (const tab of ordered) {
    if (tab.id === undefined) continue;
    try {
      if (!tab.url || new URL(tab.url).host !== cityHost) continue;
      let resp: unknown;
      try {
        resp = await chrome.tabs.sendMessage(tab.id, message);
      } catch {
        await ensureCityBridgeInjected(tab.id);
        resp = await chrome.tabs.sendMessage(tab.id, message).catch(() => undefined);
      }
      if (isRecord(resp)) return resp;
    } catch {
      continue;
    }
  }
  return null;
}

function studioSender(sender?: chrome.runtime.MessageSender): boolean {
  return !!sender?.id && sender.id === chrome.runtime.id && sender.frameId === 0 &&
    sender.url?.split(/[?#]/)[0] === chrome.runtime.getURL("sidepanel.html");
}

function extensionUiSender(sender?: chrome.runtime.MessageSender): boolean {
  if (!sender?.id || sender.id !== chrome.runtime.id || sender.frameId !== 0) return false;
  const page = sender.url?.split(/[?#]/)[0];
  return page === chrome.runtime.getURL("sidepanel.html");
}

async function downscaleScreenshotDataUrl(dataUrl: string): Promise<string | undefined> {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return dataUrl;
  const b64 = dataUrl.slice(comma + 1);
  const rawBytes = base64ToBytes(b64);
  const scaled = await downscaleImageBytes(rawBytes, "image/jpeg", 960);
  return `data:${scaled.mime};base64,${bytesToBase64(scaled.bytes)}`;
}

async function broadcastRunsToCityTabs(runs: readonly ActiveDeliveryRun[]): Promise<void> {
  if (!chrome.tabs?.query || !chrome.tabs?.sendMessage) return;
  const tabs = await findCityTabs();
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    void chrome.tabs.sendMessage(tab.id, { type: "CITY_PUSH_DELIVERY_STATUS", runs }).catch(() => {});
  }
}

async function registerCustomCityScript(
  cityHost: string,
  protocol?: "https" | "http",
): Promise<boolean> {
  const normalized = normalizeCityHost(cityHost, protocol);
  if (!normalized) return false;
  const origin = cityOriginPattern(normalized);
  if (!isBuiltInCityHost(normalized.host)) {
    const allowed = await chrome.permissions?.contains?.({ origins: [origin] }).catch(() => false);
    if (!allowed) return false;
  }
  const scriptId = `zupost-city-${normalized.host.replace(/[^a-z0-9]/gi, "-")}`;
  if (typeof chrome.scripting?.registerContentScripts === "function") {
    try {
      await chrome.scripting.unregisterContentScripts?.({ ids: [scriptId] }).catch(() => {});
      await chrome.scripting.registerContentScripts([
        {
          id: scriptId,
          matches: [origin],
          js: ["content-scripts/zuchiangmai.js"],
          runAt: "document_idle",
          persistAcrossSessions: true,
        },
      ]);
    } catch {}
  }
  if (chrome.tabs?.query) {
    const tabs = await chrome.tabs.query({ url: [origin] }).catch(() => []);
    for (const tab of tabs) {
      if (tab.id !== undefined) {
        await ensureCityBridgeInjected(tab.id);
      }
    }
  }
  return true;
}

async function saveXDraftOnCityTab(
  request: Extract<ExtensionRequest, { type: "SAVE_X_DRAFT" }>,
  sender?: chrome.runtime.MessageSender,
  syncReady?: () => Promise<void>,
): Promise<ExtensionResponse> {
  const { req, expires } = request;
  const rejected = (error: string): ExtensionResponse => ({ ok: false, notSent: true, error });
  if (!studioSender(sender)) {
    return rejected("Save drafts from ZuPost Studio.");
  }
  const cached = async () => readCachedCityPayload((await chrome.storage.local.get(STORAGE_CITY_KEY))[STORAGE_CITY_KEY]);
  if (!Number.isFinite(expires) || Date.now() >= expires || !matchesDraftRoute(await cached(), req)) {
    return rejected("Refresh Post and check the selected X account.");
  }
  const { cityHost, cityDid, viewerDid, sourceId, target, expectedHandle } = req;
  const probe = {
    type: "CITY_RPC_X_DRAFT_READY",
    payload: { cityHost, cityDid, viewerDid, sourceId, target, expectedHandle },
  };
  const probeTab = async (id: number, allowReinject: boolean): Promise<number | undefined> => {
    try {
      const reply: unknown = await withDeadline(
        chrome.tabs.sendMessage(id, probe, { frameId: 0 }),
        2_500,
        new Error("Post is not responding."),
      );
      return isRecord(reply) && reply.ok === true ? id : undefined;
    } catch {
      if (!allowReinject || typeof chrome.scripting?.executeScript !== "function") return undefined;
      try {
        await ensureCityBridgeInjected(id);
        await new Promise((resolve) => setTimeout(resolve, 400));
        await syncReady?.();
        const reply: unknown = await withDeadline(
          chrome.tabs.sendMessage(id, probe, { frameId: 0 }),
          2_500,
          new Error("Post is not responding."),
        );
        return isRecord(reply) && reply.ok === true ? id : undefined;
      } catch {
        return undefined;
      }
    }
  };
  const tabs = await findCityTabs();
  const available = await Promise.all(tabs.map(async (tab) => {
    if (tab.id === undefined || !tab.url || tab.discarded) return;
    try {
      const url = new URL(tab.url);
      if (url.host !== cityHost || !(/^\/post(?:\/|$)/).test(url.pathname)) return;
      return await probeTab(tab.id, true);
    } catch {
      return;
    }
  }));
  let tabId = available.find((id) => id !== undefined);
  let openedTempTabId: number | undefined;
  if (tabId === undefined && typeof chrome.tabs.create === "function" && Date.now() + 3_000 < expires) {
    const created = await chrome.tabs.create({ url: `${cityOriginFromHost(cityHost)}/post`, active: false }).catch(() => undefined);
    if (created?.id !== undefined) {
      const waitEnd = Math.min(Date.now() + 10_000, expires - 1_500);
      while (Date.now() < waitEnd) {
        const currentTab = typeof chrome.tabs.get === "function"
          ? await chrome.tabs.get(created.id).catch(() => undefined)
          : undefined;
        if (!currentTab || currentTab.status === "complete") {
          if (typeof chrome.scripting?.executeScript === "function") {
            await ensureCityBridgeInjected(created.id);
          }
          await syncReady?.();
          const ready: unknown = await withDeadline(
            chrome.tabs.sendMessage(created.id, probe, { frameId: 0 }),
            1_500,
            new Error("Post is not responding."),
          ).catch(() => undefined);
          if (isRecord(ready) && ready.ok === true) {
            tabId = created.id;
            openedTempTabId = created.id;
            break;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
      if (tabId === undefined) {
        await chrome.tabs.remove?.(created.id).catch(() => {});
      }
    }
  }
  const cleanupTempTab = async (): Promise<void> => {
    if (openedTempTabId !== undefined) {
      const tempId = openedTempTabId;
      openedTempTabId = undefined;
      await chrome.tabs.remove?.(tempId).catch(() => {});
    }
  };
  if (tabId === undefined) return rejected("Open Post in the selected city and check the connected X account.");
  if (!matchesDraftRoute(await cached(), req) || Date.now() >= expires) {
    await cleanupTempTab();
    return rejected("Refresh Post and check the selected X account.");
  }
  const reply: unknown = await withDeadline(
    chrome.tabs.sendMessage(tabId, { type: "CITY_RPC_SAVE_X_DRAFT", payload: req, expires }, { frameId: 0 }),
    DRAFT_WAIT_MS + 2_000,
    new Error(UNCONFIRMED_DRAFT),
  ).catch(() => undefined);
  if (!isRecord(reply)) return { ok: false, error: UNCONFIRMED_DRAFT };
  if (reply.ok !== true) {
    if (reply.notSent === true) {
      await cleanupTempTab();
      return rejected("The selected city or account changed. Refresh Post.");
    }
    return { ok: false, error: typeof reply.error === "string" && reply.error ? reply.error : UNCONFIRMED_DRAFT };
  }
  await cleanupTempTab();
  if (reply.error || !sameCityScope((await cached())?.session, req)) {
    return { ok: false, error: UNCONFIRMED_DRAFT };
  }
  return { ok: true, draft: verifiedDraftReceipt(req, reply.data) };
}

async function scheduleOnCityTab(req: ServerScheduleRequest): Promise<
  | { readonly ok: true; readonly scheduled: ServerScheduleResult }
  | { readonly ok: false; readonly error: string }
> {
  const wireCreator = serializeWireCreators(req.creator, req.cityDid ? { cityDid: req.cityDid } : undefined);
  const cleanCreditText = req.creditText?.trim() ? req.creditText.trim().slice(0, 2000) : undefined;
  const { creator: _rawCreator, creditText: _rawCreditText, ...baseReq } = req;
  void _rawCreator;
  void _rawCreditText;
  const payload = {
    ...baseReq,
    ...(wireCreator ? { creator: wireCreator } : {}),
    ...(cleanCreditText ? { creditText: cleanCreditText } : {}),
  };
  const resp = await callOrderedCityTabRpc(req.cityHost, {
    type: "CITY_RPC_SCHEDULE_DRAFT",
    payload,
  });
  if (!resp) {
    return { ok: false, error: "Open zuchiangmai.com/post in a browser tab first." };
  }
  if (resp.ok && isRecord(resp.data) && typeof resp.data.draftId === "string" && typeof resp.data.runAt === "number") {
    const errors = Array.isArray(resp.data.errors)
      ? resp.data.errors.filter((x): x is string => typeof x === "string")
      : [];
    const sentCount = typeof resp.data.sentCount === "number" ? resp.data.sentCount : 0;
    return {
      ok: true,
      scheduled: {
        draftId: resp.data.draftId,
        runAt: resp.data.runAt,
        sentCount,
        errors,
      },
    };
  }
  return {
    ok: false,
    error: typeof resp.error === "string" && resp.error ? resp.error : "Couldn’t schedule on city server.",
  };
}

async function suggestEditsOnCityTab(req: EditorialSuggestRequest): Promise<
  | { readonly ok: true; readonly suggestions: readonly StoredSuggestion[] }
  | { readonly ok: false; readonly error: string }
> {
  const resp = await callOrderedCityTabRpc(req.cityHost, {
    type: "CITY_RPC_SUGGEST_EDITS",
    payload: req,
  });
  if (!resp) {
    return { ok: false, error: "Open zuchiangmai.com/post in a browser tab first." };
  }
  if (resp.ok && isRecord(resp.data) && Array.isArray(resp.data.suggestions)) {
    const suggestions = resp.data.suggestions
      .map(parseStoredSuggestion)
      .filter((s): s is StoredSuggestion => s !== null);
    return { ok: true, suggestions };
  }
  return {
    ok: false,
    error: typeof resp.error === "string" && resp.error ? resp.error : "Couldn’t generate editorial suggestions.",
  };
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

  let writes = Promise.resolve();

  async function currentSession(): Promise<CityIdentitySession | undefined> {
    const raw = await chrome.storage.local.get(STORAGE_CITY_KEY);
    const stored: unknown = raw[STORAGE_CITY_KEY];
    return isRecord(stored) ? parseSession(stored.session) ?? undefined : undefined;
  }

  function visibleHandoff(raw: unknown, session?: CityIdentitySession) {
    const item = parseStudioHandoff(raw);
    if ((item?.newDraft || item?.openChannels || item?.channel) && !item.scope && !item.draftId && !item.eventId && !item.clipText) return item;
    return item?.scope && item.scope === cityScopeKey(session) ? item : null;
  }

  const readRules = async (session: CityIdentitySession) => {
    const scope = cityScopeKey(session);
    return scope ? (await readFillRules(scope)).map((entry) => entry.rule) : [];
  };

  async function stillCurrent(job: PublishJob): Promise<boolean> {
    if (!job.automatic) return false;
    const reply: unknown = await chrome.tabs
      .sendMessage(job.automatic.tab, {
        type: "CITY_RPC_CHECK_DRAFT",
        payload: {
          cityHost: job.cityHost,
          cityDid: job.cityDid,
          viewerDid: job.authorDid,
          draftId: job.draftId,
          revision: job.contentCid,
        },
      })
      .catch(() => null);
    const draft =
      isRecord(reply) && reply.ok === true
        ? parseDraft(reply.data, job.cityDid ? { cityDid: job.cityDid } : undefined)
        : null;
    if (!draft) return false;
    const raw = await chrome.storage.local.get(STORAGE_CITY_KEY);
    const cache = readCachedCityPayload(raw[STORAGE_CITY_KEY]);
    if (
      !cache ||
      !canAccessDelivery(job, cache.session) ||
      cache.posted.some((note) => note.eventId === job.eventId) ||
      !cache.drafts.some((item) => item.id === draft.id && item.autoFill?.revision === job.contentCid)
    )
      return false;
    const rule = (await readRules(cache.session)).find((item) => item.id === job.automatic?.rule);
    if (!rule) return false;
    const live = automaticJob(cache.session, rule, draft, job.automatic.tab);
    return live?.jobId === job.jobId && JSON.stringify(live.targets) === JSON.stringify(job.targets) &&
      JSON.stringify(live.work) === JSON.stringify(job.work);
  }

  async function currentCityPayload(): Promise<CachedCityPayload | undefined> {
    const raw = await chrome.storage.local.get(STORAGE_CITY_KEY);
    return readCachedCityPayload(raw[STORAGE_CITY_KEY]);
  }

  async function buildCurrentExtensionState(runsOverride?: readonly ActiveDeliveryRun[]) {
    const [cached, browserAccounts, runs] = await Promise.all([
      currentCityPayload(),
      loadConnectedAccountsFromStorage(),
      runsOverride ? Promise.resolve(runsOverride) : runner.getRuns(),
    ]);
    return buildExtensionStatePayload({
      version: chrome.runtime.getManifest().version ?? "0.3.0",
      ...(cached ? { bundle: cached, session: cached.session } : {}),
      browserAccounts,
      runs,
    });
  }

  async function broadcastExtensionStateToCityTabs(runsOverride?: readonly ActiveDeliveryRun[]): Promise<void> {
    if (!chrome.tabs?.query || !chrome.tabs?.sendMessage) return;
    const state = await buildCurrentExtensionState(runsOverride);
    const tabs = await findCityTabs();
    for (const tab of tabs) {
      if (tab.id === undefined) continue;
      void chrome.tabs.sendMessage(tab.id, { type: "EXTENSION_STATE_UPDATED", state }).catch(() => {});
    }
  }

  const runner = new SequentialRunner({
    stillCurrent,
    readOriginalImage: async (tab, cid) => {
      const hit = await sendBlobRequestToTab(tab, cid);
      if (!hit) throw new Error("Reconnect the original Post tab.");
      return base64ToBytes(hit.bytesBase64);
    },
    canRun: async (job) => {
      await writes;
      const session = await currentSession();
      return canAccessDelivery(job, session) && !oldArticleQueue(job, session);
    },
    loadRuns: async () => {
      if (!chrome.storage.session?.get) return [];
      const raw = await chrome.storage.session.get<{ [STORAGE_DELIVERIES_KEY]?: readonly ActiveDeliveryRun[] }>(
        STORAGE_DELIVERIES_KEY,
      );
      const session = await currentSession();
      return (raw[STORAGE_DELIVERIES_KEY] ?? []).map((run) =>
        oldArticleQueue(run.job, session) ? { ...run, paused: true } : run);
    },
    saveRuns: async (runs) => {
      await chrome.storage.session?.set?.({ [STORAGE_DELIVERIES_KEY]: runs });
    },
    captureInspection: async (input) =>
      captureTabInspection({
        ...input,
        downscaleDataUrl: downscaleScreenshotDataUrl,
      }),
    onRunsChanged: (runs) => {
      void broadcastRunsToCityTabs(runs).catch(() => {});
      void broadcastExtensionStateToCityTabs(runs).catch(() => {});
    },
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

  const enqueue = serializedFills(
    async (key) => Boolean((await chrome.storage.local.get(key))[key]),
    (key) => chrome.storage.local.set({ [key]: true }),
    async (job) => {
      const target = job.targets[0];
      if (!target || !canQueueFill(await runner.getRuns(), job)) return false;
      const [account] = await runner.probeSessions([target.channel]);
      return matchesAccount(target, account) && (await stillCurrent(job));
    },
    (job) => runner.start(job),
  );

  chrome.runtime.onInstalled.addListener(() => {
    chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
    void pingCityTabsForState().catch(() => {});
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url) {
      void runner.handleTabUpdated(tabId, changeInfo.url).catch(() => {});
    }
  });

  chrome.tabs.onRemoved?.addListener((tabId) => {
    void runner.handleTabRemoved(tabId).catch(() => {});
  });

  chrome.tabs.onActivated?.addListener(({ tabId }) => {
    void runner.handleTabActivated(tabId).catch(() => {});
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
    if (changeInfo.cookie.name === "twid" || changeInfo.cookie.name === "auth_token") runner.invalidateXSession();
    if (cookieDebounceTimer) clearTimeout(cookieDebounceTimer);
    cookieDebounceTimer = setTimeout(() => {
      cookieDebounceTimer = null;
      chrome.runtime.sendMessage({ type: "CHANNEL_SESSIONS_CHANGED" }).catch(() => {});
    }, 450);
  });

  async function pauseOtherSessions(session: CityIdentitySession): Promise<void> {
    const other = (await runner.getRuns()).filter((run) => !run.paused && !canAccessDelivery(run.job, session));
    await Promise.all(other.map((run) => runner.pauseRun(run.job.jobId)));
  }

  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area === "local" && STORAGE_CONNECTED_ACCOUNTS_KEY in changes) {
      void broadcastExtensionStateToCityTabs().catch(() => {});
    }
  });

  interface FormRoute {
    readonly windowId: number;
    readonly tabId: number;
    readonly documentId?: string;
    readonly reqId?: string;
    readonly panel: Promise<boolean>;
  }
  interface PendingForm extends FormRoute {
    readonly handoff: StudioHandoffState;
    fallbackId?: number;
  }
  const forms = new Map<number, PendingForm>();

  async function openPanel(windowId: number): Promise<boolean> {
    try {
      if (chrome.sidePanel?.open) {
        await chrome.sidePanel.open({ windowId });
        return true;
      }
    } catch {}
    try {
      const response = await chrome.runtime.sendMessage({ type: "CHECK_CHANNEL_PANEL", windowId });
      return response?.visible === true;
    } catch {
      return false;
    }
  }

  async function showFallback(form: PendingForm): Promise<void> {
    const { windowId } = form;
    const url = chrome.runtime.getURL("sidepanel.html") + "#channels";
    const existing = (await chrome.tabs.query({ windowId })).find(tab =>
      tab.windowId === windowId && (tab.url === url || tab.pendingUrl === url));
    const tab = existing?.id !== undefined
      ? await chrome.tabs.update(existing.id, { active: true })
      : await chrome.tabs.create({ windowId, url, active: true });
    if (tab?.id === undefined) throw Error("Cannot open ZuPost.");
    form.fallbackId = tab.id;
  }

  async function channelForm(req: Extract<ExtensionRequest, {type: "CHANNEL_FORM_READY" | "GET_CHANNEL_FORM"}>,
    sender?: chrome.runtime.MessageSender): Promise<ExtensionResponse> {
    const form = forms.get(req.windowId);
    const panel = sender?.id === chrome.runtime.id && !sender?.tab && (sender?.frameId === undefined || sender.frameId === 0) &&
      sender?.url === chrome.runtime.getURL("sidepanel.html");
    const allowed = form && (form.fallbackId === undefined ? panel : studioSender(sender)) &&
      sender?.tab?.id === form.fallbackId &&
      (!sender?.tab || sender.tab.windowId === form.windowId) &&
      visibleHandoff(form.handoff, await currentSession()) && forms.get(req.windowId) === form;
    if (req.type === "GET_CHANNEL_FORM") return { ok: true, handoff: allowed ? form.handoff : null };
    if (!allowed || form.handoff.handoffId !== req.handoffId || form.handoff.channel !== req.channel)
      return { ok: false, error: "No matching form." };
    forms.delete(req.windowId);
    if (form.reqId) {
      await chrome.tabs.sendMessage(form.tabId, {
        type: "ZUPOST_CHANNELS_RESULT", reqId: form.reqId, target: req.channel, status: "ready",
      }, form.documentId ? { documentId: form.documentId } : { frameId: 0 }).catch(() => {});
    }
    return { ok: true, runs: [] };
  }

  async function handleRequest(req: ExtensionRequest, sender?: chrome.runtime.MessageSender): Promise<ExtensionResponse> {
    if (
      req.type === "BRIDGE_SYNC_CITY" ||
      req.type === "OPEN_STUDIO" ||
      req.type === "OPEN_WORKSPACE" ||
      req.type === "QUEUE_BATCH" ||
      req.type === "OPEN_SIDEPANEL" ||
      req.type === "CONSUME_STUDIO_HANDOFF"
    ) {
      const tab = sender?.tab;
      const route = req.type === "OPEN_SIDEPANEL" && req.openChannels && parseOpenChannel(req.channel) &&
        !req.draft && !req.drafts?.length && !req.draftId && !req.draftIds?.length && !req.autoQueue &&
        !req.clipText && !req.newDraft && !req.eventId && !req.fromPath && tab?.id !== undefined && tab.windowId >= 0
        ? { windowId: tab.windowId, tabId: tab.id, ...(sender?.documentId ? { documentId: sender.documentId } : {}),
            ...(req.reqId ? { reqId: req.reqId } : {}), panel: openPanel(tab.windowId) }
        : undefined;
      const operation = writes.then(() => executeRequest(req, sender, route));
      writes = operation.then(() => {}, () => {});
      return operation;
    }
    if (req.type !== "PING") await writes;
    const result = await executeRequest(req, sender);
    if (!result.ok && req.type === "START_DELIVERY") return { ...result, notSent: true };
    if (!result.ok || !("runs" in result)) return result;
    const session = await currentSession();
    return { ok: true, runs: result.runs.filter((item) => canAccessDelivery(item.job, session)) };
  }

  async function executeRequest(req: ExtensionRequest, sender?: chrome.runtime.MessageSender, route?: FormRoute): Promise<ExtensionResponse> {
    if (
      req.type === "START_DELIVERY" ||
      req.type === "RETRY_TARGET" ||
      req.type === "CONFIRM_TARGET_PUBLISHED" ||
      req.type === "SKIP_TARGET" ||
      req.type === "FOCUS_TARGET_TAB" ||
      req.type === "INSPECT_TARGET_TAB" ||
      req.type === "PAUSE_DELIVERY" ||
      req.type === "END_DELIVERY" ||
      req.type === "GET_DELIVERIES"
    ) {
      if (req.type === "START_DELIVERY" && req.job.targets?.some((target) => target.original) &&
          (!extensionUiSender(sender) || sender?.url?.split(/[?#]/)[0] !== chrome.runtime.getURL("sidepanel.html"))) {
        return { ok:false, error:"Choose the original drafts in the side panel." };
      }
      if (req.type === "START_DELIVERY" && req.job.automatic) {
        return { ok: false, error: "Automatic delivery requires a verified city draft." };
      }
      if (req.type === "START_DELIVERY" && (req.job.directXArticles !== undefined || hasTargetEditions(req.job)) && !extensionUiSender(sender)) {
        return { ok: false, error: "Select your browser accounts in ZuPost Studio." };
      }
      if (req.type === "GET_DELIVERIES") return { ok: true, runs: await runner.getRuns() };
      const session = await currentSession();
      const runId = req.type === "START_DELIVERY" ? undefined : "runId" in req ? req.runId : req.ref.runId;
      const targetJob =
        req.type === "START_DELIVERY"
          ? req.job
          : (await runner.getRuns()).find((item) => item.job.jobId === runId)?.job;
      if (targetJob && oldArticleQueue(targetJob, session) &&
        (req.type === "START_DELIVERY" || req.type === "RETRY_TARGET" || req.type === "SKIP_TARGET" || req.type === "END_DELIVERY")) {
        return { ok: false, error: "Check this article in Studio before saving to X." };
      }
      if (targetJob && !canAccessDelivery(targetJob, session ?? undefined)) {
        return { ok: false, error: "Reconnect the original city and account to continue." };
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
        try {
          return { ok: true, runs: await runner.start(req.job) };
        } catch (error) {
          const runs = await runner.getRuns();
          if (runs.some((run) => run.job.jobId === req.job.jobId)) throw error;
          return {ok:false, error:error instanceof Error ? error.message : "Unable to prepare drafts."};
        }
      }
      case "RETRY_TARGET":
        return {
          ok: true,
          runs: await runner.retryTarget(
            req.ref,
            req.ignoreExpectedHandle || req.nextChannel
              ? {
                  ...(req.ignoreExpectedHandle ? { ignoreExpectedHandle: true } : {}),
                  ...(req.nextChannel ? { nextChannel: req.nextChannel } : {}),
                }
              : undefined,
          ),
        };
      case "SKIP_TARGET":
        return { ok: true, runs: await runner.skipTarget(req.ref) };
      case "FOCUS_TARGET_TAB":
        return { ok: true, runs: await runner.focusTargetTab(req.ref) };
      case "INSPECT_TARGET_TAB":
        return { ok: true, runs: await runner.inspectTargetTab(req.ref) };
      case "CONFIRM_TARGET_PUBLISHED":
        return { ok: true, runs: await runner.confirmTargetPublished(req.ref, req.publishedUrl) };
      case "PAUSE_DELIVERY":
        return { ok: true, runs: await runner.pauseRun(req.runId) };
      case "END_DELIVERY":
        return { ok: true, runs: await runner.endRun(req.runId) };
      case "OPEN_CHANNEL_URL": {
        const created = await chrome.tabs.create({ url: req.url, active: true });
        return { ok: true, openedTabId: created.id ?? -1 };
      }
      case "GET_EXTENSION_STATE": {
        const state = await buildCurrentExtensionState();
        return { ok: true, state };
      }
      case "CHANNELS_UPDATED": {
        void broadcastExtensionStateToCityTabs().catch(() => {});
        return { ok: true, runs: [] };
      }
      case "REGISTER_CITY_CONTENT_SCRIPT": {
        if (!extensionUiSender(sender)) {
          return { ok: false, error: "Register custom cities from ZuPost." };
        }
        const registered = await registerCustomCityScript(req.cityHost, req.protocol);
        return { ok: true, registered };
      }
      case "GET_CHANNEL_FORM":
      case "CHANNEL_FORM_READY":
        return channelForm(req, sender);
      case "OPEN_WORKSPACE":
      case "QUEUE_BATCH":
      case "OPEN_SIDEPANEL":
      case "OPEN_STUDIO": {
        const locked = Boolean(req.draft?.targetEditions?.length);
        const isQueueBatch = req.type === "QUEUE_BATCH" || req.autoQueue === true;
        const fromPath = req.fromPath;
        const wantsWorkspaceTab =
          req.type === "OPEN_WORKSPACE" ||
          (req.type === "OPEN_STUDIO" && !locked) ||
          (req.type !== "OPEN_SIDEPANEL" && Boolean(fromPath));
        const win =
          sender?.tab?.windowId ??
          (await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []))[0]?.windowId;
        let panelOpened = route ? await route.panel : false;
        if (!route && win !== undefined && chrome.sidePanel?.open) {
          panelOpened = await chrome.sidePanel.open({ windowId: win }).then(() => true, () => false);
        }
        const scope = cityScopeKey(req.bundle?.session ?? await currentSession());
        if (
          req.type !== "OPEN_WORKSPACE" &&
          (req.draftId || req.draft || req.drafts?.length || req.draftIds?.length || req.eventId) &&
          !scope
        ) {
          return { ok: false, error: "Reconnect the city account and open this draft again." };
        }
        const requestedHost =
          req.type === "OPEN_WORKSPACE" && req.cityHost
            ? req.cityHost
            : req.bundle?.session.cityHost ?? (await currentSession())?.cityHost ?? (await loadActiveCityHost());
        const normalizedTarget = normalizeCityHost(
          requestedHost || DEFAULT_CITY_HOST,
          req.type === "OPEN_WORKSPACE" ? req.protocol : undefined,
        );
        const targetHost = normalizedTarget?.host ?? DEFAULT_CITY_HOST;
        const targetProtocol = normalizedTarget?.protocol;
        const targetOrigin = cityOriginFromEntry({
          host: targetHost,
          ...(targetProtocol ? { protocol: targetProtocol } : {}),
        });
        const workspaceBase = `${targetOrigin}/post`;
        const wantsChannels = req.type === "OPEN_WORKSPACE" || req.type === "OPEN_SIDEPANEL";
        const openChannels = wantsChannels && req.openChannels === true;
        const channel = wantsChannels ? parseOpenChannel(req.channel) : undefined;
        const { openChannels: _ignoredOpenChannels, channel: _ignoredChannel, ...baseReq } =
          wantsChannels ? req : { ...req, openChannels: undefined, channel: undefined };
        void _ignoredOpenChannels;
        void _ignoredChannel;
        await runOpenStudioHandoff(
          {
            ...baseReq,
            ...(isQueueBatch ? { autoQueue: true } : {}),
            ...(openChannels ? { openChannels: true } : {}),
            ...(channel ? { channel } : {}),
            ...(fromPath ? { fromPath } : {}),
          },
          {
            openStudioTab: wantsWorkspaceTab,
            defaultSession: EMPTY_CITY_SESSION,
            studioBaseUrl: workspaceBase,
            nextHandoffId: () => `handoff-${Date.now()}-${++handoffSeq}`,
            nowMs: () => Date.now(),
            readCityCache: async () => {
              const rawCity = await chrome.storage.local.get(STORAGE_CITY_KEY);
              return readCachedCityPayload(rawCity[STORAGE_CITY_KEY]);
            },
            writeCityCache: async (nextCity) => {
              await pauseOtherSessions(nextCity.session);
              const raw = await chrome.storage.local.get(STORAGE_HANDOFF_KEY);
              if (raw[STORAGE_HANDOFF_KEY] && !visibleHandoff(raw[STORAGE_HANDOFF_KEY], nextCity.session)) {
                await chrome.storage.local.remove(STORAGE_HANDOFF_KEY);
              }
              await chrome.storage.local.set({ [STORAGE_CITY_KEY]: nextCity });
            },
            writeHandoff: async (handoff) => {
              if (route) {
                const form: PendingForm = { ...route, handoff: scope ? { ...handoff, scope } : handoff };
                forms.set(route.windowId, form);
                try {
                  if (!panelOpened) await showFallback(form);
                } catch {
                  forms.delete(route.windowId);
                  throw Error("Cannot open ZuPost.");
                }
                setTimeout(() => {
                  if (forms.get(route.windowId) === form) forms.delete(route.windowId);
                }, 15000);
                return;
              }
              await chrome.storage.local.set({ [STORAGE_HANDOFF_KEY]: scope ? { ...handoff, scope } : handoff });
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
              if (route) {
                void chrome.runtime.sendMessage({ type: "CHANNEL_FORM_UPDATED", windowId: route.windowId }).catch(() => {});
                return;
              }
              chrome.runtime
                .sendMessage({
                  type: "STUDIO_HANDOFF_UPDATED",
                  handoff: scope ? { ...handoff, scope } : handoff,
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
              await chrome.tabs.create({ url: fromPath ? cityWorkspaceUrl(targetHost, { ...(targetProtocol ? { protocol: targetProtocol } : {}), fromPath }) : url, active: true });
            },
          },
        );
        if (locked && !panelOpened) {
          await chrome.tabs.create({ url: chrome.runtime.getURL("sidepanel.html"), active: true });
        }
        return { ok: true, runs: [] };
      }
      case "CONSUME_STUDIO_HANDOFF": {
        const raw = await chrome.storage.local.get(STORAGE_HANDOFF_KEY);
        const current = visibleHandoff(raw[STORAGE_HANDOFF_KEY], await currentSession());
        if (!current) {
          return { ok: true, handoff: null };
        }
        if (!req.handoffId || current.handoffId === req.handoffId) {
          await chrome.storage.local.remove(STORAGE_HANDOFF_KEY);
          return { ok: true, handoff: null };
        }
        return { ok: true, handoff: current };
      }
      case "BRIDGE_SYNC_CITY": {
        await pauseOtherSessions(req.session);
        const localReceipts = await ledger.retry(req.session);
        const rawPrev = await chrome.storage.local.get([STORAGE_CITY_KEY, STORAGE_HANDOFF_KEY]);
        const prevCity = readCachedCityPayload(rawPrev[STORAGE_CITY_KEY]);
        const handoff = visibleHandoff(rawPrev[STORAGE_HANDOFF_KEY], req.session);
        if (!handoff && rawPrev[STORAGE_HANDOFF_KEY]) await chrome.storage.local.remove(STORAGE_HANDOFF_KEY);
        const cityCtx = cityCreditContextFromSession(req.session, req.entities);
        const normalizedDrafts = (req.drafts ?? []).map((d) => parseDraft(d, cityCtx) ?? d);
        const mergedDrafts = mergeCityDraftLists(
          sameCityScope(req.session, prevCity?.session) ? prevCity?.drafts ?? [] : [],
          normalizedDrafts,
          cityCtx,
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
          ...(req.schedulableAccounts ? { schedulableAccounts: req.schedulableAccounts } : {}),
          syncedAt: Date.now(),
        };
        await chrome.storage.local.set({ [STORAGE_CITY_KEY]: payload });
        const cityEntry = cityEntryFromSession(req.session, payload.syncedAt ?? Date.now());
        if (cityEntry) {
          const origin = cityOriginPattern(cityEntry);
          const trusted =
            isBuiltInCityHost(cityEntry.host) ||
            (await chrome.permissions?.contains?.({ origins: [origin] }).catch(() => false));
          if (trusted) {
            const existingCities = await loadCityRegistry().catch(() => []);
            await saveCityRegistry(upsertCityEntry(existingCities, cityEntry)).catch(() => {});
          }
        }
        const tab = sender?.tab?.id;
        if (
          tab !== undefined &&
          sender?.frameId === 0 &&
          sender.url &&
          new URL(sender.url).host === req.session.cityHost &&
          normalizedDrafts.some((draft) => draft.autoFill)
        ) {
          for (const rule of await readRules(req.session)) {
            for (const draft of normalizedDrafts) {
              const job = automaticJob(req.session, rule, draft, tab);
              if (job && !mergedPosted.some((note) => note.eventId === job.eventId)) await enqueue(job);
            }
          }
        }
        chrome.runtime
          .sendMessage({
            type: "CITY_STATE_UPDATED",
            ...payload,
          })
          .catch(() => {});
        void broadcastExtensionStateToCityTabs().catch(() => {});
        return {
          ok: true,
          session: payload.session,
          entities: payload.entities,
          events: payload.events,
          drafts: payload.drafts,
          posted: payload.posted,
          materials: payload.materials,
          ...(payload.schedulableAccounts ? { schedulableAccounts: payload.schedulableAccounts } : {}),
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
        const handoff = visibleHandoff(raw[STORAGE_HANDOFF_KEY], cached?.session);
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
          ...(cached?.schedulableAccounts ? { schedulableAccounts: cached.schedulableAccounts } : {}),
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
        await writes;
        const [raw, localReceipts] = await Promise.all([
          chrome.storage.local.get([STORAGE_CITY_KEY, STORAGE_HANDOFF_KEY]),
          readLocalReceipts(),
        ]);
        const cached = readCachedCityPayload(raw[STORAGE_CITY_KEY]);
        const handoff = visibleHandoff(raw[STORAGE_HANDOFF_KEY], cached?.session);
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
          ...(cached?.schedulableAccounts ? { schedulableAccounts: cached.schedulableAccounts } : {}),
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
      case "SAVE_X_DRAFT":
        return saveXDraftOnCityTab(req, sender, () => writes);
      case "SCHEDULE_ON_CITY":
        return scheduleOnCityTab(req.req);
      case "SUGGEST_CITY_EDITS":
        return suggestEditsOnCityTab(req.req);
    }
  }

  chrome.runtime.onMessage.addListener((message: ExtensionRequest, _sender, sendResponse) => {
    void handleRequest(message, _sender)
      .then((res) => {
        try {
          sendResponse(res);
        } catch {}
      })
      .catch((err) => {
        try {
          sendResponse({ ok: false, error: err instanceof Error ? err.message : "Request failed." });
        } catch {}
      });
    return true;
  });

  chrome.runtime.onMessageExternal.addListener((message: ExtensionRequest, _sender, sendResponse) => {
    if (message.type !== "PING") {
      sendResponse({ ok: false, error: "Use the city bridge to open ZuPost." });
      return false;
    }
    void handleRequest(message)
      .then((res) => {
        try {
          sendResponse(res);
        } catch {}
      })
      .catch((err) => {
        try {
          sendResponse({ ok: false, error: err instanceof Error ? err.message : "Request failed." });
        } catch {}
      });
    return true;
  });
});
