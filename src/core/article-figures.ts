import type { ArticleFigure, AssetRef } from "../contracts/composer.ts";

const TOP_BLOCK_REGEX =
  /<hr\b[^>]*>|<(figure|h1|h2|h3|blockquote|ul|ol|p)\b[^>]*>[\s\S]*?<\/\1>|<img\b[^>]*\/?>/gi;

const IMG_TAG_REGEX = /<img\b[^>]*\/?>/gi;
const FIGCAPTION_REGEX = /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i;

function readHtmlAttr(tag: string, attrName: string): string {
  const doubleMatch = new RegExp(`\\b${attrName}\\s*=\\s*"([^"]*)"`, "i").exec(tag);
  if (doubleMatch && doubleMatch[1] !== undefined) return doubleMatch[1].trim();
  const singleMatch = new RegExp(`\\b${attrName}\\s*=\\s*'([^']*)'`, "i").exec(tag);
  if (singleMatch && singleMatch[1] !== undefined) return singleMatch[1].trim();
  return "";
}

function stripTagsToText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function inferCidFromUrl(src: string): string {
  const localMatch = /https:\/\/zupost\.local\/media\/([^\/?#]+)/i.exec(src);
  if (localMatch?.[1]) return decodeURIComponent(localMatch[1]);
  const cityMatch = /\/\.well-known\/pol-social\/media\/([^\/.?#]+)/i.exec(src);
  if (cityMatch?.[1]) return decodeURIComponent(cityMatch[1]);
  return "";
}

function buildFallbackAsset(
  cid: string,
  alt: string,
  src: string,
  cityHost = "zuchiangmai.com",
): AssetRef {
  const isLocal = cid.startsWith("deck-slide-") || cid.startsWith("local-");
  const cleanHost = cityHost.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "") || "zuchiangmai.com";
  const url = isLocal
    ? `https://zupost.local/media/${encodeURIComponent(cid)}`
    : src.startsWith("https://") && !src.startsWith("https://zupost.local/")
      ? src
      : `https://${cleanHost}/.well-known/pol-social/media/${encodeURIComponent(cid)}.jpg`;

  return {
    cid,
    name: alt && /\.(?:jpe?g|png|webp)$/i.test(alt) ? alt : `${alt || cid}.jpg`,
    mime: "image/jpeg",
    size: 0,
    origin: isLocal ? "local" : "archive",
    source: { kind: "url", url },
  };
}

export function stripExtensionLocalImagesFromHtml(html: string): string {
  if (!html) return "";
  return html
    .replace(/<figure\b[^>]*>[\s\S]*?<\/figure>/gi, "")
    .replace(/<img\b[^>]*\/?>/gi, "")
    .replace(/<p\b[^>]*>\s*(?:<br\s*\/?>\s*)*<\/p>/gi, "")
    .trim();
}

export interface ExtractArticleFiguresInput {
  readonly rawHtml: string;
  readonly fallbackHtml: string;
  readonly attachedMedia: readonly AssetRef[];
  readonly coverAsset?: AssetRef;
  readonly cityHost?: string;
}

export interface ExtractedArticleFiguresResult {
  readonly cleanHtml: string;
  readonly figures: readonly ArticleFigure[];
  readonly blockCount: number;
}

export function extractInlineFiguresFromHtml(
  input: ExtractArticleFiguresInput,
): ExtractedArticleFiguresResult {
  const assetByCid = new Map<string, AssetRef>();
  if (input.coverAsset) {
    assetByCid.set(input.coverAsset.cid, input.coverAsset);
  }
  for (const asset of input.attachedMedia) {
    if (!assetByCid.has(asset.cid)) {
      assetByCid.set(asset.cid, asset);
    }
  }

  const sourceHtml = input.rawHtml.trim() || input.fallbackHtml.trim();
  if (!sourceHtml) {
    return { cleanHtml: "", figures: [], blockCount: 0 };
  }

  const cleanBlocks: string[] = [];
  const pendingInlineFigures: Array<{
    readonly afterTextBlockCount: number;
    readonly asset: AssetRef;
    readonly caption?: string;
  }> = [];
  const inlineUsedCids = new Set<string>();

  const matches = sourceHtml.match(TOP_BLOCK_REGEX);
  if (matches && matches.length > 0) {
    for (const blockHtml of matches) {
      const captionMatch = FIGCAPTION_REGEX.exec(blockHtml);
      const figCaptionText = captionMatch?.[1] ? stripTagsToText(captionMatch[1]) : "";
      const imgTags = blockHtml.match(IMG_TAG_REGEX) ?? [];

      for (const imgTag of imgTags) {
        const attrCid = readHtmlAttr(imgTag, "data-cid");
        const src = readHtmlAttr(imgTag, "src");
        const alt = readHtmlAttr(imgTag, "alt") || readHtmlAttr(imgTag, "title");
        const caption = figCaptionText || stripTagsToText(readHtmlAttr(imgTag, "data-caption"));
        const cid = attrCid || inferCidFromUrl(src);
        if (!cid) continue;
        const resolvedAsset =
          assetByCid.get(cid) ?? buildFallbackAsset(cid, alt, src, input.cityHost);
        inlineUsedCids.add(resolvedAsset.cid);
        pendingInlineFigures.push({
          afterTextBlockCount: cleanBlocks.length,
          asset: resolvedAsset,
          ...(caption ? { caption } : {}),
        });
      }

      if (/^<figure\b/i.test(blockHtml) || /^<img\b/i.test(blockHtml)) {
        continue;
      }

      const strippedBlock = blockHtml.replace(IMG_TAG_REGEX, "").trim();
      if (!/^<hr\b/i.test(strippedBlock) && stripTagsToText(strippedBlock).length === 0) {
        continue;
      }
      cleanBlocks.push(strippedBlock);
    }
  }

  if (cleanBlocks.length === 0 && input.fallbackHtml.trim()) {
    const fallbackMatches = stripExtensionLocalImagesFromHtml(input.fallbackHtml).match(TOP_BLOCK_REGEX);
    if (fallbackMatches) {
      for (const b of fallbackMatches) {
        if (stripTagsToText(b).length > 0) cleanBlocks.push(b);
      }
    }
  }

  const maxBlockIndex = Math.max(0, cleanBlocks.length - 1);
  const inlineFigures: ArticleFigure[] = pendingInlineFigures.map((item) => ({
    blockIndex: Math.min(maxBlockIndex, Math.max(0, item.afterTextBlockCount - 1)),
    asset: item.asset,
    ...(item.caption ? { caption: item.caption } : {}),
  }));

  const coverCid = input.coverAsset?.cid;
  const unplacedAssets: AssetRef[] = [];
  const seenUnplaced = new Set<string>();
  for (const asset of input.attachedMedia) {
    if (asset.cid === coverCid && input.attachedMedia.length > 0) continue;
    if (inlineUsedCids.has(asset.cid) || seenUnplaced.has(asset.cid)) continue;
    seenUnplaced.add(asset.cid);
    unplacedAssets.push(asset);
  }

  if (inlineFigures.length > 0) {
    const tailFigures: ArticleFigure[] = unplacedAssets.map((asset) => ({
      blockIndex: maxBlockIndex,
      asset,
    }));
    return {
      cleanHtml: cleanBlocks.join(""),
      figures: [...inlineFigures, ...tailFigures],
      blockCount: cleanBlocks.length,
    };
  }

  const distributedFigures: ArticleFigure[] = unplacedAssets.map((asset, index) => ({
    blockIndex:
      maxBlockIndex === 0
        ? 0
        : Math.min(
            maxBlockIndex,
            Math.max(0, Math.floor(((index + 1) * cleanBlocks.length) / (unplacedAssets.length + 1))),
          ),
    asset,
  }));

  return {
    cleanHtml: cleanBlocks.join(""),
    figures: distributedFigures,
    blockCount: cleanBlocks.length,
  };
}
