import type {
  ArticleFigure,
  ArticleWork,
  AspectSlot,
  AssetRef,
  AssetSource,
  ChannelId,
  ChannelOverride,
  CityCreatorCredit,
  CityDeckSection,
  CityDraftSummary,
  CityIdentitySession,
  CityWorkKind,
  ExtensionSurface,
  PublishJob,
  PublishWork,
  ShortPostWork,
  ShortSegment,
  VideoWork,
} from "../contracts/composer.ts";
import { recapOpening } from "./recap-edition.ts";
import { cityArticleContent, hasStructuredCityArticle } from "./city-article.ts";
import {
  type AnchoredFigurePlacement,
  buildAnchoredArticleHtml,
  extractInlineFiguresFromHtml,
  stripExtensionLocalImagesFromHtml,
  stripTagsToText,
  TOP_BLOCK_REGEX,
} from "./article-figures.ts";

export const VIDEO_INLINE_LIMIT_BYTES = 15 * 1024 * 1024;
export const THREAD_SEPARATOR = "\n\n---\n\n";

export function resolveWorkCityKind(work: PublishWork): CityWorkKind | undefined {
  if (work.kind === "article") return work.workKind;
  if (work.kind === "short") return work.workKind ?? work.pairedArticle?.workKind;
  return undefined;
}

const LONG_FORM_CHANNEL_SET: ReadonlySet<ChannelId> = new Set([
  "x-article",
  "substack",
  "medium",
  "linkedin-article",
]);

export type VenueDraftVariant = "article" | "deck";

export interface VenueDraftPair {
  readonly pairKey: string;
  readonly primary: CityDraftSummary;
  readonly articleDraft?: CityDraftSummary;
  readonly deckDraft?: CityDraftSummary;
  readonly eventId?: string;
  readonly activeVariant: VenueDraftVariant;
}

export interface HydratedVenueComposer {
  readonly pair: VenueDraftPair;
  readonly draftId: string;
  readonly eventId?: string;
  readonly workKind?: CityWorkKind;
  readonly creator?: readonly CityCreatorCredit[];
  readonly creditText?: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly lead: string;
  readonly cleanHtml: string;
  readonly plainText: string;
  readonly cover?: AssetRef;
  readonly curatedAssets: readonly AssetRef[];
  readonly figures: readonly ArticleFigure[];
  readonly deckSections: readonly CityDeckSection[];
  readonly shortSegments: readonly ShortSegment[];
  readonly sourceRefs: readonly string[];
  readonly articleWork: ArticleWork;
  readonly deckShortWork: ShortPostWork;
}

export interface ReverseImagePlacement {
  readonly blockIndex: number;
  readonly anchorToken?: string;
  readonly asset: AssetRef;
  readonly caption?: string;
}

