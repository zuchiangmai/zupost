import type {
  ArticleFigure,
  ArticleWork,
  AspectSlot,
  AssetRef,
  AssetSource,
  ChannelId,
  ChannelOverride,
  PublishWork,
  ShortPostWork,
  ShortSegment,
  VideoWork,
} from "../contracts/composer.ts";

export const VIDEO_INLINE_LIMIT_BYTES = 15 * 1024 * 1024;

export interface ReverseImagePlacement {
  readonly blockIndex: number;
  readonly asset: AssetRef;
  readonly caption?: string;
}

export interface ResolvedArticleDelivery {
  readonly kind: "article";
  readonly title: string;
  readonly lead?: string;
  readonly cover?: AssetRef;
  readonly cleanHtml: string;
  readonly plainText: string;
  readonly reverseFigures: readonly ReverseImagePlacement[];
  readonly orderedFigures: readonly ArticleFigure[];
  readonly sourceRefs: readonly string[];
}

export interface ResolvedThreadDelivery {
  readonly kind: "thread";
  readonly title?: string;
  readonly segments: readonly ShortSegment[];
  readonly tags: readonly string[];
  readonly destinationSubtarget?: string;
  readonly sourceRefs: readonly string[];
}

export interface ResolvedCarouselDelivery {
  readonly kind: "carousel";
  readonly title?: string;
  readonly caption: string;
  readonly slides: readonly AssetRef[];
  readonly deckPdf?: AssetRef;
  readonly tags: readonly string[];
  readonly preferredAspect: AspectSlot;
  readonly destinationSubtarget?: string;
  readonly sourceRefs: readonly string[];
}

export interface ResolvedVideoDelivery {
  readonly kind: "video";
  readonly title: string;
  readonly description: string;
  readonly video: AssetRef;
  readonly cover?: AssetRef;
  readonly tags: readonly string[];
  readonly requiresStreamUpload: boolean;
  readonly sourceRefs: readonly string[];
}

export type ResolvedChannelDelivery =
  | ResolvedArticleDelivery
  | ResolvedThreadDelivery
  | ResolvedCarouselDelivery
  | ResolvedVideoDelivery;

export function selectBestAspectSource(ref: AssetRef, preferred?: AspectSlot): AssetSource {
  if (preferred && ref.aspectCrops?.[preferred]) {
    return ref.aspectCrops[preferred];
  }
  return ref.source;
}

export function collectAssetRefs(assets: readonly AssetRef[]): readonly string[] {
  const seen = new Set<string>();
  for (const a of assets) {
    if (a.fromRef) seen.add(a.fromRef);
  }
  return [...seen];
}

export function computeReverseImageInsertions(
  figures: readonly ArticleFigure[],
  excludedCids?: readonly string[],
): readonly ReverseImagePlacement[] {
  const blocked = new Set(excludedCids ?? []);
  const expanded: ReverseImagePlacement[] = [];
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
  return expanded.sort((a, b) => b.blockIndex - a.blockIndex);
}

export function buildArticlePayload(
  work: ArticleWork | ShortPostWork,
  override?: ChannelOverride,
): ResolvedArticleDelivery {
  const excluded = new Set(override?.excludedCids ?? []);
  if (work.kind === "short") {
    const mediaAssets: AssetRef[] = [];
    for (const seg of work.segments) {
      for (const m of seg.media) {
        if (!excluded.has(m.cid)) mediaAssets.push(m);
      }
    }
    const plainText = work.segments.map((s) => s.text.trim()).filter(Boolean).join("\n\n");
    const paragraphs = plainText
      .split(/\n{2,}/)
      .map((p) => `<p>${p.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>`)
      .join("");
    const orderedFigures: ArticleFigure[] = mediaAssets.slice(1).map((asset, idx) => ({
      blockIndex: idx + 1,
      asset,
    }));
    const cover = mediaAssets[0];
    const lead = override?.lead;
    return {
      kind: "article",
      title: override?.title ?? work.title ?? (work.segments[0]?.text.slice(0, 60) || "Untitled"),
      ...(lead ? { lead } : {}),
      ...(cover ? { cover } : {}),
      cleanHtml: override?.bodyHtml ?? paragraphs,
      plainText,
      reverseFigures: computeReverseImageInsertions(orderedFigures),
      orderedFigures,
      sourceRefs: collectAssetRefs(mediaAssets),
    };
  }
  const orderedFigures = work.figures.filter((f) => !excluded.has(f.asset.cid));
  const reverseFigures = computeReverseImageInsertions(work.figures, override?.excludedCids);
  const allAssets: AssetRef[] = [];
  if (work.cover && !excluded.has(work.cover.cid)) allAssets.push(work.cover);
  for (const fig of orderedFigures) {
    allAssets.push(fig.asset);
    if (fig.gallery) {
      for (const g of fig.gallery) {
        if (!excluded.has(g.cid)) allAssets.push(g);
      }
    }
  }
  const cover = work.cover && !excluded.has(work.cover.cid) ? work.cover : undefined;
  const lead = override?.lead ?? work.lead;
  return {
    kind: "article",
    title: override?.title ?? work.title,
    ...(lead ? { lead } : {}),
    ...(cover ? { cover } : {}),
    cleanHtml: override?.bodyHtml ?? work.cleanHtml,
    plainText: work.plainText,
    reverseFigures,
    orderedFigures,
    sourceRefs: collectAssetRefs(allAssets),
  };
}

