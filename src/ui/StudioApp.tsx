import type { Editor } from "@tiptap/react";
import { LoroDoc } from "loro-crdt";
import type { LoroDocType } from "loro-prosemirror";
import { type ChangeEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getComposerAdapter, OVERSEAS_ADAPTERS } from "../adapters/registry.ts";
import type {
  AssetRef,
  ChannelId,
  ChannelOverride,
  CityDraftSummary,
  CityEntityOption,
  CityEventOption,
  CityIdentitySession,
  CityMaterialItem,
  CityPostedNote,
  PublishJob,
  PublishWork,
  TapeQuoteItem,
} from "../contracts/composer.ts";
import type { ActiveDeliveryRun, ChannelSessionInfo } from "../contracts/messages.ts";
import { resolveDeliveryForChannel } from "../core/format-engine.ts";
import { ManuscriptLoroStore, type StoredSuggestion } from "../core/manuscript-loro.ts";
import {
  EMPTY_CITY_SESSION,
  fetchCityBridgeState,
  fetchDeliveryState,
  openCityLoginTab,
  probeChannelSessions,
  refreshCityBridgeState,
  sendExtensionRequest,
  startDeliveryJob,
  subscribeCityBridgeUpdates,
} from "../core/pol-bridge.ts";
import { runChannelPreflight } from "../core/preflight.ts";
import { ChannelPanel } from "./ChannelPanel.tsx";
import { useLocale } from "./i18n.ts";
import { type LocalDraftListItem, MaterialShelf } from "./MaterialShelf.tsx";
import { TiptapLoroEditor } from "./TiptapLoroEditor.tsx";

const LONG_CHANNELS: readonly ChannelId[] = ["substack", "x-article", "medium", "linkedin-article"];
const SHORT_CHANNELS: readonly ChannelId[] = ["x", "linkedin", "bsky", "threads", "instagram", "reddit", "substack-note"];
const LOCAL_DRAFTS_STORAGE_KEY = "zupost_local_drafts_v2";

type ComposerFormat = "article" | "short" | "carousel" | "video";

interface AttachedMediaView {
  readonly asset: AssetRef;
  readonly previewUrl?: string;
}

interface LocalDraftRecord {
  readonly id: string;
  readonly format: ComposerFormat;
  readonly title: string;
  readonly lead: string;
  readonly html: string;
  readonly plain: string;
  readonly segments: readonly string[];
  readonly updatedAt: number;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function plainToHtml(plain: string): string {
  const blocks = plain
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  if (blocks.length === 0) return "";
  return blocks.map((b) => `<p>${escapeHtml(b).replaceAll("\n", "<br>")}</p>`).join("");
}

function makeBlankDraft(clipText?: string): LocalDraftRecord {
  const text = clipText?.trim() ?? "";
  return {
    id: `local-${Date.now()}`,
    format: "article",
    title: "",
    lead: "",
    html: text ? plainToHtml(text) : "",
    plain: text,
    segments: [text],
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
      (x): x is LocalDraftRecord =>
        typeof x === "object" &&
        x !== null &&
        typeof x.id === "string" &&
        typeof x.title === "string" &&
        typeof x.plain === "string",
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
  const { toggleLocale, t } = useLocale();
  const storeRef = useRef<ManuscriptLoroStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = new ManuscriptLoroStore();
  }
  const pmLoroDoc = useMemo(() => new LoroDoc() as LoroDocType, []);
  const editorRef = useRef<Editor | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [cityConnected, setCityConnected] = useState(false);
  const [citySession, setCitySession] = useState<CityIdentitySession>(EMPTY_CITY_SESSION);
  const [entities, setEntities] = useState<readonly CityEntityOption[]>([]);
  const [activeEntityId, setActiveEntityId] = useState<string>("");
  const [events, setEvents] = useState<readonly CityEventOption[]>([]);
  const [cityDrafts, setCityDrafts] = useState<readonly CityDraftSummary[]>([]);
  const [postedNotes, setPostedNotes] = useState<readonly CityPostedNote[]>([]);
  const [materials, setMaterials] = useState<readonly CityMaterialItem[]>([]);

  const initialClip = useMemo(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("clip") ?? "";
  }, []);

  const [localDrafts, setLocalDrafts] = useState<readonly LocalDraftRecord[]>(() => {
    const existing = typeof window !== "undefined" ? loadLocalDrafts() : [];
    if (initialClip) {
      return [makeBlankDraft(initialClip), ...existing];
    }
    return existing.length > 0 ? existing : [makeBlankDraft()];
  });

  const [activeDraftId, setActiveDraftId] = useState<string>(() => localDrafts[0]?.id ?? "local-init");
  const activeLocal = localDrafts.find((d) => d.id === activeDraftId);

