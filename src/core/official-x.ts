import type { AssetRef, ChannelOverride, CitySchedulableAccount, PublishWork } from "../contracts/composer.ts";
import {
  XDraftNotSent,
  verifiedDraftReceipt,
  type XDraftBlock,
  type XDraftMedia,
  type XDraftReceipt,
  type XDraftRequest,
} from "./x-draft-rpc.ts";
import { fileToBase64, resolveAssetToFile } from "./asset-resolver.ts";
import { normalizeHandle, X_HANDLE } from "./channel-settings.ts";
import { resolveDeliveryForChannel } from "./format-engine.ts";

export function matchXAccount(
  accounts: readonly CitySchedulableAccount[],
  entity: string,
  handle: string,
): XDraftRequest["target"] | undefined {
  if (!X_HANDLE.test(handle.trim()) || !entity || entity.startsWith("local-entity:")) return;
  const hits = accounts.filter(
    (a) =>
      a.platform === "x" &&
      a.entityIds.includes(entity) &&
      normalizeHandle(a.handle).toLowerCase() === normalizeHandle(handle).toLowerCase(),
  );
  const a = hits[0];
  if (hits.length !== 1 || !a?.id || (a.owner === "delegated") !== Boolean(a.holder)) return;
  return { platform: "x", account: a.id, owner: a.owner, ...(a.holder ? { holder: a.holder } : {}) };
}

function sameSource(a: AssetRef["source"], b: AssetRef["source"]): boolean {
  if (a === b) return true;
  if (a.kind === "url") return b.kind === "url" && a.url === b.url;
  if (a.kind === "stream") return b.kind === "stream" && a.streamId === b.streamId;
  return (
    b.kind === "inline" && a.bytes.length === b.bytes.length && a.bytes.every((byte, index) => byte === b.bytes[index])
  );
}

async function encodeImage(asset: AssetRef): Promise<XDraftMedia> {
  const { cid, mime } = asset;
  const allowed = /^image\/(?:jpeg|png|webp|gif)$/;
  if (!cid.trim() || cid.length > 256 || !allowed.test(mime)) throw new Error("Check the source image and alt text.");
  const image = { cid, mime };
  if (
    (asset.origin === "archive" || asset.origin === "pod") &&
    !/^(local-|deck-slide-|quote-|ext-img-)/.test(cid) &&
    asset.source.kind === "url" &&
    !/^(data:|blob:|https:\/\/zupost\.local\/)/.test(asset.source.url)
  )
    return image;
  const file = await resolveAssetToFile(asset);
  if (!file.size || file.size > 5 * 1024 * 1024 || !allowed.test(file.type))
    throw new Error("Check the image format and size.");
  return { ...image, mime: file.type, bytesBase64: await fileToBase64(file) };
}

function richText(el: Element): string {
  const unsupported = new Error("Check unsupported formatting in this article before saving to X.");
  const list = el.matches("ol,ul");
  if (list && Array.from(el.childNodes).some((n) => n.nodeName !== "LI" && n.textContent?.trim())) throw unsupported;
  for (const node of [el, ...Array.from(el.querySelectorAll("*"))]) {
    if (node.tagName === "LI" && (!list || node.parentElement !== el)) throw unsupported;
    if (node !== el && node.matches("ul,ol,blockquote,h1,h2,h3,h4,h5,h6,div")) throw unsupported;
    if (node.tagName === "A" && !/^https?:\/\/[^/\s]+/i.test(node.getAttribute("href") ?? "")) throw unsupported;
    for (const attr of Array.from(node.attributes)) {
      if (node.tagName !== "A" || attr.name !== "href") node.removeAttribute(attr.name);
    }
  }
  for (const paragraph of Array.from(el.querySelectorAll("p"))) {
    if (!paragraph.parentElement?.matches("blockquote,li")) throw unsupported;
    if (paragraph.nextElementSibling) paragraph.after(el.ownerDocument.createElement("br"));
    paragraph.replaceWith(...Array.from(paragraph.childNodes));
  }
  const clone = el.cloneNode(true) as Element;
  for (const br of Array.from(clone.querySelectorAll("br"))) br.replaceWith("\n");
  if (list)
    return Array.from(clone.children, (item) => item.textContent?.trim())
      .join("\n")
      .trim();
  return clone.textContent?.trim() ?? "";
}

