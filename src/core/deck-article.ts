import type {
  AssetRef,
  CityDeckSection,
  CityDraftSummary,
  CityMaterialItem,
  CityWorkKind,
} from "../contracts/composer.ts";
import {
  cityArticleContent,
  previewBodyHtml,
  resolveDraftManuscript,
} from "./city-article.ts";
import {
  acquireCachedDeckSlides,
  type OpenedDeckSlides,
  peekCachedDeckSlides,
} from "./deck-slides.ts";
import { cleanMaterialTitle } from "./material-usage.ts";
import {
  fetchCityBlobBytes,
  fetchCityThumbnail,
  localMediaCacheUrl,
  normalizeCityAssetUrl,
  readLocalMediaObjectUrl,
  storeLocalMediaBytes,
} from "./pol-bridge.ts";

export interface ResolvedDeckChapter {
  readonly index: number;
  readonly slide: number;
  readonly timeMs: number;
  readonly timeLabel: string;
  readonly heading: string;
  readonly paragraphs: readonly string[];
  readonly quote?: string;
  readonly imageCid?: string;
  readonly imageMime?: string;
}

export interface ConvertedDeckMedia {
  readonly page: number;
  readonly asset: AssetRef;
  readonly previewUrl: string;
}

export interface ConvertedDeckManuscript {
  readonly title: string;
  readonly subtitle?: string;
  readonly lead: string;
  readonly bodyHtml: string;
  readonly plainText: string;
  readonly shortSegments: readonly string[];
  readonly coverMedia: ConvertedDeckMedia | null;
  readonly attachedMedia: readonly ConvertedDeckMedia[];
  readonly sourceRefs: readonly string[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function cleanLine(raw: string | undefined): string {
  return (raw ?? "").replace(/\s+/g, " ").trim();
}

function normCompare(raw: string | undefined): string {
  return cleanLine(raw)
    .toLowerCase()
    .replace(/[。！？!?；;，,、：:.\s—–-]+$/u, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatDeckClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function clampSlide(slide: number, fallbackIdx: number, totalPages: number): number {
  const upper = Math.max(1, totalPages);
  if (slide >= 1 && slide <= upper) return slide;
  return Math.min(upper, Math.max(1, fallbackIdx + 1));
}

export function deriveSlideHeading(
  slide: number,
  slideTexts?: ReadonlyMap<number, string>,
  firstPara?: string,
): string {
  const rawSlideText = slideTexts?.get(slide)?.trim() ?? "";
  if (rawSlideText) {
    const candidate = rawSlideText
      .split(/\n+|(?<=[。！？.!?])\s+/)
      .map((s) => s.trim())
      .find((s) => s.length >= 2 && !/^\d+$/.test(s));
    if (candidate) {
      return candidate.length <= 72 ? candidate : `${candidate.slice(0, 70).trim()}…`;
    }
  }
  const fp = (firstPara ?? "").trim();
  const colonIdx = fp.search(/[:：]/);
  if (colonIdx >= 2 && colonIdx <= 22) {
    return fp.slice(0, colonIdx).trim();
  }
  return `Slide ${slide}`;
}

export function isDistinctChapterHeading(
  heading: string,
  articleTitle: string,
  paragraphs: readonly string[],
): boolean {
  const normH = normCompare(heading);
  if (!normH || normH === normCompare(articleTitle) || /^slide\s+\d+$/i.test(heading.trim())) {
    return false;
  }
  const firstPara = normCompare(paragraphs[0] ?? "");
  if (firstPara && firstPara.startsWith(normH) && firstPara.length < normH.length + 12) {
    return false;
  }
  return true;
}

function deriveLeadFromChapters(
  title: string,
  chapters: readonly ResolvedDeckChapter[],
  fallback?: string,
): string {
  const explicit = cleanLine(fallback);
  if (!explicit) return "";
  const normLead = normCompare(explicit);
  if (!normLead || normLead === normCompare(title)) return "";
  for (const ch of chapters) {
    for (const p of ch.paragraphs) {
      const normP = normCompare(p);
      if (normP && (normP === normLead || normP.startsWith(normLead) || normLead.startsWith(normP))) {
        return "";
      }
    }
    if (ch.quote && normCompare(ch.quote) === normLead) return "";
  }
  return explicit.slice(0, 420);
}

export function hasStructuredManuscriptData(draft?: CityDraftSummary): boolean {
  if (!draft || draft.workKind === "replay") return false;
  if (draft.articleBlocks && draft.articleBlocks.length > 0) return true;
  if (
    draft.deckManuscripts &&
    Object.values(draft.deckManuscripts).some((ms) => ms.blocks.length > 0)
  ) {
    return true;
  }
  if (
    draft.deckArticles &&
    Object.values(draft.deckArticles).some((secs) => secs.length > 0)
  ) {
    return true;
  }
  if (draft.deckSections && draft.deckSections.length > 0) return true;
  return false;
}

export function resolveImportableWorkKind(
  item: Pick<CityMaterialItem, "kind" | "workKind">,
  matchedDraft?: CityDraftSummary,
): "recap" | "article" | undefined {
  if (item.workKind === "replay") return undefined;
  if (!hasStructuredManuscriptData(matchedDraft)) return undefined;
  if (item.workKind === "article" || matchedDraft?.workKind === "article") {
    return "article";
  }
  if (
    item.workKind === "recap" ||
    matchedDraft?.workKind === "recap" ||
    (item.kind === "deck" && item.workKind === undefined)
  ) {
    return "recap";
  }
  return undefined;
}

export function resolveEffectiveMaterialWorkKind(
  item: Pick<CityMaterialItem, "kind" | "workKind">,
  matchedDraft?: CityDraftSummary,
): CityWorkKind | undefined {
  const importKind = resolveImportableWorkKind(item, matchedDraft);
  if (importKind) return importKind;
  if (item.workKind === "recap" || item.workKind === "article") {
    return item.kind === "text" ? "text" : undefined;
  }
  return item.workKind;
}

export function findMatchingCityDraftForDeck(
  item: CityMaterialItem,
  cityDrafts: readonly CityDraftSummary[],
): CityDraftSummary | undefined {
  if (item.workKind === "replay") return undefined;
  const isImportableWork =
    item.workKind === "recap" ||
    item.workKind === "article" ||
    (item.kind === "deck" && item.workKind === undefined);
  if (!isImportableWork) return undefined;

  const bareRef = item.ref.replace(/^deck:/, "");
  const bareId = item.id.replace(/^deck:/, "");
  const scopeCandidates = cityDrafts.filter(
    (d) =>
      hasStructuredManuscriptData(d) &&
      (!d.eventId || !item.eventId || d.eventId === item.eventId) &&
      !d.edition,
  );
  const archiveCandidates = scopeCandidates.filter((d) => d.origin !== "draft");

  const matchExact = (list: readonly CityDraftSummary[]): CityDraftSummary | undefined =>
    list.find(
      (d) =>
        d.id === item.ref ||
        d.id === item.id ||
        (bareRef !== item.ref && d.id === bareRef) ||
        (bareId !== item.id && d.id === bareId),
    );

  const exact =
    matchExact(archiveCandidates) ??
    (item.workKind === "recap" || item.workKind === "article" ? matchExact(scopeCandidates) : undefined);
  if (exact) return exact;

  const linked = archiveCandidates.filter((d) => {
    const refs = d.fromRefs ?? [];
    return (
      refs.includes(item.ref) ||
      refs.includes(item.id) ||
      (bareRef !== item.ref && refs.includes(bareRef)) ||
      (bareId !== item.id && refs.includes(bareId))
    );
  });
  return linked.length === 1 ? linked[0] : undefined;
}

function isDocMime(mime: string): boolean {
  const low = mime.toLowerCase();
  return low.includes("pdf") || low.includes("presentation") || low.includes("powerpoint") || low.endsWith("pptx");
}

function decodeDataUrlBytes(url: string): Uint8Array | undefined {
  const commaIdx = url.indexOf(",");
  if (commaIdx === -1) return undefined;
  const header = url.slice(0, commaIdx);
  const body = url.slice(commaIdx + 1);
  if (/;base64$/i.test(header)) {
    const bin = atob(body);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  return new TextEncoder().encode(decodeURIComponent(body));
}

export function resolveDeckSlideAsset(
  item: CityMaterialItem,
  matchedDraft?: CityDraftSummary,
): AssetRef | undefined {
  if (matchedDraft?.docAsset && isDocMime(matchedDraft.docAsset.mime)) {
    return matchedDraft.docAsset;
  }
  if (item.docAsset && isDocMime(item.docAsset.mime)) {
    return item.docAsset;
  }
  if (item.asset && isDocMime(item.asset.mime)) {
    return item.asset;
  }
  return matchedDraft?.assets?.find((a) => isDocMime(a.mime));
}

export function resolveDeckSlideFileRef(
  item: CityMaterialItem,
  matchedDraft?: CityDraftSummary,
): { readonly cid: string; readonly mime: string } | undefined {
  const hit = resolveDeckSlideAsset(item, matchedDraft);
  return hit ? { cid: hit.cid, mime: hit.mime } : undefined;
}

export async function loadDeckDocumentBytes(
  item: CityMaterialItem,
  matchedDraft: CityDraftSummary | undefined,
  docRef: { readonly cid: string; readonly mime: string },
  cityHost: string,
): Promise<Uint8Array | undefined> {
  const docAsset = resolveDeckSlideAsset(item, matchedDraft);
  if (docAsset && docAsset.cid === docRef.cid) {
    if (docAsset.source.kind === "inline") {
      return docAsset.source.bytes;
    }
    if (docAsset.source.kind === "url" && docAsset.source.url.startsWith("data:")) {
      const decoded = decodeDataUrlBytes(docAsset.source.url);
      if (decoded && decoded.byteLength > 0) return decoded;
    }
  }
  return fetchCityBlobBytes(docRef.cid, docRef.mime, cityHost);
}

export function collectExplicitBlockAssetCids(matchedDraft?: CityDraftSummary): ReadonlySet<string> {
  const out = new Set<string>();
  if (!matchedDraft) return out;
  for (const b of matchedDraft.articleBlocks ?? []) {
    for (const cid of b.assetCids ?? []) out.add(cid);
  }
  for (const ms of Object.values(matchedDraft.deckManuscripts ?? {})) {
    for (const b of ms.blocks) {
      for (const cid of b.assetCids ?? []) out.add(cid);
    }
  }
  return out;
}

export function collectDeckSlideImageMap(
  item: CityMaterialItem,
  matchedDraft?: CityDraftSummary,
): ReadonlyMap<number, AssetRef> {
  const docRef = resolveDeckSlideFileRef(item, matchedDraft);
  const explicitCids = collectExplicitBlockAssetCids(matchedDraft);
  const hasStructuredBlocks = Boolean(
    matchedDraft?.articleBlocks?.length ||
      (matchedDraft?.deckManuscripts && Object.keys(matchedDraft.deckManuscripts).length > 0),
  );
  const map = new Map<number, AssetRef>();
  const imageAssets = (matchedDraft?.assets ?? []).filter(
    (a) =>
      a.mime.toLowerCase().startsWith("image/") &&
      a.cid !== docRef?.cid &&
      !explicitCids.has(a.cid),
  );
  for (let idx = 0; idx < imageAssets.length; idx += 1) {
    const asset = imageAssets[idx];
    if (asset) map.set(idx + 1, asset);
  }
  for (const sec of matchedDraft?.deckSections ?? []) {
    const secMime = (sec.imageMime ?? "image/jpeg").toLowerCase();
    if (
      sec.slide >= 1 &&
      sec.imageCid &&
      sec.imageCid !== docRef?.cid &&
      secMime.startsWith("image/") &&
      !map.has(sec.slide)
    ) {
      map.set(sec.slide, {
        cid: sec.imageCid,
        name: `${item.title || "slide"}-p${sec.slide}.jpg`,
        mime: sec.imageMime ?? "image/jpeg",
        size: 0,
        origin: item.pool === "private" ? "pod" : "archive",
        fromRef: item.ref,
        source: {
          kind: "url",
          url: `https://zuchiangmai.com/.well-known/pol-social/media/${encodeURIComponent(sec.imageCid)}.jpg`,
        },
      });
    }
  }
  if (!map.has(1) && !(docRef && hasStructuredBlocks)) {
    if (
      item.asset &&
      item.asset.mime.toLowerCase().startsWith("image/") &&
      item.asset.cid !== docRef?.cid &&
      !explicitCids.has(item.asset.cid)
    ) {
      map.set(1, item.asset);
    } else if (
      item.thumbCid &&
      item.thumbCid !== docRef?.cid &&
      !explicitCids.has(item.thumbCid) &&
      (!item.thumbMime || item.thumbMime.startsWith("image/"))
    ) {
      map.set(1, {
        cid: item.thumbCid,
        name: `${item.title || "cover"}.jpg`,
        mime: item.thumbMime ?? "image/jpeg",
        size: 0,
        origin: item.pool === "private" ? "pod" : "archive",
        fromRef: item.ref,
        source: {
          kind: "url",
          url: `https://zuchiangmai.com/.well-known/pol-social/media/${encodeURIComponent(item.thumbCid)}.jpg`,
        },
      });
    }
  }
  return map;
}

export function getDeckAvailableLangs(matchedDraft?: CityDraftSummary): readonly string[] {
  const articles = matchedDraft?.deckArticles;
  const manuscripts = matchedDraft?.deckManuscripts;
  if (!articles && !manuscripts) return [];
  const keySet = new Set<string>();
  if (articles) {
    for (const k of Object.keys(articles)) {
      if ((articles[k]?.length ?? 0) > 0) keySet.add(k);
    }
  }
  if (manuscripts) {
    for (const k of Object.keys(manuscripts)) {
      if ((manuscripts[k]?.blocks.length ?? 0) > 0) keySet.add(k);
    }
  }
  const keys = [...keySet];
  if (keys.length === 0) return [];
  const rank = (k: string): number => {
    const low = k.toLowerCase();
    if (low === "original") return 0;
    if (low === "zh-hans" || low === "zh" || low === "zh-cn") return 1;
    if (low === "en" || low.startsWith("en-")) return 2;
    return 10;
  };
  return [...keys].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export function pickDefaultDeckLang(
  availableLangs: readonly string[],
  uiLocale: "zh-Hans" | "en",
): string {
  if (availableLangs.length === 0) return "";
  if (uiLocale === "zh-Hans") {
    const zh = availableLangs.find((l) => l === "zh-Hans" || l === "zh" || l.toLowerCase() === "zh-cn");
    if (zh) return zh;
  } else {
    const en = availableLangs.find((l) => l === "en" || l.toLowerCase().startsWith("en-"));
    if (en) return en;
  }
  return availableLangs.includes("original") ? "original" : (availableLangs[0] ?? "");
}

export function formatDeckLangLabel(lang: string, uiLocale: "zh-Hans" | "en"): string {
  const low = lang.trim().toLowerCase();
  if (!low || low === "original") return uiLocale === "zh-Hans" ? "原文" : "Original";
  if (low === "zh-hans" || low === "zh" || low === "zh-cn") return "中文";
  if (low === "zh-hant" || low === "zh-tw") return "繁體中文";
  if (low === "en" || low.startsWith("en-")) return "English";
  if (low === "ja") return "日本語";
  if (low === "ko") return "한국어";
  if (low === "th") return "ไทย";
  try {
    return new Intl.DisplayNames([lang], { type: "language" }).of(lang) ?? lang;
  } catch {
    return lang;
  }
}

export function resolveDeckSectionsForLang(
  matchedDraft?: CityDraftSummary,
  selectedLang?: string,
): readonly CityDeckSection[] {
  if (selectedLang && matchedDraft?.deckArticles?.[selectedLang]) {
    return matchedDraft.deckArticles[selectedLang];
  }
  if (matchedDraft?.deckSections && matchedDraft.deckSections.length > 0) {
    return matchedDraft.deckSections;
  }
  const available = getDeckAvailableLangs(matchedDraft);
  const first = available[0];
  if (first && matchedDraft?.deckArticles?.[first]) {
    return matchedDraft.deckArticles[first];
  }
  return [];
}

export function buildResolvedDeckChapters(input: {
  readonly item: CityMaterialItem;
  readonly matchedDraft?: CityDraftSummary;
  readonly selectedLang?: string;
  readonly slideTexts?: ReadonlyMap<number, string>;
  readonly totalPages?: number;
}): readonly ResolvedDeckChapter[] {
  const { item, matchedDraft, selectedLang, slideTexts } = input;
  const imageAssetsCount = (matchedDraft?.assets ?? []).filter((a) => a.mime.toLowerCase().startsWith("image/")).length;
  const pages = Math.max(
    1,
    input.totalPages ?? 0,
    item.deckPages ?? 0,
    imageAssetsCount,
    slideTexts?.size ?? 0,
  );

  const deckSections = resolveDeckSectionsForLang(matchedDraft, selectedLang).filter(
    (s) => (s.paragraphs ?? []).some((p) => p.trim().length > 0) || s.text.trim().length > 0,
  );
  if (deckSections.length > 0) {
    const distinctSlides = new Set(
      deckSections.map((sec, idx) => clampSlide(sec.slide, idx, pages)),
    );
    if (pages >= 2 && distinctSlides.size <= 1) {
      const allParas: string[] = [];
      for (const sec of deckSections) {
        const secParagraphs = sec.paragraphs ?? [];
        const rawParas =
          secParagraphs.length > 0
            ? secParagraphs.map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean)
            : sec.text
                .split(/\n{2,}/)
                .map((p) => p.replace(/\s+/g, " ").trim())
                .filter(Boolean);
        allParas.push(...rawParas);
      }
      const targetChapterCount = Math.min(pages, Math.max(2, Math.min(18, allParas.length || pages)));
      const distributed: ResolvedDeckChapter[] = [];
      for (let c = 0; c < targetChapterCount; c += 1) {
        const slide =
          targetChapterCount >= pages
            ? c + 1
            : clampSlide(Math.floor((c * (pages - 1)) / Math.max(1, targetChapterCount - 1)) + 1, c, pages);
        const start = Math.floor((c * allParas.length) / targetChapterCount);
        const end = Math.floor(((c + 1) * allParas.length) / targetChapterCount);
        const slice = allParas.slice(start, end);
        const slideFallback = slideTexts?.get(slide)?.trim();
        const paragraphs = slice.length > 0 ? slice : slideFallback ? [slideFallback] : [];
        if (paragraphs.length === 0 && allParas.length > 0) continue;
        const heading = deriveSlideHeading(slide, slideTexts, paragraphs[0]);
        distributed.push({
          index: distributed.length,
          slide,
          timeMs: c * 60_000,
          timeLabel: formatDeckClock(c * 60_000),
          heading,
          paragraphs: paragraphs.length > 0 ? paragraphs : [heading],
        });
      }
      if (distributed.length > 1) return distributed;
    }
    return deckSections.map((sec, idx): ResolvedDeckChapter => {
      const secParagraphs = sec.paragraphs ?? [];
      const rawParas =
        secParagraphs.length > 0
          ? secParagraphs.map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean)
          : sec.text
              .split(/\n{2,}/)
              .map((p) => p.replace(/\s+/g, " ").trim())
              .filter(Boolean);
      const slide = clampSlide(sec.slide, idx, pages);
      const timeMs = Math.max(0, Math.round(sec.timeMs || sec.t || 0));
      const heading = deriveSlideHeading(slide, slideTexts, rawParas[0]);
      const paras = rawParas.map((p, pIdx) => {
        if (pIdx !== 0) return p;
        const p1 = `${heading}：`;
        const p2 = `${heading}:`;
        if (p.startsWith(p1)) return p.slice(p1.length).trim() || p;
        if (p.startsWith(p2)) return p.slice(p2.length).trim() || p;
        return p;
      });
      const matchingQuote = item.inlineQuotes?.find(
        (q) => Math.abs(q.timeMs - timeMs) <= 45_000 && q.text.trim().length > 0,
      );
      return {
        index: idx,
        slide,
        timeMs,
        timeLabel: formatDeckClock(timeMs),
        heading,
        paragraphs: paras,
        ...(matchingQuote ? { quote: `${matchingQuote.text} — ${matchingQuote.speaker}` } : {}),
        ...(sec.imageCid ? { imageCid: sec.imageCid } : {}),
        ...(sec.imageMime ? { imageMime: sec.imageMime } : {}),
      };
    });
  }

  if (item.kind !== "deck" && item.workKind !== "replay") {
    return [];
  }

  const fullPlain = (matchedDraft?.plainText ?? "").trim();
  if (fullPlain.length > 0) {
    const rawParas = fullPlain
      .split(/\n{2,}/)
      .map((p) => p.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (rawParas.length > 0) {
      const targetChapterCount = Math.min(pages, Math.max(1, Math.min(10, rawParas.length)));
      const chapters: ResolvedDeckChapter[] = [];
      for (let c = 0; c < targetChapterCount; c += 1) {
        const start = Math.floor((c * rawParas.length) / targetChapterCount);
        const end = Math.floor(((c + 1) * rawParas.length) / targetChapterCount);
        const slice = rawParas.slice(start, end);
        if (slice.length === 0) continue;
        const slide = clampSlide(Math.floor((c * pages) / targetChapterCount) + 1, c, pages);
        const heading = deriveSlideHeading(slide, slideTexts, slice[0]);
        chapters.push({
          index: chapters.length,
          slide,
          timeMs: c * 60_000,
          timeLabel: formatDeckClock(c * 60_000),
          heading,
          paragraphs: slice,
        });
      }
      if (chapters.length > 0) return chapters;
    }
  }

  const excerptChunks = (item.excerpt ?? "")
    .split(/[；;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (excerptChunks.length > 1 || (item.inlineQuotes && item.inlineQuotes.length > 0)) {
    const chapters: ResolvedDeckChapter[] = [];
    for (let idx = 0; idx < excerptChunks.length; idx += 1) {
      const chunk = excerptChunks[idx] ?? "";
      const pageNumMatch = /(?:第\s*(\d+)\s*[页章]|slide\s*(\d+)|p(\d+))/i.exec(chunk);
      const parsedPage = Number(pageNumMatch?.[1] ?? pageNumMatch?.[2] ?? pageNumMatch?.[3] ?? 0);
      const slide = clampSlide(parsedPage || idx + 1, idx, pages);
      const colonIdx = chunk.search(/[:：]/);
      const heading =
        colonIdx > 0 && colonIdx <= 18
          ? chunk.slice(0, colonIdx).trim()
          : deriveSlideHeading(slide, slideTexts, chunk);
      const body = colonIdx > 0 && colonIdx <= 18 ? chunk.slice(colonIdx + 1).trim() : chunk;
      chapters.push({
        index: chapters.length,
        slide,
        timeMs: idx * 90_000,
        timeLabel: formatDeckClock(idx * 90_000),
        heading,
        paragraphs: [body || chunk],
      });
    }
    if (item.inlineQuotes) {
      for (const q of item.inlineQuotes) {
        const slide = clampSlide(chapters.length + 1, chapters.length, pages);
        chapters.push({
          index: chapters.length,
          slide,
          timeMs: q.timeMs,
          timeLabel: q.timeLabel ?? formatDeckClock(q.timeMs),
          heading: q.speaker,
          paragraphs: [q.text],
          quote: `${q.text} — ${q.speaker}`,
        });
      }
    }
    if (chapters.length > 0) return chapters;
  }

  if (slideTexts && slideTexts.size > 0) {
    const orderedEntries = [...slideTexts.entries()].sort((a, b) => a[0] - b[0]);
    const chapters: ResolvedDeckChapter[] = [];
    for (const [page, txt] of orderedEntries) {
      const clean = txt.trim();
      if (!clean) continue;
      const heading = deriveSlideHeading(page, slideTexts);
      const rest = clean.startsWith(heading) ? clean.slice(heading.length).trim() : clean;
      chapters.push({
        index: chapters.length,
        slide: page,
        timeMs: (page - 1) * 60_000,
        timeLabel: formatDeckClock((page - 1) * 60_000),
        heading,
        paragraphs: [rest || clean],
      });
    }
    if (chapters.length > 0) return chapters;
  }

  if (pages >= 2) {
    const count = Math.min(pages, 18);
    return Array.from({ length: count }, (_, idx): ResolvedDeckChapter => {
      const slide =
        count >= pages
          ? idx + 1
          : clampSlide(Math.floor((idx * (pages - 1)) / Math.max(1, count - 1)) + 1, idx, pages);
      const heading = idx === 0 ? cleanMaterialTitle(item.title, "Slide 1") : deriveSlideHeading(slide, slideTexts);
      const bodyText =
        idx === 0
          ? item.excerpt?.trim() || cleanMaterialTitle(item.title, "Deck Overview")
          : slideTexts?.get(slide)?.trim() || "";
      return {
        index: idx,
        slide,
        timeMs: idx * 60_000,
        timeLabel: formatDeckClock(idx * 60_000),
        heading,
        paragraphs: bodyText ? [bodyText] : [],
      };
    });
  }

  return [
    {
      index: 0,
      slide: 1,
      timeMs: 0,
      timeLabel: "00:00",
      heading: cleanMaterialTitle(item.title, "Slide 1"),
      paragraphs: [item.excerpt?.trim() || cleanMaterialTitle(item.title, "Deck Overview")],
    },
  ];
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(fallback);
      });
  });
}

export async function resolveSlideVisualUrl(
  page: number,
  slideImages: ReadonlyMap<number, AssetRef>,
  cityHost = "zuchiangmai.com",
  maxDim = 960,
  timeoutMs = 1800,
): Promise<string | null> {
  const asset = slideImages.get(page);
  if (!asset) return null;
  return resolveDeckAssetUrl(asset, cityHost, maxDim, timeoutMs);
}

async function resolveDeckAssetUrl(
  asset: AssetRef, cityHost: string, maxDim: number, timeoutMs: number,
): Promise<string | null> {
  if (asset.source.kind === "inline") return storeLocalMediaBytes(asset.cid, asset.source.bytes, asset.mime);
  if (asset.source.kind === "url") {
    if (asset.source.url.startsWith("data:") || asset.source.url.startsWith("blob:")) {
      return asset.source.url;
    }
  }
  const directFallback = asset.source.kind !== "url" ? null
    : asset.source.url.startsWith("https://zupost.local/") ? await readLocalMediaObjectUrl(asset.cid)
    : normalizeCityAssetUrl(asset.source.url, cityHost);
  const thumb = await withTimeout(fetchCityThumbnail(asset.cid, asset.mime, maxDim), timeoutMs, null);
  if (thumb) return thumb;
  return directFallback;
}

export async function convertDeckToManuscript(input: {
  readonly item: CityMaterialItem;
  readonly matchedDraft?: CityDraftSummary;
  readonly selectedLang?: string;
  readonly preloadedChapters?: readonly ResolvedDeckChapter[];
  readonly openedDeck?: OpenedDeckSlides;
  readonly cityHost?: string;
  readonly untitledFallback?: string;
}): Promise<ConvertedDeckManuscript> {
  const { item, matchedDraft, selectedLang, untitledFallback = "Untitled" } = input;
  const cityHost = input.cityHost ?? "zuchiangmai.com";
  const available = getDeckAvailableLangs(matchedDraft);
  const lang = selectedLang || matchedDraft?.lang || matchedDraft?.articleLangs?.[0] || available[0];
  if (
    lang &&
    (available.length > 0 || (matchedDraft?.articleLangs?.length ?? 0) > 0) &&
    !available.includes(lang) &&
    !(available.length === 0 && matchedDraft?.articleBlocks?.length && lang === matchedDraft.lang)
  ) {
    throw new Error("This language edition is not loaded. Open it again in Archive.");
  }
  const cleanTitle = cleanMaterialTitle(matchedDraft?.title || item.title, untitledFallback);

  const docRef = resolveDeckSlideFileRef(item, matchedDraft);
  let activeDeck = input.openedDeck ?? (docRef ? peekCachedDeckSlides(docRef.cid) : undefined);
  const slideImages = collectDeckSlideImageMap(item, matchedDraft);
  const msHit = matchedDraft ? resolveDraftManuscript(matchedDraft, lang) : undefined;
  const structuredBlocks =
    msHit && msHit.manuscript.blocks.length > 0
      ? msHit.manuscript.blocks
      : matchedDraft?.articleBlocks && matchedDraft.articleBlocks.length > 0
        ? matchedDraft.articleBlocks
        : undefined;
  if (matchedDraft && structuredBlocks && structuredBlocks.length > 0) {
    const msTitle = cleanMaterialTitle(
      msHit?.manuscript.title || matchedDraft.title || item.title,
      untitledFallback,
    );
    const neededSlides = [
      ...new Set(
        structuredBlocks
          .filter((b) => b.kind === "image" && b.slide !== undefined && !b.assetCids?.length)
          .map((b) => b.slide!)
          .filter((s) => s >= 1),
      ),
    ];
    if (neededSlides.some((p) => !slideImages.has(p)) && !activeDeck && docRef) {
      activeDeck = await withTimeout(
        acquireCachedDeckSlides(docRef.cid, docRef.mime, () =>
          loadDeckDocumentBytes(item, matchedDraft, docRef, cityHost),
        ),
        18000,
        undefined,
      );
    }
    const extraAssets: AssetRef[] = [];
    const extraSections: CityDeckSection[] = [];
    const previewByCid = new Map<string, string>();
    const existingAssetCids = new Set((matchedDraft.assets ?? []).map((a) => a.cid));
    const pushExtraAsset = (asset: AssetRef): void => {
      if (!existingAssetCids.has(asset.cid)) {
        existingAssetCids.add(asset.cid);
        extraAssets.push(asset);
      }
    };
    for (const page of neededSlides) {
      const existing = slideImages.get(page);
      if (existing && !activeDeck) {
        pushExtraAsset(existing);
        extraSections.push({ slide: page, timeMs: 0, text: "", imageCid: existing.cid, imageMime: existing.mime });
        const url = await resolveSlideVisualUrl(page, slideImages, cityHost, 960, 140);
        if (url) previewByCid.set(existing.cid, url);
      } else if (activeDeck) {
        const rendered = await activeDeck.renderSlideJpeg(page, 1920).catch(() => undefined);
        if (rendered) {
          const cid = `deck-slide-${item.id}-p${page}`;
          const previewUrl = await storeLocalMediaBytes(cid, rendered.bytes, "image/jpeg");
          const asset: AssetRef = {
            cid,
            name: `${msTitle} - P${page}.jpg`,
            mime: "image/jpeg",
            size: rendered.bytes.byteLength,
            width: rendered.width,
            height: rendered.height,
            origin: "local",
            fromRef: item.ref,
            source: { kind: "url", url: localMediaCacheUrl(cid) },
          };
          pushExtraAsset(asset);
          extraSections.push({ slide: page, timeMs: 0, text: "", imageCid: cid, imageMime: "image/jpeg" });
          previewByCid.set(cid, previewUrl);
        } else if (existing) {
          pushExtraAsset(existing);
          extraSections.push({ slide: page, timeMs: 0, text: "", imageCid: existing.cid, imageMime: existing.mime });
          const url = await resolveSlideVisualUrl(page, slideImages, cityHost, 960, 140);
          if (url) previewByCid.set(existing.cid, url);
        }
      } else if (existing) {
        pushExtraAsset(existing);
        extraSections.push({ slide: page, timeMs: 0, text: "", imageCid: existing.cid, imageMime: existing.mime });
        const url = await resolveSlideVisualUrl(page, slideImages, cityHost, 960, 140);
        if (url) previewByCid.set(existing.cid, url);
      }
    }
    const mergedDraft: CityDraftSummary = {
      ...matchedDraft,
      assets: [...(matchedDraft.assets ?? []), ...extraAssets],
      deckSections: [...(matchedDraft.deckSections ?? []), ...extraSections],
    };
    const content = cityArticleContent(mergedDraft, msHit?.langKey ?? lang);
    if (content.missingMedia) {
      throw new Error("Requested slide or article photo is unavailable. Check its visibility in Archive.");
    }
    const resolveAssetPreview = async (asset: AssetRef): Promise<string> => {
      const known = previewByCid.get(asset.cid);
      if (known) return known;
      if (asset.source.kind === "url") {
        if (asset.source.url.startsWith("data:") || asset.source.url.startsWith("blob:")) {
          return asset.source.url;
        }
        if (asset.source.url.startsWith("https://zupost.local/")) {
          const loc = await readLocalMediaObjectUrl(asset.cid);
          if (loc) return loc;
        }
        const thumb = await withTimeout(fetchCityThumbnail(asset.cid, asset.mime, 960), 180, null);
        if (thumb) return thumb;
        return normalizeCityAssetUrl(asset.source.url, cityHost);
      }
      return normalizeCityAssetUrl(`/.well-known/pol-social/media/${encodeURIComponent(asset.cid)}.jpg`, cityHost);
    };
    const attachedMedia: ConvertedDeckMedia[] = [];
    for (let idx = 0; idx < content.assets.length; idx += 1) {
      const asset = content.assets[idx]!;
      const previewUrl = await resolveAssetPreview(asset);
      attachedMedia.push({ page: idx + 1, asset, previewUrl });
    }
    const fallbackSlideCover = !content.cover ? slideImages.get(1) : undefined;
    const resolvedCoverAsset = content.cover ?? fallbackSlideCover;
    const coverEntry = resolvedCoverAsset
      ? attachedMedia.find((m) => m.asset.cid === resolvedCoverAsset.cid) ?? {
          page: 1,
          asset: resolvedCoverAsset,
          previewUrl: await resolveAssetPreview(resolvedCoverAsset),
        }
      : null;
    if (coverEntry && !attachedMedia.some((m) => m.asset.cid === coverEntry.asset.cid)) {
      attachedMedia.unshift(coverEntry);
    }
    const hydratedBody = previewBodyHtml(content.bodyHtml, attachedMedia);
    const plainLines = structuredBlocks
      .map((b) => (b.text ?? "").trim())
      .filter(Boolean);
    const plainText = plainLines.join("\n\n") || matchedDraft.plainText.trim() || msTitle;
    const msLead = content.lead.trim();
    const shortSegments = plainLines.slice(0, 8).map((line, i) =>
      (i === 0 && !line.startsWith(msTitle) ? `${msTitle}\n\n${line}` : line).slice(0, 265),
    );
    return {
      title: msTitle,
      ...(content.subtitle ? { subtitle: content.subtitle } : {}),
      lead: msLead,
      bodyHtml: `${hydratedBody}<p></p>`,
      plainText,
      shortSegments: shortSegments.length > 0 ? shortSegments : [msTitle],
      coverMedia: coverEntry,
      attachedMedia,
      sourceRefs: [...new Set([item.ref, ...content.sourceRefs])],
    };
  }
  const resolvedSections = resolveDeckSectionsForLang(matchedDraft, selectedLang);
  const distinctResolvedSlides = new Set(resolvedSections.map((s) => s.slide));
  const hasMultiSlideChapters =
    (input.preloadedChapters?.length ?? 0) > 1 || distinctResolvedSlides.size > 1;
  const needsRawDocumentParse = !activeDeck && slideImages.size < 2;

  if (needsRawDocumentParse && docRef) {
    activeDeck = await withTimeout(
      acquireCachedDeckSlides(docRef.cid, docRef.mime, () =>
        loadDeckDocumentBytes(item, matchedDraft, docRef, cityHost),
      ),
      18000,
      undefined,
    );
  }

  let resolvedSlideTexts = activeDeck?.slideTexts;
  if (activeDeck && !hasMultiSlideChapters && activeDeck.slideTexts.size === 0 && activeDeck.ensureSlideTexts) {
    resolvedSlideTexts = await withTimeout(activeDeck.ensureSlideTexts(24), 4000, activeDeck.slideTexts);
  }

    const totalPages = Math.max(
      1,
      activeDeck?.count ?? 0,
      item.deckPages ?? 0,
      slideImages.size,
    );

    const chapters =
      input.preloadedChapters && input.preloadedChapters.length > 1
        ? input.preloadedChapters
        : buildResolvedDeckChapters({
            item,
            ...(matchedDraft ? { matchedDraft } : {}),
            ...(selectedLang ? { selectedLang } : {}),
            ...(resolvedSlideTexts ? { slideTexts: resolvedSlideTexts } : {}),
            totalPages,
          });

    const wantedPages: number[] = [1];
    for (const ch of chapters) {
      if (ch.slide >= 1 && ch.slide <= totalPages && !wantedPages.includes(ch.slide)) {
        wantedPages.push(ch.slide);
      }
      if (wantedPages.length >= 20) break;
    }
    if (wantedPages.length < 2 && totalPages >= 2) {
      const extraCount = Math.min(totalPages, 16);
      for (let i = 1; i < extraCount; i += 1) {
        const page =
          extraCount >= totalPages
            ? i + 1
            : clampSlide(Math.floor((i * (totalPages - 1)) / Math.max(1, extraCount - 1)) + 1, i, totalPages);
        if (!wantedPages.includes(page)) wantedPages.push(page);
      }
    }

    const renderPageEntry = async (page: number): Promise<ConvertedDeckMedia | undefined> => {
      const existingAsset = slideImages.get(page);
      if (existingAsset && !activeDeck) {
        const previewUrl = await resolveSlideVisualUrl(page, slideImages, cityHost, 960, 140);
        if (previewUrl) {
          return {
            page,
            asset: { ...existingAsset, fromRef: item.ref },
            previewUrl,
          };
        }
      }

      if (activeDeck) {
        const rendered = await activeDeck.renderSlideJpeg(page, 1920).catch(() => undefined);
        if (rendered) {
          const cid = `deck-slide-${docRef?.cid ?? item.id}-p${page}`;
          const previewUrl = await storeLocalMediaBytes(cid, rendered.bytes, "image/jpeg");
          const asset: AssetRef = {
            cid,
            name: `${cleanTitle} - P${page}.jpg`,
            mime: "image/jpeg",
            size: rendered.bytes.byteLength,
            width: rendered.width,
            height: rendered.height,
            origin: "local",
            fromRef: item.ref,
            source: { kind: "url", url: localMediaCacheUrl(cid) },
          };
          return { page, asset, previewUrl };
        }
      }

      if (existingAsset) {
        const previewUrl = await resolveSlideVisualUrl(page, slideImages, cityHost, 960, 140);
        if (previewUrl) {
          return {
            page,
            asset: { ...existingAsset, fromRef: item.ref },
            previewUrl,
          };
        }
      }
      return undefined;
    };

    const pageEntries: Array<ConvertedDeckMedia | undefined> = [];
    for (let i = 0; i < wantedPages.length; i += 2) {
      const pair = wantedPages.slice(i, i + 2);
      const renderedPair = await Promise.all(pair.map((p) => renderPageEntry(p)));
      pageEntries.push(...renderedPair);
    }

    const renderedByPage = new Map<number, ConvertedDeckMedia>();
    for (const entry of pageEntries) {
      if (entry) renderedByPage.set(entry.page, entry);
    }

    const coverMedia = renderedByPage.get(1) ?? [...renderedByPage.values()][0] ?? null;
    const attachedMedia = [...renderedByPage.values()];

    const lead =
      deriveLeadFromChapters(cleanTitle, chapters, matchedDraft?.lead || item.excerpt) ||
      (item.eventTitle && normCompare(item.eventTitle) !== normCompare(cleanTitle) ? item.eventTitle : "");

    const htmlParts: string[] = [];
    const plainParts: string[] = [];
    const embeddedSlides = new Set<number>();
    if (coverMedia && renderedByPage.size > 1) {
      embeddedSlides.add(coverMedia.page);
    }

    for (let idx = 0; idx < chapters.length; idx += 1) {
      const ch = chapters[idx];
      if (!ch) continue;
      const keepH = isDistinctChapterHeading(ch.heading, cleanTitle, ch.paragraphs);
      if (keepH) {
        htmlParts.push(`<h2>${escapeHtml(ch.heading)}</h2>`);
        plainParts.push(ch.heading);
      }

      if (!embeddedSlides.has(ch.slide)) {
        const slideMedia = renderedByPage.get(ch.slide);
        if (slideMedia) {
          embeddedSlides.add(ch.slide);
          const alt = `${cleanTitle} · P${ch.slide}`;
          htmlParts.push(
            `<img src="${escapeHtml(slideMedia.previewUrl)}" alt="${escapeHtml(alt)}" title="${escapeHtml(alt)}" data-cid="${escapeHtml(slideMedia.asset.cid)}" data-slide="${ch.slide}" />`,
          );
        }
      }

      for (let pIdx = 0; pIdx < ch.paragraphs.length; pIdx += 1) {
        const p = cleanLine(ch.paragraphs[pIdx]);
        if (!p) continue;
        if (idx === 0 && pIdx === 0 && lead && normCompare(p) === normCompare(lead) && ch.paragraphs.length > 1) {
          continue;
        }
        let cleanPara = p;
        if (keepH) {
          const prefixColon = `${ch.heading}：`;
          const prefixAscii = `${ch.heading}:`;
          if (cleanPara.startsWith(prefixColon)) cleanPara = cleanPara.slice(prefixColon.length).trim();
          else if (cleanPara.startsWith(prefixAscii)) cleanPara = cleanPara.slice(prefixAscii.length).trim();
        }
        if (!cleanPara) continue;
        htmlParts.push(`<p>${escapeHtml(cleanPara)}</p>`);
        plainParts.push(cleanPara);
      }

      if (ch.quote && !ch.paragraphs.some((p) => normCompare(p) === normCompare(ch.quote))) {
        htmlParts.push(`<blockquote><p>${escapeHtml(ch.quote)}</p></blockquote>`);
        plainParts.push(ch.quote);
      }
    }

    if (embeddedSlides.size <= 1 && renderedByPage.size > 1) {
      const extraMedia = [...renderedByPage.values()]
        .filter((m) => !embeddedSlides.has(m.page))
        .sort((a, b) => a.page - b.page);
      if (extraMedia.length > 0) {
        const paraIndexes: number[] = [];
        for (let idx = 0; idx < htmlParts.length; idx += 1) {
          if (htmlParts[idx]?.startsWith("<p>")) paraIndexes.push(idx);
        }
        if (paraIndexes.length > 0) {
          const buckets = new Map<number, string[]>();
          for (let i = 0; i < extraMedia.length; i += 1) {
            const media = extraMedia[i];
            if (!media) continue;
            const alt = `${cleanTitle} · P${media.page}`;
            const imgTag = `<img src="${escapeHtml(media.previewUrl)}" alt="${escapeHtml(alt)}" title="${escapeHtml(alt)}" data-cid="${escapeHtml(media.asset.cid)}" data-slide="${media.page}" />`;
            const paraPos =
              paraIndexes[
                Math.min(
                  paraIndexes.length - 1,
                  Math.floor((i * paraIndexes.length) / extraMedia.length),
                )
              ] ?? paraIndexes[paraIndexes.length - 1]!;
            const list = buckets.get(paraPos) ?? [];
            list.push(imgTag);
            buckets.set(paraPos, list);
            embeddedSlides.add(media.page);
          }
          const sortedPositions = [...buckets.keys()].sort((a, b) => b - a);
          for (const pos of sortedPositions) {
            const imgs = buckets.get(pos);
            if (imgs && imgs.length > 0) {
              htmlParts.splice(pos + 1, 0, ...imgs);
            }
          }
        } else {
          for (const media of extraMedia) {
            const alt = `${cleanTitle} · P${media.page}`;
            htmlParts.push(
              `<img src="${escapeHtml(media.previewUrl)}" alt="${escapeHtml(alt)}" title="${escapeHtml(alt)}" data-cid="${escapeHtml(media.asset.cid)}" data-slide="${media.page}" />`,
            );
            embeddedSlides.add(media.page);
          }
        }
      }
    }

    if (htmlParts.length === 0) {
      const fallbackText = lead || cleanTitle;
      htmlParts.push(`<p>${escapeHtml(fallbackText)}</p>`);
      plainParts.push(fallbackText);
    }

    const shortSegments: string[] = [];
    const maxSegs = Math.min(8, Math.max(1, chapters.length));
    for (let i = 0; i < maxSegs; i += 1) {
      const ch = chapters[i];
      if (!ch) continue;
      const head =
        i === 0
          ? cleanTitle
          : isDistinctChapterHeading(ch.heading, cleanTitle, ch.paragraphs)
            ? ch.heading
            : "";
      const body = ch.paragraphs[0]?.slice(0, 200) ?? "";
      const combined = [head, body].filter(Boolean).join("\n\n").slice(0, 265);
      if (combined) shortSegments.push(combined);
    }
    if (shortSegments.length === 0) {
      shortSegments.push(cleanTitle);
    }

    const refs = new Set<string>([item.ref]);
    for (const r of matchedDraft?.fromRefs ?? []) refs.add(r);

    return {
      title: cleanTitle,
      lead,
      bodyHtml: `${htmlParts.join("")}<p></p>`,
      plainText: plainParts.join("\n\n"),
      shortSegments,
      coverMedia,
      attachedMedia,
      sourceRefs: [...refs],
    };
}
