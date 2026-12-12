import type {
  CityBridgeBundle,
  CityEntityOption,
  CityEventOption,
  CityIdentitySession,
  CityMaterialItem,
  PublishJob,
} from "../contracts/composer.ts";
import type {
  ActiveDeliveryRun,
  BrowserDiscoveredAccount,
  ChannelSessionInfo,
  ClippedSnippet,
  ExtensionRequest,
  ExtensionResponse,
  StudioHandoffState,
} from "../contracts/messages.ts";
import {
  isRecord,
  parseCityStatePayload,
  parseStudioHandoff,
} from "./city-bridge-parser.ts";
import { buildDemoCityBundle } from "./demo-seed.ts";

function isDemoPreviewMode(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("demo") === "1";
}

export const EMPTY_CITY_SESSION: CityIdentitySession = {
  cityHost: "zuchiangmai.com",
  cityDid: "",
  viewerDid: "",
  activeEntityId: "local:me",
  activeEntityKind: "me",
  activeEntityName: "Local Draft",
  autoCredit: true,
  expectedHandles: {},
};

const THUMB_CACHE_STORAGE_NAME = "zupost-thumbs-v1";
const LOCAL_MEDIA_CACHE_NAME = "zupost-media-v1";
const MAX_CONCURRENT_THUMB_READS = 6;

const thumbCache = new Map<string, string>();
const thumbInflight = new Map<string, Promise<string | null>>();
const inlineBlobUrls = new Map<string, string>();
let activeThumbReads = 0;
const thumbQueue: Array<() => void> = [];

function acquireThumbSlot(): Promise<void> {
  if (activeThumbReads < MAX_CONCURRENT_THUMB_READS) {
    activeThumbReads += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    thumbQueue.push(() => {
      activeThumbReads += 1;
      resolve();
    });
  });
}

function releaseThumbSlot(): void {
  activeThumbReads = Math.max(0, activeThumbReads - 1);
  const next = thumbQueue.shift();
  if (next) next();
}

function thumbBucketDim(maxDim: number): number {
  if (maxDim <= 200) return 200;
  if (maxDim <= 480) return 420;
  return 1280;
}

function thumbCacheUrl(key: string): string {
  return `https://zupost.local/thumb/${encodeURIComponent(key)}`;
}

async function readPersistentThumb(key: string): Promise<string | null> {
  if (typeof caches === "undefined") return null;
  try {
    const store = await caches.open(THUMB_CACHE_STORAGE_NAME);
    const hit = await store.match(thumbCacheUrl(key));
    if (!hit) return null;
    const blob = await hit.blob();
    if (blob.size === 0) return null;
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

async function writePersistentThumb(key: string, dataUrl: string): Promise<string> {
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    if (blob.size === 0) return dataUrl;
    if (typeof caches !== "undefined") {
      const store = await caches.open(THUMB_CACHE_STORAGE_NAME);
      await store.put(
        thumbCacheUrl(key),
        new Response(blob, { headers: { "content-type": blob.type || "image/jpeg" } }),
      );
    }
    return URL.createObjectURL(blob);
  } catch {
    return dataUrl;
  }
}

export function normalizeCityAssetUrl(rawUrl: string, cityHost = "zuchiangmai.com"): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  if (
    trimmed.startsWith("data:") ||
    trimmed.startsWith("blob:") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://")
  ) {
    return trimmed;
  }
  const cleanHost = cityHost.trim().replace(/\/+$/, "") || "zuchiangmai.com";
  const origin =
    cleanHost.startsWith("https://") || cleanHost.startsWith("http://")
      ? cleanHost
      : cleanHost.startsWith("127.0.0.1") || cleanHost.startsWith("localhost")
        ? `http://${cleanHost}`
        : `https://${cleanHost}`;
  return trimmed.startsWith("/") ? `${origin}${trimmed}` : `${origin}/${trimmed}`;
}

function hasChromeRuntime(): boolean {
  return typeof chrome !== "undefined" && Boolean(chrome.runtime?.sendMessage);
}

let demoActiveRun: ActiveDeliveryRun | null = null;
const demoExtraPosted: Array<CityBridgeBundle["posted"][number]> = [];

