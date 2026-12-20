import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type {
  ChannelId,
  CityCreatorCredit,
  CityDraftSummary,
  CityEntityOption,
  CityEventOption,
  CityIdentitySession,
  CityMaterialItem,
  CityPostedNote,
  CityWorkKind,
} from "../contracts/composer.ts";
import type { ChannelSessionInfo } from "../contracts/messages.ts";
import {
  type ConnectedChannelAccount,
  summarizeConnectedAccount,
} from "../core/channel-accounts.ts";
import { isLocalEntityId } from "../core/local-entities.ts";
import {
  filterLocalDraftsForEntity,
  filterPostedForEntity,
  filterRealCityDraftsForEntity,
  platformToFamilyId,
} from "../core/entity-scope.ts";
import { formatDeckLangLabel } from "../core/deck-article.ts";
import { cleanMaterialTitle, PLATFORM_FAMILIES } from "../core/material-usage.ts";
import { resolveMaterialPreviewUrl } from "../core/pol-bridge.ts";
import {
  type ArchiveAssetTab,
  AssetGrid,
  type CanonicalArchiveAssetTab,
  matchesArchiveAssetTab,
  parseArchiveAssetTab,
} from "./AssetGrid.tsx";
import { CalendarEventFilter, type DatePreset, matchMaterialDateFilter } from "./CalendarEventFilter.tsx";
import { ChannelBrandIcon } from "./ChannelBrandIcon.tsx";
import { ChannelsModal } from "./ChannelsSettingsView.tsx";
import {
  formatCreatorAttribution,
  type Locale,
  type MessageKey,
  resolveDraftKindLabel,
} from "./i18n.ts";
import {
  formatCompactCount,
  PublishedDetailModal,
} from "./PublishedDetailModal.tsx";

export type HubTab = "drafts" | "published" | "assets" | "channels";

export interface LocalDraftListItem {
  readonly sourceDraftId?: string;
  readonly sourceRevision?: number;
  readonly edition?: "story" | "manuscript";
  readonly lang?: string;
  readonly workKind?: CityWorkKind;
  readonly creator?: readonly CityCreatorCredit[];
  readonly creditText?: string;
  readonly id: string;
  readonly entityId?: string;
  readonly eventId?: string;
  readonly format: "article" | "short" | "carousel" | "video";
  readonly title: string;
  readonly lead: string;
  readonly plainText: string;
  readonly segmentCount?: number;
  readonly fromRefs: readonly string[];
  readonly updatedAt: number;
}

export interface WorkspaceHubProps {
  readonly locale: Locale;
  readonly activeTab: HubTab;
  readonly initialEventId?: string;
  readonly initialAssetCategory?: ArchiveAssetTab;
  readonly cityConnected: boolean;
  readonly session: CityIdentitySession;
  readonly entities: readonly CityEntityOption[];
  readonly activeEntityId: string;
  readonly events: readonly CityEventOption[];
  readonly localDrafts: readonly LocalDraftListItem[];
  readonly cityDrafts: readonly CityDraftSummary[];
  readonly posted: readonly CityPostedNote[];
  readonly materials: readonly CityMaterialItem[];
  readonly pickedIds: readonly string[];
  readonly langToggleLabel: string;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onChangeTab: (tab: HubTab) => void;
  readonly onToggleLocale: () => void;
  readonly onSelectEntity: (entityId: string) => void;
  readonly onCreateLocalEntity: (name: string) => void;
  readonly onDeleteLocalEntity: (entityId: string) => void;
  readonly onConnectCity: () => void;
  readonly onRefreshCity: () => void;
  readonly onNewDraft: () => void;
  readonly onOpenLocalDraft: (id: string) => void;
  readonly onDeleteLocalDraft: (id: string) => void;
  readonly onOpenCityDraft: (draft: CityDraftSummary) => void;
  readonly onRepostPublished: (note: CityPostedNote) => void;
  readonly onCopyLinks: (urls: readonly string[]) => void;
  readonly onOpenLightbox: (item: CityMaterialItem, siblings: readonly CityMaterialItem[]) => void;
  readonly onTogglePick: (item: CityMaterialItem) => void;
  readonly onClearPick: () => void;
  readonly onWriteWithPicked: () => void;
  readonly onQuickConvertToArticle?: (item: CityMaterialItem) => void;
  readonly connectedAccounts: readonly ConnectedChannelAccount[];
  readonly sessions: Readonly<Record<ChannelId, ChannelSessionInfo>>;
  readonly onAddConnectedAccount: (account: ConnectedChannelAccount) => void;
  readonly onUpdateConnectedAccount: (
    accountId: string,
    patch: Partial<Pick<ConnectedChannelAccount, "defaultChannel" | "displayName" | "handle" | "subtarget" | "kind">>,
  ) => void;
  readonly onRemoveConnectedAccount: (accountId: string) => void;
  readonly onRefreshSessions: () => void;
  readonly onOpenExternalUrl: (url: string) => void;
}