export function splitTextIntoSegments(
  rawText: string,
  maxChars: number,
  numbered = true,
): readonly string[] {
  const clean = rawText.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  const budget = Math.max(60, numbered ? maxChars - 8 : maxChars);
  const paragraphs = clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const rawChunks: string[] = [];

  for (const para of paragraphs) {
    if (para.length <= budget) {
      const prev = rawChunks.at(-1);
      if (prev && prev.length + 2 + para.length <= budget) {
        rawChunks[rawChunks.length - 1] = `${prev}\n\n${para}`;
      } else {
        rawChunks.push(para);
      }
      continue;
    }
    const sentences = para.split(/(?<=[.!?。！？])\s+/);
    let current = "";
    for (const sentence of sentences) {
      const candidate = current ? `${current} ${sentence}` : sentence;
      if (candidate.length <= budget) {
        current = candidate;
      } else {
        if (current) rawChunks.push(current);
        if (sentence.length <= budget) {
          current = sentence;
        } else {
          let cursor = 0;
          while (cursor < sentence.length) {
            rawChunks.push(sentence.slice(cursor, cursor + budget).trim());
            cursor += budget;
          }
          current = "";
        }
      }
    }
    if (current) rawChunks.push(current);
  }

  if (!numbered || rawChunks.length <= 1) return rawChunks;
  const total = rawChunks.length;
  return rawChunks.map((chunk, idx) => `${idx + 1}/${total} ${chunk}`);
}

export function injectCanonicalLinkIntoTail(
  segments: readonly ShortSegment[],
  canonicalUrl: string | undefined,
  maxChars: number,
): readonly ShortSegment[] {
  if (!canonicalUrl || segments.length === 0) return segments;
  const trimmedUrl = canonicalUrl.trim();
  if (!trimmedUrl) return segments;
  const tailLine = `\n\nRead full essay: ${trimmedUrl}`;
  const last = segments.at(-1);
  if (!last) return segments;
  if (last.text.includes(trimmedUrl)) return segments;
  if (last.text.length + tailLine.length <= maxChars) {
    return [
      ...segments.slice(0, -1),
      { ...last, text: `${last.text}${tailLine}` },
    ];
  }
  return [
    ...segments,
    {
      text: `Read the full illustrated essay with all charts: ${trimmedUrl}`,
      media: [],
    },
  ];
}

export function deriveThreadFromArticle(
  work: ArticleWork,
  opts: {
    readonly maxChars: number;
    readonly maxMediaPerSegment?: number;
    readonly override?: ChannelOverride;
    readonly canonicalUrl?: string;
  },
): ResolvedThreadDelivery {
  const maxMedia = opts.maxMediaPerSegment ?? 4;
  const excluded = new Set(opts.override?.excludedCids ?? []);
  const availableAssets: AssetRef[] = [];
  if (work.cover && !excluded.has(work.cover.cid)) availableAssets.push(work.cover);
  for (const fig of work.figures) {
    if (!excluded.has(fig.asset.cid)) availableAssets.push(fig.asset);
  }
  if (opts.override?.extraAssets) {
    for (const extra of opts.override.extraAssets) {
      if (!excluded.has(extra.cid)) availableAssets.push(extra);
    }
  }

  let segments: readonly ShortSegment[];
  if (opts.override?.segments && opts.override.segments.length > 0) {
    segments = opts.override.segments;
  } else {
    const opening = work.lead ? `${work.title}\n\n${work.lead}` : work.title;
    const bodyText = `${opening}\n\n${work.plainText}`.trim();
    const chunks = splitTextIntoSegments(bodyText, opts.maxChars, true).slice(0, 12);
    segments = chunks.map((text, index) => {
      const start = index * maxMedia;
      const slice = availableAssets.slice(start, start + maxMedia);
      const fromRefs = collectAssetRefs(slice);
      return {
        text,
        media: slice,
        ...(fromRefs.length > 0 ? { fromRefs } : {}),
      };
    });
  }

  const finalSegments = opts.override?.appendCanonicalFrom
    ? injectCanonicalLinkIntoTail(segments, opts.canonicalUrl, opts.maxChars)
    : segments;

  const refSet = new Set<string>(collectAssetRefs(availableAssets));
  for (const seg of finalSegments) {
    if (seg.fromRefs) {
      for (const r of seg.fromRefs) refSet.add(r);
    }
  }

  return {
    kind: "thread",
    title: opts.override?.title ?? work.title,
    segments: finalSegments,
    tags: opts.override?.tags ?? [],
    ...(opts.override?.destinationSubtarget ? { destinationSubtarget: opts.override.destinationSubtarget } : {}),
    sourceRefs: [...refSet],
  };
}

