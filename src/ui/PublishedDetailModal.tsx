import { type ReactNode, useEffect, useState } from "react";
import type { CityMaterialItem, CityPostedNote } from "../contracts/composer.ts";
import { cleanMaterialTitle } from "../core/material-usage.ts";
import { resolveMaterialPreviewUrl } from "../core/pol-bridge.ts";
import type { MessageKey } from "./i18n.ts";

export function MaterialThumbChip(props: {
  readonly item: CityMaterialItem;
  readonly fallbackTitle: string;
  readonly cityHost?: string;
  readonly onClick: () => void;
}): ReactNode {
  const { item, fallbackTitle, cityHost = "zuchiangmai.com", onClick } = props;
  const [thumb, setThumb] = useState<string | null>(null);
  const cleaned = cleanMaterialTitle(item.title, "");
  const label = (cleaned || item.eventTitle || fallbackTitle).slice(0, 18);

  useEffect(() => {
    let active = true;
    setThumb(null);
    void resolveMaterialPreviewUrl(item, 180, cityHost).then((url) => {
      if (active && url) setThumb(url);
    });
    return () => {
      active = false;
    };
  }, [cityHost, item]);

  return (
    <button type="button" className="zp-mini-asset" onClick={onClick}>
      {thumb ? (
        <img
          className="zp-mini-swatch"
          src={thumb}
          alt={label}
          loading="lazy"
          onError={() => setThumb(null)}
        />
      ) : (
        <span className="zp-mini-swatch" aria-hidden="true" />
      )}
      <span>{label}</span>
    </button>
  );
}

export interface PublishedDetailModalProps {
  readonly note: CityPostedNote;
  readonly usedMaterials: readonly CityMaterialItem[];
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onClose: () => void;
  readonly onInspectMaterial: (item: CityMaterialItem, siblings: readonly CityMaterialItem[]) => void;
  readonly onRepost: (note: CityPostedNote) => void;
  readonly onCopyLinks: (urls: readonly string[]) => void;
}

function formatFullDate(ts: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  const y = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}/${mm}/${dd}`;
}

export function PublishedDetailModal(props: PublishedDetailModalProps): ReactNode {
  const { note, usedMaterials, t, onClose, onInspectMaterial, onRepost, onCopyLinks } = props;

  useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="zp-modal-scrim" onClick={onClose}>
      <div
        className="zp-pub-modal"
        role="dialog"
        aria-modal="true"
        aria-label={note.title}
        onClick={(ev) => ev.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 650, color: "var(--zp-ok)", marginBottom: 4 }}>
              {t("pub.modalKicker")} · {formatFullDate(note.at)}
            </div>
            <h2 style={{ fontFamily: "var(--zp-serif)", fontSize: 24, fontWeight: 700, margin: 0, lineHeight: 1.32 }}>
              {note.title || t("studio.untitled")}
            </h2>
          </div>
          <button type="button" className="zp-ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        {note.excerpt ? (
          <p style={{ fontSize: 15, lineHeight: 1.75, color: "var(--zp-ink-2)", margin: "14px 0 0" }}>
            {note.excerpt}
          </p>
        ) : null}

        <div style={{ marginTop: 18 }}>
          <div style={{ fontSize: 12, fontWeight: 650, color: "var(--zp-ink-3)", marginBottom: 8 }}>
            {t("pub.platformsHead")}
          </div>
          <div className="zp-pub-links" style={{ marginTop: 0 }}>
            {note.receipts.map((r) => (
              <a
                key={`${note.key}-${r.platform}-${r.url}`}
                className="zp-ext-tag"
                href={r.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {r.platform} ↗
              </a>
            ))}
          </div>
        </div>

        <div className="zp-used-strip" style={{ marginTop: 18 }}>
          <div className="zp-used-head">
            <span>{t("pub.materialsHead", { count: usedMaterials.length })}</span>
            {usedMaterials.length > 0 ? <span>{t("hub.usedStripHint")}</span> : null}
          </div>
          {usedMaterials.length === 0 ? (
            <div style={{ fontSize: 13, color: "var(--zp-ink-3)" }}>{t("pub.noMaterials")}</div>
          ) : (
            <div className="zp-used-thumbs">
              {usedMaterials.map((item) => (
                <MaterialThumbChip
                  key={item.id}
                  item={item}
                  fallbackTitle={t("studio.untitled")}
                  onClick={() => onInspectMaterial(item, usedMaterials)}
                />
              ))}
            </div>
          )}
        </div>

        <div className="zp-modal-actions" style={{ marginTop: 20 }}>
          <button
            type="button"
            className="zp-link-btn accent"
            onClick={() => onCopyLinks(note.receipts.map((r) => r.url))}
          >
            {t("dist.copyAllLinks")}
          </button>
          <button
            type="button"
            className="zp-cta"
            onClick={() => {
              onClose();
              onRepost(note);
            }}
          >
            {t("pub.repostBtn")}
          </button>
        </div>
      </div>
    </div>
  );
}