export interface ResolvedArticleDelivery {
  readonly opening?: ReturnType<typeof recapOpening>;
  readonly kind: "article";
  readonly title: string;
  readonly subtitle?: string;
  readonly lead?: string;
  readonly cover?: AssetRef;
  readonly cleanHtml: string;
  readonly anchoredHtml: string;
  readonly plainText: string;
  readonly inlineFigures: readonly AnchoredFigurePlacement[];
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

function escapeHtmlText(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatInlineMarkdown(escaped: string): string {
  return escaped.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

export function manuscriptToCleanHtml(
  plainText: string,
  title?: string,
): { readonly cleanHtml: string; readonly blockCount: number } {
  const blocks = plainText
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  if (blocks.length === 0) {
    return { cleanHtml: "", blockCount: 0 };
  }

  const normalizedTitle = (title ?? "").trim().toLowerCase();
  const rendered: string[] = [];

  for (const block of blocks) {
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(block);
    if (headingMatch) {
      const hashes = headingMatch[1] ?? "##";
      const headingText = (headingMatch[2] ?? "").trim();
      if (hashes === "#" && normalizedTitle && headingText.toLowerCase() === normalizedTitle) {
        continue;
      }
      rendered.push(`<h2>${formatInlineMarkdown(escapeHtmlText(headingText))}</h2>`);
      continue;
    }

    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length > 0 && lines.every((l) => l.startsWith(">"))) {
      const quoteInner = lines
        .map((l) => formatInlineMarkdown(escapeHtmlText(l.replace(/^>\s?/, ""))))
        .join("<br>");
      rendered.push(`<blockquote><p>${quoteInner}</p></blockquote>`);
      continue;
    }

    if (lines.length > 0 && lines.every((l) => /^[-*]\s+/.test(l))) {
      const items = lines
        .map((l) => `<li>${formatInlineMarkdown(escapeHtmlText(l.replace(/^[-*]\s+/, "")))}</li>`)
        .join("");
      rendered.push(`<ul>${items}</ul>`);
      continue;
    }

    const para = formatInlineMarkdown(escapeHtmlText(block)).replaceAll("\n", "<br>");
    rendered.push(`<p>${para}</p>`);
  }

  return {
    cleanHtml: rendered.join(""),
    blockCount: rendered.length,
  };
}

function synthesizeSlideAsset(section: CityDeckSection, defaultFromRef?: string): AssetRef | undefined {
  if (!section.imageCid) return undefined;
  const mime = section.imageMime ?? "image/jpeg";
  const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
  return {
    cid: section.imageCid,
    name: `slide-${section.slide}.${ext}`,
    mime,
    size: 0,
    origin: "archive",
    ...(defaultFromRef ? { fromRef: defaultFromRef } : {}),
    source: { kind: "url", url: `/.well-known/pol-social/media/${section.imageCid}.jpg` },
  };
}

function deduplicateAssets(assets: readonly AssetRef[], excluded?: ReadonlySet<string>): readonly AssetRef[] {
  const out: AssetRef[] = [];
  const seen = new Set<string>();
  for (const asset of assets) {
    if (excluded?.has(asset.cid) || seen.has(asset.cid)) continue;
    seen.add(asset.cid);
    out.push(asset);
  }
  return out;
}

export function isIllustratedDeckDraft(draft: CityDraftSummary): boolean {
  if (draft.workKind === "replay") return false;
  return draft.edition === "story" || draft.origin === "archive-deck" || Boolean(draft.deckSections?.length);
}

function areCompanionDrafts(a: CityDraftSummary, b: CityDraftSummary): boolean {
  if (a.id === b.id) return false;
  if ((a.pairedDraftId && a.pairedDraftId !== b.id) || (b.pairedDraftId && b.pairedDraftId !== a.id)) return false;
  if (a.eventId && b.eventId && a.eventId !== b.eventId) return false;
  if (a.entityId && b.entityId && a.entityId !== b.entityId) return false;
  if (a.owner && b.owner && a.owner !== b.owner) return false;
  if (a.lang || b.lang) {
    return Boolean(
      a.lang &&
      b.lang &&
      a.lang !== b.lang &&
      a.eventId &&
      a.eventId === b.eventId &&
      a.pairedDraftId === b.id &&
      b.pairedDraftId === a.id,
    );
  }
  if (!a.edition && !b.edition) return true;
  return Boolean(a.edition && b.edition && a.edition !== b.edition && a.eventId && a.eventId === b.eventId &&
    a.pairedDraftId === b.id && b.pairedDraftId === a.id);
}

export function groupVenueDraftPairs(drafts: readonly CityDraftSummary[]): readonly VenueDraftPair[] {
  const eligible = drafts.filter((d) => d.workKind !== "replay");
  if (eligible.length === 0) return [];
  const byId = new Map<string, CityDraftSummary>();
  const reverse = new Map<string, CityDraftSummary | null>();
  for (const d of eligible) {
    byId.set(d.id, d);
    if (d.pairedDraftId) reverse.set(d.pairedDraftId, reverse.has(d.pairedDraftId) ? null : d);
  }

  const visited = new Set<string>();
  const pairs: VenueDraftPair[] = [];

  for (const draft of eligible) {
    if (visited.has(draft.id)) continue;

    const candidate = draft.pairedDraftId ? byId.get(draft.pairedDraftId) : reverse.get(draft.id);
    const partner = candidate && !visited.has(candidate.id) &&
      (candidate.pairedDraftId || reverse.get(candidate.id) === draft) && areCompanionDrafts(draft, candidate)
        ? candidate
        : undefined;

    visited.add(draft.id);
    if (partner) visited.add(partner.id);

    let articleDraft: CityDraftSummary | undefined;
    let deckDraft: CityDraftSummary | undefined;

    if (partner) {
      const firstIsDeck = isIllustratedDeckDraft(draft);
      const secondIsDeck = isIllustratedDeckDraft(partner);
      if (firstIsDeck && !secondIsDeck) {
        deckDraft = draft;
        articleDraft = partner;
      } else if (!firstIsDeck && secondIsDeck) {
        articleDraft = draft;
        deckDraft = partner;
      } else {
        articleDraft = draft;
        deckDraft = partner;
      }
    } else if (isIllustratedDeckDraft(draft)) {
      deckDraft = draft;
      if (!draft.edition && draft.format === "article" && draft.plainText.trim().length > 0) {
        articleDraft = draft;
      }
    } else {
      articleDraft = draft;
    }

    const primary = articleDraft ?? deckDraft ?? draft;
    const eventId = articleDraft?.eventId ?? deckDraft?.eventId ?? draft.eventId;
    const pairKey =
      articleDraft && deckDraft && articleDraft.id !== deckDraft.id
        ? `${articleDraft.id}::${deckDraft.id}`
        : draft.id;

    pairs.push({
      pairKey,
      primary,
      ...(articleDraft ? { articleDraft } : {}),
      ...(deckDraft ? { deckDraft } : {}),
      ...(eventId ? { eventId } : {}),
      activeVariant: articleDraft && (!isIllustratedDeckDraft(draft) || partner) ? "article" : "deck",
    });
  }

  return pairs;
}

export function resolveVenueDraftPair(
  drafts: readonly CityDraftSummary[],
  targetDraftId?: string,
  targetEventId?: string,
): VenueDraftPair | null {
  const eligible = drafts.filter((d) => d.workKind !== "replay");
  const pairs = groupVenueDraftPairs(eligible);
  if (pairs.length === 0) return null;

  if (targetDraftId) {
    const cleanTarget = targetDraftId.startsWith("city:") && !eligible.some((d) => d.id === targetDraftId)
      ? targetDraftId.slice(5) : targetDraftId;
    const hit = pairs.find(
      (p) =>
        p.articleDraft?.id === cleanTarget ||
        p.deckDraft?.id === cleanTarget ||
        p.primary.id === cleanTarget,
    );
    if (hit && (!targetEventId || hit.eventId === targetEventId)) {
      const pickedDeck = hit.deckDraft?.id === cleanTarget && hit.articleDraft?.id !== cleanTarget;
      const primary = pickedDeck ? (hit.deckDraft ?? hit.primary) : (hit.articleDraft ?? hit.primary);
      return {
        ...hit,
        primary,
        activeVariant: pickedDeck ? "deck" : "article",
      };
    }
    return null;
  }

  const matches = targetEventId ? pairs.filter((p) => p.eventId === targetEventId) : pairs;
  return matches.length === 1 ? matches[0] ?? null : null;
}

export function collectVenueCuratedAssets(
  articleDraft?: CityDraftSummary,
  deckDraft?: CityDraftSummary,
): readonly AssetRef[] {
  const raw: AssetRef[] = [];
  if (deckDraft?.assets) {
    raw.push(...deckDraft.assets);
  }
  if (deckDraft?.deckSections) {
    const fallbackRef = deckDraft.fromRefs?.[0] ?? articleDraft?.fromRefs?.[0];
    const knownCids = new Set(raw.map((a) => a.cid));
    for (const sec of deckDraft.deckSections) {
      if (sec.imageCid && !knownCids.has(sec.imageCid)) {
        const matchedFromArticle = articleDraft?.assets?.find((a) => a.cid === sec.imageCid);
        if (matchedFromArticle) {
          raw.push(matchedFromArticle);
          knownCids.add(matchedFromArticle.cid);
        } else {
          const synth = synthesizeSlideAsset(sec, fallbackRef);
          if (synth) {
            raw.push(synth);
            knownCids.add(synth.cid);
          }
        }
      }
    }
  }
  if (articleDraft?.assets) {
    raw.push(...articleDraft.assets);
  }
  return deduplicateAssets(raw.filter((asset) => asset.mime.toLowerCase().startsWith("image/")));
}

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
  recap?: { readonly channel: ChannelId; readonly creator: readonly CityCreatorCredit[] | undefined },
): ResolvedArticleDelivery {
  const excluded = new Set(override?.excludedCids ?? []);
  if (work.kind === "short") {
    const mediaAssets = deduplicateAssets(
      [...work.segments.flatMap((seg) => seg.media), ...(override?.extraAssets ?? [])],
      excluded,
    );
    const plainText = work.segments.map((s) => s.text.trim()).filter(Boolean).join("\n\n");
    const paragraphs = plainText
      .split(/\n{2,}/)
      .map((p) => `<p>${p.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>`)
      .join("");
    const orderedFigures: ArticleFigure[] = mediaAssets.slice(1).map((asset, idx) => ({
      blockIndex: idx,
      asset,
    }));
    const baseCleanHtml = stripExtensionLocalImagesFromHtml(override?.bodyHtml ?? paragraphs);
    const cover = mediaAssets[0];
    const title = override?.title ?? work.title ?? (work.segments[0]?.text.slice(0, 60) || "Untitled");
    if (recap) {
      return buildArticlePayload({
        kind: "article", title, cleanHtml: baseCleanHtml, plainText,
        ...(cover ? { cover } : {}), figures: orderedFigures, links: [],
      }, override, recap);
    }
    const { anchoredHtml, placements } = buildAnchoredArticleHtml(baseCleanHtml, orderedFigures);
    const lead = override?.lead;
    return {
      kind: "article",
      title,
      ...(lead ? { lead } : {}),
      ...(cover ? { cover } : {}),
      cleanHtml: baseCleanHtml,
      anchoredHtml,
      plainText,
      inlineFigures: placements,
      reverseFigures: [...placements].reverse(),
      orderedFigures,
      sourceRefs: collectAssetRefs(mediaAssets),
    };
  }
  const cover = work.cover && !excluded.has(work.cover.cid) ? work.cover : undefined;
  const title = override?.title ?? work.title;
  const lead = override?.lead ?? work.lead;
  const rawCleanHtml = override?.bodyHtml ?? work.cleanHtml;
  const body =
    /<figure\b|<img\b/i.test(rawCleanHtml)
      ? stripExtensionLocalImagesFromHtml(rawCleanHtml)
      : rawCleanHtml;
  const visible = recap ? stripTagsToText(body) : "";
  const opening = recap && visible ? recapOpening({
    title, subtitle: override?.subtitle ?? work.subtitle, lead,
    body: visible, creator: recap.creator,
  }) : undefined;
  const subtitle = recap?.channel === "substack" ? opening?.subtitle : undefined;
  const separateLead = opening ? recap?.channel === "x-article" && !opening.subtitle && opening.lead : lead;
  const prefix = [];
  if (opening?.subtitle && !subtitle) prefix.push({ text: opening.subtitle, italic: true });
  if (opening?.lead && !separateLead) prefix.push({ text: opening.lead, italic: false });
  if (opening?.source) prefix.push({ text: opening.source, italic: true });
  const sanitizedHtml = prefix.map(({ text, italic }) =>
    italic ? "<p><em>" + escapeHtmlText(text) + "</em></p>" : "<p>" + escapeHtmlText(text) + "</p>",
  ).join("") + body;
  const plainText = [...prefix.map((item) => item.text), work.plainText].join("\n\n");
  const inlineCover = recap && recap.channel !== "x-article" ? cover : undefined;
  const orderedFigures: ArticleFigure[] = [];
  if (inlineCover) orderedFigures.push({ blockIndex: -1, asset: inlineCover });
  const allAssets: AssetRef[] = cover ? [cover] : [];
  for (const fig of work.figures) {
    const [asset, ...gallery] = [fig.asset, ...(fig.gallery ?? [])].filter(
      (image) => !excluded.has(image.cid) && (!recap || image.cid !== cover?.cid),
    );
    if (!asset) continue;
    orderedFigures.push({
      blockIndex: fig.blockIndex + prefix.length,
      asset,
      ...(gallery.length ? { gallery } : {}),
      ...(asset === fig.asset && fig.caption ? { caption: fig.caption } : {}),
    });
    allAssets.push(asset, ...gallery);
  }
  const placed = new Set(allAssets.map((asset) => asset.cid));
  const extraBlock = Math.max(0, (sanitizedHtml.match(TOP_BLOCK_REGEX)?.length ?? 1) - 1);
  for (const asset of deduplicateAssets(override?.extraAssets ?? [], excluded)) {
    if (placed.has(asset.cid)) continue;
    orderedFigures.push({ blockIndex: extraBlock, asset });
    allAssets.push(asset);
  }
  const { anchoredHtml, placements } = buildAnchoredArticleHtml(sanitizedHtml, orderedFigures);
  const reverseByBlock = computeReverseImageInsertions(orderedFigures);
  const tokenByCidAndBlock = new Map<string, string>();
  for (const p of placements) {
    const key = `${p.blockIndex}::${p.asset.cid}`;
    if (!tokenByCidAndBlock.has(key)) tokenByCidAndBlock.set(key, p.anchorToken);
  }
  const reverseFigures: readonly ReverseImagePlacement[] = reverseByBlock.map((r) => {
    const anchorToken = tokenByCidAndBlock.get(`${r.blockIndex}::${r.asset.cid}`);
    return {
      ...r,
      ...(anchorToken ? { anchorToken } : {}),
    };
  });
  return {
    kind: "article",
    title,
    ...(subtitle ? { subtitle } : {}),
    ...(opening ? { opening } : {}),
    ...(separateLead ? { lead: separateLead } : {}),
    ...(cover ? { cover } : {}),
    cleanHtml: sanitizedHtml,
    anchoredHtml,
    plainText,
    inlineFigures: placements,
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
  const budget = Math.max(2, numbered ? maxChars - 8 : maxChars);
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
            let end = cursor + budget;
            if (/[\uDC00-\uDFFF]/.test(sentence.charAt(end))) end -= 1;
            rawChunks.push(sentence.slice(cursor, end).trim());
            cursor = end;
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
  const tailLine = `\n\nRead full article: ${trimmedUrl}`;
  const last = segments.at(-1);
  if (!last) return segments;
  if (last.text.includes(trimmedUrl)) return segments;
  if (last.text.length + tailLine.length <= maxChars) {
    return [
      ...segments.slice(0, -1),
      { ...last, text: `${last.text}${tailLine}` },
    ];
  }
  const standalone = `Read the full article: ${trimmedUrl}`;
  return [...segments, { text: standalone.length <= maxChars ? standalone : trimmedUrl, media: [] }];
}

export function deriveThreadFromDeckSections(input: {
  readonly deckSections: readonly CityDeckSection[];
  readonly assets?: readonly AssetRef[];
  readonly title?: string;
  readonly lead?: string;
  readonly maxChars: number;
  readonly maxMediaPerSegment?: number;
  readonly excludedCids?: readonly string[];
  readonly defaultFromRefs?: readonly string[];
}): readonly ShortSegment[] {
  const maxMedia = Math.max(1, input.maxMediaPerSegment ?? 4);
  const excluded = new Set(input.excludedCids ?? []);
  const curated = deduplicateAssets(input.assets ?? [], excluded);
  const assetByCid = new Map<string, AssetRef>();
  for (const asset of curated) {
    assetByCid.set(asset.cid, asset);
  }

  const orderedSections = [...input.deckSections]
    .sort((a, b) => a.slide - b.slide)
    .filter((s) => s.text.trim().length > 0 || Boolean(s.imageCid));

  if (orderedSections.length === 0) {
    return [];
  }

  const budget = Math.max(2, input.maxChars - 8);
  const usedCids = new Set<string>();
  const fallbackRef = input.defaultFromRefs?.[0];
  const draftSegments: Array<{ text: string; media: AssetRef[] }> = [];

  for (let idx = 0; idx < orderedSections.length; idx += 1) {
    const sec = orderedSections[idx];
    if (!sec) continue;

    const slideMedia: AssetRef[] = [];
    if (sec.imageCid && !excluded.has(sec.imageCid)) {
      const matched = assetByCid.get(sec.imageCid) ?? synthesizeSlideAsset(sec, fallbackRef);
      if (matched) {
        slideMedia.push(matched);
        usedCids.add(matched.cid);
      }
    }

    let sectionBody = sec.text.trim();
    const cleanTitle = (input.title ?? "").trim();

    if (idx === 0 && cleanTitle && !sectionBody.toLowerCase().startsWith(cleanTitle.toLowerCase())) {
      const combined = sectionBody ? `${cleanTitle}\n\n${sectionBody}` : cleanTitle;
      if (combined.length <= budget) {
        sectionBody = combined;
      } else {
        const cleanLead = (input.lead ?? "").trim();
        const hookRaw = cleanLead && `${cleanTitle}\n\n${cleanLead}`.length <= budget
          ? `${cleanTitle}\n\n${cleanLead}`
          : cleanTitle;
        for (const hookChunk of splitTextIntoSegments(hookRaw, budget, false)) {
          draftSegments.push({ text: hookChunk, media: [] });
        }
      }
    }

    const textParts = sectionBody
      ? splitTextIntoSegments(sectionBody, budget, false)
      : [cleanTitle || `Slide ${sec.slide}`];

    textParts.forEach((part, partIdx) => {
      draftSegments.push({
        text: part,
        media: partIdx === 0 ? slideMedia.slice(0, maxMedia) : [],
      });
    });
  }

  const unassigned = curated.filter((a) => !usedCids.has(a.cid));
  let unassignedCursor = 0;

  for (const seg of draftSegments) {
    if (unassignedCursor >= unassigned.length) break;
    if (seg.media.length === 0) {
      const nextAsset = unassigned[unassignedCursor];
      if (nextAsset) {
        seg.media.push(nextAsset);
        unassignedCursor += 1;
      }
    }
  }

  for (const seg of draftSegments) {
    while (unassignedCursor < unassigned.length && seg.media.length < maxMedia) {
      const nextAsset = unassigned[unassignedCursor];
      if (!nextAsset) break;
      seg.media.push(nextAsset);
      unassignedCursor += 1;
    }
  }

  const total = draftSegments.length;
  const baseRefs = input.defaultFromRefs ?? [];

  return draftSegments.map((seg, idx) => {
    const numberedText = total > 1 ? `${idx + 1}/${total} ${seg.text}` : seg.text;
    const mediaRefs = collectAssetRefs(seg.media);
    const mergedRefs = idx === 0 ? [...new Set([...baseRefs, ...mediaRefs])] : mediaRefs;
    return {
      text: numberedText,
      media: seg.media,
      ...(mergedRefs.length > 0 ? { fromRefs: mergedRefs } : {}),
    };
  });
}

export function editThreadSegments(text: string, previous: readonly ShortSegment[]): readonly ShortSegment[] {
  const parts = text.split(THREAD_SEPARATOR);
  return parts.map((part, index) => {
    const before = previous.slice(index, index === parts.length - 1 ? undefined : index + 1);
    const fromRefs = before.flatMap((seg) => seg.fromRefs ?? []);
    return {
      text: part,
      media: before.flatMap((seg) => seg.media),
      ...(fromRefs.length ? { fromRefs } : {}),
    };
  });
}

function textBudget(maxChars: number, tags: readonly string[]): number {
  return maxChars - tags.reduce((length, tag) => length + tag.length + 2, 0);
}

function fitExistingShortSegments(
  segments: readonly ShortSegment[],
  maxChars: number,
  maxMedia: number,
  override?: ChannelOverride,
): readonly ShortSegment[] {
  const budget = Math.max(2, maxChars - 8);
  const perPost = Math.max(1, maxMedia);
  const excluded = new Set(override?.excludedCids);
  const excludedRefs = new Set(collectAssetRefs(segments.flatMap((seg) =>
    seg.media.filter((asset) => excluded.has(asset.cid)),
  )));
  const expanded: Array<{ text: string; media: AssetRef[]; fromRefs?: readonly string[] }> = [];
  for (const [i, seg] of segments.entries()) {
    const prefix = `${i + 1}/${segments.length}`;
    const numbered = segments.length > 1 && (seg.text.startsWith(prefix + " ") || seg.text === prefix);
    const clean = (numbered ? seg.text.slice(prefix.length) : seg.text).trim();
    const media = deduplicateAssets(seg.media, excluded);
    if (!clean && media.length === 0) continue;
    const refs = seg.fromRefs?.filter((ref) => !excludedRefs.has(ref));
    const parts = clean.length <= budget ? [clean] : splitTextIntoSegments(clean, budget, false);
    const count = Math.max(parts.length, Math.ceil(media.length / perPost));
    for (let index = 0; index < count; index += 1) {
      expanded.push({
        text: parts[index] ?? "",
        media: media.slice(index * perPost, (index + 1) * perPost),
        ...(index === 0 && refs?.length ? { fromRefs: refs } : {}),
      });
    }
  }

  const placed = new Set(expanded.flatMap((seg) => seg.media.map((asset) => asset.cid)));
  for (const asset of deduplicateAssets(override?.extraAssets ?? [], excluded)) {
    if (placed.has(asset.cid)) continue;
    const segment = expanded.find((seg) => seg.media.length < perPost);
    if (segment) segment.media.push(asset);
    else expanded.push({ text: "", media: [asset] });
  }
  if (expanded.length <= 1) return expanded;
  return expanded.map((seg, idx) => ({
    ...seg,
    text: `${idx + 1}/${expanded.length} ${seg.text}`.trimEnd(),
  }));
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
  const tags = opts.override?.tags ?? [];
  const maxChars = textBudget(opts.maxChars, tags);
  const excluded = new Set(opts.override?.excludedCids ?? []);
  const candidateAssets: AssetRef[] = [];
  if (work.cover) candidateAssets.push(work.cover);
  for (const fig of work.figures) {
    candidateAssets.push(fig.asset, ...(fig.gallery ?? []));
  }
  if (opts.override?.extraAssets) {
    candidateAssets.push(...opts.override.extraAssets);
  }
  const availableAssets = deduplicateAssets(candidateAssets, excluded);

  let segments: readonly ShortSegment[];
  if (opts.override?.segments && opts.override.segments.length > 0) {
    segments = opts.override.segments;
  } else if (work.deckSections && work.deckSections.length > 0) {
    segments = deriveThreadFromDeckSections({
      deckSections: work.deckSections,
      assets: availableAssets,
      title: opts.override?.title ?? work.title,
      ...(opts.override?.lead ?? work.lead ? { lead: opts.override?.lead ?? work.lead } : {}),
      maxChars,
      maxMediaPerSegment: maxMedia,
      ...(opts.override?.excludedCids ? { excludedCids: opts.override.excludedCids } : {}),
      defaultFromRefs: collectAssetRefs(availableAssets),
    });
  } else if (work.shortSegments && work.shortSegments.length > 0) {
    segments = work.shortSegments;
  } else {
    const opening = work.lead ? `${work.title}\n\n${work.lead}` : work.title;
    const bodyText = `${opening}\n\n${work.plainText}`.trim();
    const chunks = splitTextIntoSegments(bodyText, maxChars, true);
    const mediaBuckets: AssetRef[][] = chunks.map(() => []);
    const placedCids = new Set<string>();

    if (work.cover && !excluded.has(work.cover.cid) && mediaBuckets[0]) {
      mediaBuckets[0].push(work.cover);
      placedCids.add(work.cover.cid);
    }

    const htmlBlockCount = Math.max(
      1,
      (work.cleanHtml.match(TOP_BLOCK_REGEX)?.length ?? 0) ||
        work.plainText.split(/\n{2,}/).filter((p) => p.trim().length > 0).length,
    );

    const placeIntoNearestBucket = (targetIdx: number, asset: AssetRef): void => {
      if (chunks.length === 0 || placedCids.has(asset.cid) || excluded.has(asset.cid)) return;
      const clamped = Math.min(chunks.length - 1, Math.max(0, targetIdx));
      for (let offset = 0; offset < chunks.length; offset += 1) {
        const forward = clamped + offset;
        if (forward < chunks.length && (mediaBuckets[forward]?.length ?? 0) < maxMedia) {
          mediaBuckets[forward]?.push(asset);
          placedCids.add(asset.cid);
          return;
        }
        const backward = clamped - offset;
        if (offset > 0 && backward >= 0 && (mediaBuckets[backward]?.length ?? 0) < maxMedia) {
          mediaBuckets[backward]?.push(asset);
          placedCids.add(asset.cid);
          return;
        }
      }
    };

    for (const fig of work.figures) {
      const normalizedBlock = Math.max(0, fig.blockIndex);
      const mappedIdx =
        chunks.length <= 1
          ? 0
          : Math.min(
              chunks.length - 1,
              Math.floor((normalizedBlock / Math.max(1, htmlBlockCount - 1)) * (chunks.length - 1)),
            );
      placeIntoNearestBucket(mappedIdx, fig.asset);
      if (fig.gallery) {
        for (const g of fig.gallery) {
          placeIntoNearestBucket(mappedIdx, g);
        }
      }
    }

    for (const extra of availableAssets) {
      if (!placedCids.has(extra.cid)) {
        placeIntoNearestBucket(0, extra);
      }
    }

    segments = chunks.map((text, index) => {
      const slice = mediaBuckets[index] ?? [];
      const fromRefs = collectAssetRefs(slice);
      return {
        text,
        media: slice,
        ...(fromRefs.length > 0 ? { fromRefs } : {}),
      };
    });
  }

  const fitted = fitExistingShortSegments(segments, maxChars, maxMedia, opts.override);
  const finalSegments = opts.override?.appendCanonicalFrom
    ? injectCanonicalLinkIntoTail(fitted, opts.canonicalUrl, maxChars)
    : fitted;

  const refSet = new Set<string>(collectAssetRefs(availableAssets));
  for (const seg of finalSegments) {
    if (seg.fromRefs) {
      for (const r of seg.fromRefs) refSet.add(r);
    }
    for (const r of collectAssetRefs(seg.media)) {
      refSet.add(r);
    }
  }

  return {
    kind: "thread",
    title: opts.override?.title ?? work.title,
    segments: finalSegments,
    tags,
    ...(opts.override?.destinationSubtarget ? { destinationSubtarget: opts.override.destinationSubtarget } : {}),
    sourceRefs: [...refSet],
  };
}

function buildDeckCarouselCaption(
  title: string,
  lead: string | undefined,
  sections: readonly CityDeckSection[],
): string {
  const parts: string[] = [];
  if (title.trim()) parts.push(title.trim());
  if (lead && lead.trim()) parts.push(lead.trim());
  const bullets = sections
    .slice(0, 6)
    .map((s) => s.text.trim())
    .filter(Boolean)
    .map((line) => (line.length > 180 ? `${line.slice(0, 177).trimEnd()}…` : line))
    .map((line) => `• ${line}`);
  if (bullets.length > 0) {
    parts.push(bullets.join("\n"));
  }
  return parts.join("\n\n").slice(0, 1800).trim();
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
    const knownAssets: AssetRef[] = [];
    if (work.cover && !excluded.has(work.cover.cid)) knownAssets.push(work.cover);
    for (const fig of work.figures) {
      if (!excluded.has(fig.asset.cid)) knownAssets.push(fig.asset);
      if (fig.gallery) {
        for (const extra of fig.gallery) {
          if (!excluded.has(extra.cid)) knownAssets.push(extra);
        }
      }
    }
    const byCid = new Map<string, AssetRef>(knownAssets.map((a) => [a.cid, a]));

    if (work.deckSections && work.deckSections.length > 0) {
      const defaultFromRef = collectAssetRefs(knownAssets)[0];
      for (const sec of [...work.deckSections].sort((a, b) => a.slide - b.slide)) {
        if (!sec.imageCid || excluded.has(sec.imageCid)) continue;
        const hit = byCid.get(sec.imageCid) ?? synthesizeSlideAsset(sec, defaultFromRef);
        if (hit) rawAssets.push(hit);
      }
    }
    rawAssets.push(...knownAssets);
  } else {
    for (const seg of work.segments) {
      for (const m of seg.media) {
        if (!excluded.has(m.cid)) rawAssets.push(m);
      }
    }
    if (work.pairedArticle) {
      if (work.pairedArticle.cover && !excluded.has(work.pairedArticle.cover.cid)) {
        rawAssets.push(work.pairedArticle.cover);
      }
      for (const fig of work.pairedArticle.figures) {
        if (!excluded.has(fig.asset.cid)) rawAssets.push(fig.asset);
      }
    }
  }

  if (opts.override?.extraAssets) {
    for (const extra of opts.override.extraAssets) {
      if (!excluded.has(extra.cid)) rawAssets.push(extra);
    }
  }

  const deduped = deduplicateAssets(rawAssets, excluded).slice(0, opts.maxSlides);

  const baseCaption =
    opts.override?.segments?.[0]?.text ??
    (work.kind === "article"
      ? work.deckSections && work.deckSections.length > 0
        ? buildDeckCarouselCaption(opts.override?.title ?? work.title, opts.override?.lead ?? work.lead, work.deckSections)
        : `${work.title}\n\n${work.lead ?? work.plainText.slice(0, 420)}`.trim()
      : work.segments.map((s) => s.text).join("\n\n").trim());

  const caption =
    opts.override?.appendCanonicalFrom && opts.canonicalUrl
      ? `${baseCaption}\n\nFull article: ${opts.canonicalUrl}`
      : baseCaption;

  const pdf = opts.override?.deckPdf ?? (work.kind === "short" ? work.deckPdf : undefined);
  const deckPdf = pdf && !excluded.has(pdf.cid) ? pdf : undefined;
  const subtarget =
    opts.override?.destinationSubtarget ??
    (work.kind === "short" ? work.destinationSubtarget : undefined);
  const allRefs = collectAssetRefs(deckPdf ? [...deduped, deckPdf] : deduped);
  const title = opts.override?.title ?? work.title;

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
    readonly creator?: readonly CityCreatorCredit[];
    readonly workKind?: CityWorkKind;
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
  if (LONG_FORM_CHANNEL_SET.has(channel) && opts.override?.workKind !== "short") {
    const recap = (opts.workKind ?? resolveWorkCityKind(work)) === "recap" &&
      (channel === "x-article" || channel === "substack" || channel === "medium");
    const article = work.kind === "short" && work.pairedArticle ? work.pairedArticle : work;
    return buildArticlePayload(article, opts.override, recap ? { channel, creator: opts.creator } : undefined);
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
    const media = deduplicateAssets(assets).slice(0, maxMedia);
    const tags = opts.override?.tags ?? (work.kind === "short" ? work.tags : []);
    const maxChars = textBudget(opts.maxSegmentChars ?? 25000, tags);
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
      tags,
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
  const tags = opts.override?.tags ?? work.tags;
  const maxChars = textBudget(opts.maxSegmentChars ?? (channel === "bsky" ? 300 : channel === "threads" ? 500 : 280), tags);
  const maxMedia = opts.maxMediaPerSegment ?? 4;
  const baseSegments = fitExistingShortSegments(opts.override?.segments ?? work.segments, maxChars, maxMedia, opts.override);
  const finalSegments = opts.override?.appendCanonicalFrom
    ? injectCanonicalLinkIntoTail(baseSegments, opts.canonicalUrl, maxChars)
    : baseSegments;
  const mediaAll = finalSegments.flatMap((s) => s.media);
  const refSet = new Set<string>(collectAssetRefs(mediaAll));
  for (const seg of finalSegments) {
    if (seg.fromRefs) {
      for (const r of seg.fromRefs) refSet.add(r);
    }
  }
  const subtarget = opts.override?.destinationSubtarget ?? work.destinationSubtarget;
  const title = opts.override?.title ?? work.title;
  return {
    kind: "thread",
    ...(title ? { title } : {}),
    segments: finalSegments,
    tags,
    ...(subtarget ? { destinationSubtarget: subtarget } : {}),
    sourceRefs: [...refSet],
  };
}

export function hydrateVenueDraftPair(pair: VenueDraftPair): HydratedVenueComposer {
  const structured = hasStructuredCityArticle(pair.primary)
    ? cityArticleContent(pair.primary, pair.primary.lang)
    : undefined;
  const independent = Boolean(structured || pair.primary.edition);
  const articleSource = independent ? pair.primary : pair.articleDraft ?? pair.primary;
  const deckSource = independent ? undefined : pair.deckDraft ?? (pair.primary.deckSections ? pair.primary : undefined);
  const deckSections = deckSource?.deckSections ?? [];

  const title = (structured?.title || articleSource.title || deckSource?.title || "").trim();
  const subtitle = structured ? structured.subtitle : articleSource.subtitle ?? deckSource?.subtitle;
  const lead = (structured?.lead ?? (articleSource.lead || deckSource?.lead || "")).trim();

  const plainText =
    (independent || pair.articleDraft) && articleSource.plainText.trim().length > 0
      ? articleSource.plainText.trim()
      : deckSections.length > 0
        ? deckSections
            .map((s) => s.text.trim())
            .filter(Boolean)
            .join("\n\n")
        : articleSource.plainText.trim();

  const fallback = manuscriptToCleanHtml(plainText, title);
  const curatedAssets = structured?.assets ?? collectVenueCuratedAssets(articleSource, deckSource);
  const extracted = structured ? extractInlineFiguresFromHtml({
    rawHtml: structured.bodyHtml,
    fallbackHtml: fallback.cleanHtml,
    attachedMedia: curatedAssets,
    ...(structured.cover ? { coverAsset: structured.cover } : {}),
  }) : undefined;
  const { cleanHtml, blockCount } = extracted ?? fallback;
  const cover = structured ? structured.cover : curatedAssets[0];

  const inlinePool = curatedAssets.length > 1 ? curatedAssets.slice(1) : curatedAssets;
  const maxBlock = Math.max(0, blockCount - 1);
  const figures: readonly ArticleFigure[] = extracted?.figures ?? inlinePool.map((asset, idx) => {
    const spacedIndex =
      maxBlock === 0
        ? 0
        : Math.min(maxBlock, Math.max(0, Math.floor(((idx + 1) * blockCount) / (inlinePool.length + 1))));
    return {
      blockIndex: spacedIndex,
      asset,
    };
  });

  const sourceRefSet = new Set<string>();
  for (const r of articleSource.fromRefs ?? []) sourceRefSet.add(r);
  for (const r of deckSource?.fromRefs ?? []) sourceRefSet.add(r);
  for (const r of collectAssetRefs(curatedAssets)) sourceRefSet.add(r);
  const sourceRefs = [...sourceRefSet];

  const shortSegments =
    deckSections.length > 0
      ? deriveThreadFromDeckSections({
          deckSections,
          assets: curatedAssets,
          title,
          ...(lead ? { lead } : {}),
          maxChars: 280,
          defaultFromRefs: sourceRefs,
        })
      : splitTextIntoSegments(`${title}${lead ? `\n\n${lead}` : ""}\n\n${plainText}`.trim(), 280, true)
          .map((segText, idx) => ({
            text: segText,
            media: idx === 0 && cover ? [cover] : [],
            ...(idx === 0 && sourceRefs.length > 0 ? { fromRefs: sourceRefs } : {}),
          }));

  const workKind = articleSource.workKind ?? deckSource?.workKind;
  const creator = structured?.creator ?? articleSource.creator ?? deckSource?.creator;
  const creditText = articleSource.creditText ?? deckSource?.creditText;

  const articleWork: ArticleWork = {
    kind: "article",
    ...(workKind ? { workKind } : {}),
    title,
    ...(subtitle ? { subtitle } : {}),
    ...(lead ? { lead } : {}),
    ...(cover ? { cover } : {}),
    cleanHtml,
    plainText,
    links: [],
    figures,
    ...(deckSections.length > 0 ? { deckSections } : {}),
    ...(shortSegments.length > 0 ? { shortSegments } : {}),
  };

  const deckShortWork: ShortPostWork = {
    kind: "short",
    ...(workKind ? { workKind } : {}),
    ...(title ? { title } : {}),
    segments: shortSegments.length > 0 ? shortSegments : [{ text: plainText, media: curatedAssets.slice(0, 4) }],
    tags: [],
    pairedArticle: articleWork,
  };

  const draftId = pair.activeVariant === "deck"
    ? (pair.deckDraft?.id ?? pair.primary.id)
    : (pair.articleDraft?.id ?? pair.primary.id);

  return {
    pair,
    draftId,
    ...(pair.eventId ? { eventId: pair.eventId } : {}),
    ...(workKind ? { workKind } : {}),
    ...(creator?.length ? { creator } : {}),
    ...(creditText ? { creditText } : {}),
    title,
    ...(subtitle ? { subtitle } : {}),
    lead,
    cleanHtml,
    plainText,
    ...(cover ? { cover } : {}),
    curatedAssets,
    figures,
    deckSections,
    shortSegments,
    sourceRefs,
    articleWork,
    deckShortWork,
  };
}

export function buildVenuePublishJob(input: {
  readonly hydrated: HydratedVenueComposer;
  readonly targets: readonly ChannelId[];
  readonly session: CityIdentitySession;
  readonly surface?: ExtensionSurface;
  readonly relayCanonical?: boolean;
  readonly redditSub?: string;
  readonly substackPub?: string;
  readonly overrides?: Readonly<Record<ChannelId, ChannelOverride>>;
}): PublishJob {
  const {
    hydrated,
    targets: rawTargets,
    session,
    surface = "studio",
    relayCanonical = !input.hydrated.pair.primary.edition,
    redditSub,
    substackPub,
  } = input;
  const targets =
    hydrated.workKind === "recap"
      ? [...new Set(rawTargets.map((ch) => (ch === "x" || ch === "x-long" ? "x-article" : ch)))]
      : rawTargets;
  const mergedOverrides: Record<ChannelId, ChannelOverride> = { ...(input.overrides ?? {}) };
  const canonicalSource = targets.find((ch) => LONG_FORM_CHANNEL_SET.has(ch));

  if (relayCanonical && canonicalSource) {
    for (const ch of targets) {
      if (LONG_FORM_CHANNEL_SET.has(ch)) continue;
      const prev = mergedOverrides[ch];
      mergedOverrides[ch] = {
        mode: prev?.mode ?? "synced",
        ...prev,
        appendCanonicalFrom: canonicalSource,
      };
    }
  }

  if (targets.includes("reddit") && redditSub?.trim()) {
    const prev = mergedOverrides.reddit;
    mergedOverrides.reddit = {
      mode: prev?.mode ?? "customized",
      ...prev,
      destinationSubtarget: redditSub.trim(),
    };
  }

  if (targets.includes("substack") && substackPub?.trim()) {
    const prev = mergedOverrides.substack;
    mergedOverrides.substack = {
      mode: prev?.mode ?? "customized",
      ...prev,
      destinationSubtarget: substackPub.trim(),
    };
  }

  return {
    jobId: `job-${Date.now()}`,
    origin: "extension",
    surface,
    cityHost: session.cityHost || "zuchiangmai.com",
    ...(session.cityDid ? { cityDid: session.cityDid } : {}),
    authorDid: session.viewerDid || "did:zu:local",
    entityId: hydrated.pair.primary.entityId ?? session.activeEntityId,
    owner: hydrated.pair.primary.owner ?? session.activeEntityKind,
    draftId: hydrated.draftId,
    ...(hydrated.eventId ? { eventId: hydrated.eventId } : {}),
    sourceRefs: hydrated.sourceRefs,
    ...(hydrated.workKind ? { workKind: hydrated.workKind } : {}),
    ...(hydrated.creator?.length ? { creator: hydrated.creator } : {}),
    ...(hydrated.creditText ? { creditText: hydrated.creditText } : {}),
    contentCid: `cid-${hydrated.draftId}-${hydrated.title.length}-${hydrated.plainText.length}-${hydrated.curatedAssets.length}`,
    ...(relayCanonical && canonicalSource ? { canonicalSourceChannel: canonicalSource } : {}),
    targets: targets.map((channel) => {
      const expectedHandle = session.expectedHandles[channel];
      return { id: channel, channel, ...(expectedHandle ? { expectedHandle } : {}) };
    }),
    work: hydrated.articleWork,
    overrides: mergedOverrides,
  };
}
