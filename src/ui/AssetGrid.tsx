import { type ReactNode, useEffect, useState } from "react";
import type { CityMaterialItem } from "../contracts/composer.ts";
import {
  cleanMaterialTitle,
  lookupMaterialUsage,
  type MaterialUsageSummary,
} from "../core/material-usage.ts";
import { fetchCityThumbnail } from "../core/pol-bridge.ts";
import type { MessageKey } from "./i18n.ts";

export interface AssetGridProps {
  readonly items: readonly CityMaterialItem[];
  readonly compact: boolean;
  readonly assetTab: "photos" | "decks" | "audio";
  readonly pickedIds: readonly string[];
  readonly usageIndex: ReadonlyMap<string, MaterialUsageSummary>;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onOpenLightbox: (item: CityMaterialItem, siblings: readonly CityMaterialItem[]) => void;
  readonly onTogglePick: (item: CityMaterialItem) => void;
}

function formatShortDate(ts: number | undefined): string {
  if (!ts) return "";
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}/${dd}`;
}

function PhotoTile(props: {
  readonly item: CityMaterialItem;
  readonly pickNumber: number;
  readonly usage: MaterialUsageSummary;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onOpen: () => void;
  readonly onTogglePick: () => void;
}): ReactNode {
  const { item, pickNumber, usage, t, onOpen, onTogglePick } = props;
  const [thumb, setThumb] = useState<string | null>(null);
  const title = cleanMaterialTitle(item.title, t("studio.untitled"));

  useEffect(() => {
    let active = true;
    const cid = item.thumbCid ?? item.asset?.cid;
    if (item.asset?.source.kind === "url") {
      setThumb(item.asset.source.url);
      return;
    }
    if (!cid) return;
    void fetchCityThumbnail(cid, item.thumbMime ?? item.asset?.mime, 320).then((url) => {
      if (active && url) setThumb(url);
    });
    return () => {
      active = false;
    };
  }, [item]);

  return (
    <div className="zp-tile-wrap">
      <button
        type="button"
        className={`zp-album-tile ${pickNumber > 0 ? "picked" : ""}`}
        onClick={onOpen}
      >
        {thumb ? <img className="zp-tile-img" src={thumb} alt={title} loading="lazy" /> : null}
        <span className="zp-tile-scrim" aria-hidden="true" />
        {usage.status === "published" ? (
          <span className="zp-usage-pill pub">{t("hub.badgePublished", { count: usage.channelCount })}</span>
        ) : usage.status === "draft" ? (
          <span className="zp-usage-pill">{t("hub.badgeDraft")}</span>
        ) : null}
        <span className="zp-tile-text">{title}</span>
        {item.at ? <span className="zp-tile-sub">{formatShortDate(item.at)}</span> : null}
      </button>
      <button
        type="button"
        className="zp-pick-hit"
        aria-label={title}
        onClick={(ev) => {
          ev.stopPropagation();
          onTogglePick();
        }}
      >
        <span className={`zp-pick-dot ${pickNumber > 0 ? "on" : ""}`}>{pickNumber > 0 ? pickNumber : ""}</span>
      </button>
    </div>
  );
}

export function AssetGrid(props: AssetGridProps): ReactNode {
  const { items, compact, assetTab, pickedIds, usageIndex, t, onOpenLightbox, onTogglePick } = props;
  const [visibleLimit, setVisibleLimit] = useState(compact ? 24 : 48);

  useEffect(() => {
    setVisibleLimit(compact ? 24 : 48);
  }, [assetTab, compact, items.length]);

  if (items.length === 0) {
    return (
      <div style={{ padding: "36px 12px", textAlign: "center", color: "var(--zp-ink-3)", fontSize: 13.5 }}>
        {t("hub.emptyAssets")}
      </div>
    );
  }

  const sliced = items.slice(0, visibleLimit);

  if (assetTab !== "photos") {
    return (
      <div>
        <div className={`zp-doc-card-list ${compact ? "single" : ""}`}>
          {sliced.map((item) => {
            const usage = lookupMaterialUsage(usageIndex, item);
            const title = cleanMaterialTitle(item.title, t("studio.untitled"));
            const snippet = item.inlineQuotes?.[0]?.text ?? item.excerpt ?? "";
            return (
              <button
                key={item.id}
                type="button"
                className="zp-asset-doc-card"
                onClick={() => onOpenLightbox(item, items)}
              >
                <div className="zp-adc-top">
                  <span className="zp-adc-kicker">{item.eventTitle ?? item.collectionTitle ?? item.kind}</span>
                  {usage.status === "published" ? (
                    <span className="zp-adc-badge">{t("hub.badgePublished", { count: usage.channelCount })}</span>
                  ) : usage.status === "draft" ? (
                    <span className="zp-adc-badge draft">{t("hub.badgeDraft")}</span>
                  ) : null}
                </div>
                <span className="zp-adc-title">{title}</span>
                {snippet ? <span className="zp-adc-body">{snippet.slice(0, 140)}</span> : null}
                <span className="zp-adc-meta">
                  {[formatShortDate(item.at), item.deckPages ? `${item.deckPages}p` : undefined]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </button>
            );
          })}
        </div>
        {items.length > visibleLimit ? (
          <div style={{ textAlign: "center", marginTop: 16 }}>
            <button type="button" className="zp-ghost" onClick={() => setVisibleLimit((n) => n + 36)}>
              +{items.length - visibleLimit}
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  const groups = new Map<string, CityMaterialItem[]>();
  for (const item of sliced) {
    const label = item.eventTitle ?? item.collectionTitle ?? t("hub.archiveGroup");
    const bucket = groups.get(label) ?? [];
    bucket.push(item);
    groups.set(label, bucket);
  }

  return (
    <div>
      {[...groups.entries()].map(([label, bucket]) => (
        <div key={label}>
          <div className="zp-album-date">
            {label} · {bucket.length}
          </div>
          <div className={compact ? "zp-album-grid-2" : "zp-album-grid-4"}>
            {bucket.map((item) => {
              const idx = pickedIds.indexOf(item.id);
              return (
                <PhotoTile
                  key={item.id}
                  item={item}
                  pickNumber={idx === -1 ? 0 : idx + 1}
                  usage={lookupMaterialUsage(usageIndex, item)}
                  t={t}
                  onOpen={() => onOpenLightbox(item, items)}
                  onTogglePick={() => onTogglePick(item)}
                />
              );
            })}
          </div>
        </div>
      ))}
      {items.length > visibleLimit ? (
        <div style={{ textAlign: "center", marginTop: 18 }}>
          <button type="button" className="zp-ghost" onClick={() => setVisibleLimit((n) => n + 36)}>
            +{items.length - visibleLimit}
          </button>
        </div>
      ) : null}
    </div>
  );
}