  const [format, setFormat] = useState<ComposerFormat>(activeLocal?.format ?? "article");
  const [title, setTitle] = useState<string>(activeLocal?.title ?? "");
  const [lead, setLead] = useState<string>(activeLocal?.lead ?? "");
  const [htmlBody, setHtmlBody] = useState<string>(activeLocal?.html ?? "");
  const [plainBody, setPlainBody] = useState<string>(activeLocal?.plain ?? "");
  const [shortSegments, setShortSegments] = useState<readonly string[]>(
    activeLocal && activeLocal.segments.length > 0 ? activeLocal.segments : [""],
  );
  const [coverMedia, setCoverMedia] = useState<AttachedMediaView | null>(null);
  const [attachedMedia, setAttachedMedia] = useState<readonly AttachedMediaView[]>([]);
  const [videoAsset, setVideoAsset] = useState<AssetRef | null>(null);
  const [usedRefs, setUsedRefs] = useState<ReadonlySet<string>>(() => new Set());
  const [suggestions, setSuggestions] = useState<readonly StoredSuggestion[]>([]);

  const [selectedChannels, setSelectedChannels] = useState<readonly ChannelId[]>(["substack", "x-article", "x"]);
  const [focusedChannel, setFocusedChannel] = useState<ChannelId>("substack");
  const [relayCanonical, setRelayCanonical] = useState(true);
  const [redditSub, setRedditSub] = useState("r/longevity");
  const [substackPub, setSubstackPub] = useState("");
  const [overrides, setOverrides] = useState<Readonly<Record<ChannelId, ChannelOverride>>>({});
  const [sessions, setSessions] = useState<readonly ChannelSessionInfo[]>([]);
  const [activeRun, setActiveRun] = useState<ActiveDeliveryRun | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>("");

  const applyBundle = useCallback((bundle: {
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
      prev && bundle.entities.some((e) => e.id === prev) ? prev : bundle.session.activeEntityId,
    );
    setEvents(bundle.events);
    setCityDrafts(bundle.drafts);
    setPostedNotes(bundle.posted);
    setMaterials(bundle.materials);
    setCityConnected(true);
  }, []);

  useEffect(() => {
    void fetchCityBridgeState().then((res) => {
      if (res.connected) {
        applyBundle(res.bundle);
      }
    });
    void probeChannelSessions([...LONG_CHANNELS, ...SHORT_CHANNELS]).then(setSessions);
    void fetchDeliveryState().then(setActiveRun);

    const unsub = subscribeCityBridgeUpdates((bundle) => {
      applyBundle(bundle);
      setStatusMessage(t("city.syncedNow", { count: bundle.materials.length }));
    });
    const timer = setInterval(() => {
      void fetchDeliveryState().then(setActiveRun);
    }, 3000);
    return () => {
      unsub();
      clearInterval(timer);
    };
  }, [applyBundle, t]);

  useEffect(() => {
    setLocalDrafts((prev) => {
      const idx = prev.findIndex((d) => d.id === activeDraftId);
      if (idx === -1) return prev;
      const next = [...prev];
      next[idx] = {
        id: activeDraftId,
        format,
        title,
        lead,
        html: htmlBody,
        plain: plainBody,
        segments: shortSegments,
        updatedAt: Date.now(),
      };
      saveLocalDrafts(next);
      return next;
    });
  }, [activeDraftId, format, title, lead, htmlBody, plainBody, shortSegments]);

  const activeEntity = useMemo(() => {
    return entities.find((e) => e.id === activeEntityId) ?? entities[0];
  }, [activeEntityId, entities]);

  const effectiveSession: CityIdentitySession = useMemo(() => {
    if (!activeEntity) return citySession;
    return {
      ...citySession,
      activeEntityId: activeEntity.id,
      activeEntityKind: activeEntity.kind,
      activeEntityName: activeEntity.name,
      expectedHandles: activeEntity.expectedHandles,
    };
  }, [activeEntity, citySession]);

  const combinedDraftList: readonly LocalDraftListItem[] = useMemo(() => {
    const locals: LocalDraftListItem[] = localDrafts.map((d) => ({
      id: d.id,
      title: d.title || d.plain.split("\n")[0]?.slice(0, 48) || "",
      format: d.format,
      source: "local",
      updatedAt: d.updatedAt,
    }));
    const cities: LocalDraftListItem[] = cityDrafts.map((d) => ({
      id: `city:${d.id}`,
      title: d.title || d.plainText.split("\n")[0]?.slice(0, 48) || "",
      format: d.format,
      source: "city",
      updatedAt: d.updatedAt,
    }));
    return [...locals, ...cities].sort((a, b) => b.updatedAt - a.updatedAt);
  }, [cityDrafts, localDrafts]);

