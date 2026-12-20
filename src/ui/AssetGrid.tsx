import { Expand } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import type { CityDraftSummary, CityMaterialItem } from "../contracts/composer.ts";
import {
  collectDeckSlideImageMap,
  findMatchingCityDraftForDeck,
  resolveDeckSlideFileRef,
  resolveEffectiveMaterialWorkKind,
  resolveImportableWorkKind,
  resolveSlideVisualUrl,
} from "../core/deck-article.ts";
import { cleanMaterialTitle } from "../core/material-usage.ts";
import {
  readLocalMediaObjectUrl,
  resolveMaterialPreviewUrl,
} from "../core/pol-bridge.ts";
import {
  formatCreatorAttribution,
  type Locale,
  type MessageKey,
  resolveMaterialKindMessageKey,
} from "./i18n.ts";

export type CanonicalArchiveAssetTab =
  | "all"
  | "recaps"
  | "articles"
  | "photos"
  | "replays"
  | "audio"
  | "text";

export type ArchiveAssetTab = CanonicalArchiveAssetTab | "decks" | "notes";

export function parseArchiveAssetTab(
  raw: string | null | undefined,
): CanonicalArchiveAssetTab | undefined {
  if (
    raw === "all" ||
    raw === "recaps" ||
    raw === "articles" ||
    raw === "photos" ||
    raw === "replays" ||
    raw === "audio" ||
    raw === "text"
  ) {
    return raw;
  }
  if (raw === "decks") return "replays";
  if (raw === "notes") return "text";
  return undefined;
}

export function matchesArchiveAssetTab(
  item: CityMaterialItem,
  tab: ArchiveAssetTab,
  cityDrafts: readonly CityDraftSummary[] = [],
): boolean {
  if (tab === "all") return true;
  const matchedDraft = findMatchingCityDraftForDeck(item, cityDrafts);
  const importWorkKind = resolveImportableWorkKind(item, matchedDraft);
  if (tab === "recaps") return importWorkKind === "recap";
  if (tab === "articles") return importWorkKind === "article";
  if (tab === "photos") return item.kind === "image";
  if (tab === "replays" || tab === "decks") {
    return item.workKind ? item.workKind === "replay" : item.kind === "deck";
  }
  if (tab === "audio") return item.kind === "audio" || item.kind === "video";
  if (tab === "text" || tab === "notes") {
    if (
      importWorkKind === "recap" ||
      importWorkKind === "article" ||
      item.workKind === "replay" ||
      item.kind === "deck"
    ) {
      return false;
    }
    return (
      item.kind === "text" ||
      item.kind === "link" ||
      item.kind === "file" ||
      item.workKind === "transcript" ||
      item.workKind === "text"
    );
  }
  return true;
}

export interface AssetGridProps {
  readonly items: readonly CityMaterialItem[];
  readonly cityDrafts?: readonly CityDraftSummary[];
  readonly cityHost?: string;
  readonly compact: boolean;
  readonly editorInsertMode?: boolean;
  readonly assetTab: ArchiveAssetTab;
  readonly pickedIds: readonly string[];
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onOpenLightbox: (item: CityMaterialItem, siblings: readonly CityMaterialItem[]) => void;
  readonly onTogglePick: (item: CityMaterialItem) => void;
  readonly onDirectInsert?: (item: CityMaterialItem) => void;
  readonly onQuickConvertToArticle?: (item: CityMaterialItem) => void;
}

function inferLocaleFromTranslator(
  t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string,
): Locale {
  return t("lang.toggle") === "EN" ? "zh-Hans" : "en";
}

function localizedKindLabel(
  item: Pick<CityMaterialItem, "kind" | "workKind">,
  t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string,
): string {
  return t(resolveMaterialKindMessageKey(item));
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

function synthWaveBars(seed: string, count = 20): readonly number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i += 1) {
    hash ^= i + 97;
    hash = Math.imul(hash, 16777619);
    const unit = ((hash >>> 0) % 1000) / 1000;
    const arch = 0.56 + 0.44 * Math.sin(((i + 0.5) / count) * Math.PI);
    bars.push(Math.max(5, Math.min(22, Math.round(5 + unit * 17 * arch))));
  }
  return bars;
}