export async function buildXDraft(work: PublishWork, override?: ChannelOverride): Promise<XDraftRequest["article"]> {
  const delivery = resolveDeliveryForChannel("x-article", work, override ? { override } : {});
  if (delivery.kind !== "article" || !delivery.title.trim()) throw new Error("Select a titled article.");
  const { title, subtitle, anchoredHtml, inlineFigures } = delivery;
  const lead = subtitle || delivery.lead;
  if (title.length > 250 || (subtitle?.length ?? 0) > 2000 || (delivery.lead?.length ?? 0) > 2000)
    throw new Error("Check the title and introduction length.");
  const source = work.kind === "article" ? work : work.kind === "short" ? work.pairedArticle : undefined;
  const raw = override?.bodyHtml ?? source?.cleanHtml ?? "";
  for (const match of raw.matchAll(/<([a-z][a-z0-9:-]*)\b/gi)) {
    if (
      !/^(p|div|section|article|header|footer|main|aside|address|ul|ol|li|h[1-6]|blockquote|strong|b|em|i|span|a|br)$/i.test(
        match[1] ?? "",
      )
    ) {
      throw new Error("Check unsupported formatting or missing media before saving to X.");
    }
  }
  const expectedImages = delivery.orderedFigures.reduce((total, fig) => total + 1 + (fig.gallery?.length ?? 0), 0);
  if (expectedImages !== inlineFigures.length) throw new Error("Check the placement of every image before saving.");
  const images = new Map<string, { asset: AssetRef; media: XDraftMedia }>();
  const image = async (asset: AssetRef) => {
    const old = images.get(asset.cid);
    if ((asset.alt?.length ?? 0) > 1000) throw new Error("An image description exceeds the limit.");
    if (old && (old.asset.mime !== asset.mime || !sameSource(old.asset.source, asset.source)))
      throw new Error("Conflicting image references.");
    const media = old?.media ?? (await encodeImage(asset));
    if (!old) images.set(asset.cid, { asset, media });
    return asset.alt ? { ...media, alt: asset.alt } : media;
  };
  const cover = delivery.cover ? await image(delivery.cover) : undefined;
  const blocks: XDraftBlock[] = [];
  const doc = new DOMParser().parseFromString(anchoredHtml, "text/html");
  let index = 0;
  let length = 0;
  for (const node of Array.from(doc.body.childNodes)) {
    const el = node.nodeType === 1 ? (node as Element) : undefined;
    const tag = el?.tagName ?? "";
    const text = el ? richText(el) : node.nodeType === 3 ? (node.textContent?.trim() ?? "") : "";
    const placement = inlineFigures[index];
    if (placement && text === placement.anchorToken && tag === "P") {
      const media = await image(placement.asset);
      const caption = placement.caption;
      if ((caption?.length ?? 0) > 1000) throw new Error("An image caption exceeds the limit.");
      blocks.push({ kind: "image", media, ...(caption ? { caption } : {}) });
      index++;
      continue;
    }
    if (
      /ZUPOSTIMG\d+/.test(text) ||
      el?.matches("img,figure,video,iframe,script,style") ||
      el?.querySelector("img,video,iframe,script,style")
    )
      throw new Error("Check unresolved media before saving.");
    if (tag === "HR") throw new Error("Remove the unsupported divider before saving to X.");
    if (!text) continue;
    const kind = /^H[1-6]$/.test(tag) ? "heading" : tag === "BLOCKQUOTE" ? "quote" : "paragraph";
    const html = el?.outerHTML;
    length += text.length;
    if (length > 100_000 || text.length > 50_000 || (html?.length ?? 0) > 75_000)
      throw new Error("Check the length of this article and its paragraphs.");
    blocks.push({ kind, text, ...(html ? { html } : {}) });
  }
  if (index !== inlineFigures.length || !blocks.length || blocks.length > 500)
    throw new Error("Check the article blocks and media.");
  if (subtitle && delivery.lead) {
    if (blocks.length === 500 || length + delivery.lead.length > 100_000)
      throw new Error("Check the article blocks and introduction.");
    blocks.unshift({ kind: "paragraph", text: delivery.lead });
  }
  return { title, ...(lead ? { lead } : {}), ...(cover ? { cover } : {}), blocks };
}

