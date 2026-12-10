import { defineContentScript } from "wxt/utils/define-content-script";
import type {
  AssetRef,
  CityDeckSectionSummary,
  CityDraftSummary,
  CityEntityOption,
  CityEventOption,
  CityIdentitySession,
  CityMaterialItem,
  CityPostedNote,
  CityPostedReceipt,
} from "../src/contracts/composer.ts";

const BRIDGE_CHANNEL = "zupost-city-bridge";

interface PendingRpc {
  readonly resolve: (value: Readonly<Record<string, unknown>>) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

function isRecord(val: unknown): val is Readonly<Record<string, unknown>> {
  return typeof val === "object" && val !== null;
}

function parseHandles(raw: unknown): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  if (!isRecord(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

function parseSession(raw: unknown): CityIdentitySession | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.cityHost !== "string" ||
    typeof raw.viewerDid !== "string" ||
    typeof raw.activeEntityId !== "string" ||
    typeof raw.activeEntityName !== "string"
  ) {
    return null;
  }
  return {
    cityHost: raw.cityHost,
    cityDid: typeof raw.cityDid === "string" ? raw.cityDid : "",
    viewerDid: raw.viewerDid,
    ...(typeof raw.viewerName === "string" && raw.viewerName ? { viewerName: raw.viewerName } : {}),
    activeEntityId: raw.activeEntityId,
    activeEntityKind: raw.activeEntityKind === "city" ? "city" : raw.activeEntityKind === "delegated" ? "delegated" : "me",
    activeEntityName: raw.activeEntityName,
    autoCredit: typeof raw.autoCredit === "boolean" ? raw.autoCredit : true,
    expectedHandles: parseHandles(raw.expectedHandles),
  };
}

function parseEntity(raw: unknown): CityEntityOption | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || typeof raw.name !== "string") return null;
  return {
    id: raw.id,
    kind: raw.kind === "city" ? "city" : raw.kind === "delegated" ? "delegated" : "me",
    name: raw.name,
    expectedHandles: parseHandles(raw.expectedHandles),
  };
}

function parseEvent(raw: unknown): CityEventOption | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || typeof raw.title !== "string") return null;
  return {
    id: raw.id,
    title: raw.title,
    at: typeof raw.at === "number" ? raw.at : 0,
    ...(typeof raw.place === "string" && raw.place ? { place: raw.place } : {}),
  };
}

