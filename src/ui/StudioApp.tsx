import { readFillRules } from "../core/auto-fill.ts";
import { useOfficialDrafts } from "./useOfficialDrafts.ts";
import { articleAccounts, isPolDraftRow } from "../core/x-draft-accounts.ts";
import type { Editor } from "@tiptap/react";
import { LoroDoc } from "loro-crdt";
import type { LoroDocType } from "loro-prosemirror";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ArticleWork,
  AssetRef,
  ChannelId,
  ChannelOverride,
  CityCreatorCredit,
  CityDeckSection,
  CityDraftSummary,
  CityEntityOption,
  CityEventOption,
  CityIdentitySession,
  CityMaterialItem,
  CityPostedNote,
  CitySchedulableAccount,
  CityWorkKind,
  DeliveryTarget,
  PublishJob,
  PublishWork,
  ShortSegment,
  TargetEdition,
} from "../contracts/composer.ts";
import type { ActiveDeliveryRun, ChannelSessionInfo, ExtensionRequest, StudioHandoffState } from "../contracts/messages.ts";
import {
  canReopenCityEdit,
  cityArticleContent,
  cityDraftSource,
  hasStructuredCityArticle,
  persistableBodyHtml,
  previewBodyHtml,
  type CityDraftSource,
} from "../core/city-article.ts";
import { cityDraftAttachments, photosBySegment, selectedCityAccounts } from "../core/city-intake.ts";
import { isPreviousArticle, oldArticleQueue, previousArticles } from "../core/x-draft-history.ts";
import { canAccessDelivery, cityScopeKey } from "../core/city-scope.ts";
import { isRunFinished, runForDraft } from "../core/delivery-run.ts";
import { validTargetEditions } from "../core/target-edition.ts";
import { assignedEdition, editionChoices, editionKey, withSharedFigures } from "../core/edition-picker.ts";
import { extractInlineFiguresFromHtml } from "../core/article-figures.ts";
import {
  accountOverrideKey,
  coerceAccountForWorkKind,
  type ConnectedChannelAccount,
  filterConnectedAccountsForEntity,
  isXFamilyChannel,
  loadConnectedAccounts,
  removeConnectedAccount,
  removeConnectedAccountsForEntity,
  saveConnectedAccounts,
  updateConnectedAccount,
  upsertConnectedAccount,
} from "../core/channel-accounts.ts";
import {
  createLocalEntity,
  loadLocalEntities,
  type LocalWorkspaceEntity,
  mergeCityAndLocalEntities,
  saveLocalEntities,
} from "../core/local-entities.ts";
import {
  convertDeckToManuscript,
  findMatchingCityDraftForDeck,
  formatDeckLangLabel,
  resolveDeckSlideFileRef,
  resolveImportableWorkKind,
} from "../core/deck-article.ts";
import { requestChannelHostPermissions } from "../core/channel-permissions.ts";
import {
  manuscriptToCleanHtml,
  resolveVenueDraftPair,
} from "../core/format-engine.ts";
import { ManuscriptLoroStore, type StoredSuggestion } from "../core/manuscript-loro.ts";
import {
  ALL_PROBE_CHANNELS,
  cleanMaterialTitle,
} from "../core/material-usage.ts";
import {
  consumeStudioHandoff,
  EMPTY_CITY_SESSION,
  fetchCityBridgeState,
  fetchCityThumbnail,
  localMediaCacheUrl,
  openChannelBrowserTab,
  openCityLoginTab,
  probeChannelSessions,
  readLocalMediaObjectUrl,
  refreshCityBridgeState,
  requestCityEditorialSuggestions,
  resolveMaterialPreviewUrl,
  requestDeliveries,
  schedulePostOnCityServer,
  sendExtensionRequest,
  storeLocalMediaBytes,
  subscribeChannelSessionChanges,
  subscribeCityBridgeUpdates,
  subscribeStudioHandoffUpdates,
} from "../core/pol-bridge.ts";
import { isSlideVector, prepareSlideImages, renderSlideImage } from "../core/recap-media.ts";
import { renderQuoteCardAsset } from "../core/quote-card.ts";
import { getComposerAdapter } from "../adapters/registry.ts";
import { preflightText } from "./delivery-text.ts";
import { previewDelivery, runChannelPreflight } from "../core/preflight.ts";
import { buildServerScheduleRequests, matchSchedulableTargets } from "../core/server-schedule.ts";
import {
  AssetGrid,
  type CanonicalArchiveAssetTab,
  matchesArchiveAssetTab,
  parseArchiveAssetTab,
} from "./AssetGrid.tsx";
import { AssetLightbox, type PreloadedDeckContext } from "./AssetLightbox.tsx";
import { CalendarEventFilter, type DatePreset, matchMaterialDateFilter } from "./CalendarEventFilter.tsx";
import { ChannelsModal } from "./ChannelsSettingsView.tsx";
import { type AttachedMediaItem, DistributeStudio } from "./DistributeStudio.tsx";
import { writeRichClipboard } from "../core/rich-clipboard.ts";
import {
  formatCreatorAttribution,
  resolveDraftWorkKind,
  useLocale,
} from "./i18n.ts";
import { MaterialThumbChip } from "./PublishedDetailModal.tsx";
import { TiptapLoroEditor } from "./TiptapLoroEditor.tsx";
import { type HubTab, type LocalDraftListItem, WorkspaceHub } from "./WorkspaceHub.tsx";

const LOCAL_DRAFTS_STORAGE_KEY = "zupost_local_drafts_v2";

type StudioScreen = "hub" | "editor" | "distribute";
type ComposerFormat = "article" | "short" | "carousel" | "video";

interface LocalDraftRecord {
  readonly citySource?: CityDraftSource;
  readonly workKind?: CityWorkKind;
  readonly creator?: readonly CityCreatorCredit[];
  readonly creditText?: string;
  readonly coverCid?: string | null;
  readonly media?: readonly AssetRef[];
  readonly segmentCids?: readonly (readonly string[])[];
  readonly id: string;
  readonly entityId?: string;
  readonly eventId?: string;
  readonly format: ComposerFormat;
  readonly title: string;
  readonly lead: string;
  readonly bodyHtml: string;
  readonly plainText: string;
  readonly shortSegments: readonly string[];
  readonly sourceRefs: readonly string[];
  readonly coverRef?: string;
  readonly updatedAt: number;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function plainToHtml(plain: string): string {
  const blocks = plain
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  if (blocks.length === 0) return "<p></p>";
  return blocks.map((b) => `<p>${escapeHtml(b)}</p>`).join("");
}

function makeBlankDraft(clipText?: string, entityId?: string): LocalDraftRecord {
  const cleanClip = clipText?.trim() ?? "";
  return {
    id: `draft-${Date.now()}`,
    ...(entityId ? { entityId } : {}),
    format: "article",
    title: "",
    lead: "",
    bodyHtml: cleanClip ? `<blockquote><p>${escapeHtml(cleanClip)}</p></blockquote><p></p>` : "<p></p>",
    plainText: cleanClip,
    shortSegments: [cleanClip],
    sourceRefs: [],
    updatedAt: Date.now(),
  };
}

function loadLocalDrafts(): LocalDraftRecord[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_DRAFTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is LocalDraftRecord =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as LocalDraftRecord).id === "string" &&
        typeof (item as LocalDraftRecord).bodyHtml === "string" &&
        typeof (item as LocalDraftRecord).title === "string",
    ).map((record) => ({ ...record, bodyHtml: previewBodyHtml(record.bodyHtml, []) }));
  } catch {
    return [];
  }
}

function saveLocalDrafts(list: readonly LocalDraftRecord[]): void {
  try {
    window.localStorage.setItem(LOCAL_DRAFTS_STORAGE_KEY, JSON.stringify(list.slice(0, 30)));
  } catch {
    return;
  }
}

function persistentMedia(items: readonly { readonly asset: AssetRef }[]): AssetRef[] {
  return [...new Map(items.map(({ asset }) =>
    [asset.cid, asset.source.kind === "inline" || asset.source.kind === "url" && /^(data|blob):/.test(asset.source.url)
      ? { ...asset, source: { kind: "url" as const, url: localMediaCacheUrl(asset.cid) } } : asset])).values()];
}