function resolveDemoOwner(entityId: string): "me" | "city" | "delegated" {
  if (entityId.startsWith("delegated:")) return "delegated";
  if (entityId.startsWith("entity:") || entityId.startsWith("city:")) return "city";
  return "me";
}

function advanceDemoWave(run: ActiveDeliveryRun): ActiveDeliveryRun {
  const nextStates = { ...run.states };
  const readySet = new Set<string>();
  const canonical = run.job.canonicalSourceChannel;
  const canonicalDone =
    !canonical ||
    nextStates[canonical]?.state === "published" ||
    nextStates[canonical]?.state === "skipped";

  for (const ch of run.job.targets) {
    const cur = nextStates[ch];
    if (!cur) continue;
    if (cur.state === "idle" || (cur.state === "awaiting-canonical" && canonicalDone)) {
      nextStates[ch] = {
        state: "draft-ready",
        draftUrl: `https://example.com/draft/${encodeURIComponent(ch)}`,
        tabId: 1,
        activeHandle: run.job.expectedHandles?.[ch] ?? "zuchiangmai",
      };
      readySet.add(ch);
    }
  }
  if (readySet.size === 0) return run;
  return {
    ...run,
    states: nextStates,
  };
}

function handleDemoExtensionRequest(req: ExtensionRequest): ExtensionResponse | null {
  if (!isDemoPreviewMode() || hasChromeRuntime()) return null;
  if (req.type === "START_DELIVERY") {
    const initialStates: Record<string, ActiveDeliveryRun["states"][string]> = {};
    const canonical = req.job.canonicalSourceChannel;
    for (const ch of req.job.targets) {
      if (canonical && ch !== canonical) {
        initialStates[ch] = { state: "awaiting-canonical", waitingOn: canonical };
      } else {
        initialStates[ch] = {
          state: "draft-ready",
          draftUrl: `https://example.com/draft/${encodeURIComponent(ch)}`,
          tabId: 1,
          activeHandle: req.job.expectedHandles?.[ch] ?? "zuchiangmai",
        };
      }
    }
    demoActiveRun = {
      job: req.job,
      startedAt: Date.now(),
      states: initialStates,
      noteKey: `demo-note-${Date.now()}`,
      receiptCount: 0,
    };
    return { ok: true, run: demoActiveRun };
  }
  if (req.type === "GET_DELIVERY_STATE") {
    return { ok: true, run: demoActiveRun };
  }
  if (req.type === "FOCUS_CHANNEL_TAB") {
    return { ok: true, openedTabId: 1 };
  }
  if (req.type === "SKIP_CHANNEL" && demoActiveRun) {
    const nextStates = {
      ...demoActiveRun.states,
      [req.channel]: { state: "skipped" as const },
    };
    demoActiveRun = advanceDemoWave({
      ...demoActiveRun,
      states: nextStates,
    });
    return { ok: true, run: demoActiveRun };
  }
  if (req.type === "RETRY_CHANNEL" && demoActiveRun) {
    const nextStates = {
      ...demoActiveRun.states,
      [req.channel]: {
        state: "draft-ready" as const,
        draftUrl: `https://example.com/draft/${encodeURIComponent(req.channel)}`,
        tabId: 1,
      },
    };
    demoActiveRun = {
      ...demoActiveRun,
      states: nextStates,
    };
    return { ok: true, run: demoActiveRun };
  }
  if (req.type === "CONFIRM_CHANNEL_PUBLISHED" && demoActiveRun) {
    const job = demoActiveRun.job;
    const pubUrl =
      req.publishedUrl ?? `https://${req.channel}.example.com/zuchiangmai/${Date.now().toString(36)}`;
    const activeHandle = job.expectedHandles?.[req.channel]?.replace(/^@/, "") ?? "zuchiangmai";
    const noteKey = demoActiveRun.noteKey ?? `demo-note-${job.draftId}`;
    const nextStates = {
      ...demoActiveRun.states,
      [req.channel]: {
        state: "published" as const,
        publishedUrl: pubUrl,
        noteKey,
        activeHandle,
      },
    };
    const title =
      job.work.kind === "article"
        ? job.work.title
        : job.work.kind === "short"
          ? job.work.title ?? (job.work.segments[0]?.text.slice(0, 60) || "Published Post")
          : job.work.title;
    const excerpt =
      job.work.kind === "article"
        ? job.work.lead ?? job.work.plainText.slice(0, 180)
        : job.work.kind === "short"
          ? job.work.segments.map((s) => s.text).join(" ").slice(0, 180)
          : "";
    const existingIdx = demoExtraPosted.findIndex((p) => p.key === noteKey);
    const receipt = {
      platform: req.channel,
      url: pubUrl,
      handle: activeHandle,
      owner: resolveDemoOwner(job.entityId),
    };
    if (existingIdx >= 0) {
      const prev = demoExtraPosted[existingIdx];
      if (prev) {
        demoExtraPosted[existingIdx] = {
          ...prev,
          receipts: [...prev.receipts, receipt],
        };
      }
    } else {
      demoExtraPosted.unshift({
        key: noteKey,
        at: Date.now(),
        title,
        excerpt,
        entityId: job.entityId,
        ...(job.eventId ? { eventId: job.eventId } : {}),
        ...(job.sourceRefs ? { fromRefs: job.sourceRefs } : {}),
        receipts: [receipt],
      });
    }
    demoActiveRun = advanceDemoWave({
      ...demoActiveRun,
      ...(req.channel === job.canonicalSourceChannel ? { canonicalUrl: pubUrl } : {}),
      states: nextStates,
      receiptCount: demoActiveRun.receiptCount + 1,
    });
    return { ok: true, run: demoActiveRun };
  }
  return null;
}

