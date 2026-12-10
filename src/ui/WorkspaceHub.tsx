import { type ReactNode, useMemo, useState } from "react";
import type {
  ChannelId,
  CityDraftSummary,
  CityEntityOption,
  CityEventOption,
  CityIdentitySession,
  CityMaterialItem,
  CityPostedNote,
} from "../contracts/composer.ts";
import type { ChannelSessionInfo } from "../contracts/messages.ts";
import {
  type EntityChannelPreset,
  summarizeEntityChannels,
} from "../core/channel-settings.ts";
import { cleanMaterialTitle } from "../core/material-usage.ts";
import { AssetGrid } from "./AssetGrid.tsx";
import { CalendarEventFilter, type DatePreset, matchMaterialDateFilter } from "./CalendarEventFilter.tsx";
import { ChannelsSettingsView, familyMiniGlyph } from "./ChannelsSettingsView.tsx";
import type { Locale, MessageKey } from "./i18n.ts";
import { MaterialThumbChip, PublishedDetailModal } from "./PublishedDetailModal.tsx";

export type HubTab = "drafts" | "published" | "assets" | "channels";

export interface LocalDraftListItem {
  readonly id: string;
  readonly format: "article" | "short" | "carousel" | "video";
  readonly title: string;
  readonly lead: string;
  readonly plainText: string;
  readonly fromRefs: readonly string[];
  readonly updatedAt: number;
}

export interface WorkspaceHubProps {
  readonly locale: Locale;
  readonly activeTab: HubTab;
  readonly initialEventId?: string;
  readonly initialAssetCategory?: "photos" | "decks" | "audio";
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
  readonly channelPreset: EntityChannelPreset;
  readonly mergedExpectedHandles: Readonly<Partial<Record<ChannelId, string>>>;
  readonly sessions: Readonly<Record<ChannelId, ChannelSessionInfo>>;
  readonly onUpdateChannelPreset: (next: EntityChannelPreset) => void;
  readonly onRefreshSessions: () => void;
  readonly onOpenExternalUrl: (url: string) => void;
}