  const switchFormat = (next: ComposerFormat): void => {
    setFormat(next);
    if (next === "article") {
      setSelectedChannels(["substack", "x-article", "x"]);
      setFocusedChannel("substack");
    } else if (next === "short") {
      setSelectedChannels(["x", "linkedin", "bsky"]);
      setFocusedChannel("x");
      if (shortSegments.every((s) => !s.trim()) && plainBody.trim()) {
        setShortSegments([plainBody.trim()]);
      }
    } else if (next === "carousel") {
      setSelectedChannels(["instagram", "linkedin", "x"]);
      setFocusedChannel("instagram");
    } else {
      setSelectedChannels(["x", "threads", "bsky"]);
      setFocusedChannel("x");
    }
  };

  const handleSelectDraft = (id: string): void => {
    if (id.startsWith("city:")) {
      const cityId = id.slice(5);
      const found = cityDrafts.find((d) => d.id === cityId);
      if (!found) return;
      const imported: LocalDraftRecord = {
        id: `local-city-${found.id}`,
        format: found.format === "article" ? "article" : "short",
        title: found.title,
        lead: found.lead,
        html: plainToHtml(found.plainText),
        plain: found.plainText,
        segments: [found.plainText],
        updatedAt: found.updatedAt,
      };
      setLocalDrafts((prev) => {
        const exists = prev.some((x) => x.id === imported.id);
        const next = exists ? prev : [imported, ...prev];
        saveLocalDrafts(next);
        return next;
      });
      setActiveDraftId(imported.id);
      setFormat(imported.format);
      setTitle(imported.title);
      setLead(imported.lead);
      setHtmlBody(imported.html);
      setPlainBody(imported.plain);
      setShortSegments(imported.segments);
      if (editorRef.current && !editorRef.current.isDestroyed) {
        editorRef.current.commands.setContent(imported.html);
      }
      setDrawerOpen(false);
      return;
    }

    const found = localDrafts.find((d) => d.id === id);
    if (!found) return;
    setActiveDraftId(found.id);
    setFormat(found.format);
    setTitle(found.title);
    setLead(found.lead);
    setHtmlBody(found.html);
    setPlainBody(found.plain);
    setShortSegments(found.segments.length > 0 ? found.segments : [""]);
    if (editorRef.current && !editorRef.current.isDestroyed) {
      editorRef.current.commands.setContent(found.html);
    }
    setDrawerOpen(false);
  };

  const handleCreateDraft = (): void => {
    const fresh = makeBlankDraft();
    setLocalDrafts((prev) => {
      const next = [fresh, ...prev];
      saveLocalDrafts(next);
      return next;
    });
    setActiveDraftId(fresh.id);
    setFormat("article");
    setTitle("");
    setLead("");
    setHtmlBody("");
    setPlainBody("");
    setShortSegments([""]);
    setCoverMedia(null);
    setAttachedMedia([]);
    setVideoAsset(null);
    setUsedRefs(new Set());
    setOverrides({});
    if (editorRef.current && !editorRef.current.isDestroyed) {
      editorRef.current.commands.setContent("");
    }
    setDrawerOpen(false);
  };

  const handleDeleteLocalDraft = (id: string): void => {
    setLocalDrafts((prev) => {
      const next = prev.filter((d) => d.id !== id);
      const safe = next.length > 0 ? next : [makeBlankDraft()];
      saveLocalDrafts(safe);
      if (activeDraftId === id && safe[0]) {
        setActiveDraftId(safe[0].id);
        setFormat(safe[0].format);
        setTitle(safe[0].title);
        setLead(safe[0].lead);
        setHtmlBody(safe[0].html);
        setPlainBody(safe[0].plain);
        setShortSegments(safe[0].segments.length > 0 ? safe[0].segments : [""]);
        if (editorRef.current && !editorRef.current.isDestroyed) {
          editorRef.current.commands.setContent(safe[0].html);
        }
      }
      return safe;
    });
  };

  const buildWork = useCallback((): PublishWork => {
    const allAssets = attachedMedia.map((m) => m.asset);
    if (format === "video" && videoAsset) {
      return {
        kind: "video",
        title: title || "Video Clip",
        description: plainBody || shortSegments.join("\n\n"),
        video: videoAsset,
        ...(coverMedia ? { coverHorizontal: coverMedia.asset } : {}),
        tags: [],
      };
    }
    if (format === "short" || format === "carousel") {
      const segs = (format === "short" ? shortSegments : [plainBody || title])
        .map((s) => s.trim())
        .filter(Boolean);
      const nonEmpty = segs.length > 0 ? segs : [""];
      return {
        kind: "short",
        ...(title ? { title } : {}),
        segments: nonEmpty.map((text, idx) => ({
          text,
          media: idx === 0 ? allAssets : [],
        })),
        tags: [],
      };
    }
    return {
      kind: "article",
      title,
      ...(lead ? { lead } : {}),
      ...(coverMedia ? { cover: coverMedia.asset } : {}),
      cleanHtml: htmlBody,
      plainText: plainBody,
      links: [],
      figures: allAssets.map((asset, index) => ({
        blockIndex: index,
        asset,
      })),
    };
  }, [attachedMedia, coverMedia, format, htmlBody, lead, plainBody, shortSegments, title, videoAsset]);

