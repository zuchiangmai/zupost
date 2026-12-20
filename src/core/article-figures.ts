import type { ArticleFigure, AssetRef } from "../contracts/composer.ts";

export const TOP_BLOCK_REGEX =
  /<hr\b[^>]*>|<(figure|h[1-6]|blockquote|ul|ol|pre|table|dl|p)\b[^>]*>[\s\S]*?<\/\1>|<img\b[^>]*\/?>/gi;

const IMG_TAG_REGEX = /<img\b[^>]*\/?>/gi;
const FIGCAPTION_REGEX = /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i;

export interface AnchoredFigurePlacement {
  readonly anchorToken: string;
  readonly blockIndex: number;
  readonly asset: AssetRef;
  readonly caption?: string;
}

export function makeFigureAnchorToken(index: number): string {
  return `ZUPOSTIMG${String(index).padStart(3, "0")}`;
}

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

function articleBlocks(html: string): string[] {
  const source = html.replace(/<!--[\s\S]*?-->|<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  const blocks: string[] = [];
  const appendProse = (fragment: string): void => {
    for (const part of fragment.split(/<\/?(?:div|section|article|header|footer|main|aside|address)\b[^>]*>/i)) {
      if (stripTagsToText(part)) blocks.push("<p>" + part.trim() + "</p>");
    }
  };
  let end = 0;
  for (const match of source.matchAll(TOP_BLOCK_REGEX)) {
    if (match.index > end) appendProse(source.slice(end, match.index));
    blocks.push(match[0]);
    end = match.index + match[0].length;
  }
  if (end < source.length) appendProse(source.slice(end));
  return blocks;
}

function hashExternalUrl(value: string): string {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function inferMimeFromUrl(src: string): string {
  const dataMatch = /^data:(image\/[a-z0-9.+-]+)[;,]/i.exec(src);
  if (dataMatch?.[1]) return dataMatch[1].toLowerCase();
  if (/\.png(?:$|[?#])/i.test(src) || /wx_fmt=png/i.test(src)) return "image/png";
  if (/\.webp(?:$|[?#])/i.test(src) || /wx_fmt=webp/i.test(src)) return "image/webp";
  if (/\.gif(?:$|[?#])/i.test(src) || /wx_fmt=gif/i.test(src)) return "image/gif";
  return "image/jpeg";
}

function extForMime(mime: string): string {
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  return "jpg";
}

function inferCidFromUrl(src: string): string {
  const localMatch = /https:\/\/zupost\.local\/media\/([^\/?#]+)/i.exec(src);
  if (localMatch?.[1]) return decodeURIComponent(localMatch[1]);
  const cityMatch = /\/\.well-known\/pol-social\/media\/([^\/.?#]+)/i.exec(src);
  if (cityMatch?.[1]) return decodeURIComponent(cityMatch[1]);
  if (
    src.startsWith("https://") ||
    src.startsWith("http://") ||
    (src.startsWith("data:image/") && !src.startsWith("data:image/svg+xml"))
  ) {
    return `ext-img-${hashExternalUrl(src)}`;
  }
  return "";
}

function buildFallbackAsset(
  cid: string,
  alt: string,
  src: string,
  cityHost = "zuchiangmai.com",
): AssetRef {
  const isLocal = cid.startsWith("deck-slide-") || cid.startsWith("local-");
  const isExternal = cid.startsWith("ext-img-");
  const cleanHost = cityHost.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "") || "zuchiangmai.com";
  const mime = isExternal ? inferMimeFromUrl(src) : "image/jpeg";
  const ext = extForMime(mime);
  const url = isLocal
    ? `https://zupost.local/media/${encodeURIComponent(cid)}`
    : isExternal || ((src.startsWith("https://") || src.startsWith("http://")) && !src.startsWith("https://zupost.local/"))
      ? src
      : `https://${cleanHost}/.well-known/pol-social/media/${encodeURIComponent(cid)}.jpg`;

  return {
    cid,
    name: alt && /\.(?:jpe?g|png|webp|gif)$/i.test(alt) ? alt : `${alt || cid}.${ext}`,
    mime,
    size: 0,
    origin: isLocal || isExternal ? "local" : "archive",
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

export function buildAnchoredArticleHtml(
  cleanHtml: string,
  figures: readonly ArticleFigure[],
  excludedCids?: readonly string[],
  reservedText = "",
): {
  readonly anchoredHtml: string;
  readonly placements: readonly AnchoredFigurePlacement[];
} {
  const blocked = new Set(excludedCids ?? []);
  const expanded: Array<{ readonly blockIndex: number; readonly asset: AssetRef; readonly caption?: string }> = [];
  for (const fig of figures) {
    if (!blocked.has(fig.asset.cid)) {
      expanded.push({
        blockIndex: fig.blockIndex,
        asset: fig.asset,
        ...(fig.caption ? { caption: fig.caption } : {}),
      });
    }
    if (fig.gallery) {
      for (const extra of fig.gallery) {
        if (!blocked.has(extra.cid)) {
          expanded.push({ blockIndex: fig.blockIndex, asset: extra });
        }
      }
    }
  }

  if (expanded.length === 0) {
    return { anchoredHtml: cleanHtml, placements: [] };
  }

  const blocks = articleBlocks(cleanHtml).filter((block) => !/^<(?:figure|img)\b/i.test(block));
  const bodyText = cleanHtml.replace(/<[^>]+>/g, "").replace(/&#(x[\da-f]+|\d+);/gi, (entity, code: string) => {
    const value = /^x/i.test(code) ? parseInt(code.slice(1), 16) : Number(code);
    return value <= 0x10ffff ? String.fromCodePoint(value) : entity;
  });
  const reserved = [bodyText, reservedText, ...expanded.map((item) => item.caption)].join("\n").replace(/[\s\u200b\ufeff]/g, "");
  let nextToken = 0;

  const beforeFirst: Array<{ readonly asset: AssetRef; readonly caption?: string; readonly blockIndex: number }> = [];
  const afterByBlock = new Map<number, Array<{ readonly asset: AssetRef; readonly caption?: string; readonly blockIndex: number }>>();

  const maxIdx = Math.max(0, blocks.length - 1);
  for (const item of expanded) {
    if (item.blockIndex < 0 || blocks.length === 0) {
      beforeFirst.push(item);
      continue;
    }
    const clamped = Math.min(maxIdx, item.blockIndex);
    const list = afterByBlock.get(clamped) ?? [];
    list.push(item);
    afterByBlock.set(clamped, list);
  }

  const htmlOut: string[] = [];
  const placements: AnchoredFigurePlacement[] = [];

  const pushFigureAnchor = (item: { readonly blockIndex: number; readonly asset: AssetRef; readonly caption?: string }): void => {
    let anchorToken = makeFigureAnchorToken(nextToken++);
    while (reserved.includes(anchorToken)) anchorToken = makeFigureAnchorToken(nextToken++);
    placements.push({
      anchorToken,
      blockIndex: item.blockIndex,
      asset: item.asset,
      ...(item.caption ? { caption: item.caption } : {}),
    });
    htmlOut.push(`<p>${anchorToken}</p>`);
  };

  for (const item of beforeFirst) {
    pushFigureAnchor(item);
  }

  for (let i = 0; i < blocks.length; i += 1) {
    const blk = blocks[i];
    if (blk) htmlOut.push(blk);
    const afterList = afterByBlock.get(i);
    if (afterList) {
      for (const item of afterList) {
        pushFigureAnchor(item);
      }
    }
  }

  return {
    anchoredHtml: htmlOut.join(""),
    placements,
  };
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
  readonly anchoredHtml: string;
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
    return { cleanHtml: "", anchoredHtml: "", figures: [], blockCount: 0 };
  }

  const cleanBlocks: string[] = [];
  const pendingInlineFigures: Array<{
    readonly afterTextBlockCount: number;
    readonly asset: AssetRef;
    readonly caption?: string;
  }> = [];
  const inlineUsedCids = new Set<string>();

  const matches = articleBlocks(sourceHtml);
  if (matches.length > 0) {
    for (const blockHtml of matches) {
      const captionMatch = FIGCAPTION_REGEX.exec(blockHtml);
      const figCaptionText = captionMatch?.[1] ? stripTagsToText(captionMatch[1]) : "";
      const imgTags = blockHtml.match(IMG_TAG_REGEX) ?? [];

      for (const imgTag of imgTags) {
        const attrCid = readHtmlAttr(imgTag, "data-cid");
        const rawSrc = readHtmlAttr(imgTag, "src");
        const dataSrc = readHtmlAttr(imgTag, "data-src") || readHtmlAttr(imgTag, "data-original");
        const src = dataSrc && (!rawSrc || rawSrc.startsWith("data:image/svg+xml")) ? dataSrc : rawSrc || dataSrc;
        const alt = stripTagsToText(readHtmlAttr(imgTag, "alt") || readHtmlAttr(imgTag, "title"));
        const caption = figCaptionText || stripTagsToText(readHtmlAttr(imgTag, "data-caption"));
        const cid = attrCid || inferCidFromUrl(src);
        if (!cid) continue;
        const resolvedAsset =
          assetByCid.get(cid) ?? buildFallbackAsset(cid, alt, src, input.cityHost);
        inlineUsedCids.add(resolvedAsset.cid);
        pendingInlineFigures.push({
          afterTextBlockCount: cleanBlocks.length,
          asset: alt && alt !== resolvedAsset.name && alt !== resolvedAsset.alt
            ? { ...resolvedAsset, alt }
            : resolvedAsset,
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
    for (const block of articleBlocks(stripExtensionLocalImagesFromHtml(input.fallbackHtml))) {
      if (stripTagsToText(block)) cleanBlocks.push(block);
    }
  }

  const maxBlockIndex = Math.max(0, cleanBlocks.length - 1);
  const inlineFigures: ArticleFigure[] = pendingInlineFigures.map((item) => ({
    blockIndex: cleanBlocks.length === 0 ? 0 : Math.min(maxBlockIndex, item.afterTextBlockCount - 1),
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

  const cleanHtml = cleanBlocks.join("");

  if (inlineFigures.length > 0) {
    const tailFigures: ArticleFigure[] = unplacedAssets.map((asset) => ({
      blockIndex: maxBlockIndex,
      asset,
    }));
    const allFigures = [...inlineFigures, ...tailFigures];
    const { anchoredHtml } = buildAnchoredArticleHtml(cleanHtml, allFigures);
    return {
      cleanHtml,
      anchoredHtml,
      figures: allFigures,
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

  const { anchoredHtml } = buildAnchoredArticleHtml(cleanHtml, distributedFigures);
  return {
    cleanHtml,
    anchoredHtml,
    figures: distributedFigures,
    blockCount: cleanBlocks.length,
  };
}