export type XDraftResult = {
  readonly state: "created" | "review" | "unknown" | "saving" | "failed";
  readonly url?: string;
  readonly detail?: string;
};

type SavedEntry =
  | { readonly digest: string; readonly url?: string; readonly review?: undefined }
  | { readonly review: true; readonly url?: string };
type Journal = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function draftKey(
  req: Pick<XDraftRequest, "cityHost" | "viewerDid" | "cityDid" | "sourceId" | "target">,
): string {
  return (
    "zupost.xdraft.1." + JSON.stringify([req.cityHost, req.cityDid, req.viewerDid, req.sourceId, req.target.account])
  );
}

export function readDraft(storage: Journal, key: string): SavedEntry | undefined {
  const saved = storage.getItem(key);
  if (saved === null) return;
  const entry = JSON.parse(saved);
  if (entry?.review === true) {
    if (entry.url === undefined) return { review: true };
    if (typeof entry.url === "string" && /^https:\/\/(?:x|twitter)\.com\/compose\/articles\/edit\/[1-9]\d*$/.test(entry.url))
      return { review: true, url: entry.url };
    throw new Error("Check the existing article in X Drafts.");
  }
  if (
    typeof entry?.digest !== "string" ||
    !/^[a-f0-9]{64}$/.test(entry.digest) ||
    (entry.url !== undefined &&
      (typeof entry.url !== "string" || !/^https:\/\/x\.com\/compose\/articles\/edit\/[1-9]\d*$/.test(entry.url)))
  ) {
    throw new Error("Check X Drafts. This draft record could not be read.");
  }
  return { digest: entry.digest, ...(entry.url ? { url: entry.url } : {}) };
}

export async function saveOneDraft(
  req: XDraftRequest,
  storage: Journal,
  send: (request: XDraftRequest) => Promise<XDraftReceipt>,
  resume = false,
  checkExisting = false,
): Promise<XDraftResult> {
  const key = draftKey(req);
  const digest = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(req.article)))),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
  const issue = async (): Promise<XDraftResult> => {
    let prior: SavedEntry | undefined;
    try {
      prior = readDraft(storage, key);
    } catch {
      return { state: "review", detail: "Check X Drafts. This draft record could not be read." };
    }
    if (prior?.review) return { state: "review", ...(prior.url ? { url: prior.url } : {}) };
    if (prior?.digest && prior.digest !== digest) return { state: "review", ...(prior.url ? { url: prior.url } : {}) };
    if (prior?.url) return { state: "created", url: prior.url };
    if (prior && !resume) return { state: "unknown" };
    storage.setItem(key, JSON.stringify({ digest }));
    if (checkExisting && !prior) return { state: "unknown" };
    try {
      const { url } = verifiedDraftReceipt(req, await send(req));
      storage.setItem(key, JSON.stringify({ digest, url }));
      return { state: "created", url };
    } catch (e) {
      const detail = e instanceof Error ? e.message : "Check X Drafts.";
      if (!prior && e instanceof XDraftNotSent) {
        storage.removeItem(key);
        return { state: "failed", detail };
      }
      return { state: "unknown", detail };
    }
  };
  return typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request(key, issue) : issue();
}