export function StudioApp(): ReactNode {
  const { locale, toggleLocale, t } = useLocale();
  const initialQuery = useMemo(() => new URLSearchParams(window.location.search), []);

  const initialEventQuery = initialQuery.get("event") ?? undefined;
  const initialDraftQuery = initialQuery.get("draft") ?? undefined;
  const initialArticleLang = initialQuery.get("article");
  const initialTabQuery = initialQuery.get("tab") ?? undefined;
  const initialCatQuery = initialQuery.get("cat");
  const initialAssetCategory: CanonicalArchiveAssetTab | undefined =
    parseArchiveAssetTab(initialCatQuery);
  const initialOpenId = initialQuery.get("open") ?? undefined;
  const initialConvertId = initialQuery.get("convert") ?? undefined;
  const initialPanelQuery = initialQuery.get("panel");

  const [screen, setScreen] = useState<StudioScreen>(() => {
    if (initialQuery.get("clip") || initialQuery.get("screen") === "editor") return "editor";
    return "hub";
  });
  const [hubTab, setHubTab] = useState<HubTab>(() => {
    if (initialTabQuery === "channels") return "channels";
    if (initialTabQuery === "assets" || initialEventQuery || initialCatQuery || initialOpenId) return "assets";
    if (initialTabQuery === "published") return "published";
    return "drafts";
  });
  const [rightPanel, setRightPanel] = useState<"media" | "settings" | null>(() => {
    if (initialPanelQuery === "settings") return "settings";
    if (initialPanelQuery === "media") return "media";
    return null;
  });
  const [drawerAssetTab, setDrawerAssetTab] = useState<CanonicalArchiveAssetTab>("all");
  const [drawerQuery, setDrawerQuery] = useState("");
  const [drawerEventFilter, setDrawerEventFilter] = useState<string>("all");
  const [drawerDatePreset, setDrawerDatePreset] = useState<DatePreset>("all");
  const [drawerSelectedDate, setDrawerSelectedDate] = useState<string>("all");
  const [activeSegmentIdx, setActiveSegmentIdx] = useState<number>(0);
  const [studioChannelsModal, setStudioChannelsModal] = useState<"manage" | "add" | null>(null);

  const [citySession, setCitySession] = useState<CityIdentitySession>(EMPTY_CITY_SESSION);
  const [cityConnected, setCityConnected] = useState(false);
  const [cityEntities, setCityEntities] = useState<readonly CityEntityOption[]>([]);
  const [localEntities, setLocalEntities] = useState<readonly LocalWorkspaceEntity[]>(() =>
    loadLocalEntities(),
  );
  const entities = useMemo(
    () => mergeCityAndLocalEntities(cityEntities, localEntities),
    [cityEntities, localEntities],
  );
  const [activeEntityId, setActiveEntityId] = useState<string>(EMPTY_CITY_SESSION.activeEntityId);
  const [events, setEvents] = useState<readonly CityEventOption[]>([]);
  const [cityDrafts, setCityDrafts] = useState<readonly CityDraftSummary[]>([]);
  const [postedNotes, setPostedNotes] = useState<readonly CityPostedNote[]>([]);
  const [materials, setMaterials] = useState<readonly CityMaterialItem[]>([]);
  const [schedulableAccounts, setSchedulableAccounts] = useState<readonly CitySchedulableAccount[]>([]);
  const [pickedIds, setPickedIds] = useState<string[]>([]);

  const pendingHandoffRef = useRef<Pick<StudioHandoffState, "scope" | "eventId" | "draftId" | "articleLang"> | null>(
    initialDraftQuery
      ? {
          ...(initialArticleLang ? { articleLang: initialArticleLang } : {}),
          ...(initialEventQuery ? { eventId: initialEventQuery } : {}),
          draftId: initialDraftQuery,
        }
      : null,
  );

  const [localDrafts, setLocalDrafts] = useState<LocalDraftRecord[]>(() => {
    const saved = loadLocalDrafts();
    const clip = initialQuery.get("clip") ?? undefined;
    if (clip) return [makeBlankDraft(clip), ...saved];
    return saved;
  });

  const [priorArticles] = useState(() => previousArticles(window.localStorage, loadLocalDrafts()));
  const initialDraft = localDrafts.find((d) => !d.citySource) ?? makeBlankDraft();
  const currentScope = cityScopeKey(citySession);
  const visibleDrafts = useMemo(() => localDrafts.filter((record) =>
    !record.citySource || record.citySource.scope === currentScope), [localDrafts, currentScope]);
  const draftGeneration = useRef(0);
  const [activeDraftId, setActiveDraftId] = useState<string>(initialDraft.id);
  const [activeDraftEntityId, setActiveDraftEntityId] = useState<string | undefined>(initialDraft.entityId);
  const [activeSource, setActiveSource] = useState<CityDraftSource>();
  const [activeWorkKind, setActiveWorkKind] = useState<CityWorkKind | undefined>(initialDraft.workKind);
  const [activeCreator, setActiveCreator] = useState<readonly CityCreatorCredit[] | undefined>(initialDraft.creator);
  const [activeCreditText, setActiveCreditText] = useState<string | undefined>(initialDraft.creditText);
  const activeCityDraftId = activeSource?.draftId;
  const activePair = useMemo(() => activeCityDraftId && activeSource?.scope === currentScope
    ? resolveVenueDraftPair(cityDrafts, activeCityDraftId) : null, [activeCityDraftId, activeSource, cityDrafts, currentScope]);
  const [activeEventId, setActiveEventId] = useState<string>(initialEventQuery ?? "");
  const [activeDeckSections, setActiveDeckSections] = useState<readonly CityDeckSection[]>([]);
  const [segmentCids, setSegmentCids] = useState<readonly (readonly string[])[]>(initialDraft.segmentCids ?? []);
  const [editorMountKey, setEditorMountKey] = useState<number>(1);
  const [, setToolbarTick] = useState<number>(0);
  const [composerFormat, setComposerFormat] = useState<ComposerFormat>(initialDraft.format);
  const [title, setTitle] = useState<string>(initialDraft.title);
  const [lead, setLead] = useState<string>(initialDraft.lead);
  const [bodyHtml, setBodyHtml] = useState<string>(initialDraft.bodyHtml);
  const [plainText, setPlainText] = useState<string>(initialDraft.plainText);
  const [shortSegments, setShortSegments] = useState<string[]>([...initialDraft.shortSegments]);
  const [sourceRefs, setSourceRefs] = useState<string[]>([...initialDraft.sourceRefs]);
  const [coverMedia, setCoverMedia] = useState<AttachedMediaItem | null>(null);
  const [attachedMedia, setAttachedMedia] = useState<AttachedMediaItem[]>([]);
  const segmentMedia = useMemo(() => photosBySegment(shortSegments, segmentCids, attachedMedia),
    [shortSegments, segmentCids, attachedMedia]);
  const [videoMedia, setVideoMedia] = useState<AttachedMediaItem | null>(null);

  const isDemoMode = initialQuery.get("demo") === "1";
  const [allConnectedAccounts, setAllConnectedAccounts] = useState<readonly ConnectedChannelAccount[]>(() =>
    loadConnectedAccounts({ demoMode: isDemoMode }),
  );
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>(() => {
    const initial = loadConnectedAccounts({ demoMode: isDemoMode }).filter((acc) => !isPolDraftRow(acc.id));
    const seenFamilies = new Set<string>();
    const picked: string[] = [];
    for (const acc of initial) {
      if (!seenFamilies.has(acc.familyId)) {
        seenFamilies.add(acc.familyId);
        picked.push(acc.id);
      }
    }
    return picked;
  });
  const [overrides, setOverrides] = useState<Record<string, ChannelOverride>>({});
  const [editionKeys, setEditionKeys] = useState<ReadonlyMap<string, string | null>>(new Map());
  const [shareFigures, setShareFigures] = useState(false);
  const [extraMedia, setExtraMedia] = useState<AttachedMediaItem[]>([]);
  const distributionPhotoKey = useRef("");
  const distributionPhotoGeneration = useRef(0);
  const [sessions, setSessions] = useState<Record<ChannelId, ChannelSessionInfo>>({});
  const [preparing, setPreparing] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [deliveries, setDeliveries] = useState<readonly ActiveDeliveryRun[]>([]);
  const [closedRunId, setClosedRunId] = useState<string>("");

  const [lightbox, setLightbox] = useState<{
    readonly item: CityMaterialItem;
    readonly siblings: readonly CityMaterialItem[];
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const editorRef = useRef<Editor | null>(null);
  const rightFloatRef = useRef<HTMLElement | null>(null);
  const topRightBtnsRef = useRef<HTMLDivElement | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const newDraftRef = useRef<() => void>(() => {});

  const manuscript = useMemo(() => new ManuscriptLoroStore(), [editorMountKey]);
  const editorLoroDoc = useMemo<LoroDocType>(() => new LoroDoc(), [editorMountKey]);
  const [suggestions, setSuggestions] = useState<readonly StoredSuggestion[]>([]);

  const showToast = useCallback((msg: string): void => {
    setToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  const applyCityBundle = useCallback(
    (bundle: {
      readonly session: CityIdentitySession;
      readonly entities: readonly CityEntityOption[];
      readonly events: readonly CityEventOption[];
      readonly drafts: readonly CityDraftSummary[];
      readonly posted: readonly CityPostedNote[];
      readonly materials: readonly CityMaterialItem[];
      readonly schedulableAccounts?: readonly CitySchedulableAccount[];
    }) => {
      const pending = pendingHandoffRef.current;
      const scope = cityScopeKey(bundle.session);
      if (pending?.scope && pending.scope !== scope) pendingHandoffRef.current = null;
      else if (pending && scope) pendingHandoffRef.current = { ...pending, scope };
      setCitySession(bundle.session);
      setCityEntities(bundle.entities);
      setActiveEntityId((prev) =>
        prev.startsWith("local-entity:") || bundle.entities.some((e) => e.id === prev)
          ? prev
          : bundle.session.activeEntityId,
      );
      setEvents(bundle.events);
      setCityDrafts(bundle.drafts);
      setPostedNotes(bundle.posted);
      setMaterials(bundle.materials);
      setSchedulableAccounts(bundle.schedulableAccounts ?? []);
    },
    [],
  );

  const refreshSessions = useCallback(async () => {
    const probed = await probeChannelSessions(ALL_PROBE_CHANNELS);
    const map: Record<ChannelId, ChannelSessionInfo> = {};
    for (const s of probed) map[s.channel] = s;
    setSessions(map);
    return map;
  }, []);

  useEffect(() => {
    let version = 0;
    void fetchCityBridgeState().then(({ bundle, connected, handoff }) => {
      if (version !== 0) return;
      if (handoff && !handoff.panelOnly) {
        if (handoff.newDraft) {
          window.setTimeout(() => newDraftRef.current(), 0);
        } else if (handoff.eventId || handoff.draftId) {
          pendingHandoffRef.current = handoff;
        }
        void consumeStudioHandoff(handoff.handoffId);
      }
      applyCityBundle(bundle);
      setCityConnected(connected);
    });
    void refreshSessions();
    void requestDeliveries({ type: "GET_DELIVERIES" }).then((runs) => {
      if (runs) setDeliveries(runs);
    });

    const unsubCity = subscribeCityBridgeUpdates((bundle) => {
      version++;
      applyCityBundle(bundle);
      setCityConnected(Boolean(bundle.session.viewerDid));
    });
    const unsubHandoff = subscribeStudioHandoffUpdates((handoff) => {
      if (handoff.panelOnly) return;
      const requested = ++version;
      if (handoff.newDraft) {
        newDraftRef.current();
      } else if (handoff.eventId || handoff.draftId) {
        pendingHandoffRef.current = handoff;
      }
      void consumeStudioHandoff(handoff.handoffId);
      void fetchCityBridgeState().then(({ bundle, connected }) => {
        if (requested === version && (connected || bundle.drafts.length > 0)) {
          applyCityBundle(bundle);
          setCityConnected(connected);
        }
      });
    });
    const unsubSessions = subscribeChannelSessionChanges(() => {
      void refreshSessions();
    });
    const timer = window.setInterval(() => {
      void requestDeliveries({ type: "GET_DELIVERIES" }).then((runs) => {
        if (runs) setDeliveries(runs);
      });
    }, 1500);
    return () => {
      version++;
      unsubCity();
      unsubHandoff();
      unsubSessions();
      window.clearInterval(timer);
    };
  }, [applyCityBundle, refreshSessions]);

  useEffect(() => {
    if (!rightPanel) return;
    const onDocMouseDown = (ev: MouseEvent): void => {
      const target = ev.target;
      if (!(target instanceof Element)) return;
      if (rightFloatRef.current?.contains(target)) return;
      if (topRightBtnsRef.current?.contains(target)) return;
      if (target.closest(".zp-modal-scrim") || target.closest("[data-keep-panel]")) return;
      setRightPanel(null);
    };
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === "Escape") setRightPanel(null);
    };
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [rightPanel]);

  useEffect(() => {
    if (screen !== "editor" && screen !== "distribute") return;
    if (activeSource && activeSource.scope !== currentScope) {
      draftGeneration.current += 1;
      setClosedRunId("");
      setScreen("hub");
      return;
    }
    const effectiveEntityId = activeDraftEntityId ?? activeEntityId;
    const effectivePlain =
      composerFormat === "short"
        ? shortSegments.map((s) => s.trim()).filter(Boolean).join("\n\n")
        : plainText;
    const record: LocalDraftRecord = {
      id: activeDraftId,
      ...(activeSource ? { citySource: activeSource } : {}),
      ...(activeWorkKind ? { workKind: activeWorkKind } : {}),
      ...(activeCreator?.length ? { creator: activeCreator } : {}),
      ...(activeCreditText ? { creditText: activeCreditText } : {}),
      ...(effectiveEntityId ? { entityId: effectiveEntityId } : {}),
      ...(activeEventId ? { eventId: activeEventId } : {}),
      format: composerFormat,
      title: composerFormat === "short" && !activeSource ? "" : title,
      lead: composerFormat === "short" && !activeSource ? "" : lead,
      bodyHtml: persistableBodyHtml(bodyHtml),
      plainText: activeSource?.edition || activeSource?.lang ? plainText : effectivePlain,
      shortSegments,
      ...(segmentCids.length ? { segmentCids } : {}),
      sourceRefs,
      coverCid: coverMedia?.asset.cid ?? null,
      media: persistentMedia(coverMedia ? [...attachedMedia, coverMedia] : attachedMedia),
      ...(coverMedia?.asset.fromRef ? { coverRef: coverMedia.asset.fromRef } : {}),
      updatedAt: Date.now(),
    };
    setLocalDrafts((prev) => {
      const next = [record, ...prev.filter((d) => d.id !== activeDraftId)];
      saveLocalDrafts(next);
      return next;
    });
  }, [
    activeCreator,
    activeCreditText,
    activeDraftEntityId,
    activeDraftId,
    activeEntityId,
    activeEventId,
    activeSource,
    activeWorkKind,
    attachedMedia,
    currentScope,
    bodyHtml,
    composerFormat,
    coverMedia,
    lead,
    plainText,
    screen,
    shortSegments,
    segmentCids,
    sourceRefs,
    title,
  ]);

  const draftRun = runForDraft(deliveries.filter(({ job }) =>
    canAccessDelivery(job, citySession) && job.entityId === (activeDraftEntityId ?? activeEntityId) &&
    job.sourceRevision === activeSource?.revision), activeCityDraftId ?? activeDraftId);
  const activeRun = draftRun && !oldArticleQueue(draftRun.job, citySession) && !draftRun.paused && draftRun.job.jobId !== closedRunId &&
    (!isRunFinished(draftRun) || draftRun.job.targets.some((target) => draftRun.states[target.id]?.state === "published"))
    ? draftRun : null;

  const openDistribute = useCallback((): void => {
    setClosedRunId(draftRun && isRunFinished(draftRun) ? draftRun.job.jobId : "");
    void refreshSessions();
    setScreen("distribute");
  }, [draftRun, refreshSessions]);

  const updateDeliveries = useCallback(async (req: ExtensionRequest): Promise<boolean> => {
    const runs = await requestDeliveries(req);
    if (runs) setDeliveries(runs);
    return Boolean(runs);
  }, []);

  const activeEntity = useMemo(
    () => entities.find((e) => e.id === activeEntityId),
    [activeEntityId, entities],
  );
  const activeEntityName = activeEntity?.name ?? citySession.activeEntityName;

  const connectedAccounts = useMemo(
    () => filterConnectedAccountsForEntity(allConnectedAccounts, activeEntityId),
    [activeEntityId, allConnectedAccounts],
  );

  const effectiveConnectedAccounts = useMemo(
    () => connectedAccounts.map((acc) => coerceAccountForWorkKind(acc, activeWorkKind)),
    [activeWorkKind, connectedAccounts],
  );

  const hasPolXOptIn = useMemo(
    () => effectiveConnectedAccounts.some((acc) => acc.familyId === "x" && acc.xDraftVia === "post"),
    [effectiveConnectedAccounts],
  );

  const deliveryAccounts = useMemo(() =>
    citySession.xDraftApi && (composerFormat === "article" || activeWorkKind === "recap") && hasPolXOptIn
      ? articleAccounts(effectiveConnectedAccounts, schedulableAccounts, currentScope, activeEntityId)
      : effectiveConnectedAccounts,
    [citySession.xDraftApi, composerFormat, activeWorkKind, hasPolXOptIn, effectiveConnectedAccounts, schedulableAccounts, currentScope, activeEntityId]);
  const selectedEntity = useRef("");
  useEffect(() => {
    const entityChanged = selectedEntity.current !== activeEntityId;
    selectedEntity.current = activeEntityId;
    setSelectedAccountIds((prev) => {
      const valid = prev.filter((id) => deliveryAccounts.some((acc) => acc.id === id));
      if (!entityChanged || valid.length > 0) return valid;
      const seenFamilies = new Set<string>();
      const defaults: string[] = [];
      for (const acc of connectedAccounts) {
        if (!isPolDraftRow(acc.id) && deliveryAccounts.includes(acc) && !seenFamilies.has(acc.familyId)) {
          seenFamilies.add(acc.familyId);
          defaults.push(acc.id);
        }
      }
      return defaults;
    });
  }, [activeEntityId, connectedAccounts, deliveryAccounts]);

  const handleCreateLocalEntity = useCallback(
    (rawName: string): void => {
      const clean = rawName.trim();
      if (!clean) return;
      const created = createLocalEntity(localEntities, clean);
      const next = [...localEntities, created];
      saveLocalEntities(next);
      setLocalEntities(next);
      setActiveEntityId(created.id);
    },
    [localEntities],
  );

  const handleDeleteLocalEntity = useCallback(
    (entityId: string): void => {
      setLocalEntities((prev) => {
        const next = prev.filter((e) => e.id !== entityId);
        saveLocalEntities(next);
        return next;
      });
      setAllConnectedAccounts((prev) => {
        const next = removeConnectedAccountsForEntity(prev, entityId);
        saveConnectedAccounts(next);
        return next;
      });
      if (activeEntityId === entityId) {
        const fallback = cityEntities[0]?.id ?? citySession.activeEntityId;
        setActiveEntityId(fallback);
      }
    },
    [activeEntityId, cityEntities, citySession.activeEntityId],
  );

  const handleAddConnectedAccount = useCallback((account: ConnectedChannelAccount): void => {
    setAllConnectedAccounts((prev) => {
      const next = upsertConnectedAccount(prev, account);
      saveConnectedAccounts(next);
      return next;
    });
    setSelectedAccountIds((prev) => {
      if (prev.includes(account.id)) return prev;
      if (account.familyId === "x") {
        return [...prev, account.id];
      }
      const others = prev.filter((id) => {
        const hit = connectedAccounts.find((a) => a.id === id);
        return hit ? hit.familyId !== account.familyId : true;
      });
      return [...others, account.id];
    });
  }, [connectedAccounts]);

  const revokeFill = useCallback(
    (id: string) => {
      if (!currentScope || typeof chrome === "undefined" || !chrome.storage?.local) return;
      void readFillRules(currentScope)
        .then((entries) => {
          const keys = entries.filter(({ rule }) => rule.target.id === id).map(({ key }) => key);
          if (keys.length) return chrome.storage.local.remove(keys);
        })
        .catch(() => {});
    },
    [currentScope],
  );

  const handleUpdateConnectedAccount = useCallback(
    (
      accountId: string,
      patch: Partial<Pick<ConnectedChannelAccount, "defaultChannel" | "displayName" | "handle" | "subtarget" | "kind" | "xDraftVia">>,
    ): void => {
      if ("handle" in patch || "defaultChannel" in patch || "subtarget" in patch || "kind" in patch || "xDraftVia" in patch)
        revokeFill(accountId);
      setAllConnectedAccounts((prev) => {
        const next = updateConnectedAccount(prev, accountId, patch);
        saveConnectedAccounts(next);
        return next;
      });
    },
    [revokeFill],
  );

  const handleRemoveConnectedAccount = useCallback((accountId: string): void => {
    revokeFill(accountId);
    setAllConnectedAccounts((prev) => {
      const next = removeConnectedAccount(prev, accountId);
      saveConnectedAccounts(next);
      return next;
    });
    setSelectedAccountIds((prev) => prev.filter((id) => id !== accountId));
  }, [revokeFill]);

  const handleToggleAccountSelection = useCallback(
    (accountId: string): void => {
      const target = deliveryAccounts.find((a) => a.id === accountId);
      if (!target) return;
      setSelectedAccountIds((prev) => {
        if (prev.includes(accountId)) {
          return prev.filter((id) => id !== accountId);
        }
        return [...prev, accountId];
      });
    },
    [deliveryAccounts],
  );

  const resolvePreview = useCallback(async (asset: AssetRef) => {
    if (isSlideVector(asset)) {
      const png = await renderSlideImage(asset, citySession.cityHost);
      return readLocalMediaObjectUrl(png.cid);
    }
    if (asset.source.kind === "url" && asset.source.url.startsWith("data:image/")) return asset.source.url;
    return await readLocalMediaObjectUrl(asset.cid) ?? fetchCityThumbnail(asset.cid, asset.mime, 1280);
  }, [citySession.cityHost]);

  const restoreDraftMedia = useCallback((rec: LocalDraftRecord, generation: number) => {
    const imported = cityDrafts.find((draft) => canReopenCityEdit(rec.citySource, draft, citySession, true));
    const assets = new Map((rec.media ?? []).map((asset) => [asset.cid, asset]));
    const edition = rec.citySource?.lang ? imported?.deckManuscripts?.[rec.citySource.lang] : undefined;
    for (const asset of [...(imported?.assets ?? []), ...(edition?.assets ?? [])]) {
      if (assets.has(asset.cid)) assets.set(asset.cid, asset);
    }
    if (!rec.media && !rec.citySource) {
      const refs = new Set(rec.sourceRefs);
      for (const item of materials) {
        if (item.kind !== "image" || !item.asset || !item.asset.mime.startsWith("image/")) continue;
        if (refs.has(item.ref) || refs.has(item.id) || refs.has(item.asset.cid)) {
          assets.set(item.asset.cid, { ...item.asset, fromRef: item.ref });
        }
      }
    }
    if (rec.bodyHtml.includes("data-cid=")) {
      const doc = new DOMParser().parseFromString(rec.bodyHtml, "text/html");
      for (const img of doc.querySelectorAll("img[data-cid]")) {
        const cid = img.getAttribute("data-cid")?.trim();
        if (!cid || assets.has(cid)) continue;
        const local = cid.startsWith("deck-slide-") || cid.startsWith("local-");
        assets.set(cid, {
          cid,
          name: img.getAttribute("alt") || cid + ".jpg",
          mime: "image/jpeg",
          size: 0,
          origin: local ? "local" : "archive",
          source: { kind: "url", url: local ? localMediaCacheUrl(cid)
            : "https://" + citySession.cityHost + "/.well-known/pol-social/media/" + encodeURIComponent(cid) + ".jpg" },
        });
      }
    }

    const entries = [...assets.values()].map((asset) => ({ asset }));
    setAttachedMedia(entries);
    const cover = rec.coverCid !== undefined
      ? entries.find(({ asset }) => asset.cid === rec.coverCid)
      : rec.coverRef ? entries.find(({ asset }) => asset.fromRef === rec.coverRef) : entries[0];
    setCoverMedia(cover ?? null);
    for (const { asset } of entries) {
      void (async () => {
        const previewUrl = await resolvePreview(asset).catch(() => null);
        if (!previewUrl || generation !== draftGeneration.current) return;
        const withPreview = (m: AttachedMediaItem) => m.asset.cid === asset.cid ? { ...m, previewUrl } : m;
        setAttachedMedia((items) => items.map(withPreview));
        setCoverMedia((item) => item ? withPreview(item) : null);
      })();
    }
  }, [cityDrafts, citySession, materials, resolvePreview]);

  const openDraftRecord = useCallback(
    (rec: LocalDraftRecord, skipRehydrate = false): void => {
      if (rec.citySource && rec.citySource.scope !== currentScope) return;
      const generation = ++draftGeneration.current;
      if (rec.citySource) {
        const entityId = rec.entityId ?? activeEntityId;
        const imported = cityDrafts.find((draft) => canReopenCityEdit(rec.citySource, draft, citySession, true));
        selectedEntity.current = entityId;
        const local = filterConnectedAccountsForEntity(allConnectedAccounts, entityId)
          .map((account) => coerceAccountForWorkKind(account, rec.workKind ?? rec.citySource?.workKind));
        const available = imported?.targetEditions?.length && citySession.xDraftApi &&
          local.some((account) => account.familyId === "x" && account.xDraftVia === "post")
          ? articleAccounts(local, schedulableAccounts, currentScope, entityId) : local;
        setSelectedAccountIds(selectedCityAccounts(imported, entityId, schedulableAccounts, available)
          .filter((id) => imported?.targetEditions?.length || !isPolDraftRow(id)));
      } else {
        setSelectedAccountIds((prev) => prev.filter((id) => !isPolDraftRow(id)));
      }
      const nextWorkKind = rec.workKind ?? rec.citySource?.workKind;
      setActiveSource(rec.citySource);
      setEditionKeys(new Map());
      setShareFigures(false);
      setActiveWorkKind(nextWorkKind);
      setActiveCreator(rec.creator ?? rec.citySource?.creator);
      setActiveCreditText(rec.creditText ?? rec.citySource?.creditText);
      if (rec.entityId) setActiveEntityId(rec.entityId);
      setClosedRunId("");
      setOverrides({});
      setExtraMedia([]);
      setVideoMedia(null);
      setActiveDeckSections([]);
      setSegmentCids(rec.segmentCids ?? []);
      setActiveDraftId(rec.id);
      setActiveDraftEntityId(rec.entityId ?? activeEntityId);
      setActiveEventId(rec.eventId ?? "");
      setComposerFormat(rec.format === "short" && nextWorkKind !== "recap" ? "short" : "article");
      setTitle(rec.title);
      setLead(rec.lead);
      setBodyHtml(rec.bodyHtml);
      setPlainText(rec.plainText);
      setShortSegments(rec.shortSegments.length > 0 ? [...rec.shortSegments] : [""]);
      setSourceRefs([...rec.sourceRefs]);
      setActiveSegmentIdx(0);
      setEditorMountKey((k) => k + 1);
      if (initialPanelQuery === null) {
        setRightPanel(null);
      }
      setScreen("editor");
      if (!skipRehydrate) {
        restoreDraftMedia(rec, generation);
      }
    },
    [activeEntityId, allConnectedAccounts, cityDrafts, citySession, currentScope, initialPanelQuery, restoreDraftMedia, schedulableAccounts],
  );

  const handleNewDraft = useCallback((): void => {
    const fresh = makeBlankDraft(undefined, activeEntityId);
    setLocalDrafts((prev) => {
      const next = [fresh, ...prev];
      saveLocalDrafts(next);
      return next;
    });
    setActiveDeckSections([]);
    setSegmentCids([]);
    setCoverMedia(null);
    setAttachedMedia([]);
    setVideoMedia(null);
    setOverrides({});
    setExtraMedia([]);
    openDraftRecord(fresh);
  }, [activeEntityId, openDraftRecord]);

  useEffect(() => {
    newDraftRef.current = handleNewDraft;
  }, [handleNewDraft]);

  const appendSegmentPhotos = useCallback((cids: readonly string[]) => {
    if (composerFormat !== "short") return;
    setSegmentCids((prev) => {
      const next = [...prev];
      while (next.length <= activeSegmentIdx) next.push([]);
      next[activeSegmentIdx] = [...new Set([...(next[activeSegmentIdx] ?? []), ...cids])];
      return next;
    });
  }, [activeSegmentIdx, composerFormat]);

  const removeSegmentPhoto = (idx: number, cid?: string): void => {
    const next = segmentMedia.map((items, index) =>
      items.filter((item) => index !== idx || (cid && item.asset.cid !== cid)).map(({ asset }) => asset.cid));
    if (!cid) next.splice(idx, 1);
    const retained = new Set(next.flat());
    setSegmentCids(next);
    setAttachedMedia((prev) => prev.filter((item) => retained.has(item.asset.cid)));
    setCoverMedia((prev) => prev && retained.has(prev.asset.cid) ? prev : null);
  };

  const attachMaterialAsset = useCallback(
    async (item: CityMaterialItem, asCover: boolean): Promise<void> => {
      const generation = draftGeneration.current;
      const preview = item.kind === "image" && item.asset
        ? await resolveMaterialPreviewUrl(item, 640, citySession.cityHost).catch(() => null)
        : null;
      if (generation !== draftGeneration.current) return;
      if (item.kind === "image" && (!item.asset || !preview)) {
        showToast(t("studio.photoUnavailable"));
        return;
      }
      setSourceRefs((prev) => (prev.includes(item.ref) ? prev : [...prev, item.ref]));
      if (item.eventId) {
        setActiveEventId((prev) => prev || item.eventId || "");
      }
      if (item.kind === "image" && item.asset) {
        const entry: AttachedMediaItem = {
          asset: { ...item.asset, fromRef: item.ref },
          ...(preview ? { previewUrl: preview } : {}),
        };
        if (asCover) {
          setCoverMedia(entry);
          showToast(t("studio.coverUpdated"));
        } else {
          appendSegmentPhotos([item.asset.cid]);
          setAttachedMedia((prev) =>
            prev.some((m) => m.asset.cid === item.asset?.cid) ? prev : [...prev, entry],
          );
          if (composerFormat === "article" && preview) {
            const imgHtml = `<img src="${escapeHtml(preview)}" alt="${escapeHtml(item.asset.name)}" data-cid="${escapeHtml(item.asset.cid)}" /><p></p>`;
            if (editorRef.current) {
              editorRef.current.chain().focus().insertContent(imgHtml).run();
            } else {
              setBodyHtml((prev) => `${prev}${imgHtml}`);
            }
          }
          showToast(t("studio.photoAdded"));
        }
        return;
      }
      const text = item.inlineQuotes?.[0]?.text ?? item.excerpt ?? item.title;
      const author = item.inlineQuotes?.[0]?.speaker ?? item.authorName ?? "";
      const html = `<blockquote><p>${escapeHtml(text)}${author ? ` — ${escapeHtml(author)}` : ""}</p></blockquote><p></p>`;
      if (composerFormat === "article") {
        if (editorRef.current) {
          editorRef.current.chain().focus().insertContent(html).run();
        } else {
          setBodyHtml((prev) => `${prev}${html}`);
          setPlainText((prev) => `${prev}\n\n${text}`.trim());
        }
      } else {
        setShortSegments((prev) => {
          const next = [...prev];
          const targetIdx = Math.min(Math.max(0, activeSegmentIdx), next.length - 1);
          next[targetIdx] = `${next[targetIdx] ? `${next[targetIdx]}\n\n` : ""}${text}`;
          return next;
        });
      }
      showToast(t("studio.chapterClipped"));
    },
    [activeSegmentIdx, appendSegmentPhotos, citySession.cityHost, composerFormat, showToast, t],
  );

  const handleMakeQuoteCard = useCallback(
    async (item: CityMaterialItem): Promise<void> => {
      const quoteItem = item.inlineQuotes?.[0] ?? {
        speaker: item.authorName ?? activeEntityName,
        timeMs: 0,
        text: item.excerpt ?? item.title,
      };
      const cardAsset = await renderQuoteCardAsset({
        quote: quoteItem,
        eventTitle: item.eventTitle ?? activeEntityName,
        fromRef: item.ref,
      });
      let previewUrl: string | undefined;
      let storedAsset = cardAsset;
      if (cardAsset.source.kind === "inline") {
        previewUrl = await storeLocalMediaBytes(cardAsset.cid, cardAsset.source.bytes, "image/png");
        storedAsset = {
          ...cardAsset,
          source: { kind: "url", url: localMediaCacheUrl(cardAsset.cid) },
        };
      }
      setAttachedMedia((prev) => [
        ...prev,
        { asset: storedAsset, ...(previewUrl ? { previewUrl } : {}) },
      ]);
      setSourceRefs((prev) => (prev.includes(item.ref) ? prev : [...prev, item.ref]));
      showToast(t("studio.quoteCardAdded"));
    },
    [activeEntityName, showToast, t],
  );

  const handleConvertToArticle = useCallback(
    async (
      item: CityMaterialItem,
      preloaded?: PreloadedDeckContext,
      targetFormat: "article" | "short" = "article",
      requestedDraft?: CityDraftSummary,
    ): Promise<boolean> => {
      const matchedDraft =
        requestedDraft && requestedDraft.workKind !== "replay"
          ? requestedDraft
          : findMatchingCityDraftForDeck(item, cityDrafts);
      const importKind = resolveImportableWorkKind(item, matchedDraft);
      if (!importKind) {
        return false;
      }

      const toastKey =
        targetFormat === "short"
          ? "studio.recapToThreadLoaded"
          : importKind === "article"
            ? "studio.articleLoaded"
            : "studio.recapLoaded";

      const useStructuredOrDeckHydration = Boolean(
        (matchedDraft && hasStructuredCityArticle(matchedDraft)) ||
          (matchedDraft?.deckSections && matchedDraft.deckSections.length > 0) ||
          (matchedDraft?.deckArticles && Object.keys(matchedDraft.deckArticles).length > 0) ||
          resolveDeckSlideFileRef(item, matchedDraft),
      );

      if (useStructuredOrDeckHydration) {
        const generation = ++draftGeneration.current;
        const selectedLang = preloaded?.selectedLang || matchedDraft?.lang ||
          (matchedDraft?.deckManuscripts ? matchedDraft.articleLangs?.[0] ?? Object.keys(matchedDraft.deckManuscripts)[0] : undefined);
        const converted = await convertDeckToManuscript({
          item,
          ...(matchedDraft ? { matchedDraft } : {}),
          ...(selectedLang ? { selectedLang } : {}),
          ...(preloaded
            ? {
                preloadedChapters: preloaded.chapters,
                ...(preloaded.openedDeck ? { openedDeck: preloaded.openedDeck } : {}),
              }
            : {}),
          cityHost: citySession.cityHost,
          untitledFallback: t("studio.untitled"),
        }).catch(() => null);

        if (generation !== draftGeneration.current) return false;
        if (!converted) {
          showToast(t("studio.sourceUnavailable"));
          return false;
        }
        const selected = selectedLang && matchedDraft?.deckManuscripts?.[selectedLang]
          ? { ...matchedDraft, lang: selectedLang }
          : requestedDraft ?? (matchedDraft?.editionIds && selectedLang === matchedDraft.lang ? matchedDraft : undefined);
        const manuscript = selected?.lang ? selected.deckManuscripts?.[selected.lang] : undefined;
        const source = selected && cityDraftSource(selected, citySession);
        const resolvedEventId = item.eventId ?? matchedDraft?.eventId;
        const resolvedCreator = manuscript ? manuscript.creator : matchedDraft?.creator ?? item.creator;
        const resolvedCreditText = manuscript ? manuscript.creditText : matchedDraft?.creditText ?? item.creditText;
        const fresh: LocalDraftRecord = {
          id: "draft-" + crypto.randomUUID(),
          entityId: selected?.entityId ?? activeEntityId,
          ...(source ? { citySource: source } : {}),
          workKind: importKind,
          ...(resolvedCreator?.length ? { creator: resolvedCreator } : {}),
          ...(resolvedCreditText ? { creditText: resolvedCreditText } : {}),
          ...(resolvedEventId ? { eventId: resolvedEventId } : {}),
          format: targetFormat,
          title: converted.title,
          lead: converted.lead,
          bodyHtml: persistableBodyHtml(converted.bodyHtml),
          coverCid: converted.coverMedia?.asset.cid ?? null,
          media: persistentMedia(converted.attachedMedia),
          plainText: converted.plainText,
          shortSegments: converted.shortSegments,
          sourceRefs: [...new Set([...converted.sourceRefs, ...(matchedDraft?.fromRefs ?? [])])],
          ...(converted.coverMedia?.asset.fromRef ? { coverRef: converted.coverMedia.asset.fromRef } : {}),
          updatedAt: Date.now(),
        };

        setLocalDrafts((prev) => {
          const next = [fresh, ...prev];
          saveLocalDrafts(next);
          return next;
        });
        setCoverMedia(
          converted.coverMedia
            ? { asset: converted.coverMedia.asset, previewUrl: converted.coverMedia.previewUrl }
            : null,
        );
        setAttachedMedia(
          converted.attachedMedia.map((m) => ({ asset: m.asset, previewUrl: m.previewUrl })),
        );
        setVideoMedia(null);
        setOverrides({});
        setExtraMedia([]);
        setLightbox(null);
        openDraftRecord({ ...fresh, bodyHtml: converted.bodyHtml }, true);
        const opened = draftGeneration.current;
        showToast(t(toastKey));
        for (const m of converted.attachedMedia) {
          if (m.previewUrl.startsWith("http://") || m.previewUrl.startsWith("https://")) {
            void fetchCityThumbnail(m.asset.cid, m.asset.mime, 1280).then((blobUrl) => {
              if (!blobUrl || opened !== draftGeneration.current) return;
              setAttachedMedia((prev) =>
                prev.map((x) => (x.asset.cid === m.asset.cid ? { ...x, previewUrl: blobUrl } : x)),
              );
              setCoverMedia((prev) =>
                prev && prev.asset.cid === m.asset.cid ? { ...prev, previewUrl: blobUrl } : prev,
              );
              setBodyHtml((prevHtml) => prevHtml.replaceAll(m.previewUrl, blobUrl));
            });
          }
        }
        return true;
      }

      const cleanTitle = cleanMaterialTitle(matchedDraft?.title || item.title, t("studio.untitled"));
      const sourceProse = (matchedDraft?.plainText || item.excerpt || "").trim();
      const plain = sourceProse || cleanTitle;
      const { cleanHtml } = manuscriptToCleanHtml(plain, cleanTitle);
      const html = cleanHtml ? `${cleanHtml}<p></p>` : `${plainToHtml(plain)}<p></p>`;
      const plainParts = plain
        .split(/\n{2,}/)
        .map((s) => s.trim())
        .filter(Boolean);
      const fallbackEventId = item.eventId ?? matchedDraft?.eventId;
      const fallbackCreator = matchedDraft?.creator ?? item.creator;
      const fallbackCreditText = matchedDraft?.creditText ?? item.creditText;
      const fresh: LocalDraftRecord = {
        id: `draft-${Date.now()}`,
        entityId: activeEntityId,
        workKind: importKind,
        ...(fallbackCreator?.length ? { creator: fallbackCreator } : {}),
        ...(fallbackCreditText ? { creditText: fallbackCreditText } : {}),
        ...(fallbackEventId ? { eventId: fallbackEventId } : {}),
        format: targetFormat,
        title: cleanTitle,
        lead: matchedDraft?.lead || item.eventTitle || "",
        bodyHtml: html,
        plainText: plain,
        shortSegments: plainParts.length > 0 ? plainParts.slice(0, 6) : [plain],
        sourceRefs: [...new Set([item.ref, ...(matchedDraft?.fromRefs ?? [])])],
        updatedAt: Date.now(),
      };
      setLocalDrafts((prev) => {
        const next = [fresh, ...prev];
        saveLocalDrafts(next);
        return next;
      });
      setCoverMedia(null);
      setAttachedMedia([]);
      setVideoMedia(null);
      setOverrides({});
      setExtraMedia([]);
      setLightbox(null);
      openDraftRecord(fresh);
      if (item.asset && item.kind === "image") {
        await attachMaterialAsset(item, true);
      }
      showToast(t(toastKey));
      return true;
    },
    [activeEntityId, attachMaterialAsset, cityDrafts, citySession, openDraftRecord, showToast, t],
  );

  const handleOpenCityDraft = useCallback(
    (rawDraft: CityDraftSummary): void => {
      if (rawDraft.workKind === "replay") {
        return;
      }
      const lang = rawDraft.lang ?? rawDraft.articleLangs?.[0];
      const draft = lang && rawDraft.deckManuscripts?.[lang] ? { ...rawDraft, lang } : rawDraft;
      const source = cityDraftSource(draft, citySession);
      if (!source) {
        showToast(t("studio.sourceUnavailable"));
        return;
      }
      if (draft.entityId && !entities.some((e) => e.id === draft.entityId) && draft.entityId !== citySession.activeEntityId) {
        showToast(t("studio.sourceUnavailable"));
        return;
      }
      const needsDocSlideRender = Boolean(
        (draft.articleBlocks ?? []).some((b) => b.kind === "image" && b.slide !== undefined && !b.assetCids?.length) ||
          Object.values(draft.deckManuscripts ?? {}).some((ms) =>
            ms.blocks.some((b) => b.kind === "image" && b.slide !== undefined && !b.assetCids?.length),
          ),
      );
      const content = hasStructuredCityArticle(draft) ? cityArticleContent(draft, draft.lang) : undefined;
      if (content?.missingMedia && !needsDocSlideRender) {
        showToast(t("studio.sourceUnavailable"));
        return;
      }
      const inferredDraftWorkKind =
        draft.workKind ??
        (() => {
          const rk = resolveDraftWorkKind(draft);
          return rk === "post" || rk === "thread" ? undefined : rk;
        })();
      const saved = visibleDrafts.find((rec) => canReopenCityEdit(rec.citySource, draft, citySession));
      if (saved) {
        if (!saved.coverCid && content?.cover) {
          const escapedCid = content.cover.cid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const leadingFigureRe = new RegExp(
            `^\\s*<figure\\b[^>]*>(?:(?!<\\/figure>)[\\s\\S])*?\\bdata-cid=["']${escapedCid}["'][\\s\\S]*?<\\/figure>\\s*`,
            "i",
          );
          const leadingImgRe = new RegExp(
            `^\\s*<img\\b[^>]*\\bdata-cid=["']${escapedCid}["'][^>]*\\/?>\\s*`,
            "i",
          );
          const cleanedBody = saved.bodyHtml.replace(leadingFigureRe, "").replace(leadingImgRe, "");
          openDraftRecord({
            ...saved,
            bodyHtml: cleanedBody || saved.bodyHtml,
            coverCid: content.cover.cid,
            media: saved.media?.length ? saved.media : content.assets,
          });
          return;
        }
        openDraftRecord(saved);
        return;
      }
      if ((!content && (draft.deckSections?.length || draft.origin === "archive-deck")) || needsDocSlideRender) {
        const matches = materials.filter(
          (item) =>
            item.workKind !== "replay" &&
            (item.workKind === "recap" || item.workKind === "article" || item.kind === "deck") &&
            (item.ref === draft.id ||
              item.id === draft.id ||
              draft.fromRefs?.includes(item.ref) ||
              draft.fromRefs?.includes(item.id)),
        );
        const matchingMaterial =
          matches.find((m) => m.ref === draft.id || m.id === draft.id) ??
          (matches.length === 1 ? matches[0] : undefined);
        const resolvedDocAsset = draft.docAsset ?? matchingMaterial?.docAsset;
        const item: CityMaterialItem = matchingMaterial
          ? {
              ...matchingMaterial,
              ...(resolvedDocAsset ? { docAsset: resolvedDocAsset } : {}),
            }
          : {
              id: draft.id,
              ref: draft.id,
              pool: "archive",
              kind: "text",
              workKind: draft.workKind === "article" ? "article" : "recap",
              title: draft.title,
              ...(draft.eventId ? { eventId: draft.eventId } : {}),
              ...(resolvedDocAsset ? { docAsset: resolvedDocAsset } : {}),
              excerpt: draft.lead,
              deckPages: Math.max(draft.mediaCount, draft.deckSections?.length ?? 0),
            };
        void handleConvertToArticle(item, undefined, draft.format, draft);
        return;
      }
      const manuscript = content?.manuscript;
      const editionCreator = manuscript ? manuscript.creator : draft.creator;
      const editionCreditText = manuscript ? manuscript.creditText : draft.creditText;
      const editionText = manuscript
        ? manuscript.blocks.map((block) => block.text?.trim()).filter(Boolean).join("\n\n")
        : draft.plainText;
      const fallbackShortSegments =
        draft.format === "short" && !draft.segments?.length
          ? (() => {
              const parts = draft.plainText
                .split(/\n{2,}/)
                .map((s) => s.trim())
                .filter(Boolean);
              return parts.length > 0 ? parts : [draft.plainText];
            })()
          : [editionText];
      const rawAttachments = content
        ? {
            shortSegments: fallbackShortSegments,
            sourceRefs: content.sourceRefs,
            media: content.assets,
            coverCid: content.cover?.cid ?? null,
          }
        : cityDraftAttachments(draft, materials);
      if (!rawAttachments) {
        showToast(t("studio.sourceUnavailable"));
        return;
      }
      const attachments =
        "segmentCids" in rawAttachments && rawAttachments.segmentCids
          ? rawAttachments
          : { ...rawAttachments, shortSegments: fallbackShortSegments };
      const targetEntityId = draft.entityId ??
        entities.find((entity) => entity.kind === draft.owner && entity.id === activeEntityId)?.id ??
        entities.find((entity) => entity.kind === draft.owner)?.id ?? activeEntityId;
      openDraftRecord({
        id: "city-edit-" + crypto.randomUUID(),
        citySource: source,
        ...(inferredDraftWorkKind ? { workKind: inferredDraftWorkKind } : {}),
        ...(editionCreator?.length ? { creator: editionCreator } : {}),
        ...(editionCreditText ? { creditText: editionCreditText } : {}),
        ...(targetEntityId ? { entityId: targetEntityId } : {}),
        ...(draft.eventId ? { eventId: draft.eventId } : {}),
        format: draft.format,
        title: content?.title ?? draft.title,
        lead: content?.lead ?? draft.lead,
        bodyHtml: content?.bodyHtml || plainToHtml(editionText),
        plainText: editionText,
        ...attachments,
        updatedAt: draft.updatedAt,
      });
    },
    [activeEntityId, citySession, entities, handleConvertToArticle, materials, openDraftRecord, showToast, t, visibleDrafts],
  );

  const deepLinkOpenedRef = useRef(false);
  useEffect(() => {
    const target = pendingHandoffRef.current;
    if (!target || !currentScope || (target.scope && target.scope !== currentScope) || cityDrafts.length === 0) return;
    const pair = resolveVenueDraftPair(cityDrafts, target.draftId, target.eventId);
    if (!pair) {
      if (
        !target.draftId &&
        target.eventId &&
        cityDrafts.some((draft) => draft.workKind !== "replay" && draft.eventId === target.eventId)
      ) {
        pendingHandoffRef.current = null;
        setScreen("hub");
        setHubTab("drafts");
        showToast(t("studio.chooseSpeaker"));
      }
      return;
    }
    const lang = target.articleLang;
    if (lang && !pair.primary.deckManuscripts?.[lang] &&
      !(lang === pair.primary.lang && pair.primary.articleBlocks?.length)) {
      if (pair.primary.articleLangs?.includes(lang) && !pair.primary.deckArticles?.[lang]) {
        return;
      }
      pendingHandoffRef.current = null;
      showToast(t("studio.sourceUnavailable"));
      return;
    }
    pendingHandoffRef.current = null;
    deepLinkOpenedRef.current = true;
    handleOpenCityDraft(lang ? { ...pair.primary, lang } : pair.primary);
  }, [cityDrafts, currentScope, handleOpenCityDraft, showToast, t]);

  useEffect(() => {
    if (deepLinkOpenedRef.current) return;
    if (initialConvertId && materials.length > 0) {
      const target = materials.find((m) => m.id === initialConvertId || m.ref === initialConvertId);
      if (target) {
        deepLinkOpenedRef.current = true;
        void handleConvertToArticle(target).then((opened) => {
          if (opened && initialQuery.get("screen") === "distribute") {
            setScreen("distribute");
          }
        });
        return;
      }
    }
    if (initialOpenId && materials.length > 0) {
      const target = materials.find((m) => m.id === initialOpenId || m.ref === initialOpenId);
      if (target) {
        deepLinkOpenedRef.current = true;
        const siblings = materials.filter((m) => m.kind === target.kind);
        setLightbox({ item: target, siblings });
        return;
      }
    }
    if (!initialDraftQuery) return;
    const localHit = visibleDrafts.find((d) => d.id === initialDraftQuery);
    if (localHit && (!initialEventQuery || initialEventQuery === localHit.eventId)) {
      pendingHandoffRef.current = null;
      deepLinkOpenedRef.current = true;
      openDraftRecord(localHit);
    }
  }, [
    cityDrafts,
    handleConvertToArticle,
    handleOpenCityDraft,
    initialConvertId,
    initialDraftQuery,
    initialOpenId,
    initialEventQuery,
    visibleDrafts,
    materials,
    openDraftRecord,
  ]);

  const handleClipChapterText = useCallback(
    (text: string, item: CityMaterialItem): void => {
      const clean = text.trim();
      if (!clean) return;
      if (screen !== "editor") {
        const fresh: LocalDraftRecord = {
          id: `draft-${Date.now()}`,
          entityId: activeEntityId,
          format: "article",
          title: cleanMaterialTitle(item.title, ""),
          lead: item.eventTitle ?? "",
          bodyHtml: plainToHtml(clean),
          plainText: clean,
          shortSegments: [clean],
          sourceRefs: [item.ref],
          updatedAt: Date.now(),
        };
        setLocalDrafts((prev) => {
          const next = [fresh, ...prev];
          saveLocalDrafts(next);
          return next;
        });
        openDraftRecord(fresh);
        setLightbox(null);
        showToast(t("studio.chapterClipped"));
        return;
      }
      setSourceRefs((prev) => (prev.includes(item.ref) ? prev : [...prev, item.ref]));
      if (composerFormat === "article") {
        const html = plainToHtml(clean);
        if (editorRef.current) {
          editorRef.current.chain().focus().insertContent(html).run();
        } else {
          setBodyHtml((prev) => `${prev}${html}`);
          setPlainText((prev) => `${prev}\n\n${clean}`.trim());
        }
      } else {
        setShortSegments((prev) => {
          const next = [...prev];
          const last = next.length - 1;
          next[last] = `${next[last] ? `${next[last]}\n\n` : ""}${clean}`;
          return next;
        });
      }
      showToast(t("studio.chapterClipped"));
    },
    [activeEntityId, composerFormat, openDraftRecord, screen, showToast, t],
  );

  const handleInsertRenderedSlide = useCallback(
    (asset: AssetRef, previewUrl: string, item: CityMaterialItem): void => {
      const entry: AttachedMediaItem = { asset, previewUrl };
      const imgHtml = `<img src="${escapeHtml(previewUrl)}" alt="${escapeHtml(asset.name)}" data-cid="${escapeHtml(asset.cid)}" /><p></p>`;
      if (screen !== "editor") {
        const fresh: LocalDraftRecord = {
          ...makeBlankDraft(undefined, activeEntityId),
          ...(item.eventId ? { eventId: item.eventId } : {}),
          title: cleanMaterialTitle(item.title, ""),
          bodyHtml: persistableBodyHtml(imgHtml),
          sourceRefs: [item.ref],
          coverCid: asset.cid,
          media: [asset],
          ...(asset.fromRef ? { coverRef: asset.fromRef } : {}),
        };
        setLocalDrafts((prev) => {
          const next = [fresh, ...prev];
          saveLocalDrafts(next);
          return next;
        });
        setCoverMedia(entry);
        setAttachedMedia([entry]);
        setVideoMedia(null);
        setOverrides({});
        setLightbox(null);
        openDraftRecord({ ...fresh, bodyHtml: imgHtml }, true);
        showToast(t("studio.photoAdded"));
        return;
      }
      setSourceRefs((prev) => (prev.includes(item.ref) ? prev : [...prev, item.ref]));
      setAttachedMedia((prev) =>
        prev.some((m) => m.asset.cid === asset.cid) ? prev : [...prev, entry],
      );
      if (!coverMedia) {
        setCoverMedia(entry);
      }
      if (composerFormat === "article") {
        if (editorRef.current) {
          editorRef.current.chain().focus().insertContent(imgHtml).run();
        } else {
          setBodyHtml((prev) => `${prev}${imgHtml}`);
        }
      } else {
        appendSegmentPhotos([asset.cid]);
      }
      showToast(t("studio.photoAdded"));
    },
    [activeEntityId, appendSegmentPhotos, composerFormat, coverMedia, openDraftRecord, screen, showToast, t],
  );

  const handleWriteWithItems = useCallback(
    async (items: readonly CityMaterialItem[]): Promise<void> => {
      if (items.length === 0) return;
      const imageItems = items.filter((item) => item.kind === "image" && Boolean(item.asset));
      const textItems = items.filter((item) => item.kind !== "image" || !item.asset);

      const resolvedImages: AttachedMediaItem[] = [];
      for (const imgItem of imageItems) {
        if (!imgItem.asset) continue;
        const preview = (await resolveMaterialPreviewUrl(imgItem, 1280, citySession.cityHost)) ?? undefined;
        resolvedImages.push({
          asset: { ...imgItem.asset, fromRef: imgItem.ref },
          ...(preview ? { previewUrl: preview } : {}),
        });
      }

      const coverEntry = resolvedImages[0] ?? null;
      const inlineImages = resolvedImages.length > 1 ? resolvedImages.slice(1) : textItems.length === 0 ? resolvedImages : [];

      const textBlocks: Array<{ readonly html: string; readonly plain: string }> = [];
      for (const item of textItems) {
        if (item.inlineQuotes && item.inlineQuotes.length > 0) {
          for (const q of item.inlineQuotes) {
            const cite = [q.speaker, q.timeLabel].filter(Boolean).join(" · ");
            textBlocks.push({
              html: `<blockquote><p>${escapeHtml(q.text)}${cite ? ` — ${escapeHtml(cite)}` : ""}</p></blockquote>`,
              plain: q.text,
            });
          }
        } else {
          const text = (item.excerpt ?? item.title).trim();
          if (text) {
            textBlocks.push({
              html: `<p>${escapeHtml(text)}</p>`,
              plain: text,
            });
          }
        }
      }

      const htmlParts: string[] = [];
      const plainParts: string[] = [];

      if (textBlocks.length > 0) {
        const imgBuckets = new Map<number, string[]>();
        for (let i = 0; i < inlineImages.length; i += 1) {
          const entry = inlineImages[i];
          if (!entry) continue;
          const srcAttr = entry.previewUrl ? ` src="${escapeHtml(entry.previewUrl)}"` : "";
          const tag = `<img${srcAttr} alt="${escapeHtml(entry.asset.name)}" data-cid="${escapeHtml(entry.asset.cid)}" />`;
          const targetBlock = Math.min(
            textBlocks.length - 1,
            Math.floor((i * textBlocks.length) / inlineImages.length),
          );
          const list = imgBuckets.get(targetBlock) ?? [];
          list.push(tag);
          imgBuckets.set(targetBlock, list);
        }
        for (let b = 0; b < textBlocks.length; b += 1) {
          const blk = textBlocks[b];
          if (blk) {
            htmlParts.push(blk.html);
            plainParts.push(blk.plain);
          }
          const imgs = imgBuckets.get(b);
          if (imgs) htmlParts.push(...imgs);
        }
      } else {
        for (const entry of inlineImages) {
          const srcAttr = entry.previewUrl ? ` src="${escapeHtml(entry.previewUrl)}"` : "";
          htmlParts.push(`<img${srcAttr} alt="${escapeHtml(entry.asset.name)}" data-cid="${escapeHtml(entry.asset.cid)}" />`);
        }
      }

      const firstTitleSource = textItems[0] ?? items[0];
      const derivedTitle = firstTitleSource ? cleanMaterialTitle(firstTitleSource.title, "") : "";
      const derivedEventId = items.find((m) => Boolean(m.eventId))?.eventId;
      const refs = [...new Set(items.map((m) => m.ref))];
      const bodyCombined = htmlParts.length > 0 ? `${htmlParts.join("")}<p></p>` : "";
      const plainCombined = plainParts.join("\n\n");

      const fresh: LocalDraftRecord = {
        ...makeBlankDraft(undefined, activeEntityId),
        ...(derivedEventId ? { eventId: derivedEventId } : {}),
        title: derivedTitle,
        bodyHtml: persistableBodyHtml(bodyCombined),
        plainText: plainCombined,
        shortSegments: plainParts.length > 0 ? plainParts : [""],
        sourceRefs: refs,
        coverCid: coverEntry?.asset.cid ?? null,
        media: resolvedImages.map((m) => m.asset),
        ...(coverEntry?.asset.fromRef ? { coverRef: coverEntry.asset.fromRef } : {}),
      };

      setLocalDrafts((prev) => {
        const next = [fresh, ...prev];
        saveLocalDrafts(next);
        return next;
      });
      setCoverMedia(coverEntry);
      setAttachedMedia(resolvedImages);
      setVideoMedia(null);
      setOverrides({});
      setExtraMedia([]);
      setLightbox(null);
      openDraftRecord({ ...fresh, bodyHtml: bodyCombined }, true);
      setPickedIds([]);
    },
    [activeEntityId, citySession.cityHost, openDraftRecord],
  );

  const handleLocalImageUpload = useCallback(
    async (files: FileList | null, asCoverOnly = false, key?: string): Promise<void> => {
      if (!files || files.length === 0) return;
      const generation = draftGeneration.current;
      const photoGeneration = distributionPhotoGeneration.current;
      const added: AttachedMediaItem[] = [];
      for (const file of Array.from(files)) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const cid = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const mime = file.type || "image/jpeg";
        const previewUrl = await storeLocalMediaBytes(cid, bytes, mime);
        const asset: AssetRef = {
          cid,
          name: file.name,
          mime,
          size: bytes.byteLength,
          origin: "local",
          source: { kind: "url", url: localMediaCacheUrl(cid) },
        };
        added.push({ asset, previewUrl });
      }
      if (generation !== draftGeneration.current) return;
      if (key) {
        if (photoGeneration !== distributionPhotoGeneration.current) return;
        setExtraMedia((prev) => [...prev, ...added]);
        setOverrides((prev) => ({
          ...prev,
          [key]: {
            ...prev[key],
            mode: "customized",
            extraAssets: [...(prev[key]?.extraAssets ?? []), ...added.map(({ asset }) => asset)],
          },
        }));
        showToast(t("studio.photoAdded"));
        return;
      }
      if (!asCoverOnly) appendSegmentPhotos(added.map(({ asset }) => asset.cid));
      setAttachedMedia((prev) => [...prev, ...added]);
      if (asCoverOnly && added[0]) {
        setCoverMedia(added[0]);
        showToast(t("studio.coverUpdated"));
        return;
      }
      if (!coverMedia && added[0]) setCoverMedia(added[0]);
      if (screen === "editor" && composerFormat === "article") {
        const inlineHtml = added
          .filter((item) => Boolean(item.previewUrl))
          .map(
            (item) =>
              `<img src="${escapeHtml(item.previewUrl ?? "")}" alt="${escapeHtml(item.asset.name)}" data-cid="${escapeHtml(item.asset.cid)}" /><p></p>`,
          )
          .join("");
        if (inlineHtml) {
          if (editorRef.current) {
            editorRef.current.chain().focus().insertContent(inlineHtml).run();
          } else {
            setBodyHtml((prev) => `${prev}${inlineHtml}`);
          }
        }
      }
      showToast(t("studio.photoAdded"));
    },
    [composerFormat, coverMedia, screen, showToast, t],
  );

  const handleLocalVideoUpload = useCallback(async (files: FileList | null): Promise<void> => {
    const file = files?.[0];
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const asset: AssetRef = {
      cid: `local-vid-${Date.now()}`,
      name: file.name,
      mime: file.type || "video/mp4",
      size: bytes.byteLength,
      origin: "local",
      source: { kind: "inline", bytes },
    };
    setVideoMedia({ asset, previewUrl: URL.createObjectURL(file) });
  }, []);

  const editionDraft = useMemo(() => {
    if (!activeSource || activeDraftEntityId !== activeEntityId) return;
    const source = cityDrafts.find((draft) => canReopenCityEdit(activeSource, draft, citySession, true));
    return source && activeSource.lang && source.deckManuscripts?.[activeSource.lang]
      ? { ...source, lang: activeSource.lang } : source;
  }, [activeDraftEntityId, activeEntityId, activeSource, cityDrafts, citySession]);

  const currentWork: PublishWork = useMemo(() => {
    if (composerFormat === "video" && videoMedia) {
      return {
        kind: "video",
        title: title || t("studio.untitled"),
        description: lead || plainText,
        video: videoMedia.asset,
        ...(coverMedia ? { coverHorizontal: coverMedia.asset } : {}),
        tags: [],
      };
    }
    const allAssets = attachedMedia.map((m) => m.asset).filter((asset) =>
      !activeSource?.structured || bodyHtml.includes('data-cid="' + escapeHtml(asset.cid) + '"'));
    const { cleanHtml: fallbackHtml } = manuscriptToCleanHtml(plainText, title);
    const extracted = extractInlineFiguresFromHtml({
      rawHtml: bodyHtml,
      fallbackHtml,
      attachedMedia: allAssets,
      ...(coverMedia ? { coverAsset: coverMedia.asset } : {}),
      cityHost: citySession.cityHost,
    });
    const builtSegments: readonly ShortSegment[] = (composerFormat === "carousel" ? [plainText || title] : shortSegments)
      .map((txt, idx) => ({
        text: segmentCids.length ? txt : txt.trim() || (idx === 0 ? title : ""),
        media: composerFormat === "short" && !activeSource?.structured
          ? (segmentMedia[idx] ?? []).map(({ asset }) => asset)
          : idx === 0 ? allAssets : [],
        ...(idx === 0 && sourceRefs.length > 0 ? { fromRefs: sourceRefs } : {}),
      }))
      .filter((s) => s.text.length > 0 || s.media.length > 0);
    const nonEmptySegments: readonly ShortSegment[] =
      builtSegments.length > 0 ? builtSegments : [{ text: title || lead, media: allAssets }];

    const manuscript = editionDraft?.lang ? editionDraft.deckManuscripts?.[editionDraft.lang] : undefined;
    const subtitle = manuscript ? manuscript.subtitle : editionDraft?.subtitle;
    const articleWork: ArticleWork = {
      kind: "article",
      ...(activeWorkKind ? { workKind: activeWorkKind } : {}),
      title: title || t("studio.untitled"),
      ...(subtitle ? { subtitle } : {}),
      ...(lead ? { lead } : {}),
      ...(coverMedia ? { cover: coverMedia.asset } : {}),
      cleanHtml: extracted.cleanHtml || fallbackHtml,
      plainText,
      links: [],
      figures: extracted.figures,
      ...(activeDeckSections.length > 0 ? { deckSections: activeDeckSections } : {}),
      ...(composerFormat !== "article" && !(activeSource?.edition || activeSource?.lang) && nonEmptySegments.some((s) => s.text.length > 0)
        ? { shortSegments: nonEmptySegments } : {}),
    };

    if (composerFormat === "short" || composerFormat === "carousel") {
      return {
        kind: "short",
        ...(activeWorkKind ? { workKind: activeWorkKind } : {}),
        ...(title ? { title } : {}),
        segments: nonEmptySegments,
        tags: [],
        ...(title.trim() || plainText.trim() ? { pairedArticle: articleWork } : {}),
      };
    }

    return articleWork;
  }, [
    activeDeckSections,
    editionDraft,
    activeSource,
    activeWorkKind,
    attachedMedia,
    bodyHtml,
    citySession.cityHost,
    composerFormat,
    coverMedia,
    lead,
    plainText,
    segmentMedia,
    segmentCids,
    shortSegments,
    sourceRefs,
    t,
    title,
    videoMedia,
  ]);

  const editions = useMemo(() => screen === "distribute" ? editionChoices(editionDraft, cityDrafts, currentWork) : [],
    [cityDrafts, currentWork, editionDraft, screen]);
  const sourceUnavailable = Boolean(activeSource && (
    (!editionDraft && (activeSource.lang || activeSource.edition || activeSource.workKind === "recap" || editionKeys.size)) ||
    (editionDraft && !editions.length && (editionDraft.targetEditions || editionDraft.editionIds ||
      Object.keys(editionDraft.deckManuscripts ?? {}).length > 1))
  ));
  const { targetEditions, reusable } = useMemo(() => {
    const targetEditions = new Map<string, TargetEdition | null>();
    const reusable = new Set<string>();
    const base = editions[0];
    for (const account of deliveryAccounts) {
      const chosen = editionKeys.get(account.id);
      const assigned = chosen === undefined
        ? assignedEdition(editionDraft, editions, account)
        : editions.find((item) => editionKey(item) === chosen) ?? null;
      const edition = assigned === undefined ? base : assigned;
      if (edition === undefined) continue;
      const shared = edition && base && edition !== base ? withSharedFigures(edition, base) : undefined;
      if (shared) reusable.add(account.id);
      targetEditions.set(account.id, shareFigures && shared ? shared : edition);
    }
    return { targetEditions, reusable };
  }, [deliveryAccounts, editionDraft, editionKeys, editions, shareFigures]);

  useEffect(() => {
    if (screen !== "distribute" || !targetEditions.size) return;
    setEditionKeys((prev) => {
      const next = new Map(prev);
      for (const [id, edition] of targetEditions) {
        if (!prev.has(id)) next.set(id, edition && editionKey(edition));
      }
      return next.size === prev.size ? prev : next;
    });
  }, [screen, targetEditions]);

  const clearEditionOverrides = (ids: ReadonlySet<string>): void => {
    distributionPhotoGeneration.current += 1;
    const changed = deliveryAccounts.filter((acc) => ids.has(acc.id)).map(accountOverrideKey);
    setOverrides((prev) => {
      const next = { ...prev };
      for (const key of changed) delete next[key];
      return next;
    });
  };

  const official = useOfficialDrafts(citySession, schedulableAccounts, deliveryAccounts, activeEntityId,
    activeSource?.lang && !activeSource.edition ? JSON.stringify([activeSource.draftId, activeSource.lang]) :
      activeCityDraftId ?? activeDraftId, deliveries,
      isPreviousArticle(priorArticles, activeCityDraftId ?? activeDraftId, activeSource?.scope), targetEditions);
  const useApi = Boolean(citySession.xDraftApi || Object.keys(official.statuses).length ||
    (activeSource && isPreviousArticle(priorArticles, activeSource.draftId, activeSource.scope)));
  const handleStartDelivery = useCallback(
    async (rawTargetAccounts: readonly ConnectedChannelAccount[], resume = false): Promise<void> => {
      if (rawTargetAccounts.length === 0) return;
      const targetAccounts = rawTargetAccounts.map((acc) => coerceAccountForWorkKind(acc, activeWorkKind));
      if (targetAccounts.some((acc) => isPolDraftRow(acc.id) && (
        !citySession.xDraftApi || acc.defaultChannel !== "x-article" || !selectedAccountIds.includes(acc.id)
      ))) return;
      if (sourceUnavailable || targetAccounts.some((acc) => targetEditions.get(acc.id) === null)) {
        showToast(t(sourceUnavailable ? "dist.sourceUnavailable" : "dist.pickEdition"));
        return;
      }
      if (targetAccounts.some((acc) => targetEditions.has(acc.id) && !acc.handle.trim() && !acc.subtarget?.trim())) {
        showToast(t("dist.bindAccount"));
        return;
      }
      const generation = draftGeneration.current;
      const channels = targetAccounts.filter((acc) =>
        acc.defaultChannel !== "x-article" || official.direct.has(acc.id)).map((acc) => acc.defaultChannel);
      if (
        activeSource &&
        (activeSource.scope !== currentScope ||
          activeDraftEntityId !== activeEntityId)
      ) {
        showToast(t("studio.sourceChanged"));
        return;
      }
      const granted = !channels.length || await requestChannelHostPermissions(channels);
      if (!granted) showToast(t("dist.permDeclined"));
      const liveSessions = granted && channels.length ? await refreshSessions() : {};
      if (generation !== draftGeneration.current) return;
      const canonical = !activeSource?.edition && !targetEditions.size && channels.includes("substack") ? "substack" : undefined;
      const mergedOverrides: Record<ChannelId, ChannelOverride> = {};
      const targets = targetAccounts.map((acc): DeliveryTarget => {
        const channel = acc.defaultChannel;
        const base = overrides[accountOverrideKey(acc)];
        const relays = Boolean(canonical && channel !== canonical);
        if (base || relays) {
          mergedOverrides[acc.id] = {
            mode: "synced",
            ...base,
            ...(relays && canonical ? { appendCanonicalFrom: canonical } : {}),
          };
        }
        const saved = channel === "x-article" ? official.statuses[acc.id] : undefined;
        const edition = saved?.edition && (saved.state === "created" || saved.state === "unknown")
          ? saved.edition : targetEditions.get(acc.id);
        const destinationSubtarget = edition ? acc.subtarget : base?.destinationSubtarget || acc.subtarget;
        return {
          id: acc.id,
          channel,
          ...(channel === "x-article" && acc.kind === "delegated" ? { xDelegated: true } : {}),
          ...(edition ? { edition } : {}),
          ...(acc.handle ? { expectedHandle: acc.handle } : {}),
          ...(destinationSubtarget ? { destinationSubtarget } : {}),
        };
      });

      const job: PublishJob = {
        jobId: `job-${Date.now()}`,
        origin: "extension",
        surface: "studio",
        cityHost: citySession.cityHost,
        ...(citySession.cityDid && !activeEntityId.startsWith("local-entity:") ? { cityDid: citySession.cityDid } : {}),
        authorDid: citySession.viewerDid || "did:zu:local",
        entityId: activeDraftEntityId ?? activeEntityId,
        owner: activeSource?.owner ?? activeEntity?.kind ?? citySession.activeEntityKind,
        draftId: activeCityDraftId ?? activeDraftId,
        ...(activeSource ? { sourceRevision: activeSource.revision } : {}),
        ...(activeEventId ? { eventId: activeEventId } : {}),
        ...(sourceRefs.length > 0 ? { sourceRefs } : {}),
        ...(activeWorkKind ? { workKind: activeWorkKind } : {}),
        ...(activeCreator?.length ? { creator: activeCreator } : {}),
        ...(activeCreditText ? { creditText: activeCreditText } : {}),
        contentCid: `draft-${activeCityDraftId ?? activeDraftId}-${Date.now()}`,
        ...(canonical ? { canonicalSourceChannel: canonical } : {}),
        targets,
        work: currentWork,
        ...(Object.keys(mergedOverrides).length > 0 ? { overrides: mergedOverrides } : {}),
      };
      if (!validTargetEditions(job)) {
        showToast(t("dist.bindAccount"));
        return;
      }
      const { approved: direct, outcomes } = await official.save(job, resume, () => generation === draftGeneration.current, granted);
      if (!granted || generation !== draftGeneration.current) {
        official.rollback(job, direct);
        return;
      }
      const browserTargets = targets.filter((target) => target.channel !== "x-article" || direct.has(target.id));
      if (!browserTargets.length) {
        const values = [...outcomes.values()];
        const failed = values.find((item) => item.state === "failed");
        if (failed) showToast(failed.detail || t("dist.xFailed"));
        else if (values.some((item) => item.state === "unknown")) showToast(t("dist.xUnknown"));
        else if (values.some((item) => item.state === "review")) showToast(t("dist.xReview"));
        return;
      }
      for (const target of browserTargets) {
        const adapter = getComposerAdapter(target.channel);
        if (!adapter) {
          official.rollback(job, direct);
          showToast(t("dist.prepareFailed"));
          return;
        }
        const session = liveSessions[target.channel];
        const issue = runChannelPreflight({ job, target, adapter, ...(session ? { session } : {}) })
          .find((item) => item.code !== "account-mismatch");
        if (issue) {
          official.rollback(job, direct);
          showToast(preflightText(issue, adapter.label, t));
          return;
        }
      }
      let preparedJob: PublishJob;
      try {
        preparedJob = await prepareSlideImages({
          ...job, targets: browserTargets, ...(direct.size ? { directXArticles: true } : {}),
        });
      } catch (err) {
        official.rollback(job, direct);
        throw err;
      }
      if (generation !== draftGeneration.current) {
        official.rollback(job, direct);
        return;
      }
      setClosedRunId("");
      const started = await updateDeliveries({ type: "START_DELIVERY", job: preparedJob });
      if (generation !== draftGeneration.current) {
        if (!started) official.rollback(job, direct);
        return;
      }
      if (started) {
        showToast(t("studio.prepareDrafts", { count: browserTargets.length }));
      } else {
        official.rollback(job, direct);
        showToast(t("studio.loadExtHint"));
      }
    },
    [
      activeCityDraftId,
      activeCreator,
      activeCreditText,
      official.rollback,
      official.save,
      selectedAccountIds,
      official.direct,
      official.statuses,
      sourceUnavailable,
      targetEditions,
      activeSource,
      activeWorkKind,
      activeEntity,
      activeDraftEntityId,
      currentScope,
      citySession,
      activeDraftId,
      activeEntityId,
      activeEventId,
      citySession.cityHost,
      citySession.viewerDid,
      currentWork,
      overrides,
      refreshSessions,
      showToast,
      sourceRefs,
      t,
      updateDeliveries,
    ],
  );

  const selectedAccountsForSchedule = useMemo(
    () => effectiveConnectedAccounts.filter((acc) => selectedAccountIds.includes(acc.id)),
    [effectiveConnectedAccounts, selectedAccountIds],
  );

  const matchedSchedulable = useMemo(
    () => matchSchedulableTargets(selectedAccountsForSchedule, schedulableAccounts, activeEntityId, activeWorkKind),
    [activeEntityId, activeWorkKind, schedulableAccounts, selectedAccountsForSchedule],
  );

  const handleScheduleOnServer = useCallback(
    async (runAtMs: number): Promise<void> => {
      if (scheduling || sourceUnavailable || targetEditions.size || matchedSchedulable.length === 0) return;
      if (runAtMs <= Date.now()) {
        showToast(t("dist.scheduleFutureErr"));
        return;
      }
      if (activeSource && (activeSource.scope !== currentScope || activeDraftEntityId !== activeEntityId)) {
        showToast(t("studio.sourceChanged"));
        return;
      }
      for (const { account } of matchedSchedulable) {
        const adapter = getComposerAdapter(account.defaultChannel);
        if (!adapter) return;
        const issue = previewDelivery(currentWork, adapter, overrides[accountOverrideKey(account)]).issues[0];
        if (issue) {
          showToast(preflightText(issue, adapter.label, t));
          return;
        }
      }
      const generation = draftGeneration.current;
      setScheduling(true);
      try {
        const requests = await buildServerScheduleRequests({
          session: citySession,
          runAt: runAtMs,
          ...(title.trim() ? { title: title.trim() } : {}),
          ...(activeEventId ? { eventId: activeEventId } : {}),
          ...(sourceRefs.length > 0 ? { sourceRefs } : {}),
          ...(activeWorkKind ? { workKind: activeWorkKind } : {}),
          ...(activeCreator?.length ? { creator: activeCreator } : {}),
          ...(activeCreditText ? { creditText: activeCreditText } : {}),
          work: currentWork,
          overrides: Object.fromEntries(matchedSchedulable.flatMap(({ account }) => {
            const entry = overrides[accountOverrideKey(account)];
            return entry ? [[account.id, entry]] : [];
          })),
          matched: matchedSchedulable,
        });
        let count = 0;
        for (const req of requests) {
          if (generation !== draftGeneration.current) {
            showToast(t("studio.sourceChanged"));
            return;
          }
          const res = await schedulePostOnCityServer(req);
          if (res.ok) count += res.scheduled.sentCount;
          if (!res.ok || res.scheduled.errors.length || !res.scheduled.sentCount) {
            const error = res.ok ? res.scheduled.errors[0] ?? t("dist.prepareFailed") : res.error;
            showToast(count ? t("dist.scheduledOk", { count }) + " · " + error : error);
            return;
          }
        }
        showToast(t("dist.scheduledOk", { count }));
      } catch {
        showToast(t("dist.prepareFailed"));
      } finally {
        setScheduling(false);
      }
    },
    [
      activeCreator,
      activeCreditText,
      activeEventId,
      activeWorkKind,
      citySession,
      currentWork,
      activeSource,
      activeDraftEntityId,
      activeEntityId,
      currentScope,
      matchedSchedulable,
      sourceUnavailable,
      targetEditions,
      overrides,
      scheduling,
      showToast,
      sourceRefs,
      t,
      title,
    ],
  );

  const handleRequestSuggestions = useCallback(async (): Promise<void> => {
    if (suggesting) return;
    if (!plainText.trim() && !title.trim()) return;
    setSuggesting(true);
    try {
      const usedCids = [
        ...(coverMedia ? [coverMedia.asset.cid] : []),
        ...attachedMedia.map((m) => m.asset.cid),
      ];
      const res = await requestCityEditorialSuggestions({
        cityHost: citySession.cityHost,
        ...(citySession.cityDid ? { cityDid: citySession.cityDid } : {}),
        viewerDid: citySession.viewerDid || "did:zu:local",
        ...(title.trim() ? { title: title.trim() } : {}),
        plainText,
        ...(activeEventId ? { eventId: activeEventId } : {}),
        usedCids,
        ...(sourceRefs.length > 0 ? { fromRefs: sourceRefs } : {}),
      });
      if (!res.ok) {
        showToast(res.error);
        return;
      }
      const existing = manuscript.snapshot().suggestions;
      let added = 0;
      for (const item of res.suggestions) {
        const dup = existing.some(
          (prev) =>
            prev.kind === item.kind &&
            prev.targetText === item.targetText &&
            prev.figureCid === item.figureCid,
        );
        if (!dup) {
          manuscript.proposeSuggestion(item);
          added += 1;
        }
      }
      setSuggestions(manuscript.snapshot().suggestions);
      showToast(added > 0 ? t("suggest.readyCount", { count: added }) : t("suggest.noneNew"));
    } finally {
      setSuggesting(false);
    }
  }, [
    activeEventId,
    attachedMedia,
    citySession.cityDid,
    citySession.cityHost,
    citySession.viewerDid,
    coverMedia,
    manuscript,
    plainText,
    showToast,
    sourceRefs,
    suggesting,
    t,
    title,
  ]);

  const handleConnectCity = useCallback(async (): Promise<void> => {
    const ok = await openCityLoginTab();
    showToast(ok ? t("city.openedLogin") : t("city.standaloneHint"));
  }, [showToast, t]);

  const handleRefreshCity = useCallback(async (): Promise<void> => {
    showToast(t("city.syncing"));
    const res = await refreshCityBridgeState();
    if (!res.runtimeAvailable) {
      showToast(t("city.standaloneHint"));
      return;
    }
    applyCityBundle(res.bundle);
    setCityConnected(res.connected);
    showToast(
      res.connected
        ? t("city.syncedNow", { count: res.bundle.materials.length })
        : t("city.needTab"),
    );
  }, [applyCityBundle, showToast, t]);

  const handleCopyText = useCallback(
    async (text: string, msg: string): Promise<void> => {
      try {
        await navigator.clipboard.writeText(text);
        showToast(msg);
      } catch {
        showToast(msg);
      }
    },
    [showToast],
  );

  const handleCopyRich = useCallback(
    async (html: string, plain: string, msg: string): Promise<void> => {
      const wrote = await writeRichClipboard(html, plain);
      showToast(wrote ? msg : t("dist.copyFailed"));
    },
    [showToast, t],
  );

  const togglePick = useCallback((item: CityMaterialItem): void => {
    setPickedIds((prev) =>
      prev.includes(item.id) ? prev.filter((id) => id !== item.id) : [...prev, item.id],
    );
  }, []);

  const drawerCategoryMaterials = useMemo(() => {
    const q = drawerQuery.trim().toLowerCase();
    return materials.filter((item) => {
      if (!matchesArchiveAssetTab(item, drawerAssetTab, cityDrafts)) return false;
      if (!q) return true;
      return `${item.title} ${item.excerpt ?? ""} ${item.eventTitle ?? ""}`.toLowerCase().includes(q);
    });
  }, [cityDrafts, drawerAssetTab, drawerQuery, materials]);

  const drawerMaterials = useMemo(() => {
    return [...drawerCategoryMaterials]
      .filter((item) => {
        if (drawerEventFilter !== "all" && item.eventId !== drawerEventFilter) return false;
        if (!matchMaterialDateFilter(item.at, drawerSelectedDate, drawerDatePreset)) return false;
        return true;
      })
      .sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  }, [drawerCategoryMaterials, drawerDatePreset, drawerEventFilter, drawerSelectedDate]);

  const usedMaterialsForCurrent = useMemo(() => {
    const refSet = new Set(sourceRefs);
    return materials.filter((m) => refSet.has(m.ref) || refSet.has(m.id));
  }, [materials, sourceRefs]);

  const localDraftItems: readonly LocalDraftListItem[] = useMemo(
    () =>
      visibleDrafts.map((d) => {
        const wk = d.workKind ?? d.citySource?.workKind;
        const cr = d.creator ?? d.citySource?.creator;
        const ct = d.creditText ?? d.citySource?.creditText;
        return {
          id: d.id,
          ...(d.citySource ? { sourceDraftId: d.citySource.draftId, sourceRevision: d.citySource.revision } : {}),
          ...(d.citySource?.edition ? { edition: d.citySource.edition } : {}),
          ...(d.citySource?.lang ? { lang: d.citySource.lang } : {}),
          ...(wk ? { workKind: wk } : {}),
          ...(cr && cr.length > 0 ? { creator: cr } : {}),
          ...(ct ? { creditText: ct } : {}),
          ...(d.entityId ? { entityId: d.entityId } : {}),
          ...(d.eventId ? { eventId: d.eventId } : {}),
          format: d.format,
          title: d.title,
          lead: d.lead,
          plainText: d.plainText,
          segmentCount: d.shortSegments.filter((s) => s.trim().length > 0).length || 1,
          fromRefs: d.sourceRefs,
          updatedAt: d.updatedAt,
        };
      }),
    [visibleDrafts],
  );

  const readMinutes = Math.max(1, Math.round(plainText.trim().length / 360));
  const activeAttribution = useMemo(
    () =>
      formatCreatorAttribution(
        {
          ...(activeWorkKind ? { workKind: activeWorkKind } : {}),
          ...(activeCreator ? { creator: activeCreator } : {}),
          ...(activeCreditText ? { creditText: activeCreditText } : {}),
        },
        locale,
        { includeCreditText: false },
      ),
    [activeCreator, activeCreditText, activeWorkKind, locale],
  );
  const fullAttribution = useMemo(
    () =>
      formatCreatorAttribution(
        {
          ...(activeWorkKind ? { workKind: activeWorkKind } : {}),
          ...(activeCreator ? { creator: activeCreator } : {}),
          ...(activeCreditText ? { creditText: activeCreditText } : {}),
        },
        locale,
      ),
    [activeCreator, activeCreditText, activeWorkKind, locale],
  );

  return (
    <div>
      <input
        ref={coverInputRef}
        type="file"
        accept="image/*"
        style={{ display: "none" }}
        onChange={(ev) => {
          void handleLocalImageUpload(ev.target.files, true);
          ev.target.value = "";
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        style={{ display: "none" }}
        onChange={(ev) => {
          const key = distributionPhotoKey.current;
          distributionPhotoKey.current = "";
          void handleLocalImageUpload(ev.target.files, false, screen === "distribute" ? key : undefined);
          ev.target.value = "";
        }}
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*"
        style={{ display: "none" }}
        onChange={(ev) => {
          void handleLocalVideoUpload(ev.target.files);
          ev.target.value = "";
        }}
      />

      {screen === "hub" ? (
        <WorkspaceHub
          locale={locale}
          activeTab={hubTab}
          {...(initialEventQuery ? { initialEventId: initialEventQuery } : {})}
          {...(initialAssetCategory ? { initialAssetCategory } : {})}
          cityConnected={cityConnected}
          session={citySession}
          entities={entities}
          activeEntityId={activeEntityId}
          events={events}
          localDrafts={localDraftItems}
          cityDrafts={cityDrafts}
          posted={postedNotes}
          materials={materials}
          pickedIds={pickedIds}
          langToggleLabel={t("lang.toggle")}
          t={t}
          onChangeTab={setHubTab}
          onToggleLocale={toggleLocale}
          onSelectEntity={setActiveEntityId}
          onCreateLocalEntity={handleCreateLocalEntity}
          onDeleteLocalEntity={handleDeleteLocalEntity}
          onConnectCity={() => void handleConnectCity()}
          onRefreshCity={() => void handleRefreshCity()}
          onNewDraft={handleNewDraft}
          onOpenLocalDraft={(id) => {
            const hit = visibleDrafts.find((d) => d.id === id);
            if (hit) openDraftRecord(hit);
          }}
          onDeleteLocalDraft={(id) => {
            setLocalDrafts((prev) => {
              const next = prev.filter((d) => d.id !== id);
              saveLocalDrafts(next);
              return next;
            });
          }}
          onOpenCityDraft={handleOpenCityDraft}
          onRepostPublished={(note) => {
            const rec: LocalDraftRecord = {
              id: `repost-${Date.now()}`,
              entityId: activeEntityId,
              format: "article",
              title: note.title,
              lead: note.excerpt,
              bodyHtml: plainToHtml(note.excerpt),
              plainText: note.excerpt,
              shortSegments: [note.excerpt],
              sourceRefs: [...(note.fromRefs ?? [])],
              updatedAt: Date.now(),
            };
            openDraftRecord(rec);
            setScreen("distribute");
          }}
          onCopyLinks={(urls) =>
            void handleCopyText(urls.join("\n"), t("hub.linksCopied", { count: urls.length }))
          }
          onOpenLightbox={(item, siblings) => setLightbox({ item, siblings })}
          onTogglePick={togglePick}
          onClearPick={() => setPickedIds([])}
          onWriteWithPicked={() => {
            const chosen = pickedIds
              .map((id) => materials.find((m) => m.id === id))
              .filter((m): m is CityMaterialItem => Boolean(m));
            void handleWriteWithItems(chosen);
          }}
          onQuickConvertToArticle={(item) => {
            void handleConvertToArticle(item);
          }}
          connectedAccounts={connectedAccounts}
          sessions={sessions}
          onAddConnectedAccount={handleAddConnectedAccount}
          onUpdateConnectedAccount={handleUpdateConnectedAccount}
          onRemoveConnectedAccount={handleRemoveConnectedAccount}
          onRefreshSessions={() => void refreshSessions()}
          onOpenExternalUrl={(url) => void openChannelBrowserTab(url)}
        />
      ) : screen === "distribute" ? (
        <DistributeStudio
          locale={locale}
          xDraftResults={official.statuses}
          useXApi={useApi}
          directXIds={official.direct}
          onOpenPost={() => void openCityLoginTab("https://" + citySession.cityHost + "/post")}
          fillScope={currentScope}
          sourceDraft={
            activeEntityId === "me:" + citySession.viewerDid
              ? cityDrafts.find((draft) => canReopenCityEdit(activeSource, draft, citySession))
              : undefined
          }
          draftTitle={title}
          draftLead={lead}
          draftHtml={previewBodyHtml(bodyHtml, attachedMedia)}
          resolvePreview={resolvePreview}
          editions={editions}
          targetEditions={targetEditions}
          sourceUnavailable={sourceUnavailable}
          onEditionChange={(id, edition) => {
            setEditionKeys((prev) => new Map(prev).set(id, editionKey(edition)));
            clearEditionOverrides(new Set([id]));
          }}
          canShareFigures={selectedAccountIds.some((id) => reusable.has(id) && !official.statuses[id]?.edition)}
          shareFigures={shareFigures}
          onShareFigures={setShareFigures}
          work={currentWork}
          coverMedia={coverMedia}
          attachedMedia={attachedMedia}
          extraMedia={extraMedia}
          activeEntityName={activeEntityName}
          connectedAccounts={deliveryAccounts}
          selectedAccountIds={selectedAccountIds}
          requireSelection={Boolean(activeSource)}
          sessions={sessions}
          overrides={overrides}
          activeRun={activeRun}
          usedMaterials={usedMaterialsForCurrent}
          t={t}
          onBackToEditor={() => setScreen("editor")}
          onBackToHub={(tab) => {
            if (tab) setHubTab(tab);
            setScreen("hub");
          }}
          onToggleLocale={toggleLocale}
          onOpenChannelsModal={(mode) => setStudioChannelsModal(mode ?? "manage")}
          onToggleAccount={handleToggleAccountSelection}
          onChangeAccountFormat={(accountId, ch) => {
            if (activeWorkKind === "recap" && isXFamilyChannel(ch) && ch !== "x-article") return;
            if (targetEditions.has(accountId) && deliveryAccounts.some((acc) => acc.id === accountId && acc.defaultChannel !== ch)) {
              clearEditionOverrides(new Set([accountId]));
            }
            handleUpdateConnectedAccount(accountId, { defaultChannel: ch });
          }}
          onUpdateOverride={(ch, next) =>
            setOverrides((prev) => {
              const copy = { ...prev };
              if (next) copy[ch] = next;
              else delete copy[ch];
              return copy;
            })
          }
          onRecheckSessions={(ch) => {
            if (ch) {
              void requestChannelHostPermissions([ch]).then(() => void refreshSessions());
            } else {
              void refreshSessions();
            }
          }}
          prepareTogether={Boolean(activeSource?.edition || targetEditions.size)}
          preparing={preparing}
          scheduleLabels={matchedSchedulable.map(({ account, cityAccount }) => {
            const handle = cityAccount.handle?.replace(/^@+/, "") || account.handle;
            const name = getComposerAdapter(account.defaultChannel)?.label ?? account.defaultChannel;
            return name + " " + (handle ? "@" + handle : cityAccount.name);
          })}
          scheduling={scheduling}
          onScheduleOnServer={(runAtMs) => void handleScheduleOnServer(runAtMs)}
          onStartDelivery={(accounts, resume) => {
            if (preparing) return;
            setPreparing(true);
            void handleStartDelivery(accounts, resume)
              .catch(() => showToast(t("dist.prepareFailed")))
              .finally(() => setPreparing(false));
          }}
          onFocusTab={(ref) => void updateDeliveries({ type: "FOCUS_TARGET_TAB", ref })}
          onConfirmPublished={(nextRuns) => {
            setDeliveries(nextRuns);
            void fetchCityBridgeState().then(({ bundle }) => applyCityBundle(bundle));
          }}
          onRetryTarget={(ref, channel, opts) =>
            void requestChannelHostPermissions([channel]).then((granted) => {
              if (!granted) {
                showToast(t("dist.permDeclined"));
                return;
              }
              void refreshSessions();
              void updateDeliveries({
                type: "RETRY_TARGET",
                ref,
                ...(opts?.ignoreExpectedHandle ? { ignoreExpectedHandle: true } : {}),
                ...(opts?.nextChannel ? { nextChannel: opts.nextChannel } : {}),
              });
            })
          }
          onSkipTarget={(ref) => void updateDeliveries({ type: "SKIP_TARGET", ref })}
          onOpenExternalUrl={(url) => void openChannelBrowserTab(url)}
          onResetRunView={() => {
            if (!activeRun) return;
            const runId = activeRun.job.jobId;
            if (isRunFinished(activeRun)) setClosedRunId(runId);
            else void updateDeliveries({ type: "PAUSE_DELIVERY", runId }).then((ok) => {
              if (ok) setClosedRunId(runId);
              else showToast(t("dist.pauseFailed"));
            });
          }}
          onCopyText={(txt, msg) => void handleCopyText(txt, msg)}
          onCopyRich={(html, plain, msg) => void handleCopyRich(html, plain, msg)}
          onInspectMaterial={(item) => setLightbox({ item, siblings: usedMaterialsForCurrent })}
          onAddLocalPhoto={(key) => {
            distributionPhotoKey.current = key;
            imageInputRef.current?.click();
          }}
        />
      ) : (
        <div>
          <header className="zp-bar zp-sub-bar">
            <div className="zp-bar-side">
              <button type="button" className="zp-ghost" onClick={() => setScreen("hub")}>
                {t("studio.backHub")}
              </button>
              <div className="zp-seg" role="group">
                {(
                  [
                    ["article", activeWorkKind === "recap" ? t("kind.recap") : t("studio.typeArticle")],
                    ["short", t("studio.typeShort")],
                  ] as const
                ).map(([fmt, label]) => (
                  <button
                    key={fmt}
                    type="button"
                    className={`zp-seg-btn ${composerFormat === fmt ? "on" : ""}`}
                    aria-pressed={composerFormat === fmt}
                    onClick={() => setComposerFormat(fmt)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="zp-saved-hint">{t("studio.savedStatus")}</span>
            </div>

            {composerFormat === "article" ? (
              <div className="zp-sub-toolbar" role="toolbar" aria-label="Formatting">
                <button
                  type="button"
                  className={`zp-sub-tool ${editorRef.current?.isActive("heading", { level: 2 }) ? "on" : ""}`}
                  onClick={() => editorRef.current?.chain().focus().toggleHeading({ level: 2 }).run()}
                >
                  H2
                </button>
                <button
                  type="button"
                  className={`zp-sub-tool ${editorRef.current?.isActive("heading", { level: 3 }) ? "on" : ""}`}
                  onClick={() => editorRef.current?.chain().focus().toggleHeading({ level: 3 }).run()}
                >
                  H3
                </button>
                <span className="zp-sub-tool-sep" aria-hidden="true" />
                <button
                  type="button"
                  className={`zp-sub-tool bold ${editorRef.current?.isActive("bold") ? "on" : ""}`}
                  aria-label={t("studio.toolBold")}
                  onClick={() => editorRef.current?.chain().focus().toggleBold().run()}
                >
                  B
                </button>
                <button
                  type="button"
                  className={`zp-sub-tool italic ${editorRef.current?.isActive("italic") ? "on" : ""}`}
                  aria-label={t("studio.toolItalic")}
                  onClick={() => editorRef.current?.chain().focus().toggleItalic().run()}
                >
                  I
                </button>
                <span className="zp-sub-tool-sep" aria-hidden="true" />
                <button
                  type="button"
                  className={`zp-sub-tool ${editorRef.current?.isActive("blockquote") ? "on" : ""}`}
                  onClick={() => editorRef.current?.chain().focus().toggleBlockquote().run()}
                >
                  {t("studio.toolQuote")}
                </button>
                <button
                  type="button"
                  className={`zp-sub-tool ${editorRef.current?.isActive("bulletList") ? "on" : ""}`}
                  onClick={() => editorRef.current?.chain().focus().toggleBulletList().run()}
                >
                  {t("studio.toolList")}
                </button>
                <button
                  type="button"
                  className={`zp-sub-tool ${editorRef.current?.isActive("orderedList") ? "on" : ""}`}
                  onClick={() => editorRef.current?.chain().focus().toggleOrderedList().run()}
                >
                  {t("studio.toolOrdered")}
                </button>
                <button
                  type="button"
                  className="zp-sub-tool"
                  onClick={() => editorRef.current?.chain().focus().setHorizontalRule().run()}
                >
                  {t("studio.toolDivider")}
                </button>
                <span className="zp-sub-tool-sep" aria-hidden="true" />
                <button
                  type="button"
                  className={`zp-sub-tool ${editorRef.current?.isActive("link") ? "on" : ""}`}
                  onClick={() => {
                    if (editorRef.current?.isActive("link")) {
                      editorRef.current.chain().focus().unsetLink().run();
                      return;
                    }
                    const url = window.prompt(t("studio.toolLinkPrompt"));
                    if (url) editorRef.current?.chain().focus().setLink({ href: url }).run();
                  }}
                >
                  {t("studio.toolLink")}
                </button>
                <button
                  type="button"
                  className="zp-sub-tool"
                  onClick={() => imageInputRef.current?.click()}
                >
                  {t("studio.toolImage")}
                </button>
              </div>
            ) : (
              <div />
            )}

            <div ref={topRightBtnsRef} className="zp-bar-side">
              <button
                type="button"
                className="zp-ghost"
                aria-label={t("lang.aria")}
                onClick={toggleLocale}
              >
                {t("lang.toggle")}
              </button>
              {composerFormat === "article" ? (
                <button
                  type="button"
                  className={`zp-ghost ${suggestions.length > 0 ? "on" : ""}`}
                  disabled={suggesting || (!plainText.trim() && !title.trim())}
                  onClick={() => void handleRequestSuggestions()}
                >
                  {suggesting
                    ? t("suggest.loading")
                    : suggestions.length > 0
                      ? `${t("suggest.btn")} (${suggestions.length})`
                      : t("suggest.btn")}
                </button>
              ) : null}
              <button
                type="button"
                aria-expanded={rightPanel === "media"}
                aria-label={t("studio.mediaDrawer")}
                className={`zp-ghost ${rightPanel === "media" ? "on" : ""}`}
                onClick={() => setRightPanel((p) => (p === "media" ? null : "media"))}
              >
                {t("studio.mediaDrawer")}
              </button>
              {composerFormat === "article" ? (
                <button
                  type="button"
                  aria-expanded={rightPanel === "settings"}
                  aria-label={t("studio.postSettings")}
                  className={`zp-ghost ${rightPanel === "settings" ? "on" : ""}`}
                  onClick={() => setRightPanel((p) => (p === "settings" ? null : "settings"))}
                >
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                    <path d="M2 4h12M2 8h12M2 12h12" />
                    <circle cx="5.5" cy="4" r="1.6" fill="var(--zp-bg)" />
                    <circle cx="10.5" cy="8" r="1.6" fill="var(--zp-bg)" />
                    <circle cx="6.5" cy="12" r="1.6" fill="var(--zp-bg)" />
                  </svg>
                  <span>{t("studio.postSettings")}</span>
                </button>
              ) : null}
              <button
                type="button"
                className="zp-cta"
                onClick={openDistribute}
              >
                {t("studio.goDistribute")}
              </button>
            </div>
          </header>

          <div className="zp-editor-shell">
            <main className="zp-stage">
              <article className="zp-doc">
                {(activeSource?.lang || activeSource?.edition) && activePair ? (
                  <div className="zp-doc-meta">
                    {[activePair.deckDraft, activePair.articleDraft]
                      .filter((draft): draft is CityDraftSummary => Boolean(draft?.lang))
                      .filter((draft, idx, arr) => arr.findIndex((item) => item.lang === draft.lang) === idx).length > 1 ? (
                      <div className="zp-seg" role="group" aria-label={t("studio.edition")}>
                        {[activePair.deckDraft, activePair.articleDraft]
                          .filter((draft): draft is CityDraftSummary => Boolean(draft?.lang))
                          .filter((draft, idx, arr) => arr.findIndex((item) => item.lang === draft.lang) === idx)
                          .sort((a, b) => {
                            const rank = (code: string | undefined): number => {
                              const low = (code ?? "").toLowerCase();
                              if (low === "zh-hans" || low === "zh" || low === "zh-cn") return 0;
                              if (low === "en" || low.startsWith("en-")) return 1;
                              return 2;
                            };
                            return rank(a.lang) - rank(b.lang) || (a.lang ?? "").localeCompare(b.lang ?? "");
                          })
                          .map((draft) => (
                            <button
                              type="button"
                              key={draft.id}
                              className={draft.id === activeCityDraftId ? "zp-seg-btn on" : "zp-seg-btn"}
                              aria-pressed={draft.id === activeCityDraftId}
                              onClick={() => {
                                if (draft.id !== activeCityDraftId) handleOpenCityDraft(draft);
                              }}
                            >
                              {formatDeckLangLabel(draft.lang ?? "", locale)}
                            </button>
                          ))}
                      </div>
                    ) : null}
                    <button type="button" className="zp-ghost" onClick={() => setRightPanel("settings")}>
                      {t("pub.materialsHead", { count: sourceRefs.length })}
                    </button>
                  </div>
                ) : null}
                {composerFormat === "article" ? (
                  <>
                    {coverMedia ? (
                      <div className="zp-cover-box">
                        {coverMedia.previewUrl ? (
                          <img
                            className="zp-cover-img"
                            src={coverMedia.previewUrl}
                            alt={cleanMaterialTitle(coverMedia.asset.name, "") || t("studio.coverLabel")}
                            onError={(ev) => {
                              ev.currentTarget.style.display = "none";
                            }}
                          />
                        ) : null}
                        <div className="zp-cover-actions">
                          <button
                            type="button"
                            data-keep-panel="1"
                            className="zp-cover-rm"
                            onClick={() => setRightPanel("settings")}
                          >
                            {t("studio.postSettings")}
                          </button>
                          <button
                            type="button"
                            className="zp-cover-rm"
                            onClick={() => setCoverMedia(null)}
                          >
                            {t("studio.removeCover")}
                          </button>
                        </div>
                      </div>
                    ) : null}

                    <input
                      className="zp-title-input"
                      type="text"
                      value={title}
                      onChange={(ev) => setTitle(ev.target.value)}
                      placeholder={t("studio.titlePlaceholder")}
                    />
                    <textarea
                      className="zp-lead-input"
                      rows={2}
                      value={lead}
                      onChange={(ev) => setLead(ev.target.value)}
                      placeholder={t("studio.leadPlaceholder")}
                    />

                    <div className="zp-sub-byline">
                      <div className="zp-sub-author">
                        <span className="zp-av sm">{activeEntityName.slice(0, 2).toUpperCase() || "ZC"}</span>
                        <span className="zp-sub-author-name">{activeEntityName}</span>
                        {activeAttribution ? (
                          <span className="zp-sub-author-meta">· {activeAttribution}</span>
                        ) : null}
                        <span className="zp-sub-author-meta">· {t("studio.readMinutes", { min: readMinutes })}</span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        {usedMaterialsForCurrent.length > 0 ? (
                          <button
                            type="button"
                            data-keep-panel="1"
                            className="zp-sub-meta-pill"
                            onClick={() => setRightPanel("settings")}
                          >
                            {t("hub.refsCount", { count: usedMaterialsForCurrent.length })}
                          </button>
                        ) : null}
                        {!coverMedia ? (
                          <button
                            type="button"
                            data-keep-panel="1"
                            className="zp-sub-meta-pill"
                            onClick={() => setRightPanel("settings")}
                          >
                            {t("studio.addCover")}
                          </button>
                        ) : null}
                      </div>
                    </div>

                    <TiptapLoroEditor
                      key={editorMountKey}
                      loroDoc={editorLoroDoc}
                      initialHtml={bodyHtml}
                      previews={attachedMedia}
                      placeholder={t("studio.editorPlaceholder")}
                      acceptLabel={t("suggest.accept")}
                      dismissLabel={t("suggest.dismiss")}
                      suggestions={suggestions}
                      onEditorReady={(ed) => {
                        editorRef.current = ed;
                      }}
                      onStateTick={() => setToolbarTick((n) => n + 1)}
                      onUpdateContent={(html, txt) => {
                        setBodyHtml(html);
                        setPlainText(txt);
                      }}
                      onResolveSuggestion={(id, accept) => {
                        const resolved = manuscript.resolveSuggestion(id, accept);
                        if (accept && resolved?.kind === "insert-figure" && resolved.figureCid) {
                          const mat = materials.find((m) => m.asset?.cid === resolved.figureCid);
                          if (mat?.asset) {
                            const asset = mat.asset;
                            void resolveMaterialPreviewUrl(mat, 1280, citySession.cityHost).then((previewUrl) => {
                              setAttachedMedia((prev) =>
                                prev.some((item) => item.asset.cid === asset.cid)
                                  ? prev
                                  : [...prev, { asset, ...(previewUrl ? { previewUrl } : {}) }],
                              );
                            });
                            setSourceRefs((prev) => (prev.includes(mat.ref) ? prev : [...prev, mat.ref]));
                          }
                        }
                        setSuggestions(manuscript.snapshot().suggestions);
                      }}
                    />
                  </>
                ) : (
                  <div className="zp-thread-composer">
                    <div className="zp-thread-list">
                      {shortSegments.map((seg, idx) => {
                        const charLen = seg.trim().length;
                        const overLimit = charLen > 280;
                        const isFocused = activeSegmentIdx === idx;
                        const photos = segmentMedia[idx] ?? [];
                        return (
                          <div
                            key={idx}
                            className={`zp-thread-card ${isFocused ? "focused" : ""}`}
                            onClick={() => setActiveSegmentIdx(idx)}
                          >
                            <div className="zp-thread-gutter">
                              <span className="zp-av">{activeEntityName.slice(0, 2).toUpperCase() || "ZC"}</span>
                              {idx < shortSegments.length - 1 ? <span className="zp-thread-spine" /> : null}
                            </div>

                            <div className="zp-thread-main">
                              <div className="zp-thread-head">
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                  <span className="zp-thread-author">{activeEntityName}</span>
                                  <span className="zp-thread-step">
                                    {shortSegments.length > 1
                                      ? `${t("kind.thread")} · ${idx + 1}/${shortSegments.length}`
                                      : t("kind.post")}
                                  </span>
                                </div>
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                  <span className={`zp-thread-chars ${overLimit ? "over" : ""}`}>
                                    {charLen} / 280
                                  </span>
                                  {shortSegments.length > 1 ? (
                                    <button
                                      type="button"
                                      className="zp-draft-del"
                                      aria-label={t("studio.removeSegment")}
                                      onClick={(ev) => {
                                        ev.stopPropagation();
                                        removeSegmentPhoto(idx);
                                        setShortSegments((prev) => prev.filter((_, i) => i !== idx));
                                        setActiveSegmentIdx((cur) => Math.max(0, Math.min(cur, shortSegments.length - 2)));
                                      }}
                                    >
                                      ×
                                    </button>
                                  ) : null}
                                </div>
                              </div>

                              <textarea
                                className="zp-seg-textarea"
                                value={seg}
                                onFocus={() => setActiveSegmentIdx(idx)}
                                placeholder={t("studio.shortPlaceholder")}
                                onChange={(ev) =>
                                  setShortSegments((prev) =>
                                    prev.map((v, i) => (i === idx ? ev.target.value : v)),
                                  )
                                }
                              />

                              {photos.length > 0 ? (
                                <div className="zp-attach-row" style={{ padding: 0, marginTop: 8 }}>
                                  {photos.map((m) => (
                                    <div key={m.asset.cid} style={{ position: "relative" }}>
                                      <button
                                        type="button"
                                        className="zp-attach-thumb"
                                        onClick={() => setCoverMedia(m)}
                                      >
                                        {m.previewUrl ? (
                                          <img
                                            className="zp-tile-img"
                                            src={m.previewUrl}
                                            alt={cleanMaterialTitle(m.asset.name, "") || t("hub.catPhotos")}
                                            onError={(ev) => {
                                              ev.currentTarget.style.display = "none";
                                            }}
                                          />
                                        ) : null}
                                        <span className="zp-tile-scrim minimal" aria-hidden="true" />
                                      </button>
                                      <button
                                        type="button"
                                        className="zp-attach-rm"
                                        aria-label="Remove"
                                        onClick={() => removeSegmentPhoto(idx, m.asset.cid)}
                                      >
                                        ×
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              ) : null}

                              <div className="zp-thread-tools">
                                <button
                                  type="button"
                                  className="zp-thread-tool-btn"
                                  onClick={() => imageInputRef.current?.click()}
                                >
                                  {t("dist.addPhoto")}
                                </button>
                                <button
                                  type="button"
                                  data-keep-panel="1"
                                  className="zp-thread-tool-btn"
                                  onClick={() => setRightPanel((p) => (p === "media" ? null : "media"))}
                                >
                                  + {t("studio.mediaDrawer")}
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="zp-thread-add-row">
                      <button
                        type="button"
                        className="zp-ghost on"
                        onClick={() => {
                          setShortSegments((prev) => [...prev, ""]);
                          setActiveSegmentIdx(shortSegments.length);
                        }}
                      >
                        {t("studio.addSegment")}
                      </button>
                    </div>
                  </div>
                )}
              </article>
            </main>

            {rightPanel === "media" ? (
              <aside ref={rightFloatRef} className="zp-right-popover">
                <div className="zp-drawer-r-head">
                  <span className="zp-drawer-r-title">{t("studio.mediaDrawer")}</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <CalendarEventFilter
                      locale={locale}
                      compact={true}
                      materials={drawerCategoryMaterials}
                      events={events}
                      datePreset={drawerDatePreset}
                      selectedDate={drawerSelectedDate}
                      selectedEventId={drawerEventFilter}
                      t={t}
                      onChangeDatePreset={setDrawerDatePreset}
                      onSelectDate={setDrawerSelectedDate}
                      onSelectEvent={setDrawerEventFilter}
                    />
                    <button
                      type="button"
                      className="zp-connect-close"
                      aria-label="Close"
                      onClick={() => setRightPanel(null)}
                    >
                      ✕
                    </button>
                  </div>
                </div>

                <div className="zp-drawer-search-row">
                  <input
                    className="zp-search full"
                    style={{ marginBottom: 0 }}
                    type="search"
                    value={drawerQuery}
                    onChange={(ev) => setDrawerQuery(ev.target.value)}
                    aria-label={t("hub.searchAssets", { count: materials.length })}
                    placeholder={t("hub.searchAssets", { count: materials.length })}
                  />
                </div>

                <div className="zp-drawer-tabs-row">
                  <div className="zp-uline-tabs" style={{ flex: 1 }}>
                    <button
                      type="button"
                      className={`zp-uline-tab ${drawerAssetTab === "all" ? "on" : ""}`}
                      aria-pressed={drawerAssetTab === "all"}
                      onClick={() => setDrawerAssetTab("all")}
                    >
                      {t("hub.catAll")}
                    </button>
                    <button
                      type="button"
                      className={`zp-uline-tab ${drawerAssetTab === "recaps" ? "on" : ""}`}
                      aria-pressed={drawerAssetTab === "recaps"}
                      onClick={() => setDrawerAssetTab("recaps")}
                    >
                      {t("hub.catRecaps")}
                    </button>
                    <button
                      type="button"
                      className={`zp-uline-tab ${drawerAssetTab === "articles" ? "on" : ""}`}
                      aria-pressed={drawerAssetTab === "articles"}
                      onClick={() => setDrawerAssetTab("articles")}
                    >
                      {t("hub.catArticles")}
                    </button>
                    <button
                      type="button"
                      className={`zp-uline-tab ${drawerAssetTab === "photos" ? "on" : ""}`}
                      aria-pressed={drawerAssetTab === "photos"}
                      onClick={() => setDrawerAssetTab("photos")}
                    >
                      {t("hub.catPhotos")}
                    </button>
                    <button
                      type="button"
                      className={`zp-uline-tab ${drawerAssetTab === "replays" ? "on" : ""}`}
                      aria-pressed={drawerAssetTab === "replays"}
                      onClick={() => setDrawerAssetTab("replays")}
                    >
                      {t("hub.catDecks")}
                    </button>
                    <button
                      type="button"
                      className={`zp-uline-tab ${drawerAssetTab === "audio" ? "on" : ""}`}
                      aria-pressed={drawerAssetTab === "audio"}
                      onClick={() => setDrawerAssetTab("audio")}
                    >
                      {t("kind.audio")}
                    </button>
                    <button
                      type="button"
                      className={`zp-uline-tab ${drawerAssetTab === "text" ? "on" : ""}`}
                      aria-pressed={drawerAssetTab === "text"}
                      onClick={() => setDrawerAssetTab("text")}
                    >
                      {t("kind.text")}
                    </button>
                  </div>
                </div>

                <AssetGrid
                  items={drawerMaterials}
                  cityDrafts={cityDrafts}
                  cityHost={citySession.cityHost}
                  compact={true}
                  editorInsertMode={true}
                  assetTab={drawerAssetTab}
                  pickedIds={pickedIds}
                  t={t}
                  onOpenLightbox={(item, siblings) => setLightbox({ item, siblings })}
                  onTogglePick={(item) => void attachMaterialAsset(item, false)}
                  onDirectInsert={(item) => void attachMaterialAsset(item, false)}
                  onQuickConvertToArticle={(item) => void handleConvertToArticle(item)}
                />
              </aside>
            ) : rightPanel === "settings" ? (
              <aside ref={rightFloatRef} className="zp-right-popover zp-settings-drawer">
                <div className="zp-drawer-r-head">
                  <span className="zp-drawer-r-title">{t("studio.settingsTitle")}</span>
                  <button
                    type="button"
                    className="zp-connect-close"
                    aria-label="Close"
                    onClick={() => setRightPanel(null)}
                  >
                    ✕
                  </button>
                </div>

                <div className="zp-pset-section">
                  <div className="zp-pset-label">{t("studio.settingsCoverHead")}</div>
                  {coverMedia?.previewUrl ? (
                    <div className="zp-pset-cover-preview">
                      <img
                        className="zp-tile-img"
                        src={coverMedia.previewUrl}
                        alt={t("studio.coverLabel")}
                      />
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="zp-pset-cover-empty"
                      onClick={() => coverInputRef.current?.click()}
                    >
                      <span>{t("studio.addCover")}</span>
                    </button>
                  )}
                  <div className="zp-pset-btn-row">
                    <button
                      type="button"
                      className="zp-chset-action-btn"
                      onClick={() => coverInputRef.current?.click()}
                    >
                      {t("studio.uploadLocal")}
                    </button>
                    <button
                      type="button"
                      className="zp-chset-action-btn"
                      onClick={() => {
                        setDrawerAssetTab("photos");
                        setRightPanel("media");
                      }}
                    >
                      {t("studio.settingsPickFromMedia")}
                    </button>
                    {coverMedia ? (
                      <button
                        type="button"
                        className="zp-link-btn clay"
                        style={{ minHeight: 34, padding: "0 6px" }}
                        onClick={() => setCoverMedia(null)}
                      >
                        {t("studio.removeCover")}
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="zp-pset-section">
                  <div className="zp-pset-label">{t("studio.settingsSummaryHead")}</div>
                  <textarea
                    className="zp-pset-textarea"
                    rows={3}
                    value={lead}
                    onChange={(ev) => setLead(ev.target.value)}
                    placeholder={t("studio.leadPlaceholder")}
                  />
                </div>

                <div className="zp-pset-section">
                  <div className="zp-pset-label">{t("studio.settingsSocialPreview")}</div>
                  <div className="zp-social-card-preview">
                    <div className="zp-social-card-thumb">
                      {coverMedia?.previewUrl ? (
                        <img
                          className="zp-tile-img"
                          src={coverMedia.previewUrl}
                          alt={title || t("studio.untitled")}
                        />
                      ) : (
                        <div className="zp-social-card-fallback">
                          {activeEntityName}
                        </div>
                      )}
                    </div>
                    <div className="zp-social-card-body">
                      <div className="zp-social-card-host">{activeEntityName}</div>
                      <div className="zp-social-card-title">{title || t("studio.untitled")}</div>
                      <div className="zp-social-card-desc">
                        {(lead || plainText).replace(/\s+/g, " ").trim().slice(0, 86) || t("studio.leadPlaceholder")}
                      </div>
                    </div>
                  </div>
                </div>

                {fullAttribution ? (
                  <div className="zp-pset-section">
                    <div className="zp-pset-label">{t("studio.settingsCreditsHead")}</div>
                    <div style={{ fontSize: 13, lineHeight: 1.55, color: "var(--zp-ink-2)" }}>
                      {fullAttribution}
                    </div>
                  </div>
                ) : null}

                <div className="zp-pset-section">
                  <div className="zp-pset-label">{t("studio.settingsEventHead")}</div>
                  <select
                    className="zp-pset-select"
                    disabled={Boolean(activeSource?.edition || activeSource?.lang)}
                    value={activeEventId}
                    onChange={(ev) => setActiveEventId(ev.target.value)}
                  >
                    <option value="">{t("studio.settingsEventNone")}</option>
                    {events.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="zp-pset-section">
                  <div className="zp-pset-label">
                    {t("studio.settingsRefsHead")} ({usedMaterialsForCurrent.length})
                  </div>
                  {usedMaterialsForCurrent.length === 0 ? (
                    <button
                      type="button"
                      className="zp-chset-action-btn"
                      onClick={() => setRightPanel("media")}
                    >
                      + {t("studio.mediaDrawer")}
                    </button>
                  ) : (
                    <div className="zp-draft-mat-list">
                      {usedMaterialsForCurrent.map((item) => (
                        <MaterialThumbChip
                          key={item.id}
                          item={item}
                          fallbackTitle={t("studio.untitled")}
                          cityHost={citySession.cityHost}
                          onClick={() => setLightbox({ item, siblings: usedMaterialsForCurrent })}
                        />
                      ))}
                    </div>
                  )}
                </div>

                <div className="zp-pset-foot">
                  <button
                    type="button"
                    className="zp-cta"
                    style={{ width: "100%" }}
                    onClick={openDistribute}
                  >
                    {t("studio.goDistribute")}
                  </button>
                </div>
              </aside>
            ) : null}
          </div>
        </div>
      )}

      {lightbox ? (
        <AssetLightbox
          locale={locale}
          item={lightbox.item}
          siblings={lightbox.siblings}
          cityDrafts={cityDrafts}
          cityHost={citySession.cityHost}
          picked={pickedIds.includes(lightbox.item.id)}
          mode={screen}
          t={t}
          onNavigate={(nextItem) => setLightbox({ item: nextItem, siblings: lightbox.siblings })}
          onClose={() => setLightbox(null)}
          onTogglePick={togglePick}
          onWriteWith={(item) => {
            setLightbox(null);
            void handleWriteWithItems([item]);
          }}
          onConvertToArticle={async (item, preloaded) => {
            if (await handleConvertToArticle(item, preloaded, "article")) setLightbox(null);
          }}
          onSetCover={(item) => {
            setLightbox(null);
            void attachMaterialAsset(item, true);
          }}
          onInsertBody={(item) => {
            setLightbox(null);
            void attachMaterialAsset(item, false);
          }}
          onClipText={(txt, item) => {
            handleClipChapterText(txt, item);
          }}
          onInsertRenderedSlide={(asset, url, item) => {
            handleInsertRenderedSlide(asset, url, item);
          }}
          onMakeQuoteCard={(item) => {
            setLightbox(null);
            void handleMakeQuoteCard(item);
          }}
        />
      ) : null}

      {studioChannelsModal ? (
        <ChannelsModal
          locale={locale}
          initialMode={studioChannelsModal}
          activeEntityId={activeEntityId}
          activeEntityName={activeEntityName}
          accounts={connectedAccounts}
          sessions={sessions}
          t={t}
          onClose={() => setStudioChannelsModal(null)}
          onAddAccount={handleAddConnectedAccount}
          onUpdateAccount={handleUpdateConnectedAccount}
          onRemoveAccount={handleRemoveConnectedAccount}
          onRefreshSessions={() => void refreshSessions()}
          onOpenExternalUrl={(url) => void openChannelBrowserTab(url)}
        />
      ) : null}

      {toast ? <div className="zp-toast">{toast}</div> : null}
    </div>
  );
}
