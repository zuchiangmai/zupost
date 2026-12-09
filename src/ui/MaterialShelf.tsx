import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type {
  AssetRef,
  CityDraftSummary,
  CityEventOption,
  CityMaterialItem,
  CityPostedNote,
  MaterialCategory,
  MaterialPool,
  TapeQuoteItem,
} from "../contracts/composer.ts";
import { fetchCityThumbnail } from "../core/pol-bridge.ts";
import { renderQuoteCardAsset } from "../core/quote-card.ts";
import type { MessageKey } from "./i18n.ts";

export interface LocalDraftListItem {
  readonly id: string;
  readonly title: string;
  readonly format: "article" | "short" | "carousel" | "video";
  readonly source: "local" | "city";
  readonly updatedAt: number;
}

export interface MaterialShelfProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly materials: readonly CityMaterialItem[];
  readonly events: readonly CityEventOption[];
  readonly drafts: readonly LocalDraftListItem[];
  readonly activeDraftId: string;
  readonly posted: readonly CityPostedNote[];
  readonly usedRefs: ReadonlySet<string>;
  readonly isArticleMode: boolean;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onSelectDraft: (id: string) => void;
  readonly onCreateDraft: () => void;
  readonly onDeleteLocalDraft: (id: string) => void;
  readonly onAttachPhoto: (item: CityMaterialItem, thumbUrl?: string) => void;
  readonly onSetCoverPhoto: (item: CityMaterialItem, thumbUrl?: string) => void;
  readonly onInsertText: (text: string, fromRef?: string) => void;
  readonly onInsertQuote: (quote: TapeQuoteItem, fromRef: string) => void;
  readonly onAttachQuoteCard: (asset: AssetRef, previewUrl?: string) => void;
  readonly onConvertDeckToArticle: (item: CityMaterialItem) => void;
  readonly onUseDeckForLinkedIn: (item: CityMaterialItem) => void;
}

function LazyThumb(props: {
  readonly cid?: string;
  readonly mime?: string;
  readonly alt: string;
  readonly onLoaded?: (url: string) => void;
}): ReactNode {
  const { cid, mime, alt, onLoaded } = props;
  const [src, setSrc] = useState<string>("");
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!cid || src) return;
    const node = hostRef.current;
    if (!node) return;
    let active = true;
    const load = () => {
      void fetchCityThumbnail(cid, mime, 320).then((url) => {
        if (active && url) {
          setSrc(url);
          onLoaded?.(url);
        }
      });
    };
    if (typeof IntersectionObserver === "undefined") {
      load();
      return () => {
        active = false;
      };
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          load();
        }
      },
      { rootMargin: "120px" },
    );
    io.observe(node);
    return () => {
      active = false;
      io.disconnect();
    };
  }, [cid, mime, onLoaded, src]);

  return (
    <div ref={hostRef} className="zp-photo-box">
      {src ? <img src={src} alt={alt} loading="lazy" /> : <span>{alt.slice(0, 14)}</span>}
    </div>
  );
}