interface UnifiedDraftCardModel {
  readonly id: string;
  readonly edition?: "story" | "manuscript";
  readonly origin?: "draft" | "archive-deck";
  readonly lang?: string;
  readonly workKind?: CityWorkKind;
  readonly creator?: readonly CityCreatorCredit[];
  readonly creditText?: string;
  readonly deckSections?: readonly unknown[];
  readonly deckManuscripts?: Readonly<Record<string, unknown>>;
  readonly articleBlocks?: readonly unknown[];
  readonly key: string;
  readonly source: "local" | "city";
  readonly format: "article" | "short";
  readonly title: string;
  readonly excerpt: string;
  readonly segmentCount: number;
  readonly updatedAt: number;
  readonly eventTitle?: string;
  readonly coverItem?: CityMaterialItem;
  readonly onOpen: () => void;
  readonly onDelete?: () => void;
}

function truncateLine(raw: string, maxChars: number): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars).trim()}…`;
}

function formatDate(ts: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}/${dd}`;
}

function DraftBlockCard(props: {
  readonly card: UnifiedDraftCardModel;
  readonly cityHost: string;
  readonly locale: Locale;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
}): ReactNode {
  const { card, cityHost, locale, t } = props;
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const visualItem = card.coverItem;

  useEffect(() => {
    if (!visualItem) {
      setCoverUrl(null);
      return;
    }
    let active = true;
    setCoverUrl(null);
    void resolveMaterialPreviewUrl(visualItem, 360, cityHost).then((url) => {
      if (active && url) setCoverUrl(url);
    });
    return () => {
      active = false;
    };
  }, [cityHost, visualItem]);

  const isShort = card.format === "short";
  const baseKindLabel = resolveDraftKindLabel(card, locale);
  const badgeText = isShort
    ? card.segmentCount > 1
      ? `${baseKindLabel} · ${card.segmentCount}`
      : baseKindLabel
    : card.lang
      ? `${baseKindLabel} · ${formatDeckLangLabel(card.lang, locale)}`
      : baseKindLabel;
  const attribution = formatCreatorAttribution(card, locale, { includeCreditText: false });

  return (
    <div
      className={`zp-draft-card ${isShort ? "is-short" : "is-article"}`}
      role="button"
      tabIndex={0}
      onClick={card.onOpen}
      onKeyDown={(ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          card.onOpen();
        }
      }}
    >
      <div className="zp-draft-card-top">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className={`zp-draft-kind-pill ${isShort ? "short" : "article"}`}>
            {badgeText}
          </span>
          <span className="zp-draft-date">{formatDate(card.updatedAt)}</span>
        </div>
        {card.onDelete ? (
          <button
            type="button"
            className="zp-draft-del"
            aria-label={t("hub.deleteDraft")}
            onClick={(ev) => {
              ev.stopPropagation();
              card.onDelete?.();
            }}
          >
            ×
          </button>
        ) : null}
      </div>

      <div className="zp-draft-card-body">
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="zp-draft-card-title">{card.title || t("studio.untitled")}</div>
          {card.excerpt ? (
            <div className={`zp-draft-card-excerpt ${isShort ? "thread-quote" : ""}`}>{card.excerpt}</div>
          ) : null}
        </div>
        {coverUrl ? (
          <div className="zp-draft-card-cover">
            <img
              className="zp-tile-img"
              src={coverUrl}
              alt={card.title || t("studio.untitled")}
              loading="lazy"
              onError={() => setCoverUrl(null)}
            />
          </div>
        ) : null}
      </div>

      {card.eventTitle || attribution ? (
        <div className="zp-draft-card-foot" style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {attribution ? (
            <span style={{ fontSize: 12, color: "var(--zp-ink-2)" }}>{attribution}</span>
          ) : null}
          {card.eventTitle ? (
            <span className="zp-draft-event-tag">
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <rect x="2" y="3" width="12" height="11" rx="2" />
                <path d="M5 1.5v3M11 1.5v3M2 6.5h12" />
              </svg>
              <span>{card.eventTitle}</span>
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function WorkspaceHub(props: WorkspaceHubProps): ReactNode {
  const {
    locale,
    activeTab,
    initialEventId,
    initialAssetCategory,
    cityConnected,
    session,
    entities,
    activeEntityId,
    events,
    localDrafts,
    cityDrafts,
    posted,
    materials,
    pickedIds,
    langToggleLabel,
    t,
    onChangeTab,
    onToggleLocale,
    onSelectEntity,
    onCreateLocalEntity,
    onDeleteLocalEntity,
    onConnectCity,
    onRefreshCity,
    onNewDraft,
    onOpenLocalDraft,
    onDeleteLocalDraft,
    onOpenCityDraft,
    onRepostPublished,
    onCopyLinks,
    onOpenLightbox,
    onTogglePick,
    onClearPick,
    onWriteWithPicked,
    onQuickConvertToArticle,
    connectedAccounts,
    sessions,
    onAddConnectedAccount,
    onUpdateConnectedAccount,
    onRemoveConnectedAccount,
    onRefreshSessions,
    onOpenExternalUrl,
  } = props;

  const [query, setQuery] = useState("");
  const [assetTab, setAssetTab] = useState<CanonicalArchiveAssetTab>(
    () => parseArchiveAssetTab(initialAssetCategory) ?? "all",
  );
  const selectAssetTab = (next: CanonicalArchiveAssetTab): void => {
    setAssetTab(next);
    if (typeof window !== "undefined" && typeof window.history?.replaceState === "function") {
      try {
        const url = new URL(window.location.href);
        if (url.protocol.startsWith("http") || url.protocol === "chrome-extension:") {
          if (next === "all") {
            url.searchParams.delete("cat");
          } else {
            url.searchParams.set("cat", next);
          }
          window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
        }
      } catch {
        return;
      }
    }
  };
  const [eventFilter, setEventFilter] = useState(initialEventId || "all");
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [selectedDateKey, setSelectedDateKey] = useState<string>("all");
  const [detailNote, setDetailNote] = useState<CityPostedNote | null>(null);
  const [identityOpen, setIdentityOpen] = useState(false);
  const [creatingEntity, setCreatingEntity] = useState(false);
  const [newEntityName, setNewEntityName] = useState("");
  const [channelsModal, setChannelsModal] = useState<{
    readonly mode: "manage" | "add";
    readonly focusAccountId?: string | null;
  } | null>(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("connect") === "1") return { mode: "add" };
      if (activeTab === "channels") return { mode: "manage" };
    }
    return null;
  });

  const identityWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (activeTab === "channels") {
      setChannelsModal({ mode: "manage" });
      onChangeTab("drafts");
    }
  }, [activeTab, onChangeTab]);

  useEffect(() => {
    const onDocClick = (ev: MouseEvent): void => {
      if (identityWrapRef.current && ev.target instanceof Node && !identityWrapRef.current.contains(ev.target)) {
        setIdentityOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === "Escape") setIdentityOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const q = query.trim().toLowerCase();
  const activeEntity = entities.find((e) => e.id === activeEntityId);

  const scopedLocalDrafts = useMemo(
    () =>
      filterLocalDraftsForEntity({
        drafts: localDrafts,
        activeEntity,
        allEntities: entities,
      }),
    [activeEntity, entities, localDrafts],
  );

  const scopedCityDrafts = useMemo(
    () =>
      filterRealCityDraftsForEntity({
        drafts: cityDrafts,
        materials,
        activeEntity,
        allEntities: entities,
      }),
    [activeEntity, cityDrafts, entities, materials],
  );

  const scopedPosted = useMemo(
    () =>
      filterPostedForEntity({
        posted,
        activeEntity,
        allEntities: entities,
        activeExpectedHandles: activeEntity?.expectedHandles ?? session.expectedHandles,
      }),
    [activeEntity, entities, posted, session.expectedHandles],
  );

  const materialByRef = useMemo(() => {
    const map = new Map<string, CityMaterialItem>();
    for (const m of materials) {
      map.set(m.ref, m);
      map.set(m.id, m);
      if (m.asset?.cid) map.set(m.asset.cid, m);
    }
    return map;
  }, [materials]);

  const eventTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const ev of events) {
      if (ev.title) map.set(ev.id, ev.title);
    }
    return map;
  }, [events]);

  const draftCards = useMemo((): readonly UnifiedDraftCardModel[] => {
    const seenIds = new Set<string>();
    const out: UnifiedDraftCardModel[] = [];

    for (const d of scopedLocalDrafts) {
      if (!d.title.trim() && !d.lead.trim() && !d.plainText.trim() && d.fromRefs.length === 0) {
        continue;
      }
      if (q && !`${d.title} ${d.lead} ${d.plainText}`.toLowerCase().includes(q)) continue;
      if (d.sourceDraftId && scopedCityDrafts.some((item) =>
        item.id === d.sourceDraftId && item.updatedAt === d.sourceRevision)) {
        seenIds.add(d.sourceDraftId);
      } else {
        seenIds.add(d.id);
      }
      const used = d.fromRefs
        .map((r) => materialByRef.get(r))
        .filter((m): m is CityMaterialItem => Boolean(m));
      const coverItem = used.find((m) => m.kind === "image" || m.kind === "deck" || Boolean(m.thumbCid));
      const eventTitle =
        (d.eventId ? eventTitleById.get(d.eventId) : undefined) ??
        used.find((m) => Boolean(m.eventTitle))?.eventTitle;
      const isShort = d.format === "short";
      const rawLines = d.plainText.split(/\n+/).map((l) => l.trim()).filter(Boolean);
      const displayTitle = isShort
        ? truncateLine(rawLines[0] ?? cleanMaterialTitle(d.title, ""), 38)
        : cleanMaterialTitle(d.title, "");
      const displayExcerpt = isShort
        ? truncateLine(rawLines.slice(1).join(" "), 86)
        : truncateLine(d.lead || d.plainText, 86);
      out.push({
        id: d.sourceDraftId ?? d.id,
        key: `local:${d.id}`,
        source: "local",
        ...(d.edition ? { edition: d.edition } : {}),
        ...(d.lang ? { lang: d.lang } : {}),
        ...(d.workKind ? { workKind: d.workKind } : {}),
        ...(d.creator?.length ? { creator: d.creator } : {}),
        ...(d.creditText ? { creditText: d.creditText } : {}),
        format: isShort ? "short" : "article",
        title: displayTitle,
        excerpt: displayExcerpt,
        segmentCount: d.segmentCount ?? 1,
        updatedAt: d.updatedAt,
        ...(eventTitle ? { eventTitle } : {}),
        ...(coverItem ? { coverItem } : {}),
        onOpen: () => onOpenLocalDraft(d.id),
        onDelete: () => onDeleteLocalDraft(d.id),
      });
    }

    for (const d of scopedCityDrafts) {
      if (seenIds.has(d.id)) continue;
      if (q && !`${d.title} ${d.lead} ${d.plainText}`.toLowerCase().includes(q)) continue;
      const refs = [...(d.fromRefs ?? []), ...(d.assetCids ?? [])];
      const used = refs
        .map((r) => materialByRef.get(r))
        .filter((m): m is CityMaterialItem => Boolean(m));
      const coverItem = used.find((m) => m.kind === "image" || m.kind === "deck" || Boolean(m.thumbCid));
      const eventTitle =
        (d.eventId ? eventTitleById.get(d.eventId) : undefined) ??
        used.find((m) => Boolean(m.eventTitle))?.eventTitle;
      const isShort = d.format === "short";
      const rawLines = d.plainText.split(/\n+/).map((l) => l.trim()).filter(Boolean);
      const displayTitle = isShort
        ? truncateLine(rawLines[0] ?? cleanMaterialTitle(d.title, ""), 38)
        : cleanMaterialTitle(d.title, "");
      const displayExcerpt = isShort
        ? truncateLine(rawLines.slice(1).join(" "), 86)
        : truncateLine(d.lead || d.plainText, 86);
      out.push({
        id: d.id,
        key: `city:${d.id}`,
        source: "city",
        ...(d.edition ? { edition: d.edition } : {}),
        ...(d.origin ? { origin: d.origin } : {}),
        ...(d.lang ? { lang: d.lang } : {}),
        ...(d.workKind ? { workKind: d.workKind } : {}),
        ...(d.creator?.length ? { creator: d.creator } : {}),
        ...(d.creditText ? { creditText: d.creditText } : {}),
        ...(d.deckSections ? { deckSections: d.deckSections } : {}),
        ...(d.deckManuscripts ? { deckManuscripts: d.deckManuscripts } : {}),
        ...(d.articleBlocks ? { articleBlocks: d.articleBlocks } : {}),
        format: isShort ? "short" : "article",
        title: displayTitle,
        excerpt: displayExcerpt,
        segmentCount: isShort ? Math.max(1, d.plainText.split(/\n{2,}/).filter(Boolean).length) : 1,
        updatedAt: d.updatedAt,
        ...(eventTitle ? { eventTitle } : {}),
        ...(coverItem ? { coverItem } : {}),
        onOpen: () => onOpenCityDraft(d),
      });
    }

    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }, [eventTitleById, materialByRef, onDeleteLocalDraft, onOpenCityDraft, onOpenLocalDraft, q, scopedCityDrafts, scopedLocalDrafts]);

  const totalDraftCount = useMemo(() => {
    const nonBlankLocal = scopedLocalDrafts.filter(
      (d) => Boolean(d.title.trim() || d.lead.trim() || d.plainText.trim() || d.fromRefs.length > 0),
    );
    const localIds = new Set(nonBlankLocal.map((d) => d.id));
    const extraCity = scopedCityDrafts.filter((d) => !localIds.has(d.id));
    return nonBlankLocal.length + extraCity.length;
  }, [scopedCityDrafts, scopedLocalDrafts]);

  const materialsForCategory = useMemo(() => {
    return materials.filter((item) => {
      if (!matchesArchiveAssetTab(item, assetTab, cityDrafts)) return false;
      if (q) {
        const hay = `${item.title} ${item.excerpt ?? ""} ${item.eventTitle ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [assetTab, cityDrafts, materials, q]);

  const filteredMaterials = useMemo(() => {
    return [...materialsForCategory]
      .filter((item) => {
        if (eventFilter !== "all" && item.eventId !== eventFilter) return false;
        if (!matchMaterialDateFilter(item.at, selectedDateKey, datePreset)) return false;
        return true;
      })
      .sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  }, [datePreset, eventFilter, materialsForCategory, selectedDateKey]);

  const displayName = activeEntity?.name ?? session.activeEntityName;
  const entityKindSuffix = isLocalEntityId(activeEntityId)
    ? t("city.localEntitySuffix")
    : (activeEntity?.kind ?? session.activeEntityKind) === "me"
      ? t("city.personalSuffix")
      : t("city.citySuffix");
  const initials = displayName.slice(0, 2).toUpperCase() || "ZC";

  const connectedAccountSummaries = useMemo(
    () => connectedAccounts.map((acc) => summarizeConnectedAccount(acc, sessions)),
    [connectedAccounts, sessions],
  );

  const effectiveTab: "drafts" | "published" | "assets" =
    activeTab === "published" || activeTab === "assets" ? activeTab : "drafts";

  return (
    <div className="zp-hub">
      <aside className="zp-rail">
        <div>
          <div ref={identityWrapRef} className="zp-id-switcher-wrap">
            <button
              type="button"
              className={`zp-id-switcher ${identityOpen ? "open" : ""}`}
              aria-label={t("city.identityAria")}
              aria-expanded={identityOpen}
              onClick={() => {
                setIdentityOpen((v) => !v);
                setCreatingEntity(false);
              }}
            >
              <span className="zp-av-wrap">
                <span className="zp-av">{initials}</span>
                <span className={`zp-av-dot ${cityConnected || isLocalEntityId(activeEntityId) ? "" : "off"}`} aria-hidden="true" />
              </span>
              <span className="zp-id-main">
                <span className="zp-rail-id-name">{displayName}</span>
                <span className="zp-rail-id-sub">{entityKindSuffix}</span>
              </span>
              <span className="zp-id-chev" aria-hidden="true">⌄</span>
            </button>

            {identityOpen ? (
              <div className="zp-id-menu" role="menu">
                {entities.map((ent) => {
                  const active = ent.id === activeEntityId;
                  const isLocal = isLocalEntityId(ent.id);
                  const kindLabel = isLocal
                    ? t("city.localEntitySuffix")
                    : ent.kind === "me"
                      ? t("city.personalSuffix")
                      : t("city.citySuffix");
                  return (
                    <div key={ent.id} className="zp-id-option-row">
                      <button
                        type="button"
                        role="menuitem"
                        className={`zp-id-option ${active ? "on" : ""}`}
                        onClick={() => {
                          onSelectEntity(ent.id);
                          setIdentityOpen(false);
                          setCreatingEntity(false);
                        }}
                      >
                        <span className="zp-av sm">{ent.name.slice(0, 2).toUpperCase()}</span>
                        <span className="zp-id-opt-body">
                          <span className="zp-id-opt-name">{ent.name}</span>
                          <span className="zp-id-opt-kind">{kindLabel}</span>
                        </span>
                        {active ? <span className="zp-id-check">✓</span> : null}
                      </button>
                      {isLocal ? (
                        <button
                          type="button"
                          className="zp-id-del-btn"
                          aria-label={t("city.deleteEntityAria")}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            onDeleteLocalEntity(ent.id);
                          }}
                        >
                          ×
                        </button>
                      ) : null}
                    </div>
                  );
                })}
                <div className="zp-id-menu-foot">
                  {creatingEntity ? (
                    <form
                      className="zp-id-create-form"
                      onSubmit={(ev) => {
                        ev.preventDefault();
                        const clean = newEntityName.trim();
                        if (!clean) return;
                        onCreateLocalEntity(clean);
                        setNewEntityName("");
                        setCreatingEntity(false);
                        setIdentityOpen(false);
                        setChannelsModal({ mode: "add" });
                      }}
                    >
                      <input
                        type="text"
                        className="zp-id-create-input"
                        autoFocus
                        value={newEntityName}
                        placeholder={t("city.newEntityPlaceholder")}
                        onChange={(ev) => setNewEntityName(ev.target.value)}
                      />
                      <button type="submit" className="zp-chset-action-btn primary">
                        {t("city.createEntityBtn")}
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="zp-id-foot-btn accent"
                      onClick={() => setCreatingEntity(true)}
                    >
                      {t("city.addEntityBtn")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="zp-id-foot-btn"
                    onClick={() => {
                      setIdentityOpen(false);
                      setCreatingEntity(false);
                      if (cityConnected) onRefreshCity();
                      else onConnectCity();
                    }}
                  >
                    {cityConnected ? t("city.sync") : t("city.connect")}
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          <button type="button" className="zp-cta" onClick={onNewDraft}>
            {t("hub.newPost")}
          </button>

          <nav className="zp-sections">
            <button
              type="button"
              className={`zp-nav-item ${effectiveTab === "drafts" ? "on" : ""}`}
              aria-current={effectiveTab === "drafts" ? "page" : undefined}
              onClick={() => onChangeTab("drafts")}
            >
              <span>{t("hub.navDrafts")}</span>
              <span className="zp-nav-count">{totalDraftCount}</span>
            </button>
            <button
              type="button"
              className={`zp-nav-item ${effectiveTab === "published" ? "on" : ""}`}
              aria-current={effectiveTab === "published" ? "page" : undefined}
              onClick={() => onChangeTab("published")}
            >
              <span>{t("hub.navPublished")}</span>
              <span className="zp-nav-count">{scopedPosted.length}</span>
            </button>
            <button
              type="button"
              className={`zp-nav-item ${effectiveTab === "assets" ? "on" : ""}`}
              aria-current={effectiveTab === "assets" ? "page" : undefined}
              onClick={() => onChangeTab("assets")}
            >
              <span>{t("hub.navAssets")}</span>
              <span className="zp-nav-count">{materials.length}</span>
            </button>
          </nav>
        </div>

        <div className="zp-rail-foot">
          <div className="zp-rail-channels-box">
            <div className="zp-rail-channels-head">
              <span>{t("hub.railChannelsLabel")}</span>
              {connectedAccountSummaries.length > 0 ? (
                <button
                  type="button"
                  className="zp-rail-manage-link"
                  onClick={() => setChannelsModal({ mode: "manage" })}
                >
                  {t("ch.configureBtn")}
                </button>
              ) : null}
            </div>
            {connectedAccountSummaries.length > 0 ? (
              <div className="zp-rail-dots">
                {connectedAccountSummaries.map((item) => (
                  <button
                    key={item.account.id}
                    type="button"
                    className="zp-rail-dot-pill"
                    title={
                      item.account.handle
                        ? `${item.account.displayName} (@${item.account.handle})`
                        : item.account.displayName
                    }
                    aria-label={`${item.account.displayName}: ${item.status}`}
                    onClick={() => setChannelsModal({ mode: "manage", focusAccountId: item.account.id })}
                  >
                    <ChannelBrandIcon familyOrChannel={item.account.familyId} size="sm" />
                    <span
                      className={`zp-rail-status-dot ${item.status === "auto-switch" ? "ready" : item.status}`}
                      aria-hidden="true"
                    />
                  </button>
                ))}
                <button
                  type="button"
                  className="zp-rail-add-ch"
                  aria-label={t("ch.connectNewBtn")}
                  onClick={() => setChannelsModal({ mode: "add" })}
                >
                  +
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="zp-ghost"
                style={{ width: "100%", fontSize: 12.5, padding: "7px 10px" }}
                onClick={() => setChannelsModal({ mode: "add" })}
              >
                {t("ch.connectNewBtn")}
              </button>
            )}
          </div>

          {!cityConnected ? (
            <button type="button" className="zp-ghost on" onClick={onConnectCity}>
              {t("city.connect")}
            </button>
          ) : null}

          <div className="zp-rail-foot-row">
            <button
              type="button"
              className="zp-link-btn"
              onClick={onRefreshCity}
            >
              {t("city.sync")}
            </button>
            <button
              type="button"
              className="zp-link-btn"
              onClick={onToggleLocale}
            >
              {langToggleLabel}
            </button>
          </div>
        </div>
      </aside>

      <main className="zp-hub-main">
        {effectiveTab === "drafts" ? (
          <div className="zp-hub-inner wide">
            <div className="zp-hub-head">
              <h1 className="zp-hub-title">{t("hub.navDrafts")}</h1>
              <input
                className="zp-search"
                type="search"
                value={query}
                onChange={(ev) => setQuery(ev.target.value)}
                aria-label={t("hub.searchDrafts")}
                placeholder={t("hub.searchDrafts")}
              />
            </div>

            {draftCards.length === 0 ? (
              <div className="zp-empty-box">
                <div>{t("hub.emptyDrafts")}</div>
                <button type="button" className="zp-cta" onClick={onNewDraft}>
                  {t("hub.newPost")}
                </button>
              </div>
            ) : (
              <div className="zp-draft-grid">
                {draftCards.map((card) => (
                  <DraftBlockCard
                    key={card.key}
                    card={card}
                    cityHost={session.cityHost}
                    locale={locale}
                    t={t}
                  />
                ))}
              </div>
            )}
          </div>
        ) : effectiveTab === "published" ? (
          <div className="zp-hub-inner">
            <div className="zp-hub-head">
              <h1 className="zp-hub-title">{t("hub.navPublished")}</h1>
              <input
                className="zp-search"
                type="search"
                value={query}
                onChange={(ev) => setQuery(ev.target.value)}
                aria-label={t("hub.searchPublished")}
                placeholder={t("hub.searchPublished")}
              />
            </div>

            {scopedPosted.length === 0 ? (
              <div style={{ padding: "40px 0", color: "var(--zp-ink-3)" }}>{t("hub.emptyPublished")}</div>
            ) : (
              <div className="zp-pub-clean-list">
                {scopedPosted
                  .filter((p) => !q || `${p.title} ${p.excerpt}`.toLowerCase().includes(q))
                  .map((note) => {
                    const uniqueFamilies: string[] = [];
                    for (const r of note.receipts) {
                      const fid = platformToFamilyId(r.platform);
                      if (!uniqueFamilies.includes(fid)) uniqueFamilies.push(fid);
                    }
                    return (
                      <div
                        key={note.key}
                        role="button"
                        tabIndex={0}
                        className="zp-pub-clean-row"
                        onClick={() => setDetailNote(note)}
                        onKeyDown={(ev) => {
                          if (ev.key === "Enter" || ev.key === " ") {
                            ev.preventDefault();
                            setDetailNote(note);
                          }
                        }}
                      >
                        <div className="zp-pub-clean-main">
                          <div className="zp-pub-clean-title">{note.title || t("studio.untitled")}</div>
                          {note.excerpt ? <div className="zp-pub-clean-excerpt">{note.excerpt}</div> : null}
                          <div className="zp-pub-clean-meta">
                            <span>{formatDate(note.at)}</span>
                            {note.echo && note.echo.totalViews > 0 ? (
                              <span>
                                · {t("hub.echoViewsShort", { views: formatCompactCount(note.echo.totalViews) })}
                              </span>
                            ) : null}
                            {(note.fromRefs?.length ?? 0) > 0 ? (
                              <span>· {t("hub.refsCount", { count: note.fromRefs?.length ?? 0 })}</span>
                            ) : null}
                          </div>
                        </div>

                        <div className="zp-pub-clean-right">
                          <div className="zp-pub-icon-cluster">
                            {uniqueFamilies.map((fid) => {
                              const label =
                                PLATFORM_FAMILIES.find((f) => f.id === fid)?.name ??
                                (fid === "fb" ? "Facebook" : fid);
                              return (
                                <span key={fid} className="zp-pub-plat-chip" title={label}>
                                  <ChannelBrandIcon familyOrChannel={fid} size="sm" />
                                </span>
                              );
                            })}
                          </div>
                          <span className="zp-pub-plat-count">
                            {t("hub.platformsCount", { count: note.receipts.length })}
                          </span>
                          <span className="zp-pub-chevron" aria-hidden="true">›</span>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        ) : (
          <div className="zp-hub-inner wide">
            <div className="zp-hub-head">
              <h1 className="zp-hub-title">{t("hub.navAssets")}</h1>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <input
                  className="zp-search"
                  type="search"
                  value={query}
                  onChange={(ev) => setQuery(ev.target.value)}
                  aria-label={t("hub.searchAssets", { count: materials.length })}
                  placeholder={t("hub.searchHint")}
                />
                <CalendarEventFilter
                  locale={locale}
                  materials={materialsForCategory}
                  events={events}
                  datePreset={datePreset}
                  selectedDate={selectedDateKey}
                  selectedEventId={eventFilter}
                  t={t}
                  onChangeDatePreset={setDatePreset}
                  onSelectDate={setSelectedDateKey}
                  onSelectEvent={setEventFilter}
                />
              </div>
            </div>

            {!cityConnected && materials.length === 0 ? (
              <div className="zp-empty-box">
                <div>{t("hub.emptyAssetsDisconnected")}</div>
                <button type="button" className="zp-cta" onClick={onConnectCity}>
                  {t("city.connect")}
                </button>
              </div>
            ) : (
              <>
                <div className="zp-filter-bar">
                  <div className="zp-uline-tabs">
                    <button
                      type="button"
                      data-cat="all"
                      aria-pressed={assetTab === "all"}
                      className={`zp-uline-tab ${assetTab === "all" ? "on" : ""}`}
                      onClick={() => selectAssetTab("all")}
                    >
                      {t("hub.catAll")}
                    </button>
                    <button
                      type="button"
                      data-cat="recaps"
                      aria-pressed={assetTab === "recaps"}
                      className={`zp-uline-tab ${assetTab === "recaps" ? "on" : ""}`}
                      onClick={() => selectAssetTab("recaps")}
                    >
                      {t("hub.catRecaps")}
                    </button>
                    <button
                      type="button"
                      data-cat="articles"
                      aria-pressed={assetTab === "articles"}
                      className={`zp-uline-tab ${assetTab === "articles" ? "on" : ""}`}
                      onClick={() => selectAssetTab("articles")}
                    >
                      {t("hub.catArticles")}
                    </button>
                    <button
                      type="button"
                      data-cat="photos"
                      aria-pressed={assetTab === "photos"}
                      className={`zp-uline-tab ${assetTab === "photos" ? "on" : ""}`}
                      onClick={() => selectAssetTab("photos")}
                    >
                      {t("hub.catPhotos")}
                    </button>
                    <button
                      type="button"
                      data-cat="replays"
                      aria-pressed={assetTab === "replays"}
                      className={`zp-uline-tab ${assetTab === "replays" ? "on" : ""}`}
                      onClick={() => selectAssetTab("replays")}
                    >
                      {t("hub.catDecks")}
                    </button>
                    <button
                      type="button"
                      data-cat="audio"
                      aria-pressed={assetTab === "audio"}
                      className={`zp-uline-tab ${assetTab === "audio" ? "on" : ""}`}
                      onClick={() => selectAssetTab("audio")}
                    >
                      {t("hub.catAudio")}
                    </button>
                    <button
                      type="button"
                      data-cat="text"
                      aria-pressed={assetTab === "text"}
                      className={`zp-uline-tab ${assetTab === "text" ? "on" : ""}`}
                      onClick={() => selectAssetTab("text")}
                    >
                      {t("hub.catNotes")}
                    </button>
                  </div>
                </div>

                <AssetGrid
                  items={filteredMaterials}
                  cityDrafts={cityDrafts}
                  cityHost={session.cityHost}
                  compact={false}
                  assetTab={assetTab}
                  pickedIds={pickedIds}
                  t={t}
                  onOpenLightbox={onOpenLightbox}
                  onTogglePick={onTogglePick}
                  {...(onQuickConvertToArticle ? { onQuickConvertToArticle } : {})}
                />

                {pickedIds.length > 0 ? (
                  <div className="zp-float-dock">
                    <span className="zp-dock-label" role="status">{t("hub.pickedCount", { count: pickedIds.length })}</span>
                    <button type="button" className="zp-link-btn" onClick={onClearPick}>
                      {t("hub.clearPick")}
                    </button>
                    <button type="button" className="zp-cta" onClick={onWriteWithPicked}>
                      {t("hub.writeWithPicked")}
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        )}
      </main>

      {channelsModal ? (
        <ChannelsModal
          locale={locale}
          initialMode={channelsModal.mode}
          initialFocusAccountId={channelsModal.focusAccountId ?? null}
          activeEntityId={activeEntityId}
          activeEntityName={displayName}
          accounts={connectedAccounts}
          sessions={sessions}
          t={t}
          onClose={() => setChannelsModal(null)}
          onAddAccount={onAddConnectedAccount}
          onUpdateAccount={onUpdateConnectedAccount}
          onRemoveAccount={onRemoveConnectedAccount}
          onRefreshSessions={onRefreshSessions}
          onOpenExternalUrl={onOpenExternalUrl}
        />
      ) : null}

      {detailNote ? (
        <PublishedDetailModal
          note={detailNote}
          cityDrafts={cityDrafts}
          cityHost={session.cityHost}
          usedMaterials={(detailNote.fromRefs ?? [])
            .map((ref) => materialByRef.get(ref))
            .filter((m): m is CityMaterialItem => Boolean(m))}
          t={t}
          onClose={() => setDetailNote(null)}
          onInspectMaterial={(item, siblings) => onOpenLightbox(item, siblings)}
          onRepost={onRepostPublished}
          onCopyLinks={onCopyLinks}
        />
      ) : null}
    </div>
  );
}