function MaterialBlockTile(props: {
  readonly item: CityMaterialItem;
  readonly matchedDraft: CityDraftSummary | undefined;
  readonly cityHost: string;
  readonly compact: boolean;
  readonly editorInsertMode: boolean;
  readonly pickNumber: number;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onOpen: () => void;
  readonly onTogglePick: () => void;
  readonly onDirectInsert?: () => void;
  readonly onQuickConvert?: () => void;
}): ReactNode {
  const {
    item,
    matchedDraft,
    cityHost,
    compact,
    editorInsertMode,
    pickNumber,
    t,
    onOpen,
    onTogglePick,
    onDirectInsert,
    onQuickConvert,
  } = props;

  const [thumb, setThumb] = useState<string | null>(null);
  const title = cleanMaterialTitle(matchedDraft?.title || item.title, t("studio.untitled"));
  const importWorkKind = resolveImportableWorkKind(item, matchedDraft);
  const effectiveWorkKind = resolveEffectiveMaterialWorkKind(item, matchedDraft);
  const displayKindItem = useMemo(
    () => (effectiveWorkKind ? { kind: item.kind, workKind: effectiveWorkKind } : { kind: item.kind }),
    [effectiveWorkKind, item.kind],
  );
  const hasRichVisuals =
    item.kind === "deck" || importWorkKind === "recap" || importWorkKind === "article";

  const slideImages = useMemo(
    () => (hasRichVisuals ? collectDeckSlideImageMap(item, matchedDraft) : new Map()),
    [hasRichVisuals, item, matchedDraft],
  );
  const docRef = useMemo(
    () => (hasRichVisuals ? resolveDeckSlideFileRef(item, matchedDraft) : undefined),
    [hasRichVisuals, item, matchedDraft],
  );

  useEffect(() => {
    let active = true;
    setThumb(null);
    if (item.kind === "image" || item.kind === "video") {
      void resolveMaterialPreviewUrl(item, 420, cityHost).then((url) => {
        if (active && url) setThumb(url);
      });
    } else if (hasRichVisuals) {
      if (slideImages.size > 0) {
        void resolveSlideVisualUrl(1, slideImages, cityHost, 420).then((url) => {
          if (active && url) setThumb(url);
        });
      } else if (item.thumbCid) {
        void resolveMaterialPreviewUrl(item, 420, cityHost).then((url) => {
          if (active && url) setThumb(url);
        });
      } else {
        const draftImg = (matchedDraft?.assets ?? []).find((a) =>
          a.mime.toLowerCase().startsWith("image/"),
        );
        if (draftImg && draftImg.source.kind === "url") {
          setThumb(draftImg.source.url);
        } else if (docRef?.cid) {
          const cacheCid = `deck-thumb-${docRef.cid}-p1`;
          void readLocalMediaObjectUrl(cacheCid).then((url) => {
            if (active && url) setThumb(url);
          });
        }
      }
    } else if (item.thumbCid) {
      void resolveMaterialPreviewUrl(item, 360, cityHost).then((url) => {
        if (active && url) setThumb(url);
      });
    }
    return () => {
      active = false;
    };
  }, [cityHost, docRef?.cid, docRef?.mime, hasRichVisuals, item, matchedDraft?.assets, slideImages]);

  const pages = item.deckPages ?? (slideImages.size > 1 ? slideImages.size : undefined);
  const isReplay = effectiveWorkKind ? effectiveWorkKind === "replay" : item.kind === "deck";
  const kindBadgeText =
    isReplay && pages
      ? `${localizedKindLabel(displayKindItem, t)} · ${pages}p`
      : localizedKindLabel(displayKindItem, t);

  const rawSnippet =
    item.inlineQuotes?.[0]?.text ||
    matchedDraft?.lead ||
    matchedDraft?.deckSections?.[0]?.paragraphs?.[0] ||
    item.excerpt ||
    matchedDraft?.plainText ||
    "";
  const snippet = rawSnippet.replace(/\s+/g, " ").trim().slice(0, 68);
  const waveBars = useMemo(
    () => (item.kind === "audio" ? synthWaveBars(item.id, 18) : []),
    [item.id, item.kind],
  );

  const insert = editorInsertMode && item.kind !== "deck" && !importWorkKind ? onDirectInsert : undefined;
  const action = insert ? t("modal.insertBody") : t("studio.previewBtn");
  const selection = pickNumber > 0 ? t("modal.removePick") : t("modal.addPick");
  const locale = inferLocaleFromTranslator(t);
  const attribution = formatCreatorAttribution(
    {
      ...(effectiveWorkKind ? { workKind: effectiveWorkKind } : {}),
      ...(item.creator ? { creator: item.creator } : {}),
      ...(item.creditText ? { creditText: item.creditText } : {}),
    },
    locale,
    { includeCreditText: false },
  );
  const metaParts = [attribution, item.eventTitle ?? item.collectionTitle].filter(Boolean);
  const workClass = effectiveWorkKind ? ` work-${effectiveWorkKind}` : "";

  return (
    <div
      className={`zp-mat-tile kind-${item.kind}${workClass} ${pickNumber > 0 ? "picked" : ""} ${compact ? "compact" : ""}`}
    >
      <button
        type="button"
        className="zp-mat-primary"
        aria-label={`${action} · ${kindBadgeText} · ${title}`}
        onClick={insert ?? onOpen}
      />
      <div className="zp-mat-visual">
        {thumb ? (
          <img
            className="zp-tile-img"
            src={thumb}
            alt={title}
            loading="lazy"
            onError={() => setThumb(null)}
          />
        ) : item.kind === "deck" ? (
          <div className="zp-mat-mini-slide">
            <span className="zp-mat-mini-bar" />
            <span className="zp-mat-mini-h">{title.slice(0, 32)}</span>
            {snippet ? <span className="zp-mat-mini-p">{snippet.slice(0, 42)}</span> : null}
          </div>
        ) : item.kind === "audio" ? (
          <div className="zp-mat-mini-audio">
            <svg className="zp-mat-wave" viewBox={`0 0 ${waveBars.length * 8} 26`} aria-hidden="true">
              {waveBars.map((h, step) => (
                <rect
                  key={`${item.id}-b-${step}`}
                  x={step * 8}
                  y={24 - h}
                  width="4.5"
                  height={h}
                  rx="2.2"
                  fill={step < 7 ? "var(--zp-clay)" : "color-mix(in srgb, var(--zp-ink) 22%, transparent)"}
                />
              ))}
            </svg>
            {snippet ? <span className="zp-mat-audio-q">“{snippet.slice(0, 38)}”</span> : null}
          </div>
        ) : (
          <div className="zp-mat-mini-note">
            <span className="zp-mat-note-lines">{snippet || title}</span>
          </div>
        )}

        <span className={`zp-mat-type-pill kind-${item.kind}${workClass}`}>{kindBadgeText}</span>

        {insert ? (
          <button
            type="button"
            className="zp-tile-zoom-btn"
            aria-label={`${t("studio.previewBtn")} · ${title}`}
            title={t("studio.previewBtn")}
            onClick={onOpen}
          >
            <Expand size={16} aria-hidden="true" />
          </button>
        ) : !editorInsertMode ? (
          <button
            type="button"
            className="zp-pick-hit"
            aria-label={`${t("modal.addPick")} · ${title}`}
            aria-pressed={pickNumber > 0}
            title={selection}
            onClick={onTogglePick}
          >
            <span className={`zp-pick-dot ${pickNumber > 0 ? "on" : ""}`}>
              {pickNumber > 0 ? pickNumber : ""}
            </span>
          </button>
        ) : null}
      </div>

      <div className="zp-mat-caption">
        <div className="zp-mat-title" title={title}>{title}</div>
        <div className="zp-mat-foot">
          {metaParts.length ? <span className="zp-mat-meta" title={metaParts.join(" · ")}>{metaParts.join(" · ")}</span> : null}
          {!compact && importWorkKind && onQuickConvert ? (
            <button
              type="button"
              className="zp-mat-quick-btn"
              aria-label={`${t(importWorkKind === "article" ? "modal.importArticle" : "modal.importRecap")} · ${title}`}
              onClick={onQuickConvert}
            >
              {t(importWorkKind === "article" ? "modal.importArticle" : "modal.importRecap")}
            </button>
          ) : null}
        </div>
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
    editorInsertMode = false,
    assetTab,
    pickedIds,
    t,
    onOpenLightbox,
    onTogglePick,
    onDirectInsert,
    onQuickConvertToArticle,
  } = props;
  const [visibleLimit, setVisibleLimit] = useState(compact ? 32 : 60);

  useEffect(() => {
    setVisibleLimit(compact ? 32 : 60);
  }, [assetTab, compact, items.length]);

  const sortedItems = useMemo(
    () => [...items].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)),
    [items],
  );

  const dateGroups = useMemo(() => {
    const map = new Map<string, CityMaterialItem[]>();
    for (const item of sortedItems.slice(0, visibleLimit)) {
      const key = formatCalendarHeading(toDateKey(item.at));
      const bucket = map.get(key) ?? [];
      bucket.push(item);
      map.set(key, bucket);
    }
    return [...map.entries()];
  }, [sortedItems, visibleLimit]);

  if (dateGroups.length === 0) {
    return <div className="zp-assets-empty" role="status">{t("hub.emptyAssets")}</div>;
  }

  return (
    <div>
      {dateGroups.map(([dateLabel, bucket]) => (
        <section key={dateLabel} className="zp-time-section">
          <div className="zp-album-date" role="heading" aria-level={2}>
            <span>{dateLabel}</span>
            <span className="zp-album-date-cnt">{bucket.length}</span>
          </div>
          <div className={compact ? "zp-mat-grid-2" : "zp-mat-grid-4"}>
            {bucket.map((item) => {
              const idx = pickedIds.indexOf(item.id);
              const matchedDraft = findMatchingCityDraftForDeck(item, cityDrafts);
              return (
                <MaterialBlockTile
                  key={item.id}
                  item={item}
                  matchedDraft={matchedDraft}
                  cityHost={cityHost}
                  compact={compact}
                  editorInsertMode={editorInsertMode}
                  pickNumber={idx === -1 ? 0 : idx + 1}
                  t={t}
                  onOpen={() => onOpenLightbox(item, sortedItems)}
                  onTogglePick={() => onTogglePick(item)}
                  {...(onDirectInsert ? { onDirectInsert: () => onDirectInsert(item) } : {})}
                  {...(onQuickConvertToArticle ? { onQuickConvert: () => onQuickConvertToArticle(item) } : {})}
                />
              );
            })}
          </div>
        </section>
      ))}

      {sortedItems.length > visibleLimit ? (
        <div style={{ textAlign: "center", marginTop: 16 }}>
          <button type="button" className="zp-ghost" onClick={() => setVisibleLimit((n) => n + 40)}>
            +{sortedItems.length - visibleLimit}
          </button>
        </div>
      ) : null}
    </div>
  );
}
