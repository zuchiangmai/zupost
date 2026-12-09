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

export async function resolveAssetToFile(
  ref: AssetRef,
  preferredAspect?: AspectSlot,
  bridge?: Pick<PolDataIdentityBridge, "readBlobBytes">,
): Promise<File> {
  const chosen = selectBestAspectSource(ref, preferredAspect);
  if (chosen.kind === "inline") {
    const copy = new Uint8Array(chosen.bytes.byteLength);
    copy.set(chosen.bytes);
    return new File([copy], ref.name, { type: ref.mime });
  }
  if (chosen.kind === "stream") {
    throw new StreamAssetUnsupportedError(chosen.streamId);
  }
  if (bridge && (ref.origin === "pod" || ref.origin === "archive")) {
    const bridgedBytes = await bridge.readBlobBytes(ref.cid, ref.origin);
    if (bridgedBytes) {
      const copy = new Uint8Array(bridgedBytes.byteLength);
      copy.set(bridgedBytes);
      return new File([copy], ref.name, { type: ref.mime });
    }
  }
  const response = await fetch(chosen.url);
  if (!response.ok) {
    throw new Error(`Couldn’t load media "${ref.name}".`);
  }
  const blob = await response.blob();
  return new File([blob], ref.name, { type: blob.type || ref.mime });
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Couldn’t encode "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export interface SerializedFileTransfer {
  readonly name: string;
  readonly mime: string;
  readonly base64: string;
}

export async function serializeFileForPage(file: File): Promise<SerializedFileTransfer> {
  return {
    name: file.name,
    mime: file.type || "application/octet-stream",
    base64: await fileToBase64(file),
  };
}
