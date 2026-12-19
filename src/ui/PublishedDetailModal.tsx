import { type ReactNode, useEffect, useState } from "react";
import type { CityDraftSummary, CityMaterialItem, CityPostedNote } from "../contracts/composer.ts";
import {
  findMatchingCityDraftForDeck,
  resolveEffectiveMaterialWorkKind,
} from "../core/deck-article.ts";
import { platformToFamilyId } from "../core/entity-scope.ts";
import { cleanMaterialTitle, PLATFORM_FAMILIES } from "../core/material-usage.ts";
import { resolveMaterialPreviewUrl } from "../core/pol-bridge.ts";
import { ChannelBrandIcon } from "./ChannelBrandIcon.tsx";
import {
  formatCreatorAttribution,
  type Locale,
  type MessageKey,
  resolveMaterialKindMessageKey,
} from "./i18n.ts";

export function formatCompactCount(n: number): string {
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function resolvePlatformLabel(platform: string): string {
  const famId = platformToFamilyId(platform);
  return (
    PLATFORM_FAMILIES.find((f) => f.id === famId)?.name ??
    (famId === "fb" ? "Facebook" : platform)
  );
}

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
        <span className={`zp-mini-swatch kind-${item.kind}`} aria-hidden="true">
          {item.kind === "deck" ? "P1" : item.kind === "audio" ? "♪" : "•"}
        </span>
      )}
      <span>{label}</span>
    </button>
  );
}

function ModalMaterialRowCard(props: {
  readonly item: CityMaterialItem;
  readonly cityDrafts: readonly CityDraftSummary[];
  readonly cityHost: string;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onClick: () => void;
}): ReactNode {
  const { item, cityDrafts, cityHost, t, onClick } = props;
  const [thumb, setThumb] = useState<string | null>(null);
  const title = cleanMaterialTitle(item.title, t("studio.untitled"));

  useEffect(() => {
    let active = true;
    setThumb(null);
    void resolveMaterialPreviewUrl(item, 320, cityHost).then((url) => {
      if (active && url) setThumb(url);
    });
    return () => {
      active = false;
    };
  }, [cityHost, item]);

  const locale: Locale = t("lang.toggle") === "EN" ? "zh-Hans" : "en";
  const matchedDraft = findMatchingCityDraftForDeck(item, cityDrafts);
  const effectiveWorkKind = resolveEffectiveMaterialWorkKind(item, matchedDraft);
  const displayKindItem = effectiveWorkKind
    ? { kind: item.kind, workKind: effectiveWorkKind }
    : { kind: item.kind };
  const baseKindLabel = t(resolveMaterialKindMessageKey(displayKindItem));
  const isReplay = effectiveWorkKind ? effectiveWorkKind === "replay" : item.kind === "deck";
  const kindLabel = isReplay && item.deckPages ? `${baseKindLabel} · ${item.deckPages}p` : baseKindLabel;
  const itemAttribution = formatCreatorAttribution(
    {
      ...(effectiveWorkKind ? { workKind: effectiveWorkKind } : {}),
      ...(item.creator ? { creator: item.creator } : {}),
      ...(item.creditText ? { creditText: item.creditText } : {}),
    },
    locale,
    { includeCreditText: false },
  );
  const glyphLabel =
    effectiveWorkKind === "recap"
      ? "RECAP"
      : effectiveWorkKind === "article"
        ? "ARTICLE"
        : effectiveWorkKind === "transcript"
          ? "TRANSCRIPT"
          : isReplay
            ? "REPLAY"
            : item.kind === "audio"
              ? "AUDIO"
              : "TEXT";

  const dateText = item.at
    ? `${String(new Date(item.at).getMonth() + 1).padStart(2, "0")}/${String(new Date(item.at).getDate()).padStart(2, "0")}`
    : "";

  return (
    <div
      role="button"
      tabIndex={0}
      className="zp-pub-mat-card"
      onClick={onClick}
      onKeyDown={(ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          onClick();
        }
      }}
    >
      <div className="zp-pub-mat-thumb">
        {thumb ? (
          <img
            className="zp-tile-img"
            src={thumb}
            alt={title}
            loading="lazy"
            onError={() => setThumb(null)}
          />
        ) : (
          <div className={`zp-pub-mat-glyph kind-${item.kind}`}>
            {glyphLabel}
          </div>
        )}
      </div>
      <div className="zp-pub-mat-info">
        <div className="zp-pub-mat-title">{title}</div>
        <div className="zp-pub-mat-meta">
          {[kindLabel, itemAttribution, item.eventTitle, dateText].filter(Boolean).join(" · ")}
        </div>
        {item.inlineQuotes?.[0]?.text ? (
          <div className="zp-pub-mat-quote">“{item.inlineQuotes[0].text.slice(0, 72)}”</div>
        ) : item.excerpt ? (
          <div className="zp-pub-mat-quote">{item.excerpt.slice(0, 72)}</div>
        ) : null}
      </div>
    </div>
  );
}