export async function sendExtensionRequest(req: ExtensionRequest): Promise<ExtensionResponse> {
  const demoResp = handleDemoExtensionRequest(req);
  if (demoResp) return demoResp;
  if (!hasChromeRuntime()) {
    return { ok: false, error: "Extension runtime unavailable in standalone preview." };
  }
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(req, (resp: ExtensionResponse | undefined) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message ?? "Runtime error." });
        return;
      }
      resolve(resp ?? { ok: false, error: "Empty response." });
    });
  });
}

function buildFallbackEntities(session: CityIdentitySession): readonly CityEntityOption[] {
  return [
    {
      id: session.activeEntityId,
      kind: session.activeEntityKind,
      name: session.activeEntityName,
      expectedHandles: session.expectedHandles,
    },
  ];
}

function deriveEventsFromMaterials(materials: readonly CityMaterialItem[]): readonly CityEventOption[] {
  const seen = new Map<string, CityEventOption>();
  for (const m of materials) {
    if (m.eventId && m.eventTitle && !seen.has(m.eventId)) {
      seen.set(m.eventId, { id: m.eventId, title: m.eventTitle, at: m.at ?? 0 });
    }
  }
  return [...seen.values()].sort((a, b) => b.at - a.at);
}

export async function fetchCityBridgeState(): Promise<{
  readonly bundle: CityBridgeBundle;
  readonly connected: boolean;
  readonly handoff: StudioHandoffState | null;
}> {
  if (isDemoPreviewMode()) {
    const base = buildDemoCityBundle();
    return {
      bundle: {
        ...base,
        posted: [...demoExtraPosted, ...base.posted],
      },
      connected: true,
      handoff: null,
    };
  }
  const res = await sendExtensionRequest({ type: "GET_CACHED_CITY" });
  if (res.ok && "session" in res && (res.session || res.drafts.length > 0)) {
    const session = res.session ?? EMPTY_CITY_SESSION;
    const entities = res.entities.length > 0 ? res.entities : res.session ? buildFallbackEntities(res.session) : [];
    const events = res.events.length > 0 ? res.events : deriveEventsFromMaterials(res.materials);
    return {
      bundle: {
        session,
        entities,
        events,
        drafts: res.drafts,
        posted: res.posted,
        materials: res.materials,
      },
      connected: Boolean(res.connected ?? (res.session && res.session.viewerDid.length > 0)),
      handoff: res.handoff ?? null,
    };
  }
  return {
    bundle: {
      session: EMPTY_CITY_SESSION,
      entities: [],
      events: [],
      drafts: [],
      posted: [],
      materials: [],
    },
    connected: false,
    handoff: res.ok && "handoff" in res ? (res.handoff ?? null) : null,
  };
}