  const buildJobForTargets = useCallback(
    (targets: readonly ChannelId[]): PublishJob => {
      const mergedOverrides: Record<ChannelId, ChannelOverride> = { ...overrides };
      const hasLong = targets.some((ch) => LONG_CHANNELS.includes(ch));
      if (relayCanonical && hasLong) {
        const canonicalSource = targets.find((ch) => LONG_CHANNELS.includes(ch)) ?? "substack";
        for (const ch of SHORT_CHANNELS) {
          if (!targets.includes(ch)) continue;
          const prev = mergedOverrides[ch];
          mergedOverrides[ch] = {
            mode: prev?.mode ?? "synced",
            ...prev,
            appendCanonicalFrom: canonicalSource,
          };
        }
      }
      if (targets.includes("reddit")) {
        const prev = mergedOverrides.reddit;
        mergedOverrides.reddit = {
          mode: prev?.mode ?? "customized",
          ...prev,
          destinationSubtarget: redditSub,
        };
      }
      if (targets.includes("substack") && substackPub.trim()) {
        const prev = mergedOverrides.substack;
        mergedOverrides.substack = {
          mode: prev?.mode ?? "customized",
          ...prev,
          destinationSubtarget: substackPub.trim(),
        };
      }

      const work = buildWork();
      const canonicalSource = hasLong ? targets.find((ch) => LONG_CHANNELS.includes(ch)) : undefined;

      return {
        jobId: `job-${Date.now()}`,
        origin: "extension",
        surface: "studio",
        cityHost: effectiveSession.cityHost,
        authorDid: effectiveSession.viewerDid || "did:zu:local",
        entityId: effectiveSession.activeEntityId,
        expectedHandles: effectiveSession.expectedHandles,
        draftId: activeDraftId,
        sourceRefs: [...usedRefs],
        contentCid: `cid-${title.length}-${plainBody.length}-${attachedMedia.length}`,
        loroFrontiers: storeRef.current?.getFrontiers() ?? [],
        ...(relayCanonical && canonicalSource ? { canonicalSourceChannel: canonicalSource } : {}),
        targets,
        work,
        overrides: mergedOverrides,
      };
    },
    [
      activeDraftId,
      attachedMedia.length,
      buildWork,
      effectiveSession,
      overrides,
      plainBody.length,
      redditSub,
      relayCanonical,
      substackPub,
      title.length,
      usedRefs,
    ],
  );

  const currentJob = useMemo(() => buildJobForTargets(selectedChannels), [buildJobForTargets, selectedChannels]);

  const focusedAdapter = getComposerAdapter(focusedChannel) ?? OVERSEAS_ADAPTERS[0];
  const focusedDelivery = useMemo(() => {
    if (!focusedAdapter) return undefined;
    const ov = currentJob.overrides?.[focusedAdapter.channel];
    return resolveDeliveryForChannel(focusedAdapter.channel, currentJob.work, {
      ...(ov ? { override: ov } : {}),
      ...(focusedAdapter.preferredAspect ? { preferredAspect: focusedAdapter.preferredAspect } : {}),
      ...(focusedAdapter.maxSegmentChars !== undefined ? { maxSegmentChars: focusedAdapter.maxSegmentChars } : {}),
      ...(focusedAdapter.maxMediaPerSegment !== undefined ? { maxMediaPerSegment: focusedAdapter.maxMediaPerSegment } : {}),
    });
  }, [currentJob, focusedAdapter]);

  const focusedIssues = useMemo(() => {
    if (!focusedAdapter) return [];
    const sess = sessions.find((s) => s.channel === focusedAdapter.channel);
    return runChannelPreflight({
      job: currentJob,
      adapter: focusedAdapter,
      ...(sess ? { session: sess } : {}),
    });
  }, [currentJob, focusedAdapter, sessions]);

