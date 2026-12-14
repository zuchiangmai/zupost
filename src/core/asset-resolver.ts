import type { AspectSlot, AssetRef, PolDataIdentityBridge } from "../contracts/composer.ts";
import { selectBestAspectSource } from "./format-engine.ts";

export class StreamAssetUnsupportedError extends Error {
  readonly streamId: string;

  constructor(streamId: string) {
    super(`Large media stream "${streamId}" requires the v2 chunked uploader.`);
    this.name = "StreamAssetUnsupportedError";
    this.streamId = streamId;
  }
}

const LOCAL_MEDIA_CACHE_NAME = "zupost-media-v1";
const LOCAL_MEDIA_URL_PREFIX = "https://zupost.local/media/";

function coerceInlineBytes(raw: unknown): Uint8Array | undefined {
  if (raw instanceof Uint8Array) {
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    return copy;
  }
  if (Array.isArray(raw)) {
    return new Uint8Array(raw.map((v) => (typeof v === "number" ? v : 0)));
  }
  if (typeof raw === "object" && raw !== null) {
    const entries = Object.entries(raw)
      .filter(([k, v]) => /^\d+$/.test(k) && typeof v === "number")
      .sort((a, b) => Number(a[0]) - Number(b[0]));
    if (entries.length > 0) {
      return new Uint8Array(entries.map(([, v]) => Number(v)));
    }
  }
  return undefined;
}

async function readLocalCachedBlob(url: string): Promise<Blob | undefined> {
  if (typeof caches === "undefined") return undefined;
  try {
    const store = await caches.open(LOCAL_MEDIA_CACHE_NAME);
    const hit = await store.match(url);
    if (!hit) return undefined;
    const blob = await hit.blob();
    return blob.size > 0 ? blob : undefined;
  } catch {
    return undefined;
  }
}

function decodeDataUrlToFile(dataUrl: string, fallbackName: string, fallbackMime: string): File | undefined {
  const commaIdx = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:") || commaIdx < 0) return undefined;
  const header = dataUrl.slice(5, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mime = header.split(";")[0]?.trim() || fallbackMime;
  if (header.includes(";base64")) {
    const bin = atob(body.replace(/\s+/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], fallbackName, { type: mime });
  }
  const decoded = decodeURIComponent(body);
  return new File([decoded], fallbackName, { type: mime });
}

export async function resolveAssetToFile(
  ref: AssetRef,
  preferredAspect?: AspectSlot,
  bridge?: Pick<PolDataIdentityBridge, "readBlobBytes">,
): Promise<File> {
  const chosen = selectBestAspectSource(ref, preferredAspect);
  if (chosen.kind === "inline") {
    const bytes = coerceInlineBytes(chosen.bytes);
    if (bytes && bytes.byteLength > 0) {
      const safe = new Uint8Array(bytes.byteLength);
      safe.set(bytes);
      return new File([safe], ref.name, { type: ref.mime });
    }
  }
  if (chosen.kind === "stream") {
    throw new StreamAssetUnsupportedError(chosen.streamId);
  }
  if (chosen.kind === "url" && chosen.url.startsWith("data:")) {
    const inlineFile = decodeDataUrlToFile(chosen.url, ref.name, ref.mime);
    if (inlineFile) return inlineFile;
  }
  if (chosen.kind === "url" && chosen.url.startsWith(LOCAL_MEDIA_URL_PREFIX)) {
    const cachedBlob = await readLocalCachedBlob(chosen.url);
    if (cachedBlob) {
      return new File([cachedBlob], ref.name, { type: cachedBlob.type || ref.mime });
    }
  }
  const isExternalUrl = ref.cid.startsWith("ext-img-");
  if (bridge && !isExternalUrl) {
    const bridgedBytes = await bridge.readBlobBytes(ref.cid, ref.origin === "pod" ? "pod" : "archive");
    if (bridgedBytes) {
      const copy = new Uint8Array(bridgedBytes.byteLength);
      copy.set(bridgedBytes);
      return new File([copy], ref.name, { type: ref.mime });
    }
  }
  if (chosen.kind !== "url" || chosen.url.startsWith(LOCAL_MEDIA_URL_PREFIX)) {
    throw new Error(`Couldn’t load media "${ref.name}".`);
  }
  const response = await fetch(chosen.url);
  if (!response.ok) {
    throw new Error(`Couldn’t load media "${ref.name}".`);
  }
  const blob = await response.blob();
  return new File([blob], ref.name, { type: blob.type || ref.mime });
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  return uint8ToBase64(new Uint8Array(buf));
}

export interface SerializedFileTransfer {
  readonly name: string;
  readonly mime: string;
  readonly base64: string;
}

export async function serializeFileForPage(file: File): Promise<SerializedFileTransfer> {
  if (/^image\/svg\+xml/i.test(file.type) || /\.svg$/i.test(file.name)) {
    throw new Error("Render the slide as an image before preparing this draft.");
  }
  return {
    name: file.name,
    mime: file.type || "application/octet-stream",
    base64: await fileToBase64(file),
  };
}
