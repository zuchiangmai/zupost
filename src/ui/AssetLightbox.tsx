import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type {
  AssetRef,
  CityArticleMarkInput,
  CityArticleTextMark,
  CityDraftSummary,
  CityInlineMarkType,
  CityMaterialItem,
} from "../contracts/composer.ts";
import { resolveDraftManuscript } from "../core/city-article.ts";
import { parseArticleMark } from "../core/city-bridge-parser.ts";
import {
  buildResolvedDeckChapters,
  collectDeckSlideImageMap,
  findMatchingCityDraftForDeck,
  formatDeckLangLabel,
  getDeckAvailableLangs,
  isDistinctChapterHeading,
  loadDeckDocumentBytes,
  pickDefaultDeckLang,
  type ResolvedDeckChapter,
  resolveDeckSlideFileRef,
  resolveEffectiveMaterialWorkKind,
  resolveImportableWorkKind,
  resolveSlideVisualUrl,
} from "../core/deck-article.ts";
import {
  acquireCachedDeckSlides,
  evictCachedDeckSlides,
  type OpenedDeckSlides,
  peekCachedDeckSlides,
} from "../core/deck-slides.ts";
import { cleanMaterialTitle } from "../core/material-usage.ts";
import {
  fetchCityThumbnail,
  localMediaCacheUrl,
  normalizeCityAssetUrl,
  readLocalMediaObjectUrl,
  refreshCityBridgeState,
  resolveMaterialPreviewUrl,
  storeLocalMediaBytes,
} from "../core/pol-bridge.ts";
import {
  formatCreatorAttribution,
  type Locale,
  type MessageKey,
  resolveMaterialKindLabel,
} from "./i18n.ts";

export interface PreloadedDeckContext {
  readonly chapters: readonly ResolvedDeckChapter[];
  readonly openedDeck?: OpenedDeckSlides;
  readonly selectedLang?: string;
}

export interface AssetLightboxProps {
  readonly locale?: Locale;
  readonly item: CityMaterialItem;
  readonly siblings: readonly CityMaterialItem[];
  readonly cityDrafts?: readonly CityDraftSummary[];
  readonly cityHost?: string;
  readonly picked: boolean;
  readonly mode: "hub" | "editor" | "distribute";
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onNavigate: (item: CityMaterialItem) => void;
  readonly onClose: () => void;
  readonly onTogglePick: (item: CityMaterialItem) => void;
  readonly onWriteWith: (item: CityMaterialItem) => void;
  readonly onConvertToArticle: (item: CityMaterialItem, preloaded?: PreloadedDeckContext) => Promise<void> | void;
  readonly onSetCover?: (item: CityMaterialItem) => void;
  readonly onInsertBody?: (item: CityMaterialItem) => void;
  readonly onClipText?: (text: string, item: CityMaterialItem) => void;
  readonly onInsertRenderedSlide?: (asset: AssetRef, previewUrl: string, item: CityMaterialItem) => void;
  readonly onMakeQuoteCard?: (item: CityMaterialItem) => void;
}