function formatDate(ts: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}/${dd}`;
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
    channelPreset,
    mergedExpectedHandles,
    sessions,
    onUpdateChannelPreset,
    onRefreshSessions,
    onOpenExternalUrl,
  } = props;

  const [query, setQuery] = useState("");
  const [assetTab, setAssetTab] = useState<"photos" | "decks" | "audio">(initialAssetCategory ?? "photos");
  const [eventFilter, setEventFilter] = useState(initialEventId || "all");
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [selectedDateKey, setSelectedDateKey] = useState<string>("all");
  const [detailNote, setDetailNote] = useState<CityPostedNote | null>(null);

  const q = query.trim().toLowerCase();
  const totalDraftCount = localDrafts.length + cityDrafts.length;

  const materialByRef = useMemo(() => {
    const map = new Map<string, CityMaterialItem>();
    for (const m of materials) {
      map.set(m.ref, m);
      map.set(m.id, m);
      if (m.asset?.cid) map.set(m.asset.cid, m);
    }
    return map;
  }, [materials]);

  const materialsForCategory = useMemo(() => {
    return materials.filter((item) => {
      if (assetTab === "photos" && item.kind !== "image") return false;
      if (assetTab === "decks" && item.kind !== "deck" && item.kind !== "text") return false;
      if (assetTab === "audio" && item.kind !== "audio" && item.kind !== "video") return false;
      if (q) {
        const hay = `${item.title} ${item.excerpt ?? ""} ${item.eventTitle ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [assetTab, materials, q]);

  const filteredMaterials = useMemo(() => {
    return materialsForCategory.filter((item) => {
      if (eventFilter !== "all" && item.eventId !== eventFilter) return false;
      if (!matchMaterialDateFilter(item.at, selectedDateKey, datePreset)) return false;
      return true;
    });
  }, [datePreset, eventFilter, materialsForCategory, selectedDateKey]);

  const activeEntity = entities.find((e) => e.id === activeEntityId);
  const displayName = activeEntity?.name ?? session.activeEntityName;
  const initials = displayName.slice(0, 2).toUpperCase() || "ZC";
  const channelSummaries = useMemo(
    () => summarizeEntityChannels(channelPreset, mergedExpectedHandles, sessions),
    [channelPreset, mergedExpectedHandles, sessions],
  );
  const enabledChannelSummaries = useMemo(
    () => channelSummaries.filter((c) => c.enabled),
    [channelSummaries],
  );
  const readyChannelCount = useMemo(
    () => enabledChannelSummaries.filter((c) => c.status === "ready").length,
    [enabledChannelSummaries],
  );

  return (
    <div className="zp-hub">
      <aside className="zp-rail">
        <div>
          <button
            type="button"
            className="zp-rail-id"
            onClick={cityConnected ? onRefreshCity : onConnectCity}
          >
            <span className="zp-av">{initials}</span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="zp-rail-id-name">{displayName}</div>
              <div className="zp-rail-id-sub">
                {cityConnected ? t("city.connected") : t("city.disconnected")}
              </div>
            </div>
            <span className={`zp-live-dot ${cityConnected ? "" : "off"}`} aria-hidden="true" />
          </button>

          {entities.length > 1 ? (
            <select
              className="zp-entity-select"
              aria-label={t("city.identityAria")}
              value={activeEntityId}
              onChange={(ev) => onSelectEntity(ev.target.value)}
            >
              {entities.map((ent) => (
                <option key={ent.id} value={ent.id}>
                  {ent.name} ({ent.kind === "me" ? t("city.personalSuffix") : t("city.citySuffix")})
                </option>
              ))}
            </select>
          ) : null}

          <button type="button" className="zp-cta" style={{ width: "100%", marginBottom: 14 }} onClick={onNewDraft}>
            {t("hub.newPost")}
          </button>

          <div className="zp-nav-label">{t("hub.myContent")}</div>
          <button
            type="button"
            className={`zp-nav-item ${activeTab === "drafts" ? "on" : ""}`}
            onClick={() => onChangeTab("drafts")}
          >
            <span>{t("hub.navDrafts")}</span>
            <span className="zp-nav-count">{totalDraftCount}</span>
          </button>
          <button
            type="button"
            className={`zp-nav-item ${activeTab === "published" ? "on" : ""}`}
            onClick={() => onChangeTab("published")}
          >
            <span>{t("hub.navPublished")}</span>
            <span className="zp-nav-count">{posted.length}</span>
          </button>

          <div className="zp-nav-label">{t("hub.archiveGroup")}</div>
          <button
            type="button"
            className={`zp-nav-item ${activeTab === "assets" ? "on" : ""}`}
            onClick={() => onChangeTab("assets")}
          >
            <span>{t("hub.navAssets")}</span>
            <span className="zp-nav-count">{materials.length}</span>
          </button>

          <div className="zp-nav-label">{t("hub.settingsGroup")}</div>
          <button
            type="button"
            className={`zp-nav-item ${activeTab === "channels" ? "on" : ""}`}
            onClick={() => onChangeTab("channels")}
          >
            <span>{t("hub.navChannels")}</span>
            <span className="zp-nav-count">
              {t("hub.channelsReadyCount", {
                ready: readyChannelCount,
                total: enabledChannelSummaries.length,
              })}
            </span>
          </button>
        </div>

        <div className="zp-rail-foot">
          <div className="zp-rail-channels-box">
            <div className="zp-rail-channels-head">{t("hub.railChannelsLabel")}</div>
            <div className="zp-rail-dots">
              {enabledChannelSummaries.map((item) => (
                <button
                  key={item.family.id}
                  type="button"
                  className="zp-rail-dot-pill"
                  aria-label={`${item.family.name}: ${item.status}`}
                  onClick={() => onChangeTab("channels")}
                >
                  <span>{familyMiniGlyph(item.family.id)}</span>
                  <span className={`zp-rail-status-dot ${item.status}`} aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
          {!cityConnected ? (
            <button type="button" className="zp-ghost on" style={{ width: "100%" }} onClick={onConnectCity}>
              {t("city.connect")}
            </button>
          ) : null}
          <div className="zp-rail-foot-row">
            <span>{cityConnected ? t("city.syncedFoot") : session.cityHost}</span>
            <div style={{ display: "flex", gap: 4 }}>
              <button
                type="button"
                className="zp-link-btn"
                style={{ minHeight: 32, minWidth: 32, padding: "0 4px" }}
                onClick={onRefreshCity}
              >
                {t("city.sync")}
              </button>
              <button
                type="button"
                className="zp-link-btn"
                style={{ minHeight: 32, minWidth: 32, padding: "0 4px" }}
                onClick={onToggleLocale}
              >
                {langToggleLabel}
              </button>
            </div>
          </div>
        </div>
      </aside>

      <main className="zp-hub-main">
        {activeTab === "drafts" ? (
          <div className="zp-hub-inner">
            <div className="zp-hub-head">
              <div>
                <h1 className="zp-hub-title">{t("hub.navDrafts")}</h1>
                <div className="zp-hub-sub">{t("hub.draftsSub")}</div>
              </div>
              <input
                className="zp-search"
                type="search"
                value={query}
                onChange={(ev) => setQuery(ev.target.value)}
                placeholder={t("hub.searchDrafts")}
              />
            </div>

            {totalDraftCount === 0 ? (
              <div style={{ padding: "40px 0", color: "var(--zp-ink-3)" }}>{t("hub.emptyDrafts")}</div>
            ) : (
              <>
                {localDrafts
                  .filter((d) => !q || `${d.title} ${d.lead} ${d.plainText}`.toLowerCase().includes(q))
                  .map((d) => (
                    <div key={d.id} className="zp-post-block">
                      <div className="zp-post-row click" onClick={() => onOpenLocalDraft(d.id)}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <h2 className="zp-post-title">{d.title || t("studio.untitled")}</h2>
                          {d.lead || d.plainText ? (
                            <p className="zp-post-excerpt">{(d.lead || d.plainText).slice(0, 140)}</p>
                          ) : null}
                          <div className="zp-post-meta">
                            <span>{t("hub.fromLocal")}</span>
                            <span>{formatDate(d.updatedAt)}</span>
                            {d.fromRefs.length > 0 ? <span>{t("hub.refsCount", { count: d.fromRefs.length })}</span> : null}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="zp-link-btn"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            onDeleteLocalDraft(d.id);
                          }}
                        >
                          {t("hub.deleteDraft")}
                        </button>
                      </div>
                    </div>
                  ))}

                {cityDrafts
                  .filter((d) => !q || `${d.title} ${d.lead} ${d.plainText}`.toLowerCase().includes(q))
                  .map((d) => (
                    <div key={d.id} className="zp-post-block">
                      <div className="zp-post-row click" onClick={() => onOpenCityDraft(d)}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <h2 className="zp-post-title">{d.title || t("studio.untitled")}</h2>
                          {d.lead || d.plainText ? (
                            <p className="zp-post-excerpt">{(d.lead || d.plainText).slice(0, 140)}</p>
                          ) : null}
                          <div className="zp-post-meta">
                            <span>{t("hub.fromCity")}</span>
                            <span>{formatDate(d.updatedAt)}</span>
                            {(d.fromRefs?.length ?? 0) > 0 ? (
                              <span>{t("hub.refsCount", { count: d.fromRefs?.length ?? 0 })}</span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
              </>
            )}
          </div>
        ) : activeTab === "published" ? (
          <div className="zp-hub-inner">
            <div className="zp-hub-head">
              <div>
                <h1 className="zp-hub-title">{t("hub.navPublished")}</h1>
                <div className="zp-hub-sub">{t("hub.publishedSub")}</div>
              </div>
              <input
                className="zp-search"
                type="search"
                value={query}
                onChange={(ev) => setQuery(ev.target.value)}
                placeholder={t("hub.searchPublished")}
              />
            </div>

            {posted.length === 0 ? (
              <div style={{ padding: "40px 0", color: "var(--zp-ink-3)" }}>{t("hub.emptyPublished")}</div>
            ) : (
              posted
                .filter((p) => !q || `${p.title} ${p.excerpt}`.toLowerCase().includes(q))
                .map((note) => {
                  const usedItems = (note.fromRefs ?? [])
                    .map((ref) => materialByRef.get(ref))
                    .filter((m): m is CityMaterialItem => Boolean(m));
                  return (
                    <div key={note.key} className="zp-post-block">
                      <div className="zp-post-row click" onClick={() => setDetailNote(note)}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <h2 className="zp-post-title">{note.title || t("studio.untitled")}</h2>
                          <div className="zp-post-meta">
                            <span>{formatDate(note.at)}</span>
                            <span>{t("city.syncedFoot")}</span>
                          </div>
                          <div className="zp-pub-links" onClick={(ev) => ev.stopPropagation()}>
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
                        <div className="zp-pub-actions" onClick={(ev) => ev.stopPropagation()}>
                          <button type="button" className="zp-link-btn" onClick={() => setDetailNote(note)}>
                            {t("hub.openDetail")}
                          </button>
                          <button type="button" className="zp-link-btn" onClick={() => onRepostPublished(note)}>
                            {t("hub.repost")}
                          </button>
                          <button
                            type="button"
                            className="zp-link-btn accent"
                            onClick={() => onCopyLinks(note.receipts.map((r) => r.url))}
                          >
                            {t("hub.copyLinks")}
                          </button>
                        </div>
                      </div>

                      {usedItems.length > 0 ? (
                        <div className="zp-used-strip">
                          <div className="zp-used-head">
                            <span>
                              {t("hub.usedStripHead")} · {usedItems.length}
                            </span>
                            <span>{t("hub.usedStripHint")}</span>
                          </div>
                          <div className="zp-used-thumbs">
                            {usedItems.map((item) => (
                              <MaterialThumbChip
                                key={item.id}
                                item={item}
                                fallbackTitle={t("studio.untitled")}
                                cityHost={session.cityHost}
                                onClick={() => onOpenLightbox(item, usedItems)}
                              />
                            ))}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })
            )}
          </div>
        ) : activeTab === "assets" ? (
          <div className="zp-hub-inner wide">
            <div className="zp-hub-head">
              <div>
                <h1 className="zp-hub-title">{t("hub.navAssets")}</h1>
                <div className="zp-hub-sub">{t("hub.assetsSub")}</div>
              </div>
              <input
                className="zp-search"
                type="search"
                value={query}
                onChange={(ev) => setQuery(ev.target.value)}
                placeholder={t("hub.searchAssets", { count: materials.length })}
              />
            </div>

            {!cityConnected && materials.length === 0 ? (
              <div style={{ padding: "40px 0", display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 14 }}>
                <div style={{ color: "var(--zp-ink-2)" }}>{t("hub.emptyAssetsDisconnected")}</div>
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
                      className={`zp-uline-tab ${assetTab === "photos" ? "on" : ""}`}
                      onClick={() => setAssetTab("photos")}
                    >
                      {t("hub.catPhotos")}
                    </button>
                    <button
                      type="button"
                      className={`zp-uline-tab ${assetTab === "decks" ? "on" : ""}`}
                      onClick={() => setAssetTab("decks")}
                    >
                      {t("hub.catDecks")}
                    </button>
                    <button
                      type="button"
                      className={`zp-uline-tab ${assetTab === "audio" ? "on" : ""}`}
                      onClick={() => setAssetTab("audio")}
                    >
                      {t("hub.catAudio")}
                    </button>
                  </div>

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

                <AssetGrid
                  items={filteredMaterials}
                  cityDrafts={cityDrafts}
                  cityHost={session.cityHost}
                  compact={false}
                  assetTab={assetTab}
                  groupBy={selectedDateKey !== "all" ? "calendar" : "event"}
                  pickedIds={pickedIds}
                  t={t}
                  onOpenLightbox={onOpenLightbox}
                  onTogglePick={onTogglePick}
                  {...(onQuickConvertToArticle ? { onQuickConvertToArticle } : {})}
                />

                {pickedIds.length > 0 ? (
                  <div className="zp-float-dock">
                    <span className="zp-dock-label">{t("hub.pickedCount", { count: pickedIds.length })}</span>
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
        ) : (
          <ChannelsSettingsView
            locale={locale}
            entities={entities}
            activeEntityId={activeEntityId}
            activeEntityName={displayName}
            preset={channelPreset}
            mergedExpectedHandles={mergedExpectedHandles}
            sessions={sessions}
            t={t}
            onSelectEntity={onSelectEntity}
            onUpdatePreset={onUpdateChannelPreset}
            onRefreshSessions={onRefreshSessions}
            onOpenExternalUrl={onOpenExternalUrl}
          />
        )}
      </main>

      {detailNote ? (
        <PublishedDetailModal
          note={detailNote}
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