export interface PublishedDetailModalProps {
  readonly note: CityPostedNote;
  readonly cityDrafts?: readonly CityDraftSummary[];
  readonly cityHost?: string;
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
  const {
    note,
    cityDrafts = [],
    cityHost = "zuchiangmai.com",
    usedMaterials,
    t,
    onClose,
    onInspectMaterial,
    onRepost,
    onCopyLinks,
  } = props;

  useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const echo = note.echo;
  const locale: Locale = t("lang.toggle") === "EN" ? "zh-Hans" : "en";
  const noteAttribution = formatCreatorAttribution(note, locale);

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
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 12, fontWeight: 650, color: "var(--zp-ok)", marginBottom: 4 }}>
              {t("pub.modalKicker")} · {formatFullDate(note.at)}
            </div>
            <h2 style={{ fontFamily: "var(--zp-serif)", fontSize: 23, fontWeight: 700, margin: 0, lineHeight: 1.32 }}>
              {note.title || t("studio.untitled")}
            </h2>
            {noteAttribution ? (
              <div style={{ fontSize: 12.5, color: "var(--zp-ink-3)", marginTop: 4 }}>{noteAttribution}</div>
            ) : null}
          </div>
          <button type="button" className="zp-connect-close" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        {note.excerpt ? (
          <p style={{ fontSize: 15, lineHeight: 1.72, color: "var(--zp-ink-2)", margin: "12px 0 0" }}>
            {note.excerpt}
          </p>
        ) : null}

        <div className="zp-echo-panel">
          <div className="zp-echo-head">
            <span>{t("pub.echoHead")}</span>
            <span>{t("hub.platformsCount", { count: note.receipts.length })}</span>
          </div>

          {echo ? (
            <>
              <div className="zp-echo-kpis">
                <div className="zp-echo-kpi">
                  <span className="zp-echo-kpi-val">{formatCompactCount(echo.totalViews)}</span>
                  <span className="zp-echo-kpi-lbl">{t("pub.echoViews")}</span>
                </div>
                <div className="zp-echo-kpi">
                  <span className="zp-echo-kpi-val">{formatCompactCount(echo.totalEng)}</span>
                  <span className="zp-echo-kpi-lbl">{t("pub.echoEng")}</span>
                </div>
                <div className="zp-echo-kpi">
                  <span className="zp-echo-kpi-val">{formatCompactCount(echo.replyCount)}</span>
                  <span className="zp-echo-kpi-lbl">{t("pub.echoReplies")}</span>
                </div>
              </div>

              {echo.consensus ? (
                <div className="zp-echo-consensus">
                  <span className="zp-echo-consensus-tag">{t("pub.echoConsensus")}</span>
                  <span>{echo.consensus}</span>
                </div>
              ) : null}
            </>
          ) : (
            <div className="zp-echo-pending">{t("pub.echoPending")}</div>
          )}

          <div className="zp-echo-plat-list">
            {note.receipts.map((r) => {
              const pStat = echo?.platforms.find(
                (p) => p.platform === r.platform || platformToFamilyId(p.platform) === platformToFamilyId(r.platform),
              );
              const label = resolvePlatformLabel(r.platform);
              const handleText = r.handle
                ? r.handle.startsWith("@") || r.handle.includes(".")
                  ? r.handle
                  : `@${r.handle}`
                : pStat?.handle ?? "";
              return (
                <a
                  key={`${note.key}-${r.platform}-${r.url}`}
                  className="zp-echo-plat-row"
                  href={r.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                    <ChannelBrandIcon familyOrChannel={r.platform} size="sm" />
                    <div style={{ minWidth: 0 }}>
                      <div className="zp-echo-plat-name">{label}</div>
                      {r.pending ? <div className="zp-echo-plat-sub">{t("pub.pending")}</div> : null}
                      {handleText ? <div className="zp-echo-plat-sub">{handleText}</div> : null}
                    </div>
                  </div>
                  <div className="zp-echo-plat-stats">
                    {pStat ? (
                      <>
                        <span>{formatCompactCount(pStat.views)} {t("pub.echoViews")}</span>
                        <span>·</span>
                        <span>{formatCompactCount(pStat.eng)} {t("pub.echoEng")}</span>
                      </>
                    ) : null}
                    <span className="zp-echo-plat-arrow">↗</span>
                  </div>
                </a>
              );
            })}
          </div>
        </div>

        <div style={{ marginTop: 18 }}>
          <div className="zp-echo-head" style={{ marginBottom: 10 }}>
            <span>{t("pub.materialsHead", { count: usedMaterials.length })}</span>
          </div>
          {usedMaterials.length === 0 ? (
            <div style={{ fontSize: 13, color: "var(--zp-ink-3)" }}>{t("pub.noMaterials")}</div>
          ) : (
            <div className="zp-pub-mat-grid">
              {usedMaterials.map((item) => (
                <ModalMaterialRowCard
                  key={item.id}
                  item={item}
                  cityDrafts={cityDrafts}
                  cityHost={cityHost}
                  t={t}
                  onClick={() => onInspectMaterial(item, usedMaterials)}
                />
              ))}
            </div>
          )}
        </div>

        <div className="zp-modal-actions" style={{ marginTop: 22 }}>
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
