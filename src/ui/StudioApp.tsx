import type { Editor } from "@tiptap/react";
import { LoroDoc } from "loro-crdt";
import type { LoroDocType } from "loro-prosemirror";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ArticleWork,
  AssetRef,
  ChannelId,
  ChannelOverride,
  CityDeckSection,
  CityDraftSummary,
  CityEntityOption,
  CityEventOption,
  CityIdentitySession,
  CityMaterialItem,
  CityPostedNote,
  PublishJob,
  PublishWork,
  ShortSegment,
} from "../contracts/composer.ts";
import type { ActiveDeliveryRun, ChannelSessionInfo } from "../contracts/messages.ts";
import { extractInlineFiguresFromHtml } from "../core/article-figures.ts";
import {
  type AllEntityChannelPresets,
  applyPresetToChannelOverrides,
  type EntityChannelPreset,
  loadAllEntityChannelPresets,
  mergeEntityExpectedHandles,
  resolveEntityChannelPreset,
  saveAllEntityChannelPresets,
} from "../core/channel-settings.ts";
import {
  convertDeckToManuscript,
  findMatchingCityDraftForDeck,
} from "../core/deck-article.ts";
import { requestChannelHostPermissions } from "../core/channel-permissions.ts";
import {
  groupVenueDraftPairs,
  hydrateVenueDraftPair,
  manuscriptToCleanHtml,
  resolveVenueDraftPair,
  type VenueDraftPair,
  type VenueDraftVariant,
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
  fetchDeliveryState,
  localMediaCacheUrl,
  openChannelBrowserTab,
  openCityLoginTab,
  probeChannelSessions,
  readLocalMediaObjectUrl,
  refreshCityBridgeState,
  resolveMaterialPreviewUrl,
  sendExtensionRequest,
  startDeliveryJob,
  storeLocalMediaBytes,
  subscribeChannelSessionChanges,
  subscribeCityBridgeUpdates,
  subscribeStudioHandoffUpdates,
} from "../core/pol-bridge.ts";
import { renderQuoteCardAsset } from "../core/quote-card.ts";
import { AssetGrid } from "./AssetGrid.tsx";
import { AssetLightbox, type PreloadedDeckContext } from "./AssetLightbox.tsx";
import { type AttachedMediaItem, DistributeStudio } from "./DistributeStudio.tsx";
import { writeRichClipboard } from "../core/rich-clipboard.ts";
import { useLocale } from "./i18n.ts";
import { TiptapLoroEditor } from "./TiptapLoroEditor.tsx";
import { type HubTab, type LocalDraftListItem, WorkspaceHub } from "./WorkspaceHub.tsx";

const LOCAL_DRAFTS_STORAGE_KEY = "zupost_local_drafts_v2";

type StudioScreen = "hub" | "editor" | "distribute";
type ComposerFormat = "article" | "short" | "carousel" | "video";

