import { type ReactNode, useEffect, useState } from "react";
import type { CityMaterialItem } from "../contracts/composer.ts";
import { cleanMaterialTitle, type MaterialUsageSummary } from "../core/material-usage.ts";
import { fetchCityThumbnail } from "../core/pol-bridge.ts";
import type { MessageKey } from "./i18n.ts";

export interface AssetLightboxProps {
  readonly item: CityMaterialItem;
  readonly siblings: readonly CityMaterialItem[];
  readonly usage: MaterialUsageSummary;
  readonly picked: boolean;
  readonly mode: "hub" | "editor" | "distribute";
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onNavigate: (item: CityMaterialItem) => void;
  readonly onClose: () => void;
  readonly onTogglePick: (item: CityMaterialItem) => void;
  readonly onWriteWith: (item: CityMaterialItem) => void;
  readonly onSetCover?: (item: CityMaterialItem) => void;
  readonly onInsertBody?: (item: CityMaterialItem) => void;
  readonly onMakeQuoteCard?: (item: CityMaterialItem) => void;
}

function formatDate(ts: number | undefined): string {
  if (!ts) return "";
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}/${dd}`;
}

export function AssetLightbox(props: AssetLightboxProps): ReactNode {
  const {
    item,
    siblings,
    usage,
    picked,
    mode,
    t,
    onNavigate,
    onClose,
    onTogglePick,
    onWriteWith,
    onSetCover,
    onInsertBody,
    onMakeQuoteCard,
  } = props;

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const pos = Math.max(0, siblings.findIndex((s) => s.id === item.id));
  const prevItem = siblings.length > 1 ? siblings[(pos - 1 + siblings.length) % siblings.length] : undefined;
  const nextItem = siblings.length > 1 ? siblings[(pos + 1) % siblings.length] : undefined;
  const title = cleanMaterialTitle(item.title, t("studio.untitled"));
  const isVisual = item.kind === "image" || Boolean(item.thumbCid);

  useEffect(() => {
    let active = true;
    setPreviewUrl(null);
    const cid = item.thumbCid ?? item.asset?.cid;
    if (item.asset?.source.kind === "url") {
      setPreviewUrl(item.asset.source.url);
      return;
    }
    if (!cid) return;
    void fetchCityThumbnail(cid, item.thumbMime ?? item.asset?.mime, 1200).then((url) => {
      if (active && url) setPreviewUrl(url);
    });
    return () => {
      active = false;
    };
  }, [item]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === "Escape") onClose();
      else if (ev.key === "ArrowLeft" && prevItem) onNavigate(prevItem);
      else if (ev.key === "ArrowRight" && nextItem) onNavigate(nextItem);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nextItem, onClose, onNavigate, prevItem]);

  const quotePreview = item.inlineQuotes?.[0]?.text ?? item.excerpt ?? "";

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
          {isVisual && previewUrl ? <img className="zp-modal-img" src={previewUrl} alt={title} /> : null}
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
              <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 4 }}>{title}</div>
              <div style={{ fontSize: 12.5, opacity: 0.92 }}>
                {[item.eventTitle, formatDate(item.at)].filter(Boolean).join(" · ")}
              </div>
            </div>
          ) : (
            <div style={{ margin: "auto 0", position: "relative", zIndex: 2 }}>
              <div style={{ fontSize: 12, fontWeight: 650, color: "var(--zp-accent)", marginBottom: 8 }}>
                {t("modal.excerptTitle")}
              </div>
              <div style={{ fontFamily: "var(--zp-serif)", fontSize: 19, lineHeight: 1.65 }}>
                {quotePreview || title}
              </div>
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
                  {[formatDate(item.at), item.authorName, item.deckPages ? `${item.deckPages}p` : undefined]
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
                {quotePreview}
              </p>
            ) : null}

            <div className="zp-usage-box">
              <div style={{ fontSize: 12, fontWeight: 650, color: "var(--zp-ink-3)" }}>
                {usage.status === "unused" ? t("modal.unusedTitle") : t("modal.usageTitle")}
              </div>
              {usage.status === "unused" ? (
                <div style={{ fontSize: 13, color: "var(--zp-ok)", fontWeight: 600 }}>{t("modal.unusedDesc")}</div>
              ) : (
                <>
                  {usage.publishedPosts.map((pub) => (
                    <div key={pub.key} style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                      <div style={{ fontSize: 13, fontWeight: 620 }}>
                        {t("modal.publishedPrefix")}
                        {pub.title}
                      </div>
                      <div className="zp-pub-links" style={{ marginTop: 0 }}>
                        {pub.channels.map((ch) => (
                          <a
                            key={`${pub.key}-${ch.platform}`}
                            className="zp-ext-tag"
                            href={ch.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {ch.platform} ↗
                          </a>
                        ))}
                      </div>
                    </div>
                  ))}
                  {usage.draftPosts.map((d) => (
                    <div key={d.id} style={{ fontSize: 13, color: "var(--zp-accent)", fontWeight: 600 }}>
                      {t("modal.draftPrefix")}
                      {d.title}
                    </div>
                  ))}
                </>
              )}
            </div>
          </div>

          <div className="zp-modal-actions">
            {mode === "editor" ? (
              <>
                <div style={{ display: "flex", gap: 4 }}>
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
                    {t("modal.insertBody")}
                  </button>
                ) : null}
              </>
            ) : mode === "hub" ? (
              <>
                <button type="button" className="zp-link-btn" onClick={() => onTogglePick(item)}>
                  {picked ? t("modal.removePick") : t("modal.addPick")}
                </button>
                <button type="button" className="zp-cta" onClick={() => onWriteWith(item)}>
                  {usage.status === "published" ? t("modal.reuseWrite") : t("modal.writeNew")}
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