export function buildCarouselPayload(
  work: ArticleWork | ShortPostWork,
  opts: {
    readonly preferredAspect: AspectSlot;
    readonly maxSlides: number;
    readonly override?: ChannelOverride;
    readonly canonicalUrl?: string;
  },
): ResolvedCarouselDelivery {
  const excluded = new Set(opts.override?.excludedCids ?? []);
  const rawAssets: AssetRef[] = [];
  if (work.kind === "article") {
    if (work.cover && !excluded.has(work.cover.cid)) rawAssets.push(work.cover);
    for (const fig of work.figures) {
      if (!excluded.has(fig.asset.cid)) rawAssets.push(fig.asset);
      if (fig.gallery) {
        for (const extra of fig.gallery) {
          if (!excluded.has(extra.cid)) rawAssets.push(extra);
        }
      }
    }
  } else {
    for (const seg of work.segments) {
      for (const m of seg.media) {
        if (!excluded.has(m.cid)) rawAssets.push(m);
      }
    }
  }
  if (opts.override?.extraAssets) {
    for (const extra of opts.override.extraAssets) {
      if (!excluded.has(extra.cid)) rawAssets.push(extra);
    }
  }

  const deduped: AssetRef[] = [];
  const seenCids = new Set<string>();
  for (const asset of rawAssets) {
    if (seenCids.has(asset.cid)) continue;
    seenCids.add(asset.cid);
    deduped.push(asset);
    if (deduped.length >= opts.maxSlides) break;
  }

  const baseCaption =
    opts.override?.segments?.[0]?.text ??
    (work.kind === "article"
      ? `${work.title}\n\n${work.lead ?? work.plainText.slice(0, 420)}`.trim()
      : work.segments.map((s) => s.text).join("\n\n").trim());

  const caption =
    opts.override?.appendCanonicalFrom && opts.canonicalUrl
      ? `${baseCaption}\n\nFull essay: ${opts.canonicalUrl}`
      : baseCaption;

  const deckPdf =
    opts.override?.deckPdf ?? (work.kind === "short" ? work.deckPdf : undefined);
  const subtarget =
    opts.override?.destinationSubtarget ??
    (work.kind === "short" ? work.destinationSubtarget : undefined);
  const allRefs = collectAssetRefs(deckPdf ? [...deduped, deckPdf] : deduped);
  const title = opts.override?.title ?? (work.kind === "article" ? work.title : work.title);

  return {
    kind: "carousel",
    ...(title ? { title } : {}),
    caption,
    slides: deduped,
    ...(deckPdf ? { deckPdf } : {}),
    tags: opts.override?.tags ?? (work.kind === "short" ? work.tags : []),
    preferredAspect: opts.preferredAspect,
    ...(subtarget ? { destinationSubtarget: subtarget } : {}),
    sourceRefs: allRefs,
  };
}

export function buildVideoPayload(
  work: VideoWork,
  preferredAspect?: AspectSlot,
): ResolvedVideoDelivery {
  const cover =
    preferredAspect === "9:16"
      ? work.coverVertical ?? work.coverHorizontal
      : work.coverHorizontal ?? work.coverVertical;
  const requiresStreamUpload =
    work.video.source.kind === "stream" || work.video.size > VIDEO_INLINE_LIMIT_BYTES;
  const refs = collectAssetRefs(cover ? [work.video, cover] : [work.video]);
  return {
    kind: "video",
    title: work.title,
    description: work.description,
    video: work.video,
    ...(cover ? { cover } : {}),
    tags: work.tags,
    requiresStreamUpload,
    sourceRefs: refs,
  };
}

