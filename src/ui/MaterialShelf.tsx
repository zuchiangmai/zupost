import { type ReactNode, useMemo, useState } from "react";
import type {
  AssetRef,
  CityMaterialItem,
  MaterialCategory,
  MaterialPool,
  TapeQuoteItem,
} from "../contracts/composer.ts";
import { renderQuoteCardAsset } from "../core/quote-card.ts";
import type { MessageKey } from "./i18n.ts";

export interface MaterialShelfProps {
  readonly materials: readonly CityMaterialItem[];
  readonly usedRefs: ReadonlySet<string>;
  readonly eventTitle: string;
  readonly activeDraftTitle: string;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onInsertText: (text: string, fromRef?: string) => void;
  readonly onInsertQuote: (quote: TapeQuoteItem, fromRef: string) => void;
  readonly onAttachQuoteCard: (asset: AssetRef) => void;
  readonly onConvertDeckToArticle: (item: CityMaterialItem) => void;
  readonly onUseDeckForLinkedIn: (item: CityMaterialItem) => void;
}

export function MaterialShelf(props: MaterialShelfProps): ReactNode {
  const {
    materials,
    usedRefs,
    eventTitle,
    activeDraftTitle,
    t,
    onInsertText,
    onInsertQuote,
    onAttachQuoteCard,
    onConvertDeckToArticle,
    onUseDeckForLinkedIn,
  } = props;

  const [pane, setPane] = useState<"sources" | "drafts">("sources");
  const [pool, setPool] = useState<MaterialPool | "all">("all");
  const [cat, setCat] = useState<MaterialCategory | "all">("all");
  const [query, setQuery] = useState("");
  const [focusedDeck, setFocusedDeck] = useState<CityMaterialItem | null>(null);
  const [slidePage, setSlidePage] = useState(1);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return materials.filter((m) => {
      if (pool !== "all" && m.pool !== pool) return false;
      if (cat !== "all" && m.kind !== cat) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        (m.excerpt ?? "").toLowerCase().includes(q) ||
        (m.inlineQuotes ?? []).some((iq) => iq.text.toLowerCase().includes(q))
      );
    });
  }, [materials, pool, cat, query]);

  if (focusedDeck) {
    const pages = Math.max(1, focusedDeck.deckPages ?? 8);
    return (
      <aside className="zp-shelf">
        <div className="zp-kicker">
          <button type="button" className="zp-btn" onClick={() => setFocusedDeck(null)}>
            {t("shelf.backSources")}
          </button>
          <span className="zp-badge zp-badge-soft">
            {t("shelf.slidePage", { page: slidePage, total: pages })}
          </span>
        </div>

        <div className="zp-mat-title">{focusedDeck.title}</div>

        <div className="zp-pill-wrap">
          {Array.from({ length: Math.min(pages, 6) }, (_, idx) => idx + 1).map((p) => (
            <button
              key={p}
              type="button"
              className={`zp-btn${p === slidePage ? " zp-btn-primary" : ""}`}
              onClick={() => setSlidePage(p)}
            >
              P{p}
            </button>
          ))}
        </div>

        <div className="zp-mat-quote">
          {focusedDeck.excerpt ?? focusedDeck.title}
        </div>

        <div className="zp-bar-group">
          <button
            type="button"
            className="zp-btn zp-btn-primary"
            onClick={() => onInsertText(`[P${slidePage}] ${focusedDeck.excerpt ?? focusedDeck.title}`, focusedDeck.ref)}
          >
            {t("shelf.insertSlide")}
          </button>
          <button type="button" className="zp-btn" onClick={() => onUseDeckForLinkedIn(focusedDeck)}>
            {t("shelf.pdfCarousel")}
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside className="zp-shelf">
      <div className="zp-kicker">
        <div className="zp-seg" role="tablist" aria-label={t("shelf.sources", { count: materials.length })}>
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
            {t("shelf.drafts")}
          </button>
        </div>

        <button
          type="button"
          className="zp-btn"
          onClick={() => setPool((p) => (p === "all" ? "archive" : p === "archive" ? "private" : "all"))}
        >
          {pool === "all" ? t("shelf.poolAll") : pool === "archive" ? t("shelf.poolArchive") : t("shelf.poolPrivate")}
        </button>
      </div>

      {pane === "sources" ? (
        <>
          <input
            type="search"
            className="zp-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("shelf.searchPlaceholder")}
            style={{ marginBottom: 8 }}
          />

          <div className="zp-kicker">
            <span>{t("shelf.archiveHeader", { event: eventTitle })}</span>
            <span>{t("shelf.autoCredit")}</span>
          </div>

          <div className="zp-pill-wrap" role="tablist" aria-label={t("shelf.catAll")}>
            {(
              [
                ["all", t("shelf.catAll")],
                ["deck", t("shelf.catDeck")],
                ["audio", t("shelf.catAudio")],
                ["image", t("shelf.catImage")],
                ["text", t("shelf.catText")],
                ["video", t("shelf.catVideo")],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={cat === id}
                className={`zp-btn${cat === id ? " zp-btn-primary" : ""}`}
                onClick={() => setCat(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {filtered.map((item) => {
            const isUsed = usedRefs.has(item.ref) || Boolean(item.usedInActiveDraft);
            const firstQuote = item.inlineQuotes?.[0];
            return (
              <div key={item.id} className="zp-mat-row">
                <div className="zp-kicker">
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
                            ? t("shelf.privatePhoto")
                            : t("shelf.archiveNote")}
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
                        className="zp-btn"
                        onClick={() => {
                          setSlidePage(1);
                          setFocusedDeck(item);
                        }}
                      >
                        {t("shelf.slidesBtn")}
                      </button>
                      <button type="button" className="zp-btn" onClick={() => onConvertDeckToArticle(item)}>
                        {t("shelf.toArticleBtn")}
                      </button>
                    </>
                  ) : item.kind === "audio" && firstQuote ? (
                    <>
                      <button type="button" className="zp-btn" onClick={() => onInsertQuote(firstQuote, item.ref)}>
                        {t("shelf.quoteBtn")}
                      </button>
                      <button
                        type="button"
                        className="zp-btn"
                        onClick={() => {
                          void renderQuoteCardAsset({
                            quote: firstQuote,
                            eventTitle: item.eventTitle ?? eventTitle,
                            fromRef: item.ref,
                          }).then(onAttachQuoteCard);
                        }}
                      >
                        {t("shelf.quoteCardBtn")}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="zp-btn"
                      onClick={() => onInsertText(item.excerpt ?? item.title, item.ref)}
                    >
                      {t("shelf.insertBtn")}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </>
      ) : (
        <div className="zp-mat-row">
          <div className="zp-kicker">
            <span>{t("shelf.loroSynced")}</span>
            <span className="zp-badge zp-badge-ok">{t("shelf.active")}</span>
          </div>
          <div className="zp-mat-title">{activeDraftTitle}</div>
        </div>
      )}
    </aside>
  );
}
