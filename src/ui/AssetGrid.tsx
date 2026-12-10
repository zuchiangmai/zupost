import { type ReactNode, useEffect, useMemo, useState } from "react";
import type { CityDraftSummary, CityMaterialItem } from "../contracts/composer.ts";
import { collectDeckSlideImageMap, findMatchingCityDraftForDeck, resolveSlideVisualUrl } from "../core/deck-article.ts";
import { cleanMaterialTitle } from "../core/material-usage.ts";
import { resolveMaterialPreviewUrl } from "../core/pol-bridge.ts";
import type { MessageKey } from "./i18n.ts";

export interface AssetGridProps {
  readonly items: readonly CityMaterialItem[];
  readonly cityDrafts?: readonly CityDraftSummary[];
  readonly cityHost?: string;
  readonly compact: boolean;
  readonly assetTab: "photos" | "decks" | "audio";
  readonly groupBy: "event" | "calendar";
  readonly pickedIds: readonly string[];
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onOpenLightbox: (item: CityMaterialItem, siblings: readonly CityMaterialItem[]) => void;
  readonly onTogglePick: (item: CityMaterialItem) => void;
  readonly onQuickConvertToArticle?: (item: CityMaterialItem) => void;
}

export function toDateKey(ts: number | undefined): string {
  if (!ts) return "undated";
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function formatShortDate(ts: number | undefined): string {
  if (!ts) return "";
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}/${dd}`;
}

export function formatCalendarHeading(dateKey: string): string {
  if (dateKey === "undated") return "—";
  const parts = dateKey.split("-");
  if (parts.length !== 3) return dateKey;
  return `${parts[0]}/${parts[1]}/${parts[2]}`;
}

function PhotoTile(props: {
  readonly item: CityMaterialItem;
  readonly cityHost: string;
  readonly groupBy: "event" | "calendar";
  readonly pickNumber: number;
  readonly fallbackAlt: string;
  readonly onOpen: () => void;
  readonly onTogglePick: () => void;
}): ReactNode {
  const { item, cityHost, groupBy, pickNumber, fallbackAlt, onOpen, onTogglePick } = props;
  const [thumb, setThumb] = useState<string | null>(null);
  const caption = cleanMaterialTitle(item.title, "");
  const subLine =
    groupBy === "calendar"
      ? (item.eventTitle ?? item.collectionTitle ?? formatShortDate(item.at))
      : [formatShortDate(item.at), item.authorName].filter(Boolean).join(" · ");
  const ariaTitle = caption || item.eventTitle || fallbackAlt;

  useEffect(() => {
    let active = true;
    setThumb(null);
    void resolveMaterialPreviewUrl(item, 380, cityHost).then((url) => {
      if (active && url) setThumb(url);
    });
    return () => {
      active = false;
    };
  }, [cityHost, item]);

  return (
    <div className="zp-tile-wrap">
      <button
        type="button"
        className={`zp-album-tile ${pickNumber > 0 ? "picked" : ""}`}
        onClick={onOpen}
      >
        {thumb ? (
          <img
            className="zp-tile-img"
            src={thumb}
            alt={ariaTitle}
            loading="lazy"
            onError={() => setThumb(null)}
          />
        ) : null}
        <span className={`zp-tile-scrim ${thumb && !caption ? "minimal" : ""}`} aria-hidden="true" />
        {caption ? <span className="zp-tile-text">{caption}</span> : null}
        {subLine ? <span className="zp-tile-sub">{subLine}</span> : null}
      </button>
      <button
        type="button"
        className="zp-pick-hit"
        aria-label={ariaTitle}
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

function DocMaterialCard(props: {
  readonly item: CityMaterialItem;
  readonly matchedDraft: CityDraftSummary | undefined;
  readonly cityHost: string;
  readonly compact: boolean;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onOpen: () => void;
  readonly onQuickConvert?: () => void;
}): ReactNode {
  const { item, matchedDraft, cityHost, compact, t, onOpen, onQuickConvert } = props;
  const [thumb, setThumb] = useState<string | null>(null);
  const title = cleanMaterialTitle(matchedDraft?.title || item.title, t("studio.untitled"));

  const slideImages = useMemo(() => collectDeckSlideImageMap(item, matchedDraft), [item, matchedDraft]);

  useEffect(() => {
    let active = true;
    setThumb(null);
    if (slideImages.size > 0) {
      void resolveSlideVisualUrl(1, slideImages, cityHost, 420).then((url) => {
        if (active && url) setThumb(url);
      });
    } else if (item.thumbCid) {
      void resolveMaterialPreviewUrl(item, 420, cityHost).then((url) => {
        if (active && url) setThumb(url);
      });
    }
    return () => {
      active = false;
    };
  }, [cityHost, item, slideImages]);

  const rawSnippet =
    matchedDraft?.lead ||
    matchedDraft?.deckSections?.[0]?.paragraphs?.[0] ||
    matchedDraft?.deckSections?.[0]?.text ||
    item.inlineQuotes?.[0]?.text ||
    item.excerpt ||
    matchedDraft?.plainText ||
    "";
  const snippet = rawSnippet.replace(/\s+/g, " ").trim().slice(0, 150);
  const sectionCount = matchedDraft?.deckSections?.length ?? 0;
  const pages = item.deckPages ?? (slideImages.size > 1 ? slideImages.size : undefined);

  return (
    <div
      className="zp-asset-doc-card"
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          onOpen();
        }
      }}
    >
      {thumb && !compact ? (
        <div className="zp-adc-cover">
          <img
            className="zp-tile-img"
            src={thumb}
            alt={title}
            loading="lazy"
            onError={() => setThumb(null)}
          />
          {pages ? <span className="zp-adc-badge">{pages}p</span> : null}
        </div>
      ) : null}
      <div className="zp-adc-top">
        <span className="zp-adc-kicker">{item.eventTitle ?? item.collectionTitle ?? item.kind}</span>
        {item.at ? <span className="zp-adc-meta">{formatShortDate(item.at)}</span> : null}
      </div>
      <span className="zp-adc-title">{title}</span>
      {snippet ? <span className="zp-adc-body">{snippet}</span> : null}
      <div className="zp-adc-foot">
        <span className="zp-adc-meta">
          {[
            item.authorName,
            pages ? `${pages}p` : undefined,
            sectionCount > 0 ? `${sectionCount} ch` : undefined,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {onQuickConvert && (item.kind === "deck" || item.kind === "audio" || item.kind === "text") ? (
          <button
            type="button"
            className="zp-adc-convert"
            onClick={(ev) => {
              ev.stopPropagation();
              onQuickConvert();
            }}
          >
            {t("modal.toArticle")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function AssetGrid(props: AssetGridProps): ReactNode {
  const {
    items,
    cityDrafts = [],
    cityHost = "zuchiangmai.com",
    compact,
    assetTab,
    groupBy,
    pickedIds,
    t,
    onOpenLightbox,
    onTogglePick,
    onQuickConvertToArticle,
  } = props;
  const [visibleLimit, setVisibleLimit] = useState(compact ? 24 : 48);

  useEffect(() => {
    setVisibleLimit(compact ? 24 : 48);
  }, [assetTab, compact, groupBy, items.length]);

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
            const matchedDraft = findMatchingCityDraftForDeck(item, cityDrafts);
            return (
              <DocMaterialCard
                key={item.id}
                item={item}
                matchedDraft={matchedDraft}
                cityHost={cityHost}
                compact={compact}
                t={t}
                onOpen={() => onOpenLightbox(item, items)}
                {...(onQuickConvertToArticle ? { onQuickConvert: () => onQuickConvertToArticle(item) } : {})}
              />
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
    const label =
      groupBy === "calendar"
        ? formatCalendarHeading(toDateKey(item.at))
        : item.eventTitle ?? item.collectionTitle ?? t("hub.archiveGroup");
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
                  cityHost={cityHost}
                  groupBy={groupBy}
                  pickNumber={idx === -1 ? 0 : idx + 1}
                  fallbackAlt={t("hub.catPhotos")}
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