export function resolveDeliveryForChannel(
  channel: ChannelId,
  work: PublishWork,
  opts: {
    readonly override?: ChannelOverride;
    readonly canonicalUrl?: string;
    readonly preferredAspect?: AspectSlot;
    readonly maxSegmentChars?: number;
    readonly maxMediaPerSegment?: number;
  },
): ResolvedChannelDelivery {
  if (work.kind === "video") {
    return buildVideoPayload(work, opts.preferredAspect);
  }
  if (work.kind === "audio") {
    return {
      kind: "thread",
      title: work.title,
      segments: [{ text: `${work.title}\n\n${work.showNotesHtml.replace(/<[^>]+>/g, " ").trim()}`, media: work.cover ? [work.cover] : [] }],
      tags: [],
      sourceRefs: collectAssetRefs(work.cover ? [work.audio, work.cover] : [work.audio]),
    };
  }
  if (
    (channel === "x-article" || channel === "substack" || channel === "medium" || channel === "linkedin-article") &&
    opts.override?.workKind !== "short"
  ) {
    return buildArticlePayload(work, opts.override);
  }
  if (channel === "x-long") {
    const excluded = new Set(opts.override?.excludedCids ?? []);
    const assets: AssetRef[] = [];
    if (work.kind === "article") {
      if (work.cover && !excluded.has(work.cover.cid)) assets.push(work.cover);
      for (const fig of work.figures) {
        if (!excluded.has(fig.asset.cid)) assets.push(fig.asset);
      }
    } else {
      for (const seg of work.segments) {
        for (const m of seg.media) {
          if (!excluded.has(m.cid)) assets.push(m);
        }
      }
    }
    if (opts.override?.extraAssets) {
      for (const extra of opts.override.extraAssets) {
        if (!excluded.has(extra.cid)) assets.push(extra);
      }
    }
    const maxMedia = opts.maxMediaPerSegment ?? 4;
    const media = assets.slice(0, maxMedia);
    const maxChars = opts.maxSegmentChars ?? 25000;
    const rawText =
      opts.override?.segments?.[0]?.text ??
      (work.kind === "article"
        ? `${work.title}${work.lead ? `\n\n${work.lead}` : ""}${work.plainText ? `\n\n${work.plainText}` : ""}`.trim()
        : work.segments.map((s) => s.text).join("\n\n").trim());
    const baseSegment: ShortSegment = {
      text: rawText.slice(0, maxChars),
      media,
      ...(collectAssetRefs(media).length > 0 ? { fromRefs: collectAssetRefs(media) } : {}),
    };
    const finalSegments = opts.override?.appendCanonicalFrom
      ? injectCanonicalLinkIntoTail([baseSegment], opts.canonicalUrl, maxChars)
      : [baseSegment];
    return {
      kind: "thread",
      ...(work.title ? { title: opts.override?.title ?? work.title } : {}),
      segments: finalSegments,
      tags: opts.override?.tags ?? [],
      sourceRefs: collectAssetRefs(media),
    };
  }
  if (channel === "instagram" || channel === "linkedin") {
    return buildCarouselPayload(work, {
      preferredAspect: opts.preferredAspect ?? (channel === "instagram" ? "4:5" : "16:9"),
      maxSlides: channel === "instagram" ? 10 : 9,
      ...(opts.override ? { override: opts.override } : {}),
      ...(opts.canonicalUrl ? { canonicalUrl: opts.canonicalUrl } : {}),
    });
  }
  if (work.kind === "article") {
    return deriveThreadFromArticle(work, {
      maxChars: opts.maxSegmentChars ?? (channel === "bsky" ? 300 : channel === "threads" ? 500 : 280),
      ...(opts.maxMediaPerSegment !== undefined ? { maxMediaPerSegment: opts.maxMediaPerSegment } : {}),
      ...(opts.override ? { override: opts.override } : {}),
      ...(opts.canonicalUrl ? { canonicalUrl: opts.canonicalUrl } : {}),
    });
  }
  const baseSegments = opts.override?.segments ?? work.segments;
  const maxChars = opts.maxSegmentChars ?? (channel === "bsky" ? 300 : channel === "threads" ? 500 : 280);
  const finalSegments = opts.override?.appendCanonicalFrom
    ? injectCanonicalLinkIntoTail(baseSegments, opts.canonicalUrl, maxChars)
    : baseSegments;
  const mediaAll = finalSegments.flatMap((s) => s.media);
  const subtarget = opts.override?.destinationSubtarget ?? work.destinationSubtarget;
  const title = opts.override?.title ?? work.title;
  return {
    kind: "thread",
    ...(title ? { title } : {}),
    segments: finalSegments,
    tags: opts.override?.tags ?? work.tags,
    ...(subtarget ? { destinationSubtarget: subtarget } : {}),
    sourceRefs: collectAssetRefs(mediaAll),
  };
}