export async function refreshCityBridgeState(): Promise<{
  readonly bundle: CityBridgeBundle;
  readonly connected: boolean;
  readonly runtimeAvailable: boolean;
  readonly handoff: StudioHandoffState | null;
}> {
  if (isDemoPreviewMode()) {
    const base = buildDemoCityBundle();
    return {
      bundle: {
        ...base,
        posted: [...demoExtraPosted, ...base.posted],
      },
      connected: true,
      runtimeAvailable: true,
      handoff: null,
    };
  }
  if (!hasChromeRuntime()) {
    return {
      bundle: {
        session: EMPTY_CITY_SESSION,
        entities: [],
        events: [],
        drafts: [],
        posted: [],
        materials: [],
      },
      connected: false,
      runtimeAvailable: false,
      handoff: null,
    };
  }
  const res = await sendExtensionRequest({ type: "REFRESH_CITY_BRIDGE" });
  if (res.ok && "session" in res && (res.session || res.drafts.length > 0)) {
    const session = res.session ?? EMPTY_CITY_SESSION;
    const entities = res.entities.length > 0 ? res.entities : res.session ? buildFallbackEntities(res.session) : [];
    const events = res.events.length > 0 ? res.events : deriveEventsFromMaterials(res.materials);
    return {
      bundle: {
        session,
        entities,
        events,
        drafts: res.drafts,
        posted: res.posted,
        materials: res.materials,
      },
      connected: Boolean(res.connected ?? (res.session && res.session.viewerDid.length > 0)),
      runtimeAvailable: true,
      handoff: res.handoff ?? null,
    };
  }
  return {
    bundle: {
      session: EMPTY_CITY_SESSION,
      entities: [],
      events: [],
      drafts: [],
      posted: [],
      materials: [],
    },
    connected: false,
    runtimeAvailable: true,
    handoff: res.ok && "handoff" in res ? (res.handoff ?? null) : null,
  };
}

export async function consumeStudioHandoff(handoffId?: string): Promise<void> {
  await sendExtensionRequest({
    type: "CONSUME_STUDIO_HANDOFF",
    ...(handoffId ? { handoffId } : {}),
  });
}

export async function openCityLoginTab(cityUrl?: string): Promise<boolean> {
  if (!hasChromeRuntime()) {
    if (typeof window !== "undefined") {
      window.open(cityUrl ?? "https://zuchiangmai.com/post", "_blank", "noopener,noreferrer");
    }
    return false;
  }
  const res = await sendExtensionRequest({
    type: "OPEN_CITY_LOGIN",
    ...(cityUrl ? { cityUrl } : {}),
  });
  return res.ok;
}

export async function fetchCityThumbnail(cid: string, mime?: string, maxDim = 360): Promise<string | null> {
  if (!cid) return null;
  const bucket = thumbBucketDim(maxDim);
  const cacheKey = `${cid}:${bucket}`;
  const cached = thumbCache.get(cacheKey);
  if (cached) return cached;
  const pending = thumbInflight.get(cacheKey);
  if (pending) return pending;

  const task = (async (): Promise<string | null> => {
    const persisted = await readPersistentThumb(cacheKey);
    if (persisted) {
      thumbCache.set(cacheKey, persisted);
      return persisted;
    }
    if (!hasChromeRuntime()) return null;

    await acquireThumbSlot();
    let res: ExtensionResponse;
    try {
      res = await sendExtensionRequest({
        type: "READ_CITY_THUMB",
        cid,
        ...(mime ? { mime } : {}),
        maxDim: bucket,
      });
    } finally {
      releaseThumbSlot();
    }

    if (res.ok && "dataUrl" in res && res.dataUrl) {
      const objectUrl = await writePersistentThumb(cacheKey, res.dataUrl);
      thumbCache.set(cacheKey, objectUrl);
      if (thumbCache.size > 360) {
        const firstKey = thumbCache.keys().next().value;
        if (firstKey) {
          const oldUrl = thumbCache.get(firstKey);
          if (oldUrl && oldUrl.startsWith("blob:")) {
            URL.revokeObjectURL(oldUrl);
          }
          thumbCache.delete(firstKey);
        }
      }
      return objectUrl;
    }
    return null;
  })();

  thumbInflight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    thumbInflight.delete(cacheKey);
  }
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function localMediaCacheUrl(cid: string): string {
  return `https://zupost.local/media/${encodeURIComponent(cid)}`;
}

