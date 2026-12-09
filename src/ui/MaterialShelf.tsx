import { type ReactNode, useMemo, useState } from "react";
import type {
  AssetRef,
  CityMaterialItem,
  MaterialCategory,
  MaterialPool,
  TapeQuoteItem,
} from "../contracts/composer.ts";
import { renderQuoteCardAsset } from "../core/quote-card.ts";

export interface MaterialShelfProps {
  readonly materials: readonly CityMaterialItem[];
  readonly usedRefs: ReadonlySet<string>;
  readonly eventTitle: string;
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
            Back to Sources
          </button>
          <span className="zp-badge zp-badge-soft">
            Slide {slidePage} / {pages}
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
          {focusedDeck.excerpt ?? `Slide ${slidePage} visual chart and summary notes.`}
        </div>

        <div className="zp-bar-group">
          <button
            type="button"
            className="zp-btn zp-btn-primary"
            onClick={() => onInsertText(`[Slide P${slidePage}] ${focusedDeck.excerpt ?? focusedDeck.title}`, focusedDeck.ref)}
          >
            Insert Slide
          </button>
          <button type="button" className="zp-btn" onClick={() => onUseDeckForLinkedIn(focusedDeck)}>
            PDF Carousel
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside className="zp-shelf">
      <div className="zp-kicker">
        <div className="zp-seg" role="tablist" aria-label="Shelf">
          <button
            type="button"
            role="tab"
            aria-selected={pane === "sources"}
            className={`zp-seg-btn${pane === "sources" ? " on" : ""}`}
            onClick={() => setPane("sources")}
          >
            Sources ({materials.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={pane === "drafts"}
            className={`zp-seg-btn${pane === "drafts" ? " on" : ""}`}
            onClick={() => setPane("drafts")}
          >
            Drafts (1)
          </button>
        </div>

        <button
          type="button"
          className="zp-btn"
          onClick={() => setPool((p) => (p === "all" ? "archive" : p === "archive" ? "private" : "all"))}
        >
          {pool === "all" ? "All Pools" : pool === "archive" ? "Archive" : "Private"}
        </button>
      </div>

      {pane === "sources" ? (
        <>
          <input
            type="search"
            className="zp-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search materials…"
            style={{ marginBottom: 8 }}
          />

          <div className="zp-kicker">
            <span>City Archive · {eventTitle}</span>
            <span>Auto-Credit</span>
          </div>

          <div className="zp-pill-wrap" role="tablist" aria-label="Material kind">
            {(
              [
                ["all", "All"],
                ["deck", "Decks"],
                ["audio", "Audio"],
                ["image", "Photos"],
                ["text", "Notes"],
                ["video", "Video"],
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
                      ? `Deck · ${item.deckPages ?? 8} Slides`
                      : item.kind === "audio"
                        ? `ZuTalk · ${firstQuote?.speaker ?? "Audio"} ${firstQuote?.timeLabel ?? ""}`
                        : item.kind === "video"
                          ? "Video · Clip / Stream"
                          : item.pool === "private"
                            ? "Photo · My Private"
                            : "Archive Note"}
                  </span>
                  {isUsed ? <span className="zp-badge zp-badge-soft">Used</span> : null}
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
                        Slides
                      </button>
                      <button type="button" className="zp-btn" onClick={() => onConvertDeckToArticle(item)}>
                        To Article
                      </button>
                    </>
                  ) : item.kind === "audio" && firstQuote ? (
                    <>
                      <button type="button" className="zp-btn" onClick={() => onInsertQuote(firstQuote, item.ref)}>
                        Quote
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
                        Quote Card
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="zp-btn"
                      onClick={() => onInsertText(item.excerpt ?? item.title, item.ref)}
                    >
                      Insert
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
            <span>Loro Synced</span>
            <span className="zp-badge zp-badge-ok">Active</span>
          </div>
          <div className="zp-mat-title">Longevity Biomarkers in Clinical Practice</div>
        </div>
      )}
    </aside>
  );
}