  const handleLocalImageUpload = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const previewUrl = URL.createObjectURL(file);
      const asset: AssetRef = {
        cid: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: file.name,
        mime: file.type || "image/jpeg",
        size: bytes.byteLength,
        origin: "local",
        source: { kind: "inline", bytes },
      };
      setAttachedMedia((prev) => [...prev, { asset, previewUrl }]);
    }
    e.target.value = "";
    setStatusMessage(t("studio.photoAdded"));
  };

  const handleLocalVideoUpload = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isLarge = file.size > 15 * 1024 * 1024;
    const asset: AssetRef = isLarge
      ? {
          cid: `local-vid-${Date.now()}`,
          name: file.name,
          mime: file.type || "video/mp4",
          size: file.size,
          origin: "local",
          source: { kind: "stream", streamId: `v2-stream-${Date.now()}` },
        }
      : {
          cid: `local-vid-${Date.now()}`,
          name: file.name,
          mime: file.type || "video/mp4",
          size: file.size,
          origin: "local",
          source: { kind: "inline", bytes: new Uint8Array(await file.arrayBuffer()) },
        };
    setVideoAsset(asset);
    e.target.value = "";
  };

  const handleConnectCity = async (): Promise<void> => {
    const ok = await openCityLoginTab();
    setStatusMessage(ok ? t("city.openedLogin") : t("city.standaloneHint"));
  };

  const handleRefreshCity = async (): Promise<void> => {
    setStatusMessage(t("city.syncing"));
    const res = await refreshCityBridgeState();
    if (!res.runtimeAvailable) {
      setStatusMessage(t("city.standaloneHint"));
      return;
    }
    if (res.connected) {
      applyBundle(res.bundle);
      setStatusMessage(t("city.syncedNow", { count: res.bundle.materials.length }));
    } else {
      setStatusMessage(t("city.needTab"));
    }
  };

  const handlePrepareTargets = async (targets: readonly ChannelId[]): Promise<void> => {
    if (targets.length === 0) return;
    setStatusMessage(t("studio.preparing"));
    const run = await startDeliveryJob(buildJobForTargets(targets));
    if (run) {
      setActiveRun(run);
      setStatusMessage(t("studio.prepared", { count: Object.keys(run.states).length }));
    } else {
      setStatusMessage(t("studio.loadExtHint"));
    }
  };

  const handleResolveSuggestion = useCallback((id: string, accept: boolean) => {
    storeRef.current?.resolveSuggestion(id, accept);
    setSuggestions(storeRef.current?.snapshot().suggestions ?? []);
  }, []);

  const handleChangeChannelText = (ch: ChannelId, text: string): void => {
    const parts = text
      .split(/\n+---\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
    setOverrides((prev) => ({
      ...prev,
      [ch]: {
        ...prev[ch],
        mode: "customized",
        bodyHtml: plainToHtml(text),
        segments: (parts.length > 0 ? parts : [text]).map((seg) => ({ text: seg, media: [] })),
      },
    }));
  };

  const handleResetChannel = (ch: ChannelId): void => {
    storeRef.current?.resetChannelOverride(ch);
    setOverrides((prev) => {
      const next = { ...prev };
      delete next[ch];
      return next;
    });
  };

  return (
    <div>
      <header className="zp-top-bar">
        <div className="zp-bar-group">
          <span className="zp-brand">
            <span className="zp-brand-mark" aria-hidden="true" />
            {t("app.name")}
          </span>

          <button
            type="button"
            className="zp-btn zp-btn-sm zp-drawer-toggle"
            onClick={() => setDrawerOpen((v) => !v)}
          >
            {t("studio.libraryBtn")} ({materials.length})
          </button>

          {cityConnected ? (
            <>
              <select
                aria-label={t("city.identityAria")}
                className="zp-select"
                style={{ minHeight: 38 }}
                value={activeEntityId}
                onChange={(e) => setActiveEntityId(e.target.value)}
              >
                {entities.map((ent) => (
                  <option key={ent.id} value={ent.id}>
                    {ent.name} · {ent.kind === "me" ? t("city.personalSuffix") : t("city.citySuffix")}
                  </option>
                ))}
              </select>
              <span className="zp-badge zp-badge-ok">
                <span className="zp-dot zp-dot-ok" aria-hidden="true" />
                {t("city.connected")}
              </span>
              <button type="button" className="zp-btn zp-btn-sm" onClick={() => void handleRefreshCity()}>
                {t("city.sync")}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="zp-btn zp-btn-sm" onClick={() => void handleConnectCity()}>
                {t("city.connect")}
              </button>
              <button type="button" className="zp-btn zp-btn-sm" onClick={() => void handleRefreshCity()}>
                {t("city.sync")}
              </button>
            </>
          )}
        </div>

        <div className="zp-bar-group">
          <button type="button" className="zp-btn zp-btn-sm" onClick={handleCreateDraft}>
            + {t("studio.newDraft")}
          </button>
          <button type="button" className="zp-btn zp-btn-sm" aria-label={t("lang.aria")} onClick={toggleLocale}>
            {t("lang.toggle")}
          </button>
          <button
            type="button"
            className="zp-btn zp-btn-primary"
            onClick={() => void handlePrepareTargets(selectedChannels)}
          >
            {t("studio.prepareDrafts", { count: selectedChannels.length })}
          </button>
        </div>
      </header>

      <div
        className={`zp-drawer-backdrop${drawerOpen ? " open" : ""}`}
        onClick={() => setDrawerOpen(false)}
        aria-hidden="true"
      />

      <main className="zp-studio-grid">
        <MaterialShelf
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          materials={materials}
          events={events}
          drafts={combinedDraftList}
          activeDraftId={activeDraftId}
          posted={postedNotes}
          usedRefs={usedRefs}
          isArticleMode={format === "article"}
          t={t}
          onSelectDraft={handleSelectDraft}
          onCreateDraft={handleCreateDraft}
          onDeleteLocalDraft={handleDeleteLocalDraft}
          onAttachPhoto={(item, thumbUrl) => {
            if (item.asset) {
              setAttachedMedia((prev) => [...prev, { asset: item.asset!, ...(thumbUrl ? { previewUrl: thumbUrl } : {}) }]);
            }
            setUsedRefs((prev) => new Set([...prev, item.ref]));
            setStatusMessage(t("studio.photoAdded"));
          }}
          onSetCoverPhoto={(item, thumbUrl) => {
            if (item.asset) {
              setCoverMedia({ asset: item.asset, ...(thumbUrl ? { previewUrl: thumbUrl } : {}) });
              setUsedRefs((prev) => new Set([...prev, item.ref]));
            }
          }}
          onInsertText={(text, ref) => {
            if (format === "article") {
              editorRef.current?.chain().focus().insertContent(`<p>${escapeHtml(text)}</p>`).run();
            } else {
              setShortSegments((prev) => {
                const copy = [...prev];
                const last = copy.length - 1;
                copy[last] = copy[last] ? `${copy[last]}\n\n${text}` : text;
                return copy;
              });
            }
            if (ref) setUsedRefs((prev) => new Set([...prev, ref]));
          }}
          onInsertQuote={(q: TapeQuoteItem, ref: string) => {
            const cite = [q.speaker, q.timeLabel].filter(Boolean).join(" · ");
            const line = `“${q.text}” — ${cite}`;
            if (format === "article") {
              editorRef.current?.chain().focus().insertContent(`<blockquote><p>${escapeHtml(line)}</p></blockquote>`).run();
            } else {
              setShortSegments((prev) => [...prev, line]);
            }
            if (ref) setUsedRefs((prev) => new Set([...prev, ref]));
          }}
          onAttachQuoteCard={(asset, previewUrl) => {
            setAttachedMedia((prev) => [...prev, { asset, ...(previewUrl ? { previewUrl } : {}) }]);
            if (asset.fromRef) setUsedRefs((prev) => new Set([...prev, asset.fromRef ?? ""]));
            setStatusMessage(t("studio.quoteCardAdded"));
          }}
          onConvertDeckToArticle={(item) => {
            setFormat("article");
            setTitle(item.title);
            setLead(item.excerpt ?? "");
            setUsedRefs((prev) => new Set([...prev, item.ref]));
            setStatusMessage(t("studio.deckLoaded"));
          }}
          onUseDeckForLinkedIn={(item) => {
            setFormat("carousel");
            setFocusedChannel("linkedin");
            if (!selectedChannels.includes("linkedin")) {
              setSelectedChannels((prev) => [...prev, "linkedin"]);
            }
            setUsedRefs((prev) => new Set([...prev, item.ref]));
            setStatusMessage(t("studio.deckLinkedIn", { title: item.title }));
          }}
        />

        <section className="zp-manuscript">
          {!cityConnected ? <div className="zp-notice">{t("studio.disconnectedHint")}</div> : null}
          {statusMessage ? <div className="zp-notice">{statusMessage}</div> : null}

          <div className="zp-kicker">
            <div className="zp-seg" role="tablist" aria-label={t("studio.typeArticle")}>
              {(
                [
                  ["article", t("studio.typeArticle")],
                  ["short", t("studio.typeShort")],
                  ["carousel", t("studio.typeCarousel")],
                  ["video", t("studio.typeVideo")],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={format === id}
                  className={`zp-seg-btn${format === id ? " on" : ""}`}
                  onClick={() => switchFormat(id)}
                >
                  {label}
                </button>
              ))}
            </div>

            <span>
              {usedRefs.size > 0
                ? t("studio.savedWithRefs", { count: usedRefs.size })
                : t("studio.savedStatus")}
            </span>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            style={{ display: "none" }}
            onChange={(e) => void handleLocalImageUpload(e)}
          />
          <input
            ref={videoInputRef}
            type="file"
            accept="video/*"
            style={{ display: "none" }}
            onChange={(e) => void handleLocalVideoUpload(e)}
          />

          {format === "article" ? (
            <>
              <div className="zp-cover-bar">
                <div className="zp-bar-group">
                  {coverMedia?.previewUrl ? (
                    <img src={coverMedia.previewUrl} alt={t("studio.coverLabel")} className="zp-cover-preview" />
                  ) : null}
                  <span>
                    {t("studio.coverLabel")}
                    {coverMedia ? ` · ${coverMedia.asset.name}` : ""}
                  </span>
                </div>
                <div className="zp-bar-group">
                  {coverMedia ? (
                    <button type="button" className="zp-btn zp-btn-sm" onClick={() => setCoverMedia(null)}>
                      {t("studio.removeCover")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="zp-btn zp-btn-sm"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {t("studio.uploadLocal")}
                    </button>
                  )}
                </div>
              </div>

              <input
                aria-label={t("studio.titlePlaceholder")}
                placeholder={t("studio.titlePlaceholder")}
                className="zp-title-input"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  storeRef.current?.setMeta({ title: e.target.value });
                }}
              />

              <input
                aria-label={t("studio.leadPlaceholder")}
                placeholder={t("studio.leadPlaceholder")}
                className="zp-lead-input"
                value={lead}
                onChange={(e) => {
                  setLead(e.target.value);
                  storeRef.current?.setMeta({ lead: e.target.value });
                }}
              />

              <div className="zp-toolbar">
                <button
                  type="button"
                  className="zp-btn zp-btn-sm"
                  onClick={() => editorRef.current?.chain().focus().toggleHeading({ level: 2 }).run()}
                >
                  {t("studio.toolH2")}
                </button>
                <button
                  type="button"
                  className="zp-btn zp-btn-sm"
                  onClick={() => editorRef.current?.chain().focus().toggleBold().run()}
                >
                  {t("studio.toolBold")}
                </button>
                <button
                  type="button"
                  className="zp-btn zp-btn-sm"
                  onClick={() => editorRef.current?.chain().focus().toggleBlockquote().run()}
                >
                  {t("studio.toolQuote")}
                </button>
                <button
                  type="button"
                  className="zp-btn zp-btn-sm"
                  onClick={() => {
                    const url = window.prompt(t("studio.toolLinkPrompt"));
                    if (url && /^https?:\/\//i.test(url.trim())) {
                      editorRef.current?.chain().focus().setLink({ href: url.trim() }).run();
                    }
                  }}
                >
                  {t("studio.toolLink")}
                </button>
                <button
                  type="button"
                  className="zp-btn zp-btn-sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  {t("studio.uploadLocal")}
                </button>
              </div>

              <TiptapLoroEditor
                loroDoc={pmLoroDoc}
                initialHtml={htmlBody}
                placeholder={t("studio.editorPlaceholder")}
                acceptLabel={t("suggest.accept")}
                dismissLabel={t("suggest.dismiss")}
                suggestions={suggestions}
                onEditorReady={(ed) => {
                  editorRef.current = ed;
                }}
                onUpdateContent={(nextHtml, nextPlain) => {
                  setHtmlBody(nextHtml);
                  setPlainBody(nextPlain);
                  storeRef.current?.setBodyText(nextPlain);
                }}
                onResolveSuggestion={handleResolveSuggestion}
              />
            </>
          ) : format === "short" ? (
            <div>
              {shortSegments.map((seg, idx) => (
                <div key={`seg-${idx}`} className="zp-proof" style={{ marginBottom: 10 }}>
                  <div className="zp-kicker" style={{ marginBottom: 6 }}>
                    <span>{t("studio.segmentLabel", { n: idx + 1 })}</span>
                    <div className="zp-bar-group">
                      <span className={`zp-badge ${seg.length > 280 ? "zp-badge-clay" : "zp-badge-soft"}`}>
                        {seg.length} / 280
                      </span>
                      {shortSegments.length > 1 ? (
                        <button
                          type="button"
                          className="zp-btn zp-btn-sm"
                          onClick={() => setShortSegments((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          {t("studio.removeSegment")}
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <textarea
                    className="zp-textarea"
                    placeholder={t("studio.shortPlaceholder")}
                    value={seg}
                    onChange={(e) => {
                      const val = e.target.value;
                      setShortSegments((prev) => prev.map((item, i) => (i === idx ? val : item)));
                      setPlainBody(shortSegments.map((item, i) => (i === idx ? val : item)).join("\n\n"));
                    }}
                  />
                </div>
              ))}
              <div className="zp-bar-group">
                <button
                  type="button"
                  className="zp-btn zp-btn-sm"
                  onClick={() => setShortSegments((prev) => [...prev, ""])}
                >
                  {t("studio.addSegment")}
                </button>
                <button
                  type="button"
                  className="zp-btn zp-btn-sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  {t("studio.uploadLocal")}
                </button>
              </div>
            </div>
          ) : format === "carousel" ? (
            <div>
              <input
                aria-label={t("studio.titlePlaceholder")}
                placeholder={t("studio.titlePlaceholder")}
                className="zp-title-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <textarea
                className="zp-textarea"
                placeholder={t("studio.shortPlaceholder")}
                value={plainBody}
                onChange={(e) => setPlainBody(e.target.value)}
              />
              <div className="zp-bar-group" style={{ marginTop: 10 }}>
                <button
                  type="button"
                  className="zp-btn zp-btn-sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  {t("studio.uploadLocal")}
                </button>
              </div>
            </div>
          ) : (
            <div className="zp-proof">
              <div className="zp-mat-quote">{t("studio.videoV2Hint")}</div>
              <div className="zp-bar-group" style={{ marginBottom: 12 }}>
                <button
                  type="button"
                  className="zp-btn zp-btn-primary"
                  onClick={() => videoInputRef.current?.click()}
                >
                  {t("studio.uploadVideo")}
                </button>
                {videoAsset ? (
                  <span className="zp-badge zp-badge-ok">
                    {videoAsset.name} ({Math.max(1, Math.round(videoAsset.size / 1024))} KB)
                  </span>
                ) : null}
              </div>
              <input
                aria-label={t("studio.titlePlaceholder")}
                placeholder={t("studio.titlePlaceholder")}
                className="zp-input"
                style={{ marginBottom: 8 }}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <textarea
                className="zp-textarea"
                placeholder={t("studio.shortPlaceholder")}
                value={plainBody}
                onChange={(e) => setPlainBody(e.target.value)}
              />
            </div>
          )}

          <div style={{ marginTop: 16 }}>
            <div className="zp-kicker" style={{ marginBottom: 6 }}>
              <span>{t("studio.attachedMedia", { count: attachedMedia.length })}</span>
              <button
                type="button"
                className="zp-btn zp-btn-sm"
                onClick={() => fileInputRef.current?.click()}
              >
                + {t("studio.uploadLocal")}
              </button>
            </div>
            {attachedMedia.length === 0 ? (
              <div className="zp-mat-quote">{t("studio.noMediaYet")}</div>
            ) : (
              <div className="zp-media-strip">
                {attachedMedia.map((m, idx) => (
                  <div key={`${m.asset.cid}-${idx}`} className="zp-media-chip">
                    {m.previewUrl ? (
                      <img src={m.previewUrl} alt={m.asset.name} />
                    ) : (
                      <div className="zp-photo-box" style={{ height: 66 }}>
                        <span>{m.asset.name.slice(0, 10)}</span>
                      </div>
                    )}
                    <div className="zp-media-chip-actions">
                      {format === "article" ? (
                        <button
                          type="button"
                          className="zp-btn zp-btn-sm"
                          style={{ minHeight: 26, minWidth: 26, padding: "0 4px", fontSize: 11 }}
                          onClick={() => setCoverMedia(m)}
                        >
                          {t("studio.setCover")}
                        </button>
                      ) : (
                        <span style={{ fontSize: 11, padding: "2px 4px" }}>#{idx + 1}</span>
                      )}
                      <button
                        type="button"
                        className="zp-btn zp-btn-sm"
                        style={{ minHeight: 26, minWidth: 26, padding: "0 4px", fontSize: 11 }}
                        onClick={() => setAttachedMedia((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <ChannelPanel
          longChannels={LONG_CHANNELS}
          shortChannels={SHORT_CHANNELS}
          selectedChannels={selectedChannels}
          focusedChannel={focusedChannel}
          relayCanonical={relayCanonical}
          redditSub={redditSub}
          substackPub={substackPub}
          overrides={overrides}
          sessions={sessions}
          citySession={effectiveSession}
          focusedDelivery={focusedDelivery}
          focusedIssues={focusedIssues}
          activeRun={activeRun}
          t={t}
          onToggleChannel={(ch) => {
            setSelectedChannels((prev) => (prev.includes(ch) ? prev.filter((x) => x !== ch) : [...prev, ch]));
          }}
          onFocusChannel={setFocusedChannel}
          onToggleRelay={() => setRelayCanonical((v) => !v)}
          onChangeRedditSub={setRedditSub}
          onChangeSubstackPub={setSubstackPub}
          onChangeChannelText={handleChangeChannelText}
          onResetChannel={handleResetChannel}
          onRecheckSessions={() => {
            void probeChannelSessions([...LONG_CHANNELS, ...SHORT_CHANNELS]).then(setSessions);
          }}
          onTestSingleChannel={(ch) => void handlePrepareTargets([ch])}
          onFocusDeliveryTab={(ch) => void sendExtensionRequest({ type: "FOCUS_CHANNEL_TAB", channel: ch })}
          onRetryDeliveryChannel={(ch) => void sendExtensionRequest({ type: "RETRY_CHANNEL", channel: ch })}
        />
      </main>
    </div>
  );
}