export async function storeLocalMediaBytes(
  cid: string,
  bytes: Uint8Array,
  mime: string,
): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });
  const existing = inlineBlobUrls.get(cid);
  const objectUrl = existing ?? URL.createObjectURL(blob);
  inlineBlobUrls.set(cid, objectUrl);
  if (typeof caches !== "undefined") {
    try {
      const store = await caches.open(LOCAL_MEDIA_CACHE_NAME);
      await store.put(
        localMediaCacheUrl(cid),
        new Response(blob, { headers: { "content-type": mime } }),
      );
    } catch {
      return objectUrl;
    }
  }
  return objectUrl;
}

export async function readLocalMediaObjectUrl(cid: string): Promise<string | null> {
  const mem = inlineBlobUrls.get(cid);
  if (mem) return mem;
  if (typeof caches === "undefined") return null;
  try {
    const store = await caches.open(LOCAL_MEDIA_CACHE_NAME);
    const hit = await store.match(localMediaCacheUrl(cid));
    if (!hit) return null;
    const blob = await hit.blob();
    if (blob.size === 0) return null;
    const url = URL.createObjectURL(blob);
    inlineBlobUrls.set(cid, url);
    return url;
  } catch {
    return null;
  }
}

export async function readCachedBlobBytes(cid: string): Promise<Uint8Array | undefined> {
  if (!cid || typeof caches === "undefined") return undefined;
  try {
    const store = await caches.open(LOCAL_MEDIA_CACHE_NAME);
    const hit = await store.match(localMediaCacheUrl(cid));
    if (!hit) return undefined;
    const buf = await hit.arrayBuffer();
    return buf.byteLength > 0 ? new Uint8Array(buf) : undefined;
  } catch {
    return undefined;
  }
}

export async function writeCachedBlobBytes(
  cid: string,
  bytes: Uint8Array,
  mime: string,
): Promise<void> {
  if (!cid || bytes.byteLength === 0 || typeof caches === "undefined") return;
  try {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const store = await caches.open(LOCAL_MEDIA_CACHE_NAME);
    await store.put(
      localMediaCacheUrl(cid),
      new Response(new Blob([copy], { type: mime }), { headers: { "content-type": mime } }),
    );
  } catch {
    return;
  }
}

const inflightBlobFetches = new Map<string, Promise<Uint8Array | undefined>>();

function isAgeEncryptedBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 21) return false;
  const prefix = "age-encryption.org/v1";
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[i] !== prefix.charCodeAt(i)) return false;
  }
  return true;
}

async function fetchDirectCityRaslBytes(
  cid: string,
  cityHost: string,
): Promise<Uint8Array | undefined> {
  try {
    const url = normalizeCityAssetUrl(`/.well-known/rasl/${encodeURIComponent(cid)}`, cityHost);
    const resp = await fetch(url);
    if (!resp.ok) return undefined;
    const buf = await resp.arrayBuffer();
    if (buf.byteLength === 0) return undefined;
    const bytes = new Uint8Array(buf);
    if (isAgeEncryptedBytes(bytes)) return undefined;
    return bytes;
  } catch {
    return undefined;
  }
}