function formatDate(ts: number | undefined): string {
  if (!ts) return "";
  const d = new Date(ts);
  const y = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}/${mm}/${dd}`;
}

function syncInitialAssetUrl(asset: AssetRef | undefined, cityHost: string, fallbackCid?: string): string | null {
  if (asset) {
    if (asset.source.kind === "url") {
      if (asset.source.url.startsWith("data:") || asset.source.url.startsWith("blob:")) {
        return asset.source.url;
      }
      if (asset.source.url.startsWith("https://zupost.local/")) {
        return null;
      }
      return normalizeCityAssetUrl(asset.source.url, cityHost);
    }
    return normalizeCityAssetUrl(`/.well-known/pol-social/media/${encodeURIComponent(asset.cid)}.jpg`, cityHost);
  }
  if (fallbackCid) {
    return normalizeCityAssetUrl(`/.well-known/pol-social/media/${encodeURIComponent(fallbackCid)}.jpg`, cityHost);
  }
  return null;
}

const INLINE_MARK_ORDER: readonly CityInlineMarkType[] = ["code", "italic", "bold", "link"];

function renderMarkedInlineNodes(
  text: string,
  marks?: readonly CityArticleMarkInput[],
): ReactNode {
  if (!text) return null;
  const renderPlainLines = (raw: string, keyPrefix: string): ReactNode[] => {
    const lines = raw.split("\n");
    const nodes: ReactNode[] = [];
    for (let idx = 0; idx < lines.length; idx += 1) {
      if (idx > 0) nodes.push(<br key={`${keyPrefix}-br-${idx}`} />);
      const part = lines[idx] ?? "";
      if (part) nodes.push(<Fragment key={`${keyPrefix}-t-${idx}`}>{part}</Fragment>);
    }
    return nodes;
  };
  if (!marks || marks.length === 0) {
    return renderPlainLines(text, "plain");
  }
  const normalized: CityArticleTextMark[] = [];
  for (const rawMark of marks) {
    const parsed = parseArticleMark(rawMark, text);
    if (parsed) normalized.push(parsed);
  }
  if (normalized.length === 0) {
    return renderPlainLines(text, "plain");
  }
  const boundarySet = new Set<number>([0, text.length]);
  for (const m of normalized) {
    boundarySet.add(m.start);
    boundarySet.add(m.end);
  }
  const boundaries = [...boundarySet].sort((a, b) => a - b);
  const out: ReactNode[] = [];

  for (let idx = 0; idx < boundaries.length - 1; idx += 1) {
    const start = boundaries[idx];
    const end = boundaries[idx + 1];
    if (start === undefined || end === undefined || end <= start) continue;
    const slice = text.slice(start, end);
    const activeByType = new Map<CityInlineMarkType, CityArticleTextMark>();
    for (const m of normalized) {
      if (m.start <= start && m.end >= end && !activeByType.has(m.type)) {
        activeByType.set(m.type, m);
      }
    }
    const lines = slice.split("\n");
    for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
      if (lineIdx > 0) out.push(<br key={`m-${idx}-br-${lineIdx}`} />);
      const piece = lines[lineIdx] ?? "";
      if (!piece) continue;
      let node: ReactNode = piece;
      for (const markType of INLINE_MARK_ORDER) {
        const hit = activeByType.get(markType);
        if (!hit) continue;
        if (markType === "code") {
          node = <code>{node}</code>;
        } else if (markType === "italic") {
          node = <em>{node}</em>;
        } else if (markType === "bold") {
          node = <strong>{node}</strong>;
        } else if (markType === "link" && hit.href) {
          node = (
            <a href={hit.href} target="_blank" rel="noopener noreferrer">
              {node}
            </a>
          );
        }
      }
      out.push(<Fragment key={`m-${idx}-${lineIdx}`}>{node}</Fragment>);
    }
  }
  return out;
}

export function AssetLightbox(props: AssetLightboxProps): ReactNode {
  const {
    locale = "zh-Hans",
    item,
    siblings,
    cityDrafts = [],
    cityHost = "zuchiangmai.com",
    picked,
    mode,
    t,
    onNavigate,
    onClose,
    onTogglePick,
    onWriteWith,
    onConvertToArticle,
    onSetCover,
    onInsertBody,
    onClipText,
    onInsertRenderedSlide,
    onMakeQuoteCard,
  } = props;

  const matchedDraft = useMemo(
    () => findMatchingCityDraftForDeck(item, cityDrafts),
    [cityDrafts, item],
  );
  const importWorkKind = resolveImportableWorkKind(item, matchedDraft);
  const effectiveWorkKind = resolveEffectiveMaterialWorkKind(item, matchedDraft);
  const isStructuredReader = importWorkKind === "recap" || importWorkKind === "article";
  const isReplayViewer =
    !isStructuredReader && (effectiveWorkKind === "replay" || item.kind === "deck");
  const usesSlideBundle = isStructuredReader || isReplayViewer;

  const availableLangs = useMemo(
    () => (isStructuredReader ? getDeckAvailableLangs(matchedDraft) : []),
    [isStructuredReader, matchedDraft],
  );
  const [selectedLang, setSelectedLang] = useState<string>(() =>
    pickDefaultDeckLang(availableLangs, locale),
  );

  useEffect(() => {
    setSelectedLang((prev) =>
      prev && availableLangs.includes(prev) ? prev : pickDefaultDeckLang(availableLangs, locale),
    );
  }, [availableLangs, item.id, locale]);

  const activeMsHit = useMemo(
    () => (isStructuredReader && matchedDraft ? resolveDraftManuscript(matchedDraft, selectedLang) : undefined),
    [isStructuredReader, matchedDraft, selectedLang],
  );
  const activeManuscript = activeMsHit?.manuscript;
  const activeBlocks = useMemo(
    () =>
      isStructuredReader
        ? activeManuscript && activeManuscript.blocks.length > 0
          ? activeManuscript.blocks
          : (matchedDraft?.articleBlocks ?? [])
        : [],
    [activeManuscript, isStructuredReader, matchedDraft?.articleBlocks],
  );

  const slideImages = useMemo(
    () => (usesSlideBundle ? collectDeckSlideImageMap(item, matchedDraft) : new Map<number, AssetRef>()),
    [item, matchedDraft, usesSlideBundle],
  );
  const docRef = useMemo(
    () => (usesSlideBundle ? resolveDeckSlideFileRef(item, matchedDraft) : undefined),
    [item, matchedDraft, usesSlideBundle],
  );
  const docCid = docRef?.cid ?? "";
  const docMime = docRef?.mime ?? "";

  const neededBlockSlides = useMemo(
    () => [
      ...new Set(
        activeBlocks
          .filter((b) => b.kind === "image" && b.slide !== undefined && !b.assetCids?.length)
          .map((b) => b.slide!)
          .filter((s) => s >= 1),
      ),
    ],
    [activeBlocks],
  );
  const needsDocSlideDeck =
    usesSlideBundle &&
    Boolean(docCid) &&
    (slideImages.size < 2 || neededBlockSlides.some((p) => !slideImages.has(p)));

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [slidePage, setSlidePage] = useState<number>(1);
  const [slideImageUrl, setSlideImageUrl] = useState<string | null>(null);
  const [openedDeck, setOpenedDeck] = useState<OpenedDeckSlides | undefined>(() =>
    docCid ? peekCachedDeckSlides(docCid) : undefined,
  );
  const [loadingSlides, setLoadingSlides] = useState<boolean>(false);
  const [drawingSlide, setDrawingSlide] = useState<boolean>(false);
  const [slideLoadFailed, setSlideLoadFailed] = useState<boolean>(false);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [converting, setConverting] = useState<boolean>(false);
  const [asyncAssetUrls, setAsyncAssetUrls] = useState<Readonly<Record<string, string>>>({});
  const [renderedSlideUrls, setRenderedSlideUrls] = useState<Readonly<Record<number, string>>>({});

  const slideCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawSeqRef = useRef<number>(0);

  const pos = Math.max(0, siblings.findIndex((s) => s.id === item.id));
  const prevItem = siblings.length > 1 ? siblings[(pos - 1 + siblings.length) % siblings.length] : undefined;
  const nextItem = siblings.length > 1 ? siblings[(pos + 1) % siblings.length] : undefined;

  const cleanedTitle = cleanMaterialTitle(
    activeManuscript?.title || matchedDraft?.title || item.title,
    "",
  );
  const title =
    cleanedTitle ||
    (item.kind === "image"
      ? item.eventTitle || formatDate(item.at) || t("hub.catPhotos")
      : t("studio.untitled"));
  const attributionSource = useMemo(() => {
    const resolvedWk =
      activeManuscript?.workKind ??
      (isStructuredReader ? matchedDraft?.workKind : undefined) ??
      effectiveWorkKind;
    const resolvedCr =
      activeManuscript?.creator ??
      (isStructuredReader ? matchedDraft?.creator : undefined) ??
      item.creator;
    const resolvedCt =
      activeManuscript?.creditText ??
      (isStructuredReader ? matchedDraft?.creditText : undefined) ??
      item.creditText;
    return {
      ...(resolvedWk ? { workKind: resolvedWk } : {}),
      ...(resolvedCr ? { creator: resolvedCr } : {}),
      ...(resolvedCt ? { creditText: resolvedCt } : {}),
    };
  }, [
    activeManuscript?.creator,
    activeManuscript?.creditText,
    activeManuscript?.workKind,
    effectiveWorkKind,
    isStructuredReader,
    item.creator,
    item.creditText,
    matchedDraft?.creator,
    matchedDraft?.creditText,
    matchedDraft?.workKind,
  ]);
  const attribution = formatCreatorAttribution(attributionSource, locale) || item.authorName || "";
  const kindLabel = resolveMaterialKindLabel(
    effectiveWorkKind ? { kind: item.kind, workKind: effectiveWorkKind } : { kind: item.kind },
    locale,
  );
  const isVisual = item.kind === "image" || Boolean(item.thumbCid);

  const availableAssetsByCid = useMemo(() => {
    const map = new Map<string, AssetRef>();
    for (const a of matchedDraft?.assets ?? []) {
      if (a.mime.toLowerCase().startsWith("image/")) map.set(a.cid, a);
    }
    for (const a of activeManuscript?.assets ?? []) {
      if (a.mime.toLowerCase().startsWith("image/") && !map.has(a.cid)) map.set(a.cid, a);
    }
    if (item.asset && item.asset.mime.toLowerCase().startsWith("image/") && !map.has(item.asset.cid)) {
      map.set(item.asset.cid, item.asset);
    }
    for (const sib of siblings) {
      if (sib.asset && sib.asset.mime.toLowerCase().startsWith("image/") && !map.has(sib.asset.cid)) {
        map.set(sib.asset.cid, sib.asset);
      }
    }
    for (const a of slideImages.values()) {
      if (!map.has(a.cid)) map.set(a.cid, a);
    }
    return map;
  }, [activeManuscript?.assets, item.asset, matchedDraft?.assets, siblings, slideImages]);

  useEffect(() => {
    setSlidePage(1);
    setSlideImageUrl(null);
    setSlideLoadFailed(false);
    setConverting(false);
    setAsyncAssetUrls({});
    setRenderedSlideUrls({});
  }, [item.id]);

  useEffect(() => {
    if (usesSlideBundle) return;
    let active = true;
    setPreviewUrl(null);
    void resolveMaterialPreviewUrl(item, 1280, cityHost).then((url) => {
      if (active && url) setPreviewUrl(url);
    });
    return () => {
      active = false;
    };
  }, [cityHost, item, usesSlideBundle]);

  useEffect(() => {
    if (!needsDocSlideDeck || !docCid) {
      if (!docCid || !usesSlideBundle) {
        setOpenedDeck(undefined);
      }
      setLoadingSlides(false);
      setSlideLoadFailed(false);
      return;
    }
    const cached = peekCachedDeckSlides(docCid);
    if (cached) {
      setOpenedDeck(cached);
      setLoadingSlides(false);
      setSlideLoadFailed(false);
      return;
    }
    let cancelled = false;
    setOpenedDeck(undefined);
    setLoadingSlides(true);
    setSlideLoadFailed(false);

    const effectiveMime = docMime || "application/pdf";
    void acquireCachedDeckSlides(docCid, effectiveMime, () =>
      loadDeckDocumentBytes(item, matchedDraft, { cid: docCid, mime: effectiveMime }, cityHost),
    )
      .then((loaded) => {
        if (cancelled) return;
        if (loaded) {
          setOpenedDeck(loaded);
          setSlideLoadFailed(false);
        } else {
          setSlideLoadFailed(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSlides(false);
      });

    return () => {
      cancelled = true;
    };
  }, [cityHost, docCid, docMime, item, matchedDraft, needsDocSlideDeck, reloadNonce, usesSlideBundle]);

  useEffect(() => {
    if (!isStructuredReader || activeBlocks.length === 0) return;
    let active = true;
    const wantedCids = new Set<string>();
    for (const b of activeBlocks) {
      if (b.kind !== "image") continue;
      for (const cid of b.assetCids ?? []) wantedCids.add(cid);
    }
    for (const cid of wantedCids) {
      const asset = availableAssetsByCid.get(cid);
      if (asset?.source.kind === "url" && (asset.source.url.startsWith("data:") || asset.source.url.startsWith("blob:"))) {
        continue;
      }
      void (async () => {
        const localUrl = await readLocalMediaObjectUrl(cid);
        const resolved = localUrl ?? (await fetchCityThumbnail(cid, asset?.mime ?? "image/jpeg", 960));
        if (active && resolved) {
          setAsyncAssetUrls((prev) => (prev[cid] === resolved ? prev : { ...prev, [cid]: resolved }));
        }
      })();
    }
    return () => {
      active = false;
    };
  }, [activeBlocks, availableAssetsByCid, isStructuredReader]);

  const chapters = useMemo(
    () =>
      usesSlideBundle && activeBlocks.length === 0
        ? buildResolvedDeckChapters({
            item,
            ...(matchedDraft ? { matchedDraft } : {}),
            ...(selectedLang ? { selectedLang } : {}),
            ...(openedDeck ? { slideTexts: openedDeck.slideTexts } : {}),
            ...(openedDeck ? { totalPages: openedDeck.count } : {}),
          })
        : [],
    [activeBlocks.length, item, matchedDraft, openedDeck, selectedLang, usesSlideBundle],
  );

  useEffect(() => {
    if (!isStructuredReader) return;
    let active = true;
    const pagesToResolve =
      activeBlocks.length > 0
        ? neededBlockSlides
        : [...new Set(chapters.map((c) => c.slide).filter((s) => s >= 1))];
    for (const page of pagesToResolve) {
      if (openedDeck && !slideImages.has(page)) {
        void openedDeck
          .renderSlideJpeg(page, 960)
          .then(async (rendered) => {
            if (!active || !rendered) return;
            const cid = `deck-slide-${item.id}-p${page}`;
            const url = await storeLocalMediaBytes(cid, rendered.bytes, "image/jpeg");
            if (active && url) {
              setRenderedSlideUrls((prev) => (prev[page] === url ? prev : { ...prev, [page]: url }));
            }
          })
          .catch(() => {});
      } else if (slideImages.has(page)) {
        void resolveSlideVisualUrl(page, slideImages, cityHost, 960).then((url) => {
          if (active && url) {
            setRenderedSlideUrls((prev) => (prev[page] === url ? prev : { ...prev, [page]: url }));
          }
        });
      }
    }
    return () => {
      active = false;
    };
  }, [activeBlocks.length, chapters, cityHost, isStructuredReader, item.id, neededBlockSlides, openedDeck, slideImages]);

  const hasSlideStage =
    isReplayViewer ||
    Boolean(docCid) ||
    slideImages.size >= 2 ||
    (item.deckPages !== undefined && item.deckPages >= 2);

  const totalPages = useMemo(() => {
    if (!hasSlideStage) return 1;
    const maxChapterSlide = chapters.reduce((m, c) => Math.max(m, c.slide), 1);
    const maxBlockSlide = neededBlockSlides.reduce((m, s) => Math.max(m, s), 1);
    return Math.max(
      1,
      openedDeck?.count ?? 0,
      item.deckPages ?? 0,
      slideImages.size,
      maxChapterSlide,
      maxBlockSlide,
    );
  }, [chapters, hasSlideStage, item.deckPages, neededBlockSlides, openedDeck?.count, slideImages.size]);

  useEffect(() => {
    if (!hasSlideStage || !openedDeck || !slideCanvasRef.current) return;
    const canvas = slideCanvasRef.current;
    const seq = ++drawSeqRef.current;
    let cancelled = false;
    setDrawingSlide(true);
    void openedDeck
      .drawToCanvas(slidePage, canvas, 920)
      .then(() => {
        if (cancelled || drawSeqRef.current !== seq) return;
        setDrawingSlide(false);
        openedDeck.prefetch?.(
          [slidePage + 1, slidePage + 2, slidePage - 1, slidePage + 3, slidePage + 4],
          920,
        );
        if (slidePage !== 1 || !docCid || typeof canvas.toBlob !== "function") return;
        const thumbCid = `deck-thumb-${docCid}-p1`;
        canvas.toBlob((blob) => {
          if (!blob || blob.size === 0) return;
          void blob.arrayBuffer().then((buf) => {
            if (buf.byteLength > 0) {
              void storeLocalMediaBytes(thumbCid, new Uint8Array(buf), "image/jpeg");
            }
          });
        }, "image/jpeg", 0.82);
      })
      .catch(() => {
        if (!cancelled && drawSeqRef.current === seq) setDrawingSlide(false);
      });
    return () => {
      cancelled = true;
    };
  }, [docCid, hasSlideStage, openedDeck, slidePage]);

  const currentSlideImageCid = slideImages.get(slidePage)?.cid ?? "";

  useEffect(() => {
    if (!hasSlideStage || openedDeck) return;
    let active = true;
    const initial = syncInitialAssetUrl(slideImages.get(slidePage), cityHost);
    setSlideImageUrl(initial);
    if (currentSlideImageCid && slideImages.has(slidePage)) {
      void resolveSlideVisualUrl(slidePage, slideImages, cityHost, 1280).then((url) => {
        if (active && url) setSlideImageUrl(url);
      });
    }
    return () => {
      active = false;
    };
  }, [cityHost, currentSlideImageCid, hasSlideStage, openedDeck, slideImages, slidePage]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === "Escape") {
        onClose();
        return;
      }
      if (hasSlideStage && totalPages > 1) {
        if (ev.key === "ArrowLeft") setSlidePage((p) => Math.max(1, p - 1));
        else if (ev.key === "ArrowRight") setSlidePage((p) => Math.min(totalPages, p + 1));
        return;
      }
      if (ev.key === "ArrowLeft" && prevItem) onNavigate(prevItem);
      else if (ev.key === "ArrowRight" && nextItem) onNavigate(nextItem);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasSlideStage, nextItem, onClose, onNavigate, prevItem, totalPages]);

  const activeChapterForSlide =
    chapters.find((c) => c.slide === slidePage) ??
    chapters.find((c) => c.slide <= slidePage) ??
    chapters[0];

  const handleInsertCurrentSlide = async (): Promise<void> => {
    if (!onInsertRenderedSlide) return;
    setConverting(true);
    try {
      if (openedDeck) {
        const rendered = await openedDeck.renderSlideJpeg(slidePage, 1600);
        if (rendered) {
          const cid = `deck-slide-${item.id}-p${slidePage}`;
          const url = await storeLocalMediaBytes(cid, rendered.bytes, "image/jpeg");
          const asset: AssetRef = {
            cid,
            name: `${title} - P${slidePage}.jpg`,
            mime: "image/jpeg",
            size: rendered.bytes.byteLength,
            width: rendered.width,
            height: rendered.height,
            origin: "local",
            fromRef: item.ref,
            source: { kind: "url", url: localMediaCacheUrl(cid) },
          };
          onInsertRenderedSlide(asset, url, item);
          return;
        }
      }
      const existing = slideImages.get(slidePage) ?? slideImages.get(1);
      const fallbackUrl = slideImageUrl ?? syncInitialAssetUrl(existing, cityHost);
      if (existing && fallbackUrl) {
        onInsertRenderedSlide({ ...existing, fromRef: item.ref }, fallbackUrl, item);
      }
    } finally {
      setConverting(false);
    }
  };

  const runStructuredImport = async (): Promise<void> => {
    setConverting(true);
    try {
      const ctx: PreloadedDeckContext = {
        chapters,
        ...(openedDeck ? { openedDeck } : {}),
        ...(selectedLang ? { selectedLang } : {}),
      };
      await onConvertToArticle(item, ctx);
    } finally {
      setConverting(false);
    }
  };

  const renderSlideStage = (allowInsertSlideInHub: boolean): ReactNode => (
    <div className="zp-deck-stage">
      <div className="zp-deck-frame">
        {openedDeck ? (
          <canvas ref={slideCanvasRef} className="zp-deck-canvas" />
        ) : slideImageUrl ? (
          <img
            className="zp-deck-slide-img"
            src={slideImageUrl}
            alt={`${title} · P${slidePage}`}
            onError={() => setSlideImageUrl(null)}
          />
        ) : (
          <div className="zp-deck-fallback-slide">
            <div className="zp-deck-fallback-kicker">
              {loadingSlides
                ? t("modal.loadingSlides")
                : item.eventTitle?.trim()
                  ? `${item.eventTitle.trim()} · P${slidePage}`
                  : `P${slidePage}`}
            </div>
            <div className="zp-deck-fallback-title">
              {activeChapterForSlide &&
              isDistinctChapterHeading(activeChapterForSlide.heading, title, activeChapterForSlide.paragraphs)
                ? activeChapterForSlide.heading
                : title}
            </div>
            {activeChapterForSlide?.paragraphs[0] ? (
              <div className="zp-deck-fallback-body">
                {activeChapterForSlide.paragraphs[0].slice(0, 180)}
              </div>
            ) : null}
            {slideLoadFailed && docCid ? (
              <div style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="zp-ghost on"
                  onClick={() => {
                    evictCachedDeckSlides(docCid);
                    void refreshCityBridgeState().finally(() => {
                      setReloadNonce((n) => n + 1);
                    });
                  }}
                >
                  {t("sp.retry")}
                </button>
              </div>
            ) : null}
          </div>
        )}
        <span className="zp-deck-page-pill">
          {loadingSlides || drawingSlide ? `${t("modal.loadingSlides")} · ` : ""}P{slidePage} / {totalPages}
        </span>
      </div>

      <div className="zp-deck-controls">
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            className="zp-ghost"
            disabled={slidePage <= 1}
            onClick={() => setSlidePage((p) => Math.max(1, p - 1))}
          >
            {t("modal.prevSlide")}
          </button>
          <button
            type="button"
            className="zp-ghost"
            disabled={slidePage >= totalPages}
            onClick={() => setSlidePage((p) => Math.min(totalPages, p + 1))}
          >
            {t("modal.nextSlide")}
          </button>
        </div>
        {(mode === "editor" || allowInsertSlideInHub) &&
        mode !== "distribute" &&
        onInsertRenderedSlide &&
        (openedDeck || slideImageUrl) ? (
          <button
            type="button"
            className="zp-link-btn accent"
            disabled={converting}
            onClick={() => void handleInsertCurrentSlide()}
          >
            {t("modal.insertSlide")}
          </button>
        ) : (
          <span style={{ fontSize: 12, color: "var(--zp-ink-3)" }}>
            {t("modal.deckMeta", { pages: totalPages, chapters: Math.max(1, chapters.length) })}
          </span>
        )}
      </div>

      {totalPages > 1 ? (
        <div className="zp-deck-filmstrip">
          {Array.from({ length: Math.min(totalPages, 30) }, (_, idx) => idx + 1).map((page) => (
            <button
              key={page}
              type="button"
              className={`zp-film-pill ${page === slidePage ? "on" : ""}`}
              onClick={() => setSlidePage(page)}
            >
              P{page}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );

  if (isStructuredReader) {
    const readerLead = (activeManuscript?.lead || matchedDraft?.lead || "").trim();
    const showLead = Boolean(readerLead) && readerLead.toLowerCase() !== title.toLowerCase();
    const importLabelKey: MessageKey =
      importWorkKind === "article" ? "modal.importArticle" : "modal.importRecap";

    return (
      <div className="zp-modal-scrim" onClick={onClose}>
        <div
          className={`zp-modal-card ${hasSlideStage ? "deck-wide" : "reader-wide"} zp-recap-reader-modal`}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          onClick={(ev) => ev.stopPropagation()}
        >
          {hasSlideStage ? renderSlideStage(false) : null}

          <div className="zp-deck-reader">
            <div className="zp-deck-reader-head">
              <div style={{ minWidth: 0, flex: 1 }}>
                {item.eventTitle ? (
                  <div style={{ fontSize: 12, fontWeight: 620, color: "var(--zp-accent)", marginBottom: 3 }}>
                    {item.eventTitle}
                  </div>
                ) : null}
                <h2 className="zp-deck-h2">{title}</h2>
                <div style={{ fontSize: 12.5, color: "var(--zp-ink-3)", marginTop: 4 }}>
                  {[
                    kindLabel,
                    formatDate(item.at),
                    attribution,
                    hasSlideStage
                      ? t("modal.deckMeta", {
                          pages: totalPages,
                          chapters: activeBlocks.length > 0 ? activeBlocks.filter((b) => b.kind === "heading").length || 1 : chapters.length,
                        })
                      : undefined,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {availableLangs.length > 1 ? (
                  <div className="zp-seg" role="group" aria-label={t("lang.aria")}>
                    {availableLangs.map((code) => (
                      <button
                        key={code}
                        type="button"
                        className={`zp-seg-btn ${selectedLang === code ? "on" : ""}`}
                        onClick={() => setSelectedLang(code)}
                      >
                        {formatDeckLangLabel(code, locale)}
                      </button>
                    ))}
                  </div>
                ) : null}
                <button type="button" className="zp-ghost" onClick={onClose} aria-label="Close">
                  ✕
                </button>
              </div>
            </div>

            <div className="zp-deck-chapters">
              {showLead ? <p className="zp-reader-lead">{readerLead}</p> : null}

              {activeBlocks.length > 0
                ? activeBlocks.map((block, bIdx) => {
                    const citation = [block.cite?.trim(), block.timeLabel?.trim()].filter(Boolean).join(" · ");
                    if (block.kind === "heading") {
                      const HeadingTag = block.level === 3 ? "h3" : "h2";
                      return (
                        <HeadingTag key={`blk-${bIdx}`} className="zp-reader-heading">
                          {renderMarkedInlineNodes(block.text ?? "", block.marks)}
                        </HeadingTag>
                      );
                    }
                    if (block.kind === "paragraph") {
                      return (
                        <p key={`blk-${bIdx}`} className="zp-chapter-p">
                          {renderMarkedInlineNodes(block.text ?? "", block.marks)}
                          {citation ? <span className="zp-reader-cite"> — {citation}</span> : null}
                        </p>
                      );
                    }
                    if (block.kind === "quote") {
                      return (
                        <blockquote key={`blk-${bIdx}`} className="zp-chapter-q">
                          <div>{renderMarkedInlineNodes(block.text ?? "", block.marks)}</div>
                          {citation ? <div className="zp-reader-cite">{citation}</div> : null}
                        </blockquote>
                      );
                    }
                    if (block.kind === "divider") {
                      return <hr key={`blk-${bIdx}`} className="zp-reader-hr" />;
                    }
                    if (block.kind === "image") {
                      const figCaption = [block.caption?.trim(), citation].filter(Boolean).join(" · ");
                      if (block.assetCids && block.assetCids.length > 0) {
                        return (
                          <Fragment key={`blk-${bIdx}`}>
                            {block.assetCids.map((cid) => {
                              const asset = availableAssetsByCid.get(cid);
                              const imgUrl = asyncAssetUrls[cid] ?? syncInitialAssetUrl(asset, cityHost, cid);
                              if (!imgUrl) return null;
                              return (
                                <figure
                                  key={`blk-${bIdx}-${cid}`}
                                  className={`zp-reader-figure ${block.cover ? "is-cover" : ""}`}
                                >
                                  <img
                                    className="zp-reader-img"
                                    src={imgUrl}
                                    alt={figCaption || asset?.alt || title}
                                    data-cid={cid}
                                    {...(block.slide !== undefined ? { "data-slide": String(block.slide) } : {})}
                                  />
                                  {figCaption ? (
                                    <figcaption className="zp-reader-figcaption">{figCaption}</figcaption>
                                  ) : null}
                                </figure>
                              );
                            })}
                          </Fragment>
                        );
                      }
                      if (block.slide !== undefined && block.slide >= 1) {
                        const slideAsset = slideImages.get(block.slide);
                        const slideUrl =
                          renderedSlideUrls[block.slide] ?? syncInitialAssetUrl(slideAsset, cityHost);
                        if (!slideUrl) return null;
                        return (
                          <figure
                            key={`blk-${bIdx}-s${block.slide}`}
                            className={`zp-reader-figure ${block.cover ? "is-cover" : ""}`}
                            onClick={() => {
                              if (hasSlideStage) {
                                setSlidePage(Math.min(totalPages, Math.max(1, block.slide!)));
                              }
                            }}
                          >
                            <img
                              className="zp-reader-img"
                              src={slideUrl}
                              alt={figCaption || `${title} · P${block.slide}`}
                              {...(slideAsset ? { "data-cid": slideAsset.cid } : {})}
                              data-slide={String(block.slide)}
                            />
                            {figCaption ? (
                              <figcaption className="zp-reader-figcaption">{figCaption}</figcaption>
                            ) : null}
                          </figure>
                        );
                      }
                    }
                    return null;
                  })
                : chapters.map((ch) => {
                    const synced = hasSlideStage && ch.slide === slidePage;
                    const showH = isDistinctChapterHeading(ch.heading, title, ch.paragraphs);
                    const fullChapterText = [
                      ...(showH ? [ch.heading] : []),
                      ...ch.paragraphs,
                    ].join("\n\n");
                    const chSlideAsset = slideImages.get(ch.slide);
                    const chSlideUrl =
                      renderedSlideUrls[ch.slide] ?? syncInitialAssetUrl(chSlideAsset, cityHost);
                    return (
                      <div
                        key={`${ch.index}-${ch.slide}`}
                        className={`zp-chapter-card ${synced ? "synced" : ""}`}
                        onClick={() => {
                          if (hasSlideStage) {
                            setSlidePage(Math.min(totalPages, Math.max(1, ch.slide)));
                          }
                        }}
                      >
                        <div className="zp-chapter-top">
                          {hasSlideStage ? (
                            <button
                              type="button"
                              className={`zp-slide-jump ${synced ? "on" : ""}`}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                setSlidePage(Math.min(totalPages, Math.max(1, ch.slide)));
                              }}
                            >
                              P{ch.slide} · {ch.timeLabel}
                            </button>
                          ) : (
                            <span />
                          )}
                          {onClipText ? (
                            <button
                              type="button"
                              className="zp-chapter-clip"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                onClipText(fullChapterText, item);
                              }}
                            >
                              {t("modal.clipChapter")}
                            </button>
                          ) : null}
                        </div>
                        {showH ? <div className="zp-chapter-h">{ch.heading}</div> : null}
                        {!hasSlideStage && chSlideUrl ? (
                          <figure className="zp-reader-figure">
                            <img
                              className="zp-reader-img"
                              src={chSlideUrl}
                              alt={`${title} · P${ch.slide}`}
                              {...(chSlideAsset ? { "data-cid": chSlideAsset.cid } : {})}
                              data-slide={String(ch.slide)}
                            />
                          </figure>
                        ) : null}
                        {ch.paragraphs.map((para, pIdx) => (
                          <p key={`${ch.index}-p-${pIdx}`} className="zp-chapter-p">
                            {para}
                          </p>
                        ))}
                        {ch.quote ? <blockquote className="zp-chapter-q">{ch.quote}</blockquote> : null}
                      </div>
                    );
                  })}
            </div>

            <div className="zp-modal-actions">
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {mode === "hub" ? (
                  <button type="button" className="zp-link-btn" onClick={() => onTogglePick(item)}>
                    {picked ? t("modal.removePick") : t("modal.addPick")}
                  </button>
                ) : null}
              </div>
              {mode === "distribute" ? (
                <button type="button" className="zp-cta" onClick={onClose}>
                  {t("modal.done")}
                </button>
              ) : (
                <button
                  type="button"
                  className="zp-cta"
                  disabled={converting}
                  onClick={() => void runStructuredImport()}
                >
                  {converting ? t("modal.importing") : t(importLabelKey)}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (isReplayViewer) {
    const replayQuotes = item.inlineQuotes ?? [];
    const primaryQuoteText = replayQuotes[0]
      ? `${replayQuotes[0].text}${replayQuotes[0].speaker ? ` — ${replayQuotes[0].speaker}` : ""}`
      : (item.excerpt ?? "");

    return (
      <div className="zp-modal-scrim" onClick={onClose}>
        <div
          className="zp-modal-card deck-wide zp-replay-viewer-modal"
          role="dialog"
          aria-modal="true"
          aria-label={title}
          onClick={(ev) => ev.stopPropagation()}
        >
          {renderSlideStage(true)}

          <div className="zp-deck-reader">
            <div className="zp-deck-reader-head">
              <div style={{ minWidth: 0, flex: 1 }}>
                {item.eventTitle ? (
                  <div style={{ fontSize: 12, fontWeight: 620, color: "var(--zp-accent)", marginBottom: 3 }}>
                    {item.eventTitle}
                  </div>
                ) : null}
                <h2 className="zp-deck-h2">{title}</h2>
                <div style={{ fontSize: 12.5, color: "var(--zp-ink-3)", marginTop: 4 }}>
                  {[kindLabel, formatDate(item.at), attribution, `${totalPages}p`]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>
              <button type="button" className="zp-ghost" onClick={onClose} aria-label="Close">
                ✕
              </button>
            </div>

            <div className="zp-deck-chapters">
              {replayQuotes.length > 0 ? (
                <>
                  <div className="zp-deck-chapters-label" style={{ margin: 0 }}>
                    {t("modal.replayQuotesHead", { count: replayQuotes.length })}
                  </div>
                  {replayQuotes.map((q, qIdx) => {
                    const clipLine = `${q.text}${q.speaker ? ` — ${q.speaker}` : ""}`;
                    return (
                      <div key={`rq-${q.timeMs}-${qIdx}`} className="zp-chapter-card">
                        <div className="zp-chapter-top">
                          <span style={{ fontSize: 12, fontWeight: 650, color: "var(--zp-ink-2)" }}>
                            {[q.speaker, q.timeLabel].filter(Boolean).join(" · ")}
                          </span>
                          {onClipText ? (
                            <button
                              type="button"
                              className="zp-chapter-clip"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                onClipText(clipLine, item);
                              }}
                            >
                              {t("modal.clipChapter")}
                            </button>
                          ) : null}
                        </div>
                        <blockquote className="zp-chapter-q" style={{ marginTop: 0 }}>
                          {q.text}
                        </blockquote>
                      </div>
                    );
                  })}
                </>
              ) : (
                chapters.map((ch) => {
                  const synced = ch.slide === slidePage;
                  const showH = isDistinctChapterHeading(ch.heading, title, ch.paragraphs);
                  const fullChapterText = [
                    ...(showH ? [ch.heading] : []),
                    ...ch.paragraphs,
                  ].join("\n\n");
                  return (
                    <div
                      key={`${ch.index}-${ch.slide}`}
                      className={`zp-chapter-card ${synced ? "synced" : ""}`}
                      onClick={() => setSlidePage(Math.min(totalPages, Math.max(1, ch.slide)))}
                    >
                      <div className="zp-chapter-top">
                        <button
                          type="button"
                          className={`zp-slide-jump ${synced ? "on" : ""}`}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            setSlidePage(Math.min(totalPages, Math.max(1, ch.slide)));
                          }}
                        >
                          P{ch.slide} · {ch.timeLabel}
                        </button>
                        {onClipText && fullChapterText ? (
                          <button
                            type="button"
                            className="zp-chapter-clip"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              onClipText(fullChapterText, item);
                            }}
                          >
                            {t("modal.clipChapter")}
                          </button>
                        ) : null}
                      </div>
                      {showH ? <div className="zp-chapter-h">{ch.heading}</div> : null}
                      {ch.paragraphs.map((para, pIdx) => (
                        <p key={`${ch.index}-p-${pIdx}`} className="zp-chapter-p">
                          {para}
                        </p>
                      ))}
                    </div>
                  );
                })
              )}
            </div>

            <div className="zp-modal-actions">
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {mode === "hub" ? (
                  <button type="button" className="zp-link-btn" onClick={() => onTogglePick(item)}>
                    {picked ? t("modal.removePick") : t("modal.addPick")}
                  </button>
                ) : null}
                {mode !== "distribute" && onClipText && primaryQuoteText ? (
                  <button
                    type="button"
                    className="zp-link-btn"
                    onClick={() => onClipText(primaryQuoteText, item)}
                  >
                    {t("modal.insertQuote")}
                  </button>
                ) : null}
              </div>
              {mode !== "distribute" && onInsertRenderedSlide && (openedDeck || slideImageUrl) ? (
                <button
                  type="button"
                  className="zp-cta"
                  disabled={converting}
                  onClick={() => void handleInsertCurrentSlide()}
                >
                  {converting ? t("modal.converting") : t("modal.insertSlide")}
                </button>
              ) : (
                <button type="button" className="zp-cta" onClick={onClose}>
                  {t("modal.done")}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const quotePreview = item.inlineQuotes?.[0]?.text ?? item.excerpt ?? "";
  const isQuoteLike =
    item.kind === "audio" ||
    item.workKind === "transcript" ||
    Boolean(item.inlineQuotes && item.inlineQuotes.length > 0);

  return (
    <div className="zp-modal-scrim" onClick={onClose}>
      <div
        className="zp-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(ev) => ev.stopPropagation()}
      >
        <div className={`zp-modal-media ${isVisual ? "" : "doc-view"}`}>
          {isVisual && previewUrl ? (
            <img
              className="zp-modal-img"
              src={previewUrl}
              alt={title}
              onError={() => setPreviewUrl(null)}
            />
          ) : null}
          <div className="zp-modal-nav">
            <span style={{ fontSize: 12.5, fontWeight: 600 }}>
              {pos + 1} / {Math.max(1, siblings.length)}
            </span>
            {prevItem && nextItem ? (
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="zp-modal-arrow" onClick={() => onNavigate(prevItem)} aria-label="Previous">
                  ‹
                </button>
                <button type="button" className="zp-modal-arrow" onClick={() => onNavigate(nextItem)} aria-label="Next">
                  ›
                </button>
              </div>
            ) : null}
          </div>

          {isVisual ? (
            <div style={{ position: "relative", zIndex: 2, textShadow: "0 1px 4px rgba(0,0,0,0.65)" }}>
              {cleanedTitle ? <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 4 }}>{cleanedTitle}</div> : null}
              <div style={{ fontSize: 12.5, opacity: 0.92 }}>
                {[item.eventTitle, formatDate(item.at)].filter(Boolean).join(" · ")}
              </div>
            </div>
          ) : (
            <div style={{ margin: "auto 0", position: "relative", zIndex: 2, maxHeight: 360, overflowY: "auto" }}>
              <div style={{ fontSize: 12, fontWeight: 650, color: "var(--zp-accent)", marginBottom: 8 }}>
                {t("modal.excerptTitle")}
              </div>
              {item.inlineQuotes && item.inlineQuotes.length > 0 ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  {item.inlineQuotes.map((q, idx) => (
                    <blockquote
                      key={`${q.timeMs}-${idx}`}
                      style={{
                        margin: 0,
                        paddingLeft: 12,
                        borderLeft: "2.5px solid var(--zp-accent)",
                        fontFamily: "var(--zp-serif)",
                        fontSize: 17,
                        lineHeight: 1.62,
                      }}
                    >
                      <div>{q.text}</div>
                      <div style={{ fontSize: 12.5, color: "var(--zp-ink-3)", marginTop: 4, fontFamily: "var(--zp-sans)" }}>
                        {[q.speaker, q.timeLabel].filter(Boolean).join(" · ")}
                      </div>
                    </blockquote>
                  ))}
                </div>
              ) : (
                <div style={{ fontFamily: "var(--zp-serif)", fontSize: 18, lineHeight: 1.68, whiteSpace: "pre-line" }}>
                  {quotePreview || title}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="zp-modal-info">
          <div>
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
              <div>
                {item.eventTitle ? (
                  <div style={{ fontSize: 12, fontWeight: 620, color: "var(--zp-accent)", marginBottom: 4 }}>
                    {item.eventTitle}
                  </div>
                ) : null}
                <h2 style={{ fontFamily: "var(--zp-serif)", fontSize: 22, fontWeight: 700, margin: 0, lineHeight: 1.32 }}>
                  {title}
                </h2>
                <div style={{ fontSize: 13, color: "var(--zp-ink-3)", marginTop: 6 }}>
                  {[kindLabel, formatDate(item.at), attribution, item.deckPages ? `${item.deckPages}p` : undefined]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>
              <button type="button" className="zp-ghost" onClick={onClose} aria-label="Close">
                ✕
              </button>
            </div>

            {quotePreview ? (
              <p style={{ fontSize: 14, lineHeight: 1.68, color: "var(--zp-ink-2)", margin: "12px 0 0" }}>
                {quotePreview.slice(0, 260)}
              </p>
            ) : null}

            <div className="zp-usage-box">
              <div style={{ fontSize: 12, fontWeight: 650, color: "var(--zp-ink-3)" }}>{t("modal.sourceTitle")}</div>
              <div style={{ fontSize: 13, color: "var(--zp-ink)" }}>
                {t("modal.eventLine", {
                  value: item.eventTitle ?? item.collectionTitle ?? t("hub.archiveGroup"),
                })}
              </div>
              {item.at ? (
                <div style={{ fontSize: 13, color: "var(--zp-ink-2)" }}>
                  {t("modal.dateLine", { value: formatDate(item.at) })}
                </div>
              ) : null}
            </div>
          </div>

          <div className="zp-modal-actions">
            {mode === "editor" ? (
              <>
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                  {item.kind === "image" && onSetCover ? (
                    <button type="button" className="zp-link-btn" onClick={() => onSetCover(item)}>
                      {t("modal.setCover")}
                    </button>
                  ) : null}
                  {item.kind === "audio" && onMakeQuoteCard ? (
                    <button type="button" className="zp-link-btn" onClick={() => onMakeQuoteCard(item)}>
                      {t("modal.quoteCard")}
                    </button>
                  ) : null}
                </div>
                {onInsertBody ? (
                  <button type="button" className="zp-cta" onClick={() => onInsertBody(item)}>
                    {isQuoteLike ? t("modal.insertQuote") : t("modal.insertBody")}
                  </button>
                ) : null}
              </>
            ) : mode === "hub" ? (
              <>
                <button type="button" className="zp-link-btn" onClick={() => onTogglePick(item)}>
                  {picked ? t("modal.removePick") : t("modal.addPick")}
                </button>
                <button
                  type="button"
                  className="zp-cta"
                  onClick={() => onWriteWith(item)}
                >
                  {item.kind === "image" || item.kind === "video"
                    ? t("modal.writeNew")
                    : isQuoteLike
                      ? t("modal.insertQuote")
                      : t("modal.useInPost")}
                </button>
              </>
            ) : (
              <>
                <span />
                <button type="button" className="zp-cta" onClick={onClose}>
                  {t("modal.done")}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
