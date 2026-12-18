import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { AssetRef, CityDraftSummary, CityMaterialItem } from "../contracts/composer.ts";
import {
  buildResolvedDeckChapters,
  collectDeckSlideImageMap,
  findMatchingCityDraftForDeck,
  formatDeckLangLabel,
  getDeckAvailableLangs,
  isDistinctChapterHeading,
  pickDefaultDeckLang,
  type ResolvedDeckChapter,
  resolveDeckSlideFileRef,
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
  fetchCityBlobBytes,
  localMediaCacheUrl,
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

  const isDeck = item.kind === "deck";
  const matchedDraft = useMemo(
    () => findMatchingCityDraftForDeck(item, cityDrafts),
    [cityDrafts, item],
  );
  const availableLangs = useMemo(
    () => (isDeck ? getDeckAvailableLangs(matchedDraft) : []),
    [isDeck, matchedDraft],
  );
  const [selectedLang, setSelectedLang] = useState<string>(() =>
    pickDefaultDeckLang(availableLangs, locale),
  );

  useEffect(() => {
    setSelectedLang((prev) =>
      prev && availableLangs.includes(prev) ? prev : pickDefaultDeckLang(availableLangs, locale),
    );
  }, [availableLangs, item.id, locale]);
  const slideImages = useMemo(
    () => collectDeckSlideImageMap(item, matchedDraft),
    [item, matchedDraft],
  );
  const docRef = useMemo(
    () => (isDeck ? resolveDeckSlideFileRef(item, matchedDraft) : undefined),
    [isDeck, item, matchedDraft],
  );
  const docCid = docRef?.cid ?? "";
  const docMime = docRef?.mime ?? "";
  const hasMultiSlideImages = slideImages.size >= 2;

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

  const slideCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawSeqRef = useRef<number>(0);

  const pos = Math.max(0, siblings.findIndex((s) => s.id === item.id));
  const prevItem = siblings.length > 1 ? siblings[(pos - 1 + siblings.length) % siblings.length] : undefined;
  const nextItem = siblings.length > 1 ? siblings[(pos + 1) % siblings.length] : undefined;

  const cleanedTitle = cleanMaterialTitle(matchedDraft?.title || item.title, "");
  const title =
    cleanedTitle ||
    (item.kind === "image"
      ? item.eventTitle || formatDate(item.at) || t("hub.catPhotos")
      : t("studio.untitled"));
  const attribution = formatCreatorAttribution(item, locale) || item.authorName || "";
  const kindLabel = resolveMaterialKindLabel(item, locale);
  const isVisual = item.kind === "image" || Boolean(item.thumbCid);

  useEffect(() => {
    setSlidePage(1);
    setSlideImageUrl(null);
    setSlideLoadFailed(false);
    setConverting(false);
  }, [item.id]);

  useEffect(() => {
    if (isDeck) return;
    let active = true;
    setPreviewUrl(null);
    void resolveMaterialPreviewUrl(item, 1280, cityHost).then((url) => {
      if (active && url) setPreviewUrl(url);
    });
    return () => {
      active = false;
    };
  }, [cityHost, isDeck, item.id]);

  useEffect(() => {
    if (!isDeck || hasMultiSlideImages || !docCid) {
      setOpenedDeck(undefined);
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

    void acquireCachedDeckSlides(docCid, docMime || "application/pdf", () =>
      fetchCityBlobBytes(docCid, docMime || undefined, cityHost),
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
  }, [cityHost, docCid, docMime, hasMultiSlideImages, isDeck, reloadNonce]);

  const chapters = useMemo(
    () =>
      isDeck
        ? buildResolvedDeckChapters({
            item,
            ...(matchedDraft ? { matchedDraft } : {}),
            ...(selectedLang ? { selectedLang } : {}),
            ...(openedDeck ? { slideTexts: openedDeck.slideTexts } : {}),
            ...(openedDeck ? { totalPages: openedDeck.count } : {}),
          })
        : [],
    [isDeck, item, matchedDraft, openedDeck, selectedLang],
  );

  const totalPages = useMemo(() => {
    if (!isDeck) return 1;
    const maxChapterSlide = chapters.reduce((m, c) => Math.max(m, c.slide), 1);
    return Math.max(1, openedDeck?.count ?? 0, item.deckPages ?? 0, slideImages.size, maxChapterSlide);
  }, [chapters, isDeck, item.deckPages, openedDeck?.count, slideImages.size]);

  useEffect(() => {
    if (!isDeck || !openedDeck || !slideCanvasRef.current) return;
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
  }, [docCid, isDeck, openedDeck, slidePage]);

  const currentSlideImageCid = slideImages.get(slidePage)?.cid ?? "";

  useEffect(() => {
    if (!isDeck || openedDeck) return;
    let active = true;
    setSlideImageUrl(null);
    if (currentSlideImageCid && slideImages.has(slidePage)) {
      void resolveSlideVisualUrl(slidePage, slideImages, cityHost, 1280).then((url) => {
        if (active && url) setSlideImageUrl(url);
      });
    }
    return () => {
      active = false;
    };
  }, [cityHost, currentSlideImageCid, isDeck, openedDeck, slideImages, slidePage]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === "Escape") {
        onClose();
        return;
      }
      if (isDeck && totalPages > 1) {
        if (ev.key === "ArrowLeft") setSlidePage((p) => Math.max(1, p - 1));
        else if (ev.key === "ArrowRight") setSlidePage((p) => Math.min(totalPages, p + 1));
        return;
      }
      if (ev.key === "ArrowLeft" && prevItem) onNavigate(prevItem);
      else if (ev.key === "ArrowRight" && nextItem) onNavigate(nextItem);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isDeck, nextItem, onClose, onNavigate, prevItem, totalPages]);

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
      if (existing && slideImageUrl) {
        onInsertRenderedSlide({ ...existing, fromRef: item.ref }, slideImageUrl, item);
      }
    } finally {
      setConverting(false);
    }
  };

  const runDeckConvert = async (): Promise<void> => {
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

  if (isDeck) {
    return (
      <div className="zp-modal-scrim" onClick={onClose}>
        <div
          className="zp-modal-card deck-wide"
          role="dialog"
          aria-modal="true"
          aria-label={title}
          onClick={(ev) => ev.stopPropagation()}
        >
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
                    {loadingSlides ? t("modal.loadingSlides") : `${item.eventTitle ?? "ZuChiangMai"} · P${slidePage}`}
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
              {mode === "editor" && onInsertRenderedSlide && (openedDeck || slideImageUrl) ? (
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
                  {t("modal.deckMeta", { pages: totalPages, chapters: chapters.length })}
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
                    t("modal.deckMeta", { pages: totalPages, chapters: chapters.length }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>
              <button type="button" className="zp-ghost" onClick={onClose} aria-label="Close">
                ✕
              </button>
            </div>

            <div className="zp-deck-chapters">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  flexWrap: "wrap",
                  marginBottom: 8,
                }}
              >
                <div className="zp-deck-chapters-label" style={{ margin: 0 }}>
                  {t("modal.chaptersHead", { count: chapters.length })}
                </div>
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
              </div>
              {chapters.map((ch) => {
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
              <button
                type="button"
                className="zp-cta"
                disabled={converting}
                onClick={() => void runDeckConvert()}
              >
                {converting ? t("modal.converting") : t("modal.toArticle")}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const quotePreview = item.inlineQuotes?.[0]?.text ?? matchedDraft?.plainText ?? item.excerpt ?? "";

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
                  {item.kind === "audio" || item.kind === "text" ? (
                    <button type="button" className="zp-link-btn" onClick={() => void onConvertToArticle(item)}>
                      {t("modal.toArticle")}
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
                    {t("modal.insertBody")}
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
                  onClick={() =>
                    item.kind === "image" ? onWriteWith(item) : void onConvertToArticle(item)
                  }
                >
                  {item.kind === "image" ? t("modal.writeNew") : t("modal.toArticle")}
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