interface LocalDraftRecord {
  readonly id: string;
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

function makeBlankDraft(clipText?: string): LocalDraftRecord {
  const cleanClip = clipText?.trim() ?? "";
  return {
    id: `draft-${Date.now()}`,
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
        typeof (item as LocalDraftRecord).title === "string",
    );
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

export function StudioApp(): ReactNode {
  const { locale, toggleLocale, t } = useLocale();
  const initialQuery = useMemo(() => new URLSearchParams(window.location.search), []);

  const initialEventQuery = initialQuery.get("event") ?? undefined;
  const initialDraftQuery = initialQuery.get("draft") ?? undefined;
  const initialTabQuery = initialQuery.get("tab") ?? undefined;
  const initialCatQuery = initialQuery.get("cat");
  const initialAssetCategory: "photos" | "decks" | "audio" | undefined =
    initialCatQuery === "photos" || initialCatQuery === "decks" || initialCatQuery === "audio"
      ? initialCatQuery
      : undefined;
  const initialOpenId = initialQuery.get("open") ?? undefined;
  const initialConvertId = initialQuery.get("convert") ?? undefined;

  const [screen, setScreen] = useState<StudioScreen>(() => {
    if (initialQuery.get("clip")) return "editor";
    return "hub";
  });
  const [hubTab, setHubTab] = useState<HubTab>(() => {
    if (initialTabQuery === "channels") return "channels";
    if (initialTabQuery === "assets" || initialEventQuery || initialCatQuery || initialOpenId) return "assets";
    if (initialTabQuery === "published") return "published";
    return "drafts";
  });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerAssetTab, setDrawerAssetTab] = useState<"photos" | "decks" | "audio">("photos");
  const [drawerQuery, setDrawerQuery] = useState("");

  const [citySession, setCitySession] = useState<CityIdentitySession>(EMPTY_CITY_SESSION);
  const [cityConnected, setCityConnected] = useState(false);
  const [entities, setEntities] = useState<readonly CityEntityOption[]>([]);
  const [activeEntityId, setActiveEntityId] = useState<string>(EMPTY_CITY_SESSION.activeEntityId);
  const [events, setEvents] = useState<readonly CityEventOption[]>([]);
  const [cityDrafts, setCityDrafts] = useState<readonly CityDraftSummary[]>([]);
  const [postedNotes, setPostedNotes] = useState<readonly CityPostedNote[]>([]);
  const [materials, setMaterials] = useState<readonly CityMaterialItem[]>([]);
  const [pickedIds, setPickedIds] = useState<string[]>([]);

  const pendingHandoffRef = useRef<{ readonly eventId?: string; readonly draftId?: string } | null>(
    initialDraftQuery
      ? {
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

  const initialDraft = localDrafts[0] ?? makeBlankDraft();
  const [activeDraftId, setActiveDraftId] = useState<string>(initialDraft.id);
  const [activeCityDraftId, setActiveCityDraftId] = useState<string | null>(null);
  const [activeEventId, setActiveEventId] = useState<string>(initialEventQuery ?? "");
  const [activeVenuePairKey, setActiveVenuePairKey] = useState<string>("");
  const [venueVariant, setVenueVariant] = useState<VenueDraftVariant>("article");
  const [activeDeckSections, setActiveDeckSections] = useState<readonly CityDeckSection[]>([]);
  const [segmentMedia, setSegmentMedia] = useState<readonly (readonly AssetRef[])[]>([]);
  const [editorMountKey, setEditorMountKey] = useState<number>(1);
  const [composerFormat, setComposerFormat] = useState<ComposerFormat>(initialDraft.format);
  const [title, setTitle] = useState<string>(initialDraft.title);
  const [lead, setLead] = useState<string>(initialDraft.lead);
  const [bodyHtml, setBodyHtml] = useState<string>(initialDraft.bodyHtml);
  const [plainText, setPlainText] = useState<string>(initialDraft.plainText);
  const [shortSegments, setShortSegments] = useState<string[]>([...initialDraft.shortSegments]);
  const [sourceRefs, setSourceRefs] = useState<string[]>([...initialDraft.sourceRefs]);
  const [coverMedia, setCoverMedia] = useState<AttachedMediaItem | null>(null);
  const [attachedMedia, setAttachedMedia] = useState<AttachedMediaItem[]>([]);
  const [videoMedia, setVideoMedia] = useState<AttachedMediaItem | null>(null);

  const [entityPresets, setEntityPresets] = useState<AllEntityChannelPresets>(() =>
    loadAllEntityChannelPresets(),
  );
  const [selectedFamilies, setSelectedFamilies] = useState<string[]>(["substack", "x", "linkedin"]);
  const [familyFormats, setFamilyFormats] = useState<Record<string, ChannelId>>({
    substack: "substack",
    x: "x-article",
    linkedin: "linkedin",
    bsky: "bsky",
    instagram: "instagram",
    reddit: "reddit",
    medium: "medium",
  });
  const [overrides, setOverrides] = useState<Record<ChannelId, ChannelOverride>>({});
  const [sessions, setSessions] = useState<Record<ChannelId, ChannelSessionInfo>>({});
  const [activeRun, setActiveRun] = useState<ActiveDeliveryRun | null>(null);

  const [lightbox, setLightbox] = useState<{
    readonly item: CityMaterialItem;
    readonly siblings: readonly CityMaterialItem[];
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const editorRef = useRef<Editor | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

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
    }) => {
      setCitySession(bundle.session);
      setEntities(bundle.entities);
      setActiveEntityId((prev) =>
        bundle.entities.some((e) => e.id === prev) ? prev : bundle.session.activeEntityId,
      );
      setEvents(bundle.events);
      setCityDrafts(bundle.drafts);
      setPostedNotes(bundle.posted);
      setMaterials(bundle.materials);
    },
    [],
  );

  const refreshSessions = useCallback(async (): Promise<void> => {
    const probed = await probeChannelSessions(ALL_PROBE_CHANNELS);
    const map: Record<ChannelId, ChannelSessionInfo> = {};
    for (const s of probed) map[s.channel] = s;
    setSessions(map);
  }, []);

  const hydrateVenuePair = useCallback(
    (pair: VenueDraftPair, preferredVariant?: VenueDraftVariant) => {
      const variant = preferredVariant ?? pair.activeVariant;
      const hydrated = hydrateVenueDraftPair({ ...pair, activeVariant: variant });
      const mediaViews: AttachedMediaItem[] = hydrated.curatedAssets.map((asset) => {
        const directUrl =
          asset.source.kind === "url" &&
          (asset.source.url.startsWith("https://") ||
            asset.source.url.startsWith("http://") ||
            asset.source.url.startsWith("data:") ||
            asset.source.url.startsWith("blob:"))
            ? asset.source.url
            : undefined;
        return {
          asset,
          ...(directUrl ? { previewUrl: directUrl } : {}),
        };
      });

      const nextFormat: ComposerFormat = variant === "deck" ? "short" : "article";
      const segTexts =
        hydrated.shortSegments.length > 0
          ? hydrated.shortSegments.map((s) => s.text)
          : [hydrated.plainText];
      const importedId = `local-city-${hydrated.draftId}`;
      const imported: LocalDraftRecord = {
        id: importedId,
        format: nextFormat,
        title: hydrated.title,
        lead: hydrated.lead,
        bodyHtml: hydrated.cleanHtml,
        plainText: hydrated.plainText,
        shortSegments: segTexts,
        sourceRefs: [...hydrated.sourceRefs],
        ...(mediaViews[0]?.asset.fromRef ? { coverRef: mediaViews[0].asset.fromRef } : {}),
        updatedAt: Date.now(),
      };

      setLocalDrafts((prev) => {
        const idx = prev.findIndex((x) => x.id === importedId);
        const next =
          idx >= 0
            ? prev.map((item, i) => (i === idx ? imported : item))
            : [imported, ...prev];
        saveLocalDrafts(next);
        return next;
      });

      setActiveVenuePairKey(pair.pairKey);
      setVenueVariant(variant);
      setActiveDraftId(importedId);
      setActiveCityDraftId(hydrated.draftId);
      if (hydrated.eventId) {
        setActiveEventId(hydrated.eventId);
      }
      setActiveDeckSections(hydrated.deckSections);
      setComposerFormat(nextFormat);
      setTitle(hydrated.title);
      setLead(hydrated.lead);
      setBodyHtml(hydrated.cleanHtml);
      setPlainText(hydrated.plainText);
      setShortSegments(segTexts);
      setSegmentMedia(hydrated.shortSegments.map((s) => s.media));
      setCoverMedia(mediaViews[0] ?? null);
      setAttachedMedia(mediaViews);
      setSourceRefs([...hydrated.sourceRefs]);
      setOverrides({});
      setEditorMountKey((k) => k + 1);
      setDrawerOpen(false);
      setScreen("editor");

      setSelectedFamilies((prev) => {
        const merged = new Set<string>([...prev, "substack", "x", "linkedin"]);
        if (mediaViews.length > 0) merged.add("instagram");
        else merged.delete("instagram");
        return [...merged];
      });

      showToast(t("venue.hydratedNotice"));

      for (const asset of hydrated.curatedAssets) {
        if (asset.origin === "archive" || asset.origin === "pod") {
          void fetchCityThumbnail(asset.cid, asset.mime, 320).then((dataUrl) => {
            if (!dataUrl) return;
            setAttachedMedia((prev) =>
              prev.map((m) => (m.asset.cid === asset.cid && !m.previewUrl ? { ...m, previewUrl: dataUrl } : m)),
            );
            setCoverMedia((prev) =>
              prev && prev.asset.cid === asset.cid && !prev.previewUrl ? { ...prev, previewUrl: dataUrl } : prev,
            );
          });
        }
      }
    },
    [showToast, t],
  );

  useEffect(() => {
    void fetchCityBridgeState().then(({ bundle, connected, handoff }) => {
      if (handoff) {
        if (handoff.eventId || handoff.draftId) {
          pendingHandoffRef.current = {
            ...(handoff.eventId ? { eventId: handoff.eventId } : {}),
            ...(handoff.draftId ? { draftId: handoff.draftId } : {}),
          };
          if (handoff.eventId) {
            setActiveEventId(handoff.eventId);
          }
        }
        void consumeStudioHandoff(handoff.handoffId);
      }
      applyCityBundle(bundle);
      setCityConnected(connected);
    });
    void refreshSessions();
    void fetchDeliveryState().then((run) => {
      if (run) setActiveRun(run);
    });

    const unsubCity = subscribeCityBridgeUpdates((bundle) => {
      applyCityBundle(bundle);
      setCityConnected(Boolean(bundle.session.viewerDid));
    });
    const unsubHandoff = subscribeStudioHandoffUpdates((handoff) => {
      if (handoff.eventId || handoff.draftId) {
        pendingHandoffRef.current = {
          ...(handoff.eventId ? { eventId: handoff.eventId } : {}),
          ...(handoff.draftId ? { draftId: handoff.draftId } : {}),
        };
        if (handoff.eventId) {
          setActiveEventId(handoff.eventId);
        }
      }
      void consumeStudioHandoff(handoff.handoffId);
      void fetchCityBridgeState().then(({ bundle, connected }) => {
        if (connected || bundle.drafts.length > 0) {
          applyCityBundle(bundle);
          setCityConnected(connected);
        }
      });
    });
    const unsubSessions = subscribeChannelSessionChanges(() => {
      void refreshSessions();
    });
    const timer = window.setInterval(() => {
      void fetchDeliveryState().then((run) => {
        if (run) setActiveRun(run);
      });
    }, 2500);
    return () => {
      unsubCity();
      unsubHandoff();
      unsubSessions();
      window.clearInterval(timer);
    };
  }, [applyCityBundle, refreshSessions]);

  useEffect(() => {
    const target = pendingHandoffRef.current;
    if (!target || cityDrafts.length === 0) return;
    if (target.draftId && !cityDrafts.some((d) => d.id === target.draftId)) {
      return;
    }
    const pair = resolveVenueDraftPair(cityDrafts, target.draftId, target.eventId);
    if (!pair) return;
    if (!target.draftId && target.eventId && pair.eventId !== target.eventId) {
      return;
    }
    pendingHandoffRef.current = null;
    deepLinkOpenedRef.current = true;
    hydrateVenuePair(pair, pair.activeVariant);
  }, [cityDrafts, hydrateVenuePair]);

  useEffect(() => {
    if (screen !== "editor" && screen !== "distribute") return;
    const record: LocalDraftRecord = {
      id: activeDraftId,
      format: composerFormat,
      title,
      lead,
      bodyHtml,
      plainText,
      shortSegments,
      sourceRefs,
      ...(coverMedia?.asset.fromRef ? { coverRef: coverMedia.asset.fromRef } : {}),
      updatedAt: Date.now(),
    };
    setLocalDrafts((prev) => {
      const idx = prev.findIndex((d) => d.id === activeDraftId);
      const next =
        idx === -1 ? [record, ...prev] : prev.map((d) => (d.id === activeDraftId ? record : d));
      saveLocalDrafts(next);
      return next;
    });
  }, [activeDraftId, bodyHtml, composerFormat, coverMedia, lead, plainText, screen, shortSegments, sourceRefs, title]);

  const activeEntity = useMemo(
    () => entities.find((e) => e.id === activeEntityId),
    [activeEntityId, entities],
  );
  const activeEntityName = activeEntity?.name ?? citySession.activeEntityName;
  const rawExpectedHandles = activeEntity?.expectedHandles ?? citySession.expectedHandles;
  const activeChannelPreset = useMemo(
    () => resolveEntityChannelPreset(entityPresets, activeEntityId, rawExpectedHandles),
    [activeEntityId, entityPresets, rawExpectedHandles],
  );
  const activeExpectedHandles = useMemo(
    () => mergeEntityExpectedHandles(rawExpectedHandles, activeChannelPreset),
    [activeChannelPreset, rawExpectedHandles],
  );

  const handleUpdateChannelPreset = useCallback(
    (nextPreset: EntityChannelPreset): void => {
      setEntityPresets((prev) => {
        const next: AllEntityChannelPresets = {
          ...prev,
          [activeEntityId]: nextPreset,
        };
        saveAllEntityChannelPresets(next);
        return next;
      });
      setFamilyFormats((prev) => ({ ...prev, ...nextPreset.defaultFormats }));
      setSelectedFamilies((prev) => {
        const valid = prev.filter((id) => nextPreset.enabledFamilies.includes(id));
        return valid.length > 0 ? valid : [...nextPreset.enabledFamilies.slice(0, 3)];
      });
    },
    [activeEntityId],
  );

  useEffect(() => {
    setFamilyFormats((prev) => ({ ...prev, ...activeChannelPreset.defaultFormats }));
    setSelectedFamilies((prev) => {
      const valid = prev.filter((id) => activeChannelPreset.enabledFamilies.includes(id));
      return valid.length > 0 ? valid : [...activeChannelPreset.enabledFamilies.slice(0, 3)];
    });
  }, [activeEntityId]);

  const venuePairs = useMemo(() => groupVenueDraftPairs(cityDrafts), [cityDrafts]);

  const selectedVenuePair = useMemo(() => {
    if (venuePairs.length === 0) return null;
    return venuePairs.find((p) => p.pairKey === activeVenuePairKey) ?? venuePairs[0] ?? null;
  }, [activeVenuePairKey, venuePairs]);

  const rehydrateInlineHtmlImages = useCallback(
    async (
      rawHtml: string,
    ): Promise<{ readonly html: string; readonly inlineMedia: readonly AttachedMediaItem[] }> => {
      if (!rawHtml.includes("data-cid=") || typeof DOMParser === "undefined") {
        return { html: rawHtml, inlineMedia: [] };
      }
      const doc = new DOMParser().parseFromString(rawHtml, "text/html");
      const imgs = Array.from(doc.querySelectorAll("img[data-cid]"));
      if (imgs.length === 0) return { html: rawHtml, inlineMedia: [] };
      const recovered: AttachedMediaItem[] = [];
      let changed = false;

      for (const img of imgs) {
        const cid = img.getAttribute("data-cid")?.trim() ?? "";
        if (!cid) continue;
        const freshUrl =
          (await readLocalMediaObjectUrl(cid)) ??
          (await fetchCityThumbnail(cid, "image/jpeg", 1280));
        if (freshUrl) {
          if (img.getAttribute("src") !== freshUrl) {
            img.setAttribute("src", freshUrl);
            changed = true;
          }
          const alt = img.getAttribute("alt")?.trim() || `${cid}.jpg`;
          const isLocalSlide = cid.startsWith("deck-slide-") || cid.startsWith("local-");
          recovered.push({
            asset: {
              cid,
              name: alt.endsWith(".jpg") ? alt : `${alt}.jpg`,
              mime: "image/jpeg",
              size: 0,
              origin: isLocalSlide ? "local" : "archive",
              source: {
                kind: "url",
                url: isLocalSlide
                  ? localMediaCacheUrl(cid)
                  : `https://${citySession.cityHost || "zuchiangmai.com"}/.well-known/pol-social/media/${encodeURIComponent(cid)}.jpg`,
              },
            },
            previewUrl: freshUrl,
          });
        }
      }
      return {
        html: changed ? doc.body.innerHTML : rawHtml,
        inlineMedia: recovered,
      };
    },
    [citySession.cityHost],
  );

  const rehydrateMediaFromRefs = useCallback(
    async (refs: readonly string[], preferredCoverRef?: string, currentHtml?: string): Promise<void> => {
      const inlineResult = currentHtml
        ? await rehydrateInlineHtmlImages(currentHtml)
        : { html: "", inlineMedia: [] };
      if (currentHtml && inlineResult.html !== currentHtml) {
        setBodyHtml(inlineResult.html);
        setEditorMountKey((k) => k + 1);
      }

      if (refs.length === 0 && inlineResult.inlineMedia.length === 0) {
        setCoverMedia(null);
        setAttachedMedia([]);
        return;
      }
      const byRef = new Map<string, CityMaterialItem>();
      for (const m of materials) {
        byRef.set(m.ref, m);
        byRef.set(m.id, m);
        if (m.asset?.cid) byRef.set(m.asset.cid, m);
      }
      const resolved: AttachedMediaItem[] = [...inlineResult.inlineMedia];
      for (const ref of refs) {
        const hit = byRef.get(ref);
        if (hit && hit.kind === "image" && hit.asset) {
          const preview =
            (await resolveMaterialPreviewUrl(hit, 640, citySession.cityHost)) ?? undefined;
          if (!resolved.some((x) => x.asset.cid === hit.asset?.cid)) {
            resolved.push({
              asset: { ...hit.asset, fromRef: hit.ref },
              ...(preview ? { previewUrl: preview } : {}),
            });
          }
        }
      }
      setAttachedMedia(resolved);
      const coverHit =
        (preferredCoverRef ? resolved.find((x) => x.asset.fromRef === preferredCoverRef) : undefined) ??
        resolved[0] ??
        null;
      setCoverMedia(coverHit);
    },
    [citySession.cityHost, materials, rehydrateInlineHtmlImages],
  );

  const openDraftRecord = useCallback(
    (rec: LocalDraftRecord, skipRehydrate = false): void => {
      setActiveDraftId(rec.id);
      setComposerFormat(rec.format);
      setTitle(rec.title);
      setLead(rec.lead);
      setBodyHtml(rec.bodyHtml);
      setPlainText(rec.plainText);
      setShortSegments(rec.shortSegments.length > 0 ? [...rec.shortSegments] : [""]);
      setSourceRefs([...rec.sourceRefs]);
      setEditorMountKey((k) => k + 1);
      setDrawerOpen(false);
      setScreen("editor");
      if (!skipRehydrate) {
        void rehydrateMediaFromRefs(rec.sourceRefs, rec.coverRef, rec.bodyHtml);
      }
    },
    [rehydrateMediaFromRefs],
  );

  const handleNewDraft = useCallback((): void => {
    const fresh = makeBlankDraft();
    setLocalDrafts((prev) => {
      const next = [fresh, ...prev];
      saveLocalDrafts(next);
      return next;
    });
    setActiveCityDraftId(null);
    setActiveVenuePairKey("");
    setActiveDeckSections([]);
    setSegmentMedia([]);
    setCoverMedia(null);
    setAttachedMedia([]);
    setVideoMedia(null);
    setOverrides({});
    openDraftRecord(fresh);
  }, [openDraftRecord]);

  const attachMaterialAsset = useCallback(
    async (item: CityMaterialItem, asCover: boolean): Promise<void> => {
      setSourceRefs((prev) => (prev.includes(item.ref) ? prev : [...prev, item.ref]));
      if (item.kind === "image" && item.asset) {
        const preview =
          (await resolveMaterialPreviewUrl(item, 640, citySession.cityHost)) ?? undefined;
        const entry: AttachedMediaItem = {
          asset: { ...item.asset, fromRef: item.ref },
          ...(preview ? { previewUrl: preview } : {}),
        };
        if (asCover) {
          setCoverMedia(entry);
          showToast(t("studio.coverUpdated"));
        } else {
          setAttachedMedia((prev) =>
            prev.some((m) => m.asset.cid === item.asset?.cid) ? prev : [...prev, entry],
          );
          showToast(t("studio.photoAdded"));
        }
        return;
      }
      const text = item.inlineQuotes?.[0]?.text ?? item.excerpt ?? item.title;
      const author = item.inlineQuotes?.[0]?.speaker ?? item.authorName ?? "";
      const html = `<blockquote><p>${escapeHtml(text)}${author ? ` — ${escapeHtml(author)}` : ""}</p></blockquote><p></p>`;
      if (composerFormat === "article") {
        editorRef.current?.chain().focus().insertContent(html).run();
        setBodyHtml((prev) => `${prev}${html}`);
        setPlainText((prev) => `${prev}\n\n${text}`.trim());
      } else {
        setShortSegments((prev) => {
          const next = [...prev];
          const last = next.length - 1;
          next[last] = `${next[last] ? `${next[last]}\n\n` : ""}${text}`;
          return next;
        });
      }
      showToast(item.kind === "deck" ? t("studio.deckLoaded") : t("studio.chapterClipped"));
    },
    [citySession.cityHost, composerFormat, showToast, t],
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
    ): Promise<void> => {
      const matchedDraft = findMatchingCityDraftForDeck(item, cityDrafts);

      if (item.kind === "deck" || (matchedDraft?.deckSections && matchedDraft.deckSections.length > 0)) {
        const converted = await convertDeckToManuscript({
          item,
          ...(matchedDraft ? { matchedDraft } : {}),
          ...(preloaded
            ? {
                preloadedChapters: preloaded.chapters,
                ...(preloaded.openedDeck ? { openedDeck: preloaded.openedDeck } : {}),
              }
            : {}),
          cityHost: citySession.cityHost,
          untitledFallback: t("studio.untitled"),
        });

        const fresh: LocalDraftRecord = {
          id: `draft-${Date.now()}`,
          format: targetFormat,
          title: converted.title,
          lead: converted.lead,
          bodyHtml: converted.bodyHtml,
          plainText: converted.plainText,
          shortSegments: converted.shortSegments,
          sourceRefs: converted.sourceRefs,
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
        setLightbox(null);
        openDraftRecord(fresh, true);
        showToast(t(targetFormat === "short" ? "studio.deckToThreadLoaded" : "studio.deckLoaded"));
        for (const m of converted.attachedMedia) {
          if (m.previewUrl.startsWith("http://") || m.previewUrl.startsWith("https://")) {
            void fetchCityThumbnail(m.asset.cid, m.asset.mime, 1280).then((blobUrl) => {
              if (!blobUrl) return;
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
        return;
      }

      const cleanTitle = cleanMaterialTitle(matchedDraft?.title || item.title, t("studio.untitled"));
      const sections: string[] = [];
      const plainParts: string[] = [];
      if (item.inlineQuotes && item.inlineQuotes.length > 0) {
        for (const q of item.inlineQuotes) {
          const cite = [q.speaker, q.timeLabel].filter(Boolean).join(" · ");
          sections.push(
            `<blockquote><p>${escapeHtml(q.text)}${cite ? ` — ${escapeHtml(cite)}` : ""}</p></blockquote>`,
          );
          plainParts.push(q.text);
        }
      }
      const sourceProse = matchedDraft?.plainText || item.excerpt || "";
      if (sourceProse) {
        const chunks = sourceProse
          .split(/\n{2,}|[；;]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        for (const chunk of chunks) {
          const colonIdx = chunk.search(/[:：]/);
          if (colonIdx > 0 && colonIdx <= 14) {
            const heading = chunk.slice(0, colonIdx).trim();
            const rest = chunk.slice(colonIdx + 1).trim();
            sections.push(`<h2>${escapeHtml(heading)}</h2><p>${escapeHtml(rest)}</p>`);
          } else {
            sections.push(`<p>${escapeHtml(chunk)}</p>`);
          }
          plainParts.push(chunk);
        }
      }
      if (sections.length === 0) {
        sections.push(`<p>${escapeHtml(cleanTitle)}</p>`);
        plainParts.push(cleanTitle);
      }
      const html = `${sections.join("")}<p></p>`;
      const plain = plainParts.join("\n\n");
      const fresh: LocalDraftRecord = {
        id: `draft-${Date.now()}`,
        format: targetFormat,
        title: cleanTitle,
        lead: matchedDraft?.lead || item.eventTitle || "",
        bodyHtml: html,
        plainText: plain,
        shortSegments: plainParts.length > 0 ? plainParts.slice(0, 6) : [plain],
        sourceRefs: [item.ref, ...(matchedDraft?.fromRefs ?? [])],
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
      setLightbox(null);
      openDraftRecord(fresh);
      if (item.asset && item.kind === "image") {
        await attachMaterialAsset(item, true);
      }
      showToast(t("studio.deckLoaded"));
    },
    [attachMaterialAsset, cityDrafts, citySession.cityHost, openDraftRecord, showToast, t],
  );

  const handleOpenCityDraft = useCallback(
    (draft: CityDraftSummary): void => {
      const matchedDeckItem =
        materials.find((m) => m.ref === draft.id || m.id === draft.id) ??
        (draft.deckSections && draft.deckSections.length > 0
          ? {
              id: draft.id,
              ref: draft.id,
              pool: "archive" as const,
              kind: "deck" as const,
              title: draft.title,
              ...(draft.eventId ? { eventId: draft.eventId } : {}),
              excerpt: draft.lead,
              deckPages: Math.max(draft.mediaCount, draft.deckSections.length),
            }
          : undefined);

      if (matchedDeckItem && (matchedDeckItem.kind === "deck" || (draft.deckSections?.length ?? 0) > 0)) {
        void handleConvertToArticle(matchedDeckItem, undefined, draft.format);
        return;
      }

      const rec: LocalDraftRecord = {
        id: draft.id,
        format: draft.format === "short" ? "short" : "article",
        title: draft.title,
        lead: draft.lead,
        bodyHtml: plainToHtml(draft.plainText),
        plainText: draft.plainText,
        shortSegments: [draft.plainText],
        sourceRefs: [...(draft.fromRefs ?? []), ...(draft.assetCids ?? [])],
        updatedAt: draft.updatedAt,
      };
      openDraftRecord(rec);
    },
    [handleConvertToArticle, materials, openDraftRecord],
  );

  const deepLinkOpenedRef = useRef(false);
  useEffect(() => {
    if (deepLinkOpenedRef.current) return;
    if (initialConvertId && materials.length > 0) {
      const target = materials.find((m) => m.id === initialConvertId || m.ref === initialConvertId);
      if (target) {
        deepLinkOpenedRef.current = true;
        void handleConvertToArticle(target).then(() => {
          if (initialQuery.get("screen") === "distribute") {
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
    const localHit = localDrafts.find((d) => d.id === initialDraftQuery);
    if (localHit) {
      deepLinkOpenedRef.current = true;
      openDraftRecord(localHit);
      return;
    }
    const cityHit = cityDrafts.find((d) => d.id === initialDraftQuery);
    if (cityHit) {
      deepLinkOpenedRef.current = true;
      handleOpenCityDraft(cityHit);
    }
  }, [
    cityDrafts,
    handleConvertToArticle,
    handleOpenCityDraft,
    initialConvertId,
    initialDraftQuery,
    initialOpenId,
    localDrafts,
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
        editorRef.current?.chain().focus().insertContent(html).run();
        setBodyHtml((prev) => `${prev}${html}`);
        setPlainText((prev) => `${prev}\n\n${clean}`.trim());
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
    [composerFormat, openDraftRecord, screen, showToast, t],
  );

  const handleInsertRenderedSlide = useCallback(
    (asset: AssetRef, previewUrl: string, item: CityMaterialItem): void => {
      setSourceRefs((prev) => (prev.includes(item.ref) ? prev : [...prev, item.ref]));
      const entry: AttachedMediaItem = { asset, previewUrl };
      setAttachedMedia((prev) =>
        prev.some((m) => m.asset.cid === asset.cid) ? prev : [...prev, entry],
      );
      if (!coverMedia) {
        setCoverMedia(entry);
      }
      if (screen === "editor" && composerFormat === "article") {
        const imgHtml = `<img src="${escapeHtml(previewUrl)}" alt="${escapeHtml(asset.name)}" data-cid="${escapeHtml(asset.cid)}" /><p></p>`;
        editorRef.current?.chain().focus().insertContent(imgHtml).run();
        setBodyHtml((prev) => `${prev}${imgHtml}`);
      }
      showToast(t("studio.photoAdded"));
    },
    [composerFormat, coverMedia, screen, showToast, t],
  );

  const handleWriteWithItems = useCallback(
    async (items: readonly CityMaterialItem[]): Promise<void> => {
      const fresh = makeBlankDraft();
      setLocalDrafts((prev) => {
        const next = [fresh, ...prev];
        saveLocalDrafts(next);
        return next;
      });
      setCoverMedia(null);
      setAttachedMedia([]);
      setVideoMedia(null);
      setOverrides({});
      setLightbox(null);
      openDraftRecord(fresh);
      let coverAssigned = false;
      for (const item of items) {
        if (item.kind === "image" && !coverAssigned) {
          coverAssigned = true;
          await attachMaterialAsset(item, true);
        }
        await attachMaterialAsset(item, false);
      }
      setPickedIds([]);
    },
    [attachMaterialAsset, openDraftRecord],
  );

  const handleLocalImageUpload = useCallback(
    async (files: FileList | null): Promise<void> => {
      if (!files || files.length === 0) return;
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
      setAttachedMedia((prev) => [...prev, ...added]);
      if (!coverMedia && added[0]) setCoverMedia(added[0]);
      showToast(t("studio.photoAdded"));
    },
    [coverMedia, showToast, t],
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
    const allAssets = attachedMedia.map((m) => m.asset);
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
        text: txt.trim() || (idx === 0 ? title : ""),
        media: segmentMedia[idx] ?? (idx === 0 ? allAssets : []),
        ...(idx === 0 && sourceRefs.length > 0 ? { fromRefs: sourceRefs } : {}),
      }))
      .filter((s) => s.text.length > 0 || s.media.length > 0);
    const nonEmptySegments: readonly ShortSegment[] =
      builtSegments.length > 0 ? builtSegments : [{ text: title || lead, media: allAssets }];

    const articleWork: ArticleWork = {
      kind: "article",
      title: title || t("studio.untitled"),
      ...(lead ? { lead } : {}),
      ...(coverMedia ? { cover: coverMedia.asset } : {}),
      cleanHtml: extracted.cleanHtml || fallbackHtml,
      plainText,
      links: [],
      figures: extracted.figures,
      ...(activeDeckSections.length > 0 ? { deckSections: activeDeckSections } : {}),
      ...(nonEmptySegments.some((s) => s.text.length > 0) ? { shortSegments: nonEmptySegments } : {}),
    };

    if (composerFormat === "short" || composerFormat === "carousel") {
      return {
        kind: "short",
        ...(title ? { title } : {}),
        segments: nonEmptySegments,
        tags: [],
        ...(title.trim() || plainText.trim() ? { pairedArticle: articleWork } : {}),
      };
    }

    return articleWork;
  }, [
    activeDeckSections,
    attachedMedia,
    bodyHtml,
    citySession.cityHost,
    composerFormat,
    coverMedia,
    lead,
    plainText,
    segmentMedia,
    shortSegments,
    sourceRefs,
    t,
    title,
    videoMedia,
  ]);

  const handleStartDelivery = useCallback(
    async (channels: readonly ChannelId[]): Promise<void> => {
      if (channels.length === 0) return;
      const granted = await requestChannelHostPermissions(channels);
      if (!granted) {
        showToast(t("dist.permDeclined"));
        return;
      }
      void refreshSessions();
      const canonical = channels.includes("substack") ? "substack" : undefined;
      const withPresets = applyPresetToChannelOverrides(channels, activeChannelPreset, overrides);
      const mergedOverrides: Record<ChannelId, ChannelOverride> = {};
      for (const ch of channels) {
        const base = withPresets[ch];
        const shouldRelay = Boolean(canonical && ch !== canonical);
        if (base || shouldRelay) {
          mergedOverrides[ch] = {
            mode: base?.mode ?? "synced",
            ...base,
            ...(shouldRelay && canonical ? { appendCanonicalFrom: canonical } : {}),
          };
        }
      }
      const job: PublishJob = {
        jobId: `job-${Date.now()}`,
        origin: "extension",
        surface: "studio",
        cityHost: citySession.cityHost,
        authorDid: citySession.viewerDid || "did:zu:local",
        entityId: activeEntityId,
        expectedHandles: activeExpectedHandles,
        draftId: activeCityDraftId ?? activeDraftId,
        ...(activeEventId ? { eventId: activeEventId } : {}),
        ...(sourceRefs.length > 0 ? { sourceRefs } : {}),
        contentCid: `draft-${activeCityDraftId ?? activeDraftId}-${Date.now()}`,
        ...(canonical ? { canonicalSourceChannel: canonical } : {}),
        targets: channels,
        work: currentWork,
        ...(Object.keys(mergedOverrides).length > 0 ? { overrides: mergedOverrides } : {}),
      };
      const run = await startDeliveryJob(job);
      if (run) {
        setActiveRun(run);
        showToast(t("studio.prepareDrafts", { count: channels.length }));
      } else {
        showToast(t("studio.loadExtHint"));
      }
    },
    [
      activeChannelPreset,
      activeCityDraftId,
      activeDraftId,
      activeEntityId,
      activeEventId,
      activeExpectedHandles,
      citySession.cityHost,
      citySession.viewerDid,
      currentWork,
      overrides,
      refreshSessions,
      showToast,
      sourceRefs,
      t,
    ],
  );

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

  const drawerMaterials = useMemo(() => {
    const q = drawerQuery.trim().toLowerCase();
    return materials.filter((item) => {
      if (drawerAssetTab === "photos" && item.kind !== "image") return false;
      if (drawerAssetTab === "decks" && item.kind !== "deck" && item.kind !== "text") return false;
      if (drawerAssetTab === "audio" && item.kind !== "audio" && item.kind !== "video") return false;
      if (!q) return true;
      return `${item.title} ${item.excerpt ?? ""} ${item.eventTitle ?? ""}`.toLowerCase().includes(q);
    });
  }, [drawerAssetTab, drawerQuery, materials]);

  const usedMaterialsForCurrent = useMemo(() => {
    const refSet = new Set(sourceRefs);
    return materials.filter((m) => refSet.has(m.ref) || refSet.has(m.id));
  }, [materials, sourceRefs]);

  const localDraftItems: readonly LocalDraftListItem[] = useMemo(
    () =>
      localDrafts.map((d) => ({
        id: d.id,
        format: d.format,
        title: d.title,
        lead: d.lead,
        plainText: d.plainText,
        fromRefs: d.sourceRefs,
        updatedAt: d.updatedAt,
      })),
    [localDrafts],
  );

  const readMinutes = Math.max(1, Math.round(plainText.trim().length / 360));

  return (
    <div>
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        style={{ display: "none" }}
        onChange={(ev) => {
          void handleLocalImageUpload(ev.target.files);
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
          onConnectCity={() => void handleConnectCity()}
          onRefreshCity={() => void handleRefreshCity()}
          onNewDraft={handleNewDraft}
          onOpenLocalDraft={(id) => {
            const hit = localDrafts.find((d) => d.id === id);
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
            setActiveRun(null);
            setScreen("distribute");
          }}
          onCopyLinks={(urls) =>
            void handleCopyText(urls.join("\n"), t("hub.linksCopied", { count: urls.length }))
          }
          onOpenLightbox={(item, siblings) => setLightbox({ item, siblings })}
          onTogglePick={togglePick}
          onClearPick={() => setPickedIds([])}
          onWriteWithPicked={() => {
            const chosen = materials.filter((m) => pickedIds.includes(m.id));
            void handleWriteWithItems(chosen);
          }}
          onQuickConvertToArticle={(item) => {
            void handleConvertToArticle(item);
          }}
          channelPreset={activeChannelPreset}
          mergedExpectedHandles={activeExpectedHandles}
          sessions={sessions}
          onUpdateChannelPreset={handleUpdateChannelPreset}
          onRefreshSessions={() => {
            void requestChannelHostPermissions(ALL_PROBE_CHANNELS).then(() => void refreshSessions());
          }}
          onOpenExternalUrl={(url) => void openChannelBrowserTab(url)}
        />
      ) : screen === "distribute" ? (
        <DistributeStudio
          locale={locale}
          draftTitle={title}
          draftLead={lead}
          draftHtml={bodyHtml}
          work={currentWork}
          coverMedia={coverMedia}
          attachedMedia={attachedMedia}
          activeEntityName={activeEntityName}
          expectedHandles={activeExpectedHandles}
          sessions={sessions}
          selectedFamilies={selectedFamilies}
          enabledFamilies={activeChannelPreset.enabledFamilies}
          presetSubtargets={activeChannelPreset.subtargets}
          familyFormats={familyFormats}
          overrides={overrides}
          activeRun={activeRun}
          usedMaterials={usedMaterialsForCurrent}
          t={t}
          onBackToEditor={() => setScreen("editor")}
          onBackToHub={(tab) => {
            if (tab) setHubTab(tab);
            setScreen("hub");
          }}
          onToggleFamily={(fid) =>
            setSelectedFamilies((prev) =>
              prev.includes(fid) ? prev.filter((id) => id !== fid) : [...prev, fid],
            )
          }
          onChangeFormat={(fid, ch) => setFamilyFormats((prev) => ({ ...prev, [fid]: ch }))}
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
          onStartDelivery={(channels) => void handleStartDelivery(channels)}
          onFocusTab={(ch) => void sendExtensionRequest({ type: "FOCUS_CHANNEL_TAB", channel: ch })}
          onConfirmPublished={(ch) =>
            void sendExtensionRequest({ type: "CONFIRM_CHANNEL_PUBLISHED", channel: ch }).then((res) => {
              if (res.ok && "run" in res) setActiveRun(res.run);
              void fetchCityBridgeState().then(({ bundle }) => applyCityBundle(bundle));
            })
          }
          onRetryChannel={(ch) =>
            void requestChannelHostPermissions([ch]).then((granted) => {
              if (!granted) {
                showToast(t("dist.permDeclined"));
                return;
              }
              void refreshSessions();
              void sendExtensionRequest({ type: "RETRY_CHANNEL", channel: ch }).then((res) => {
                if (res.ok && "run" in res) setActiveRun(res.run);
              });
            })
          }
          onSkipChannel={(ch) =>
            void sendExtensionRequest({ type: "SKIP_CHANNEL", channel: ch }).then((res) => {
              if (res.ok && "run" in res) setActiveRun(res.run);
            })
          }
          onOpenExternalUrl={(url) => void openChannelBrowserTab(url)}
          onResetRunView={() => setActiveRun(null)}
          onCopyText={(txt, msg) => void handleCopyText(txt, msg)}
          onCopyRich={(html, plain, msg) => void handleCopyRich(html, plain, msg)}
          onInspectMaterial={(item) => setLightbox({ item, siblings: usedMaterialsForCurrent })}
          onAddLocalPhoto={() => imageInputRef.current?.click()}
        />
      ) : (
        <div>
          <header className="zp-bar">
            <div className="zp-bar-side">
              <button type="button" className="zp-ghost" onClick={() => setScreen("hub")}>
                {t("studio.backHub")}
              </button>
              <span className="zp-bar-sep" aria-hidden="true" />
              <button
                type="button"
                className={`zp-ghost ${drawerOpen ? "on" : ""}`}
                onClick={() => setDrawerOpen((v) => !v)}
              >
                {t("studio.insertAsset")}
              </button>
            </div>
            <div className="zp-bar-side">
              <span className="zp-saved-hint">
                {sourceRefs.length > 0
                  ? t("studio.savedWithRefs", { count: sourceRefs.length })
                  : t("studio.savedStatus")}
              </span>
              <button
                type="button"
                className="zp-cta"
                onClick={() => {
                  setActiveRun(null);
                  void refreshSessions();
                  setScreen("distribute");
                }}
              >
                {t("studio.goDistribute")}
              </button>
            </div>
          </header>

          <div className={`zp-editor-shell ${drawerOpen ? "left-on" : ""}`}>
            {drawerOpen ? (
              <aside className="zp-drawer-l">
                <input
                  className="zp-search full"
                  type="search"
                  value={drawerQuery}
                  onChange={(ev) => setDrawerQuery(ev.target.value)}
                  placeholder={t("hub.searchAssets", { count: materials.length })}
                />
                <div className="zp-uline-tabs" style={{ width: "100%", marginBottom: 6 }}>
                  <button
                    type="button"
                    className={`zp-uline-tab ${drawerAssetTab === "photos" ? "on" : ""}`}
                    onClick={() => setDrawerAssetTab("photos")}
                  >
                    {t("hub.catPhotos")}
                  </button>
                  <button
                    type="button"
                    className={`zp-uline-tab ${drawerAssetTab === "decks" ? "on" : ""}`}
                    onClick={() => setDrawerAssetTab("decks")}
                  >
                    {t("hub.catDecks")}
                  </button>
                  <button
                    type="button"
                    className={`zp-uline-tab ${drawerAssetTab === "audio" ? "on" : ""}`}
                    onClick={() => setDrawerAssetTab("audio")}
                  >
                    {t("hub.catAudio")}
                  </button>
                </div>
                <div className="zp-drawer-hint">{t("studio.drawerHint")}</div>

                <AssetGrid
                  items={drawerMaterials}
                  cityDrafts={cityDrafts}
                  cityHost={citySession.cityHost}
                  compact={true}
                  assetTab={drawerAssetTab}
                  groupBy="event"
                  pickedIds={pickedIds}
                  t={t}
                  onOpenLightbox={(item, siblings) => setLightbox({ item, siblings })}
                  onTogglePick={(item) => void attachMaterialAsset(item, false)}
                  onQuickConvertToArticle={(item) => void handleConvertToArticle(item)}
                />
              </aside>
            ) : null}

            <main className="zp-stage">
              <article className="zp-doc">
                {selectedVenuePair ? (
                  <div className="zp-venue-bar">
                    <div className="zp-venue-group">
                      <span className="zp-venue-label">{t("venue.eventDrafts")}</span>
                      {venuePairs.length > 1 ? (
                        <select
                          aria-label={t("venue.eventDrafts")}
                          className="zp-select zp-select-sm"
                          value={selectedVenuePair.pairKey}
                          onChange={(e) => {
                            const nextPair = venuePairs.find((p) => p.pairKey === e.target.value);
                            if (nextPair) {
                              hydrateVenuePair(nextPair, venueVariant);
                            }
                          }}
                        >
                          {venuePairs.map((pair) => (
                            <option key={pair.pairKey} value={pair.pairKey}>
                              {pair.primary.title || t("studio.untitled")}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <button
                          type="button"
                          className="zp-ghost"
                          style={{ minHeight: 32, padding: "0 10px", fontSize: 12.5 }}
                          onClick={() => hydrateVenuePair(selectedVenuePair, venueVariant)}
                        >
                          {selectedVenuePair.primary.title || t("studio.untitled")}
                        </button>
                      )}
                      {selectedVenuePair.deckDraft?.deckSections &&
                      selectedVenuePair.deckDraft.deckSections.length > 0 ? (
                        <span className="zp-badge zp-badge-soft">
                          {t("venue.slidesCount", {
                            count: selectedVenuePair.deckDraft.deckSections.length,
                          })}
                        </span>
                      ) : null}
                    </div>

                    <div className="zp-seg" role="tablist" aria-label={t("venue.eventDrafts")}>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={
                          activeVenuePairKey === selectedVenuePair.pairKey && venueVariant === "article"
                        }
                        className={`zp-seg-btn${
                          activeVenuePairKey === selectedVenuePair.pairKey && venueVariant === "article"
                            ? " on"
                            : ""
                        }`}
                        onClick={() => hydrateVenuePair(selectedVenuePair, "article")}
                      >
                        {t("venue.articlePill")}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={
                          activeVenuePairKey === selectedVenuePair.pairKey && venueVariant === "deck"
                        }
                        className={`zp-seg-btn${
                          activeVenuePairKey === selectedVenuePair.pairKey && venueVariant === "deck"
                            ? " on"
                            : ""
                        }`}
                        onClick={() => hydrateVenuePair(selectedVenuePair, "deck")}
                      >
                        {t("venue.deckPill")}
                      </button>
                    </div>
                  </div>
                ) : null}

                <div className="zp-doc-meta">
                  <div className="zp-uline-tabs" style={{ border: 0 }}>
                    {(
                      [
                        ["article", t("studio.typeArticle")],
                        ["short", t("studio.typeShort")],
                        ["carousel", t("studio.typeCarousel")],
                        ["video", t("studio.typeVideo")],
                      ] as const
                    ).map(([fmt, label]) => (
                      <button
                        key={fmt}
                        type="button"
                        className={`zp-uline-tab ${composerFormat === fmt ? "on" : ""}`}
                        onClick={() => setComposerFormat(fmt)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <button
                      type="button"
                      className="zp-link-btn"
                      onClick={() => imageInputRef.current?.click()}
                    >
                      {t("studio.uploadLocal")}
                    </button>
                    <span>{t("studio.readMinutes", { min: readMinutes })}</span>
                  </div>
                </div>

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
                    <button
                      type="button"
                      className="zp-cover-rm"
                      onClick={() => setCoverMedia(null)}
                    >
                      {t("studio.removeCover")}
                    </button>
                  </div>
                ) : null}

                {composerFormat === "article" ? (
                  <>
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
                    <div className="zp-quiet-tools">
                      <button
                        type="button"
                        className="zp-ghost"
                        onClick={() => editorRef.current?.chain().focus().toggleHeading({ level: 2 }).run()}
                      >
                        {t("studio.toolH2")}
                      </button>
                      <button
                        type="button"
                        className="zp-ghost"
                        onClick={() => editorRef.current?.chain().focus().toggleBold().run()}
                      >
                        {t("studio.toolBold")}
                      </button>
                      <button
                        type="button"
                        className="zp-ghost"
                        onClick={() => editorRef.current?.chain().focus().toggleBlockquote().run()}
                      >
                        {t("studio.toolQuote")}
                      </button>
                      <button
                        type="button"
                        className="zp-ghost"
                        onClick={() => {
                          const url = window.prompt(t("studio.toolLinkPrompt"));
                          if (url) editorRef.current?.chain().focus().setLink({ href: url }).run();
                        }}
                      >
                        {t("studio.toolLink")}
                      </button>
                    </div>
                    <TiptapLoroEditor
                      key={editorMountKey}
                      loroDoc={editorLoroDoc}
                      initialHtml={bodyHtml}
                      placeholder={t("studio.editorPlaceholder")}
                      acceptLabel={t("suggest.accept")}
                      dismissLabel={t("suggest.dismiss")}
                      suggestions={suggestions}
                      onEditorReady={(ed) => {
                        editorRef.current = ed;
                      }}
                      onUpdateContent={(html, txt) => {
                        setBodyHtml(html);
                        setPlainText(txt);
                      }}
                      onResolveSuggestion={(id, accept) => {
                        manuscript.resolveSuggestion(id, accept);
                        setSuggestions(manuscript.snapshot().suggestions);
                      }}
                    />
                  </>
                ) : composerFormat === "video" ? (
                  <div>
                    <input
                      className="zp-title-input"
                      type="text"
                      value={title}
                      onChange={(ev) => setTitle(ev.target.value)}
                      placeholder={t("studio.titlePlaceholder")}
                    />
                    <textarea
                      className="zp-lead-input"
                      rows={3}
                      value={lead}
                      onChange={(ev) => setLead(ev.target.value)}
                      placeholder={t("studio.leadPlaceholder")}
                    />
                    <button
                      type="button"
                      className="zp-cta"
                      onClick={() => videoInputRef.current?.click()}
                    >
                      {t("studio.uploadVideo")}
                    </button>
                    <p style={{ fontSize: 13, color: "var(--zp-ink-3)", marginTop: 12 }}>
                      {videoMedia ? `${videoMedia.asset.name}` : t("studio.videoV2Hint")}
                    </p>
                  </div>
                ) : (
                  <div>
                    {shortSegments.map((seg, idx) => (
                      <div key={idx} className="zp-seg-editor">
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <span style={{ fontSize: 12, fontWeight: 650, color: "var(--zp-accent)" }}>
                            {t("studio.segmentLabel", { n: idx + 1 })}
                          </span>
                          {shortSegments.length > 1 ? (
                            <button
                              type="button"
                              className="zp-link-btn"
                              onClick={() => setShortSegments((prev) => prev.filter((_, i) => i !== idx))}
                            >
                              {t("studio.removeSegment")}
                            </button>
                          ) : null}
                        </div>
                        <textarea
                          className="zp-seg-textarea"
                          value={seg}
                          placeholder={t("studio.shortPlaceholder")}
                          onChange={(ev) =>
                            setShortSegments((prev) =>
                              prev.map((v, i) => (i === idx ? ev.target.value : v)),
                            )
                          }
                        />
                      </div>
                    ))}
                    <button
                      type="button"
                      className="zp-ghost"
                      style={{ marginTop: 12 }}
                      onClick={() => setShortSegments((prev) => [...prev, ""])}
                    >
                      {t("studio.addSegment")}
                    </button>
                  </div>
                )}

                {attachedMedia.length > 0 ? (
                  <div className="zp-attached-box">
                    <div style={{ fontSize: 12.5, fontWeight: 620, color: "var(--zp-ink-3)", marginBottom: 10 }}>
                      {t("studio.attachedMedia", { count: attachedMedia.length })}
                    </div>
                    <div className="zp-attach-row" style={{ padding: 0, marginTop: 0 }}>
                      {attachedMedia.map((m) => (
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
                            <span className="zp-tile-text">
                              {cleanMaterialTitle(m.asset.name, "") || t("hub.catPhotos")}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="zp-attach-rm"
                            aria-label="Remove"
                            onClick={() =>
                              setAttachedMedia((prev) => prev.filter((item) => item.asset.cid !== m.asset.cid))
                            }
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </article>
            </main>
          </div>
        </div>
      )}

      {lightbox ? (
        <AssetLightbox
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
            await handleConvertToArticle(item, preloaded, "article");
            setLightbox(null);
          }}
          onConvertToThread={async (item, preloaded) => {
            await handleConvertToArticle(item, preloaded, "short");
            setLightbox(null);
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

      {toast ? <div className="zp-toast">{toast}</div> : null}
    </div>
  );
}