function resolvePageAssetUrl(rawUrl: string): string {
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
  if (typeof window !== "undefined" && window.location?.origin) {
    if (trimmed.startsWith("/")) return `${window.location.origin}${trimmed}`;
    try {
      return new URL(trimmed, window.location.origin).href;
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

function parseDeckSection(raw: unknown): CityDeckSectionSummary | null {
  if (!isRecord(raw) || typeof raw.slide !== "number") return null;
  const paragraphs = Array.isArray(raw.paragraphs)
    ? raw.paragraphs.filter((p): p is string => typeof p === "string")
    : [];
  const text = typeof raw.text === "string" ? raw.text : paragraphs.join("\n\n");
  return {
    slide: raw.slide,
    t: typeof raw.t === "number" ? raw.t : 0,
    timeMs: typeof raw.timeMs === "number" ? raw.timeMs : typeof raw.t === "number" ? raw.t : 0,
    text,
    paragraphs,
    ...(typeof raw.imageCid === "string" && raw.imageCid ? { imageCid: raw.imageCid } : {}),
    ...(typeof raw.imageMime === "string" && raw.imageMime ? { imageMime: raw.imageMime } : {}),
  };
}

function parseDraft(raw: unknown): CityDraftSummary | null {
  if (!isRecord(raw) || typeof raw.id !== "string") return null;
  const fromRefs = Array.isArray(raw.fromRefs) ? raw.fromRefs.filter((x): x is string => typeof x === "string") : undefined;
  const assetCids = Array.isArray(raw.assetCids) ? raw.assetCids.filter((x): x is string => typeof x === "string") : undefined;
  const assets = Array.isArray(raw.assets)
    ? raw.assets.map(parseAsset).filter((a): a is AssetRef => a !== undefined)
    : undefined;
  const deckSections = Array.isArray(raw.deckSections)
    ? raw.deckSections.map(parseDeckSection).filter((s): s is CityDeckSectionSummary => s !== null)
    : undefined;
  return {
    id: raw.id,
    format: raw.format === "article" ? "article" : "short",
    title: typeof raw.title === "string" ? raw.title : "",
    lead: typeof raw.lead === "string" ? raw.lead : "",
    plainText: typeof raw.plainText === "string" ? raw.plainText : "",
    ...(typeof raw.eventId === "string" ? { eventId: raw.eventId } : {}),
    ...(fromRefs && fromRefs.length > 0 ? { fromRefs } : {}),
    mediaCount: typeof raw.mediaCount === "number" ? raw.mediaCount : (assetCids?.length ?? 0),
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : Date.now(),
    ...(deckSections && deckSections.length > 0 ? { deckSections } : {}),
    ...(assetCids && assetCids.length > 0 ? { assetCids } : {}),
    ...(assets && assets.length > 0 ? { assets } : {}),
    ...(typeof raw.pairedDraftId === "string" && raw.pairedDraftId ? { pairedDraftId: raw.pairedDraftId } : {}),
  };
}

function parsePosted(raw: unknown): CityPostedNote | null {
  if (!isRecord(raw) || typeof raw.key !== "string") return null;
  const receipts: CityPostedReceipt[] = Array.isArray(raw.receipts)
    ? raw.receipts
        .filter((r): r is Readonly<Record<string, unknown>> => isRecord(r) && typeof r.platform === "string" && typeof r.url === "string")
        .map((r) => ({
          platform: String(r.platform),
          url: String(r.url),
          ...(typeof r.handle === "string" ? { handle: r.handle } : {}),
          ...(r.owner === "city" || r.owner === "me" || r.owner === "delegated" ? { owner: r.owner } : {}),
        }))
    : [];
  const fromRefs = Array.isArray(raw.fromRefs) ? raw.fromRefs.filter((x): x is string => typeof x === "string") : undefined;
  return {
    key: raw.key,
    at: typeof raw.at === "number" ? raw.at : 0,
    title: typeof raw.title === "string" ? raw.title : "Published",
    excerpt: typeof raw.excerpt === "string" ? raw.excerpt : "",
    ...(typeof raw.eventId === "string" ? { eventId: raw.eventId } : {}),
    ...(fromRefs && fromRefs.length > 0 ? { fromRefs } : {}),
    receipts,
  };
}

function parseAsset(raw: unknown): AssetRef | undefined {
  if (!isRecord(raw) || typeof raw.cid !== "string" || typeof raw.name !== "string" || typeof raw.mime !== "string") {
    return undefined;
  }
  const fallbackUrl = resolvePageAssetUrl(`/.well-known/pol-social/media/${raw.cid}.jpg`);
  const resolvedUrl =
    isRecord(raw.source) && raw.source.kind === "url" && typeof raw.source.url === "string"
      ? resolvePageAssetUrl(raw.source.url) || fallbackUrl
      : fallbackUrl;
  return {
    cid: raw.cid,
    name: raw.name,
    mime: raw.mime,
    size: typeof raw.size === "number" ? raw.size : 0,
    ...(typeof raw.width === "number" ? { width: raw.width } : {}),
    ...(typeof raw.height === "number" ? { height: raw.height } : {}),
    origin: raw.origin === "pod" ? "pod" : raw.origin === "local" ? "local" : "archive",
    ...(typeof raw.fromRef === "string" ? { fromRef: raw.fromRef } : {}),
    source: { kind: "url", url: resolvedUrl },
  };
}

function parseMaterial(raw: unknown): CityMaterialItem | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== "string" || typeof raw.ref !== "string" || typeof raw.title !== "string") {
    return null;
  }
  const pool = raw.pool === "private" ? "private" : "archive";
  const kind =
    raw.kind === "deck" || raw.kind === "audio" || raw.kind === "image" || raw.kind === "video" || raw.kind === "text"
      ? raw.kind
      : "text";
  const inlineQuotes = Array.isArray(raw.inlineQuotes)
    ? raw.inlineQuotes
        .filter((q): q is Readonly<Record<string, unknown>> => isRecord(q) && typeof q.text === "string" && typeof q.speaker === "string")
        .map((q) => ({
          speaker: String(q.speaker),
          timeMs: typeof q.timeMs === "number" ? q.timeMs : 0,
          ...(typeof q.timeLabel === "string" ? { timeLabel: q.timeLabel } : {}),
          text: String(q.text),
          ...(typeof q.marked === "boolean" ? { marked: q.marked } : {}),
        }))
    : undefined;
  const fallbackCid = typeof raw.cid === "string" ? raw.cid : typeof raw.fileCid === "string" ? raw.fileCid : undefined;
  const fallbackMime =
    typeof raw.mime === "string" ? raw.mime : typeof raw.fileMime === "string" ? raw.fileMime : "image/jpeg";
  const asset =
    parseAsset(raw.asset) ??
    (fallbackCid
      ? {
          cid: fallbackCid,
          name: raw.title || "media.jpg",
          mime: fallbackMime,
          size: typeof raw.size === "number" ? raw.size : 0,
          origin: pool === "private" ? "pod" : "archive",
          fromRef: raw.ref,
          source: {
            kind: "url",
            url: resolvePageAssetUrl(`/.well-known/pol-social/media/${fallbackCid}.jpg`),
          },
        }
      : undefined);
  const inferredThumbCid =
    typeof raw.thumbCid === "string" && raw.thumbCid
      ? raw.thumbCid
      : asset && (asset.mime.startsWith("image/") || kind === "image")
        ? asset.cid
        : undefined;
  const inferredThumbMime =
    typeof raw.thumbMime === "string" && raw.thumbMime
      ? raw.thumbMime
      : asset && (asset.mime.startsWith("image/") || kind === "image")
        ? asset.mime
        : undefined;

  return {
    id: raw.id,
    ref: raw.ref,
    pool,
    kind,
    title: raw.title,
    ...(typeof raw.at === "number" ? { at: raw.at } : {}),
    ...(typeof raw.authorName === "string" ? { authorName: raw.authorName } : {}),
    ...(typeof raw.eventId === "string" ? { eventId: raw.eventId } : {}),
    ...(typeof raw.eventTitle === "string" ? { eventTitle: raw.eventTitle } : {}),
    ...(typeof raw.collectionId === "string" ? { collectionId: raw.collectionId } : {}),
    ...(typeof raw.collectionTitle === "string" ? { collectionTitle: raw.collectionTitle } : {}),
    ...(typeof raw.deckPages === "number" ? { deckPages: raw.deckPages } : {}),
    ...(typeof raw.excerpt === "string" ? { excerpt: raw.excerpt } : {}),
    ...(inferredThumbCid ? { thumbCid: inferredThumbCid } : {}),
    ...(inferredThumbMime ? { thumbMime: inferredThumbMime } : {}),
    ...(asset ? { asset } : {}),
    ...(inlineQuotes && inlineQuotes.length > 0 ? { inlineQuotes } : {}),
  };
}

export default defineContentScript({
  matches: ["https://zuchiangmai.com/*", "https://*.zuzalu.ink/*", "http://127.0.0.1/*"],
  runAt: "document_idle",
  main() {
    const pendingRpc = new Map<string, PendingRpc>();
    let seq = 0;

    document.documentElement.dataset.zupostExtension = chrome.runtime.getManifest().version;

    const callCityRpc = (type: string, extra: Readonly<Record<string, unknown>>): Promise<Readonly<Record<string, unknown>>> =>
      new Promise((resolve) => {
        const reqId = `zupost-rpc-${Date.now()}-${++seq}`;
        const timer = setTimeout(() => {
          pendingRpc.delete(reqId);
          resolve({ ok: false, error: "City bridge timed out." });
        }, 12_000);
        pendingRpc.set(reqId, { resolve, timer });
        window.postMessage(
          {
            channel: BRIDGE_CHANNEL,
            direction: "from-extension",
            type,
            reqId,
            ...extra,
          },
          window.location.origin,
        );
      });

    window.addEventListener("message", (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      if (!isRecord(event.data)) return;
      const msg = event.data;
      if (msg.channel !== BRIDGE_CHANNEL || msg.direction !== "from-city") return;

      if (msg.type === "ZUPOST_CITY_STATE" && isRecord(msg.payload)) {
        const session = parseSession(msg.payload.session);
        if (!session) return;
        const rawMats = Array.isArray(msg.payload.materials) ? msg.payload.materials : [];
        const materials = rawMats.map(parseMaterial).filter((m): m is CityMaterialItem => m !== null);
        const entities = (Array.isArray(msg.payload.entities) ? msg.payload.entities : [])
          .map(parseEntity)
          .filter((e): e is CityEntityOption => e !== null);
        const events = (Array.isArray(msg.payload.events) ? msg.payload.events : [])
          .map(parseEvent)
          .filter((e): e is CityEventOption => e !== null);
        const drafts = (Array.isArray(msg.payload.drafts) ? msg.payload.drafts : [])
          .map(parseDraft)
          .filter((d): d is CityDraftSummary => d !== null);
        const posted = (Array.isArray(msg.payload.posted) ? msg.payload.posted : [])
          .map(parsePosted)
          .filter((p): p is CityPostedNote => p !== null);

        chrome.runtime
          .sendMessage({
            type: "BRIDGE_SYNC_CITY",
            session,
            entities,
            events,
            drafts,
            posted,
            materials,
          })
          .catch(() => {});
        return;
      }

      if (msg.type === "ZUPOST_OPEN_STUDIO") {
        chrome.runtime
          .sendMessage({
            type: "OPEN_STUDIO",
            ...(typeof msg.eventId === "string" ? { eventId: msg.eventId } : {}),
            ...(typeof msg.draftId === "string" ? { draftId: msg.draftId } : {}),
          })
          .catch(() => {});
        return;
      }

      if (msg.type === "ZUPOST_RPC_RESULT" && typeof msg.reqId === "string") {
        const hit = pendingRpc.get(msg.reqId);
        if (!hit) return;
        clearTimeout(hit.timer);
        pendingRpc.delete(msg.reqId);
        hit.resolve({
          ok: Boolean(msg.ok),
          ...(msg.data !== undefined ? { data: msg.data } : {}),
          ...(typeof msg.error === "string" ? { error: msg.error } : {}),
        });
      }
    });

    chrome.runtime.onMessage.addListener((rawMsg: unknown, _sender, sendResponse) => {
      if (!isRecord(rawMsg) || typeof rawMsg.type !== "string") return false;
      if (rawMsg.type === "CITY_PULL_STATE") {
        window.postMessage(
          {
            channel: BRIDGE_CHANNEL,
            direction: "from-extension",
            type: "ZUPOST_REQUEST_CITY_STATE",
          },
          window.location.origin,
        );
        sendResponse({ ok: true });
        return false;
      }
      if (rawMsg.type === "CITY_RPC_READ_BLOB" && typeof rawMsg.cid === "string") {
        void callCityRpc("ZUPOST_READ_BLOB", {
          cid: rawMsg.cid,
          ...(typeof rawMsg.mime === "string" ? { mime: rawMsg.mime } : {}),
          ...(typeof rawMsg.maxDim === "number" ? { maxDim: rawMsg.maxDim } : {}),
        }).then(sendResponse);
        return true;
      }
      if (rawMsg.type === "CITY_RPC_UPSERT_RECEIPT" && isRecord(rawMsg.payload)) {
        void callCityRpc("ZUPOST_UPSERT_RECEIPT", { payload: rawMsg.payload }).then(sendResponse);
        return true;
      }
      return false;
    });

    window.dispatchEvent(new CustomEvent("zupost:ready"));
    window.postMessage(
      {
        channel: BRIDGE_CHANNEL,
        direction: "from-extension",
        type: "ZUPOST_REQUEST_CITY_STATE",
      },
      window.location.origin,
    );
  },
});