export function MaterialShelf(props: MaterialShelfProps): ReactNode {
  const {
    open,
    onClose,
    materials,
    events,
    drafts,
    activeDraftId,
    posted,
    usedRefs,
    isArticleMode,
    t,
    onSelectDraft,
    onCreateDraft,
    onDeleteLocalDraft,
    onAttachPhoto,
    onSetCoverPhoto,
    onInsertText,
    onInsertQuote,
    onAttachQuoteCard,
    onConvertDeckToArticle,
    onUseDeckForLinkedIn,
  } = props;

  const [pane, setPane] = useState<"sources" | "drafts" | "posted">("sources");
  const [pool, setPool] = useState<MaterialPool | "all">("all");
  const [eventFilter, setEventFilter] = useState<string>("all");
  const [cat, setCat] = useState<MaterialCategory | "all">("all");
  const [query, setQuery] = useState("");
  const [pageSize, setPageSize] = useState(24);
  const [focusedDeck, setFocusedDeck] = useState<CityMaterialItem | null>(null);
  const [slidePage, setSlidePage] = useState(1);
  const thumbUrlsRef = useRef<Record<string, string>>({});

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return materials.filter((m) => {
      if (pool !== "all" && m.pool !== pool) return false;
      if (eventFilter !== "all" && m.eventId !== eventFilter) return false;
      if (cat !== "all" && m.kind !== cat) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        (m.excerpt ?? "").toLowerCase().includes(q) ||
        (m.eventTitle ?? "").toLowerCase().includes(q) ||
        (m.inlineQuotes ?? []).some((iq) => iq.text.toLowerCase().includes(q))
      );
    });
  }, [materials, pool, eventFilter, cat, query]);

  const visibleItems = filtered.slice(0, pageSize);
  const imageItems = visibleItems.filter((m) => m.kind === "image");
  const nonImageItems = visibleItems.filter((m) => m.kind !== "image");
  const remaining = Math.max(0, filtered.length - visibleItems.length);

  if (focusedDeck) {
    const pages = Math.max(1, focusedDeck.deckPages ?? 8);
    return (
      <aside className={`zp-shelf${open ? " open" : ""}`}>
        <div className="zp-kicker">
          <button type="button" className="zp-btn zp-btn-sm" onClick={() => setFocusedDeck(null)}>
            {t("shelf.backSources")}
          </button>
          <span className="zp-badge zp-badge-soft">
            {t("shelf.slidePage", { page: slidePage, total: pages })}
          </span>
        </div>

        <div className="zp-mat-title">{focusedDeck.title}</div>

        <div className="zp-pill-wrap">
          {Array.from({ length: Math.min(pages, 8) }, (_, idx) => idx + 1).map((p) => (
            <button
              key={p}
              type="button"
              className={`zp-btn zp-btn-sm${p === slidePage ? " zp-btn-primary" : ""}`}
              onClick={() => setSlidePage(p)}
            >
              P{p}
            </button>
          ))}
        </div>

        <div className="zp-mat-quote">{focusedDeck.excerpt ?? focusedDeck.title}</div>

        <div className="zp-bar-group">
          <button
            type="button"
            className="zp-btn zp-btn-sm zp-btn-primary"
            onClick={() => onInsertText(`[P${slidePage}] ${focusedDeck.excerpt ?? focusedDeck.title}`, focusedDeck.ref)}
          >
            {t("shelf.insertSlide")}
          </button>
          <button type="button" className="zp-btn zp-btn-sm" onClick={() => onUseDeckForLinkedIn(focusedDeck)}>
            {t("shelf.pdfCarousel")}
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside className={`zp-shelf${open ? " open" : ""}`}>
      <div className="zp-kicker">
        <div className="zp-seg" role="tablist" aria-label={t("studio.libraryBtn")}>
          <button
            type="button"
            role="tab"
            aria-selected={pane === "sources"}
            className={`zp-seg-btn${pane === "sources" ? " on" : ""}`}
            onClick={() => setPane("sources")}
          >
            {t("shelf.sources", { count: materials.length })}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={pane === "drafts"}
            className={`zp-seg-btn${pane === "drafts" ? " on" : ""}`}
            onClick={() => setPane("drafts")}
          >
            {t("shelf.drafts", { count: drafts.length })}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={pane === "posted"}
            className={`zp-seg-btn${pane === "posted" ? " on" : ""}`}
            onClick={() => setPane("posted")}
          >
            {t("shelf.posted", { count: posted.length })}
          </button>
        </div>

        {open ? (
          <button type="button" className="zp-btn zp-btn-sm zp-drawer-toggle" onClick={onClose}>
            {t("studio.closeDrawer")}
          </button>
        ) : null}
      </div>

      {pane === "sources" ? (
        <>
          <div className="zp-bar-group" style={{ marginBottom: 8 }}>
            <select
              aria-label={t("shelf.poolAll")}
              className="zp-select"
              style={{ flex: 1, minHeight: 38 }}
              value={pool}
              onChange={(e) => {
                const v = e.target.value;
                setPool(v === "archive" || v === "private" ? v : "all");
                setPageSize(24);
              }}
            >
              <option value="all">{t("shelf.poolAll")}</option>
              <option value="archive">{t("shelf.poolArchive")}</option>
              <option value="private">{t("shelf.poolPrivate")}</option>
            </select>

            {events.length > 0 ? (
              <select
                aria-label={t("shelf.allEvents")}
                className="zp-select"
                style={{ flex: 1, minHeight: 38 }}
                value={eventFilter}
                onChange={(e) => {
                  setEventFilter(e.target.value);
                  setPageSize(24);
                }}
              >
                <option value="all">{t("shelf.allEvents")}</option>
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.title}
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          <input
            type="search"
            className="zp-input"
            style={{ minHeight: 38, marginBottom: 8 }}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPageSize(24);
            }}
            placeholder={t("shelf.searchPlaceholder")}
          />

          <div className="zp-pill-wrap" role="tablist" aria-label={t("shelf.catAll")}>
            {(
              [
                ["all", t("shelf.catAll")],
                ["image", t("shelf.catImage")],
                ["deck", t("shelf.catDeck")],
                ["audio", t("shelf.catAudio")],
                ["text", t("shelf.catText")],
                ["video", t("shelf.catVideo")],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={cat === id}
                className={`zp-btn zp-btn-sm${cat === id ? " zp-btn-primary" : ""}`}
                onClick={() => {
                  setCat(id);
                  setPageSize(24);
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {filtered.length === 0 ? (
            <div className="zp-mat-quote">{t("shelf.emptyMaterials")}</div>
          ) : (
            <>
              {imageItems.length > 0 ? (
                <div className="zp-photo-grid">
                  {imageItems.map((item) => {
                    const isUsed = usedRefs.has(item.ref);
                    const cid = item.thumbCid ?? item.asset?.cid;
                    return (
                      <div key={item.id} className={`zp-photo-card${isUsed ? " used" : ""}`}>
                        <button
                          type="button"
                          style={{ border: 0, padding: 0, background: "transparent", cursor: "pointer" }}
                          onClick={() => onAttachPhoto(item, thumbUrlsRef.current[item.id])}
                        >
                          <LazyThumb
                            {...(cid ? { cid } : {})}
                            {...(item.thumbMime ? { mime: item.thumbMime } : {})}
                            alt={item.title}
                            onLoaded={(url) => {
                              thumbUrlsRef.current[item.id] = url;
                            }}
                          />
                        </button>
                        <div className="zp-photo-cap" title={item.title}>
                          {item.eventTitle ? `${item.eventTitle} · ` : ""}
                          {item.title}
                        </div>
                        <div className="zp-bar-group" style={{ padding: "0 6px 6px" }}>
                          <button
                            type="button"
                            className="zp-btn zp-btn-sm"
                            style={{ flex: 1, minHeight: 32, padding: "0 6px" }}
                            onClick={() => onAttachPhoto(item, thumbUrlsRef.current[item.id])}
                          >
                            {isUsed ? t("shelf.used") : t("shelf.attachBtn")}
                          </button>
                          {isArticleMode ? (
                            <button
                              type="button"
                              className="zp-btn zp-btn-sm"
                              style={{ minHeight: 32, padding: "0 6px" }}
                              onClick={() => onSetCoverPhoto(item, thumbUrlsRef.current[item.id])}
                            >
                              {t("studio.setCover")}
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {nonImageItems.map((item) => {
                const isUsed = usedRefs.has(item.ref);
                const firstQuote = item.inlineQuotes?.[0];
                return (
                  <div key={item.id} className="zp-mat-row">
                    <div className="zp-kicker" style={{ marginBottom: 4 }}>
                      <span>
                        {item.kind === "deck"
                          ? t("shelf.deckMeta", { pages: item.deckPages ?? 8 })
                          : item.kind === "audio"
                            ? t("shelf.audioMeta", {
                                speaker: firstQuote?.speaker ?? "ZuTalk",
                                time: firstQuote?.timeLabel ?? "",
                              })
                            : item.kind === "video"
                              ? t("shelf.videoMeta")
                              : item.pool === "private"
                                ? t("shelf.privateTag")
                                : t("shelf.archiveTag")}
                      </span>
                      {isUsed ? <span className="zp-badge zp-badge-soft">{t("shelf.used")}</span> : null}
                    </div>

                    {firstQuote ? (
                      <div className="zp-mat-quote">“{firstQuote.text}”</div>
                    ) : (
                      <div className="zp-mat-title">{item.title}</div>
                    )}

                    <div className="zp-bar-group">
                      {item.kind === "deck" ? (
                        <>
                          <button
                            type="button"
                            className="zp-btn zp-btn-sm"
                            onClick={() => {
                              setSlidePage(1);
                              setFocusedDeck(item);
                            }}
                          >
                            {t("shelf.slidesBtn")}
                          </button>
                          <button type="button" className="zp-btn zp-btn-sm" onClick={() => onConvertDeckToArticle(item)}>
                            {t("shelf.toArticleBtn")}
                          </button>
                        </>
                      ) : item.kind === "audio" && firstQuote ? (
                        <>
                          <button type="button" className="zp-btn zp-btn-sm" onClick={() => onInsertQuote(firstQuote, item.ref)}>
                            {t("shelf.quoteBtn")}
                          </button>
                          <button
                            type="button"
                            className="zp-btn zp-btn-sm"
                            onClick={() => {
                              void renderQuoteCardAsset({
                                quote: firstQuote,
                                eventTitle: item.eventTitle ?? "ZuChiangMai",
                                fromRef: item.ref,
                              }).then((asset) => {
                                const preview =
                                  asset.source.kind === "inline"
                                    ? URL.createObjectURL(new Blob([new Uint8Array(asset.source.bytes)], { type: asset.mime }))
                                    : undefined;
                                onAttachQuoteCard(asset, preview);
                              });
                            }}
                          >
                            {t("shelf.quoteCardBtn")}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="zp-btn zp-btn-sm"
                          onClick={() => onInsertText(item.excerpt ?? item.title, item.ref)}
                        >
                          {t("shelf.insertBtn")}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {remaining > 0 ? (
                <button
                  type="button"
                  className="zp-btn"
                  style={{ width: "100%", marginTop: 10 }}
                  onClick={() => setPageSize((n) => n + 24)}
                >
                  {t("shelf.loadMore", { left: remaining })}
                </button>
              ) : null}
            </>
          )}
        </>
      ) : pane === "drafts" ? (
        <div>
          <button
            type="button"
            className="zp-btn zp-btn-primary"
            style={{ width: "100%", marginBottom: 10 }}
            onClick={onCreateDraft}
          >
            + {t("studio.newDraft")}
          </button>

          {drafts.length === 0 ? (
            <div className="zp-mat-quote">{t("shelf.emptyDrafts")}</div>
          ) : (
            drafts.map((d) => (
              <div key={d.id} className={`zp-draft-item${d.id === activeDraftId ? " active" : ""}`}>
                <div className="zp-kicker" style={{ marginBottom: 4 }}>
                  <span>{d.source === "city" ? t("shelf.fromCity") : t("shelf.fromLocal")}</span>
                  <span className="zp-badge zp-badge-soft">
                    {d.format === "article"
                      ? t("studio.typeArticle")
                      : d.format === "short"
                        ? t("studio.typeShort")
                        : d.format === "carousel"
                          ? t("studio.typeCarousel")
                          : t("studio.typeVideo")}
                  </span>
                </div>
                <button
                  type="button"
                  style={{
                    border: 0,
                    background: "transparent",
                    padding: 0,
                    textAlign: "left",
                    width: "100%",
                    cursor: "pointer",
                  }}
                  onClick={() => onSelectDraft(d.id)}
                >
                  <div className="zp-mat-title">{d.title || t("studio.untitled")}</div>
                </button>
                {d.source === "local" && drafts.length > 1 ? (
                  <button
                    type="button"
                    className="zp-btn zp-btn-sm"
                    style={{ marginTop: 4 }}
                    onClick={() => onDeleteLocalDraft(d.id)}
                  >
                    {t("shelf.deleteDraft")}
                  </button>
                ) : null}
              </div>
            ))
          )}
        </div>
      ) : (
        <div>
          {posted.length === 0 ? (
            <div className="zp-mat-quote">{t("shelf.emptyPosted")}</div>
          ) : (
            posted.map((note) => (
              <div key={note.key} className="zp-mat-row">
                <div className="zp-mat-title">{note.title}</div>
                {note.excerpt ? <div className="zp-mat-quote">{note.excerpt.slice(0, 100)}</div> : null}
                <div className="zp-pill-wrap">
                  {note.receipts.map((r) => (
                    <a
                      key={`${note.key}-${r.platform}-${r.url}`}
                      className="zp-btn zp-btn-sm"
                      href={r.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {r.platform}
                    </a>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </aside>
  );
}

export type CityDraftForShelf = CityDraftSummary;