export async function fetchCityBlobBytes(
  cid: string,
  mime?: string,
  cityHost = "zuchiangmai.com",
): Promise<Uint8Array | undefined> {
  if (!cid) return undefined;
  const cached = await readCachedBlobBytes(cid);
  if (cached) return cached;
  const pending = inflightBlobFetches.get(cid);
  if (pending) return pending;

  const task = (async (): Promise<Uint8Array | undefined> => {
    const raslBytes = await fetchDirectCityRaslBytes(cid, cityHost);
    if (raslBytes) {
      void writeCachedBlobBytes(cid, raslBytes, mime || "application/octet-stream");
      return raslBytes;
    }
    if (hasChromeRuntime()) {
      const res = await sendExtensionRequest({
        type: "READ_CITY_BLOB",
        cid,
        ...(mime ? { mime } : {}),
      });
      if (res.ok && "cachedInMediaStore" in res && res.cachedInMediaStore) {
        const stored = await readCachedBlobBytes(cid);
        if (stored) return stored;
      }
      if (res.ok && "bytesBase64" in res && res.bytesBase64) {
        const decoded = base64ToUint8Array(res.bytesBase64);
        if (decoded.byteLength > 0) {
          void writeCachedBlobBytes(cid, decoded, res.mime || mime || "application/octet-stream");
          return decoded;
        }
      }
    }
    try {
      const ext = mime?.includes("pdf") ? "pdf" : mime?.includes("png") ? "png" : "jpg";
      const url = normalizeCityAssetUrl(`/.well-known/pol-social/media/${encodeURIComponent(cid)}.${ext}`, cityHost);
      const resp = await fetch(url);
      if (!resp.ok) return undefined;
      const buf = await resp.arrayBuffer();
      if (buf.byteLength === 0) return undefined;
      const bytes = new Uint8Array(buf);
      void writeCachedBlobBytes(cid, bytes, resp.headers.get("content-type") || mime || "application/octet-stream");
      return bytes;
    } catch {
      return undefined;
    }
  })();

  inflightBlobFetches.set(cid, task);
  try {
    return await task;
  } finally {
    inflightBlobFetches.delete(cid);
  }
}

export async function resolveMaterialPreviewUrl(
  item: CityMaterialItem,
  maxDim = 360,
  cityHost = "zuchiangmai.com",
): Promise<string | null> {
  const src = item.asset?.source;
  if (src?.kind === "inline") {
    const key = item.asset?.cid ?? item.id;
    return storeLocalMediaBytes(key, src.bytes, item.asset?.mime ?? "image/jpeg");
  }
  if (src?.kind === "url") {
    if (src.url.startsWith("data:") || src.url.startsWith("blob:")) {
      return src.url;
    }
    if (src.url.startsWith("https://zupost.local/media/") && item.asset?.cid) {
      const localHit = await readLocalMediaObjectUrl(item.asset.cid);
      if (localHit) return localHit;
    }
  }
  const cid =
    item.thumbCid ??
    (item.asset && (item.asset.mime.startsWith("image/") || item.kind === "image") ? item.asset.cid : undefined);
  const mime = item.thumbMime ?? item.asset?.mime;
  if (cid) {
    const localHit = await readLocalMediaObjectUrl(cid);
    if (localHit) return localHit;
    const bridged = await fetchCityThumbnail(cid, mime, maxDim);
    if (bridged) return bridged;
  }
  if (src?.kind === "url" && src.url) {
    const normalized = normalizeCityAssetUrl(src.url, cityHost);
    if (normalized.startsWith("https://zupost.local/")) return null;
    if (normalized.startsWith("https://") || normalized.startsWith("http://")) {
      return normalized;
    }
  }
  return null;
}

export function subscribeCityBridgeUpdates(onUpdate: (bundle: CityBridgeBundle) => void): () => void {
  if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) {
    return () => {};
  }
  const listener = (raw: unknown): void => {
    if (!isRecord(raw) || raw.type !== "CITY_STATE_UPDATED") return;
    const parsed = parseCityStatePayload(raw);
    if (!parsed) return;
    onUpdate({
      session: parsed.session,
      entities: parsed.entities.length > 0 ? parsed.entities : buildFallbackEntities(parsed.session),
      events: parsed.events.length > 0 ? parsed.events : deriveEventsFromMaterials(parsed.materials),
      drafts: parsed.drafts,
      posted: parsed.posted,
      materials: parsed.materials,
    });
  };
  chrome.runtime.onMessage.addListener(listener);
  return () => chrome.runtime.onMessage.removeListener(listener);
}

export function subscribeStudioHandoffUpdates(onHandoff: (handoff: StudioHandoffState) => void): () => void {
  if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) {
    return () => {};
  }
  const listener = (raw: unknown): void => {
    if (!isRecord(raw) || raw.type !== "STUDIO_HANDOFF_UPDATED") return;
    const handoff = parseStudioHandoff(raw.handoff);
    if (handoff) onHandoff(handoff);
  };
  chrome.runtime.onMessage.addListener(listener);
  return () => chrome.runtime.onMessage.removeListener(listener);
}

export function subscribeChannelSessionChanges(onChange: () => void): () => void {
  if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) {
    return () => {};
  }
  const listener = (raw: unknown): void => {
    if (!isRecord(raw) || raw.type !== "CHANNEL_SESSIONS_CHANGED") return;
    onChange();
  };
  chrome.runtime.onMessage.addListener(listener);
  return () => chrome.runtime.onMessage.removeListener(listener);
}

export async function openChannelBrowserTab(url: string): Promise<void> {
  if (!hasChromeRuntime()) {
    if (typeof window !== "undefined") {
      window.open(url, "_blank", "noopener,noreferrer");
    }
    return;
  }
  await sendExtensionRequest({ type: "OPEN_CHANNEL_URL", url });
}

export async function probeChannelSessions(channels: readonly string[]): Promise<readonly ChannelSessionInfo[]> {
  const res = await sendExtensionRequest({ type: "PROBE_SESSIONS", channels });
  if (res.ok && "sessions" in res) return res.sessions;
  if (isDemoPreviewMode()) {
    const signedSet = new Set(["substack", "substack-note", "x-article", "x", "x-long", "linkedin", "linkedin-article"]);
    return channels.map((ch) => ({ channel: ch, signedIn: signedSet.has(ch) }));
  }
  return channels.map((ch) => ({ channel: ch, signedIn: false }));
}

export async function discoverPlatformAccounts(
  familyId: string,
  openTabIfMissing = false,
): Promise<{
  readonly signedIn: boolean;
  readonly accounts: readonly BrowserDiscoveredAccount[];
  readonly openedTab?: boolean;
}> {
  if (isDemoPreviewMode() && !hasChromeRuntime()) {
    if (familyId === "x") {
      return {
        signedIn: true,
        accounts: [
          { familyId: "x", handle: "alex_personal", displayName: "Alex", kind: "primary", isActive: true },
          { familyId: "x", handle: "4seasDeSoc", displayName: "4Seas", kind: "delegated", isActive: false },
          { familyId: "x", handle: "ZuChiangMai", displayName: "ZuChiangMai", kind: "multi", isActive: false },
        ],
      };
    }
    if (familyId === "substack") {
      return {
        signedIn: true,
        accounts: [
          {
            familyId: "substack",
            handle: "zuchiangmai",
            displayName: "ZuChiangMai",
            kind: "publication",
            isActive: true,
            subtarget: "zuchiangmai",
          },
        ],
      };
    }
    return { signedIn: false, accounts: [] };
  }
  const res = await sendExtensionRequest({
    type: "DISCOVER_PLATFORM_ACCOUNTS",
    familyId,
    openTabIfMissing,
  });
  if (res.ok && "accounts" in res) {
    return {
      signedIn: res.signedIn,
      accounts: res.accounts,
      ...(res.openedTab ? { openedTab: true } : {}),
    };
  }
  return { signedIn: false, accounts: [] };
}

export async function startDeliveryJob(job: PublishJob): Promise<ActiveDeliveryRun | null> {
  const res = await sendExtensionRequest({ type: "START_DELIVERY", job });
  if (res.ok && "run" in res) return res.run;
  return null;
}

export async function fetchDeliveryState(): Promise<ActiveDeliveryRun | null> {
  const res = await sendExtensionRequest({ type: "GET_DELIVERY_STATE" });
  if (res.ok && "run" in res) return res.run;
  return null;
}

export async function fetchClippedSnippets(): Promise<readonly ClippedSnippet[]> {
  const res = await sendExtensionRequest({ type: "GET_CLIPS" });
  if (res.ok && "clips" in res) return res.clips;
  return [];
}
