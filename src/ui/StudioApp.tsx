import type { Editor } from "@tiptap/react";
import { LoroDoc } from "loro-crdt";
import type { LoroDocType } from "loro-prosemirror";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getComposerAdapter, OVERSEAS_ADAPTERS } from "../adapters/registry.ts";
import type {
  AssetRef,
  ChannelId,
  ChannelOverride,
  CityIdentitySession,
  CityMaterialItem,
  PublishJob,
  TapeQuoteItem,
} from "../contracts/composer.ts";
import type { ChannelSessionInfo } from "../contracts/messages.ts";
import { resolveDeliveryForChannel } from "../core/format-engine.ts";
import { ManuscriptLoroStore, type StoredSuggestion } from "../core/manuscript-loro.ts";
import {
  DEFAULT_CITY_SESSION,
  fetchCityBridgeState,
  openCityLoginTab,
  probeChannelSessions,
  refreshCityBridgeState,
  startDeliveryJob,
  subscribeCityBridgeUpdates,
} from "../core/pol-bridge.ts";
import { runChannelPreflight } from "../core/preflight.ts";
import { getLocalizedSeedData, useLocale } from "./i18n.ts";
import { MaterialShelf } from "./MaterialShelf.tsx";
import { TiptapLoroEditor } from "./TiptapLoroEditor.tsx";

const WAVE1_CHANNELS: readonly ChannelId[] = ["substack", "x-article", "medium", "linkedin-article"];
const WAVE2_CHANNELS: readonly ChannelId[] = ["x", "linkedin", "bsky", "threads", "instagram", "reddit", "substack-note"];

export function StudioApp(): ReactNode {
  const { locale, toggleLocale, t } = useLocale();
  const initialSeed = useMemo(() => getLocalizedSeedData(locale), [locale]);
  const userEditedRef = useRef(false);

  const storeRef = useRef<ManuscriptLoroStore | null>(null);
  if (!storeRef.current) {
    const store = new ManuscriptLoroStore();
    store.setMeta({
      title: initialSeed.title,
      lead: initialSeed.lead,
      eventId: "ev-longevity",
      noteKey: "note-20261209",
    });
    store.proposeSuggestion({
      id: "sug-01",
      authorLabel: "Sandbox Agent",
      kind: "insert-figure",
      summary: initialSeed.suggestionSummary,
      targetText: initialSeed.suggestionTarget,
      proposedText: initialSeed.suggestionProposed,
      createdAt: Date.now(),
    });
    storeRef.current = store;
  }

  const pmLoroDoc = useMemo(() => new LoroDoc() as LoroDocType, []);
  const editorRef = useRef<Editor | null>(null);

  const [session, setSession] = useState<CityIdentitySession>(DEFAULT_CITY_SESSION);
  const [cityMaterials, setCityMaterials] = useState<readonly CityMaterialItem[]>([]);
  const [cityConnected, setCityConnected] = useState(false);

  const [title, setTitle] = useState(initialSeed.title);
  const [lead, setLead] = useState(initialSeed.lead);
  const [htmlBody, setHtmlBody] = useState(initialSeed.html);
  const [plainBody, setPlainBody] = useState(initialSeed.plain);
  const [usedRefs, setUsedRefs] = useState<ReadonlySet<string>>(() => new Set(["arc:deck-01"]));
  const [attachedAssets, setAttachedAssets] = useState<readonly AssetRef[]>([]);
  const [suggestions, setSuggestions] = useState<readonly StoredSuggestion[]>(
    () => storeRef.current?.snapshot().suggestions ?? [],
  );

  const [selectedChannels, setSelectedChannels] = useState<readonly ChannelId[]>([
    "substack",
    "x-article",
    "x",
    "linkedin",
    "bsky",
    "reddit",
  ]);
  const [focusedChannel, setFocusedChannel] = useState<ChannelId>("x");
  const [relayCanonical, setRelayCanonical] = useState(true);
  const [redditSub, setRedditSub] = useState("r/longevity");
  const [overrides, setOverrides] = useState<Readonly<Record<ChannelId, ChannelOverride>>>({});
  const [sessions, setSessions] = useState<readonly ChannelSessionInfo[]>([]);
  const [statusMessage, setStatusMessage] = useState<string>("");

  useEffect(() => {
    if (userEditedRef.current) return;
    setTitle(initialSeed.title);
    setLead(initialSeed.lead);
    setHtmlBody(initialSeed.html);
    setPlainBody(initialSeed.plain);
    storeRef.current?.setMeta({ title: initialSeed.title, lead: initialSeed.lead });
    if (editorRef.current && !editorRef.current.isDestroyed) {
      editorRef.current.commands.setContent(initialSeed.html);
    }
    setSuggestions([
      {
        id: "sug-01",
        authorLabel: "Sandbox Agent",
        kind: "insert-figure",
        summary: initialSeed.suggestionSummary,
        targetText: initialSeed.suggestionTarget,
        proposedText: initialSeed.suggestionProposed,
        createdAt: Date.now(),
      },
    ]);
  }, [initialSeed]);

  useEffect(() => {
    void fetchCityBridgeState().then((res) => {
      setSession(res.session);
      setCityConnected(res.connected);
      if (res.connected && res.materials.length > 0) {
        setCityMaterials(res.materials);
      }
    });
    const unsub = subscribeCityBridgeUpdates((nextSession, nextMaterials) => {
      setSession(nextSession);
      setCityConnected(true);
      setCityMaterials(nextMaterials);
      setStatusMessage(t("city.syncedNow", { host: nextSession.cityHost, count: nextMaterials.length }));
    });
    void probeChannelSessions([...WAVE1_CHANNELS, ...WAVE2_CHANNELS]).then(setSessions);
    return unsub;
  }, [t]);

  const materials = cityConnected && cityMaterials.length > 0 ? cityMaterials : initialSeed.materials;

  const currentJob: PublishJob = useMemo(() => {
    const mergedOverrides: Record<ChannelId, ChannelOverride> = { ...overrides };
    if (relayCanonical) {
      for (const ch of WAVE2_CHANNELS) {
        if (!selectedChannels.includes(ch)) continue;
        const prev = mergedOverrides[ch];
        mergedOverrides[ch] = {
          mode: prev?.mode ?? "synced",
          ...prev,
          appendCanonicalFrom: "substack",
        };
      }
    }
    if (selectedChannels.includes("reddit")) {
      const prev = mergedOverrides.reddit;
      mergedOverrides.reddit = {
        mode: prev?.mode ?? "customized",
        ...prev,
        destinationSubtarget: redditSub,
      };
    }

    return {
      jobId: `job-${Date.now()}`,
      origin: "extension",
      surface: "studio",
      cityHost: session.cityHost,
      authorDid: session.viewerDid,
      entityId: session.activeEntityId,
      expectedHandles: session.expectedHandles,
      draftId: "draft-01",
      noteKey: "note-20261209",
      eventId: "ev-longevity",
      sourceRefs: [...usedRefs],
      contentCid: `cid-${title.length}-${plainBody.length}`,
      loroFrontiers: storeRef.current?.getFrontiers() ?? [],
      ...(relayCanonical ? { canonicalSourceChannel: "substack" } : {}),
      targets: selectedChannels,
      work: {
        kind: "article",
        title,
        lead,
        cleanHtml: htmlBody,
        plainText: plainBody,
        links: [],
        figures: attachedAssets.map((asset, index) => ({
          blockIndex: index,
          asset,
        })),
      },
      overrides: mergedOverrides,
    };
  }, [
    attachedAssets,
    htmlBody,
    lead,
    overrides,
    plainBody,
    redditSub,
    relayCanonical,
    selectedChannels,
    session,
    title,
    usedRefs,
  ]);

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

  const toggleChannel = (ch: ChannelId): void => {
    setFocusedChannel(ch);
    setSelectedChannels((prev) => (prev.includes(ch) ? prev.filter((x) => x !== ch) : [...prev, ch]));
  };

  const handleResolveSuggestion = useCallback((id: string, accept: boolean) => {
    userEditedRef.current = true;
    storeRef.current?.resolveSuggestion(id, accept);
    setSuggestions(storeRef.current?.snapshot().suggestions ?? []);
  }, []);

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
    setSession(res.session);
    setCityConnected(res.connected);
    if (res.connected) {
      setCityMaterials(res.materials);
      setStatusMessage(t("city.syncedNow", { host: res.session.cityHost, count: res.materials.length }));
    } else {
      setStatusMessage(t("city.needTab"));
    }
  };

  const handlePrepareDrafts = async (): Promise<void> => {
    setStatusMessage(t("studio.preparing"));
    const run = await startDeliveryJob(currentJob);
    if (run) {
      setStatusMessage(t("studio.prepared", { count: Object.keys(run.states).length }));
    } else {
      setStatusMessage(t("studio.loadExtHint"));
    }
  };

  const formatIssueMessage = (code: string, fallback: string, channelLabel: string): string => {
    if (code === "not-signed-in") return t("preflight.notSignedIn", { channel: channelLabel });
    if (code === "missing-subtarget") return t("preflight.missingSubreddit");
    if (code === "video-stream-v2-only") return t("preflight.videoStreamV2");
    if (code === "account-mismatch") {
      const exp = session.expectedHandles[focusedChannel] ?? "";
      return t("preflight.accountMismatch", { expected: exp });
    }
    return fallback;
  };

  return (
    <div>
      <header className="zp-top-bar">
        <div className="zp-bar-group">
          <span className="zp-brand">
            <span className="zp-brand-mark" aria-hidden="true" />
            {t("app.name")}
          </span>
          <button type="button" className="zp-identity-btn" onClick={() => void handleConnectCity()}>
            <span className="zp-avatar" aria-hidden="true">
              ZC
            </span>
            <span>
              {session.activeEntityName} · {session.cityHost}
            </span>
          </button>
          <span className={`zp-badge ${cityConnected ? "zp-badge-ok" : "zp-badge-clay"}`}>
            {cityConnected ? t("city.connected") : t("city.disconnected")}
          </span>
          {!cityConnected ? (
            <button type="button" className="zp-btn" onClick={() => void handleConnectCity()}>
              {t("city.signIn")}
            </button>
          ) : null}
          <button type="button" className="zp-btn" onClick={() => void handleRefreshCity()}>
            {t("city.sync")}
          </button>
        </div>

        <div className="zp-bar-group">
          {statusMessage ? <span className="zp-badge zp-badge-soft">{statusMessage}</span> : null}
          <button type="button" className="zp-btn" aria-label={t("lang.aria")} onClick={toggleLocale}>
            {t("lang.toggle")}
          </button>
          <button type="button" className="zp-btn zp-btn-primary" onClick={() => void handlePrepareDrafts()}>
            {t("studio.prepareDrafts", { count: selectedChannels.length })}
          </button>
        </div>
      </header>

      <main className="zp-studio-grid">
        <MaterialShelf
          materials={materials}
          usedRefs={usedRefs}
          eventTitle={initialSeed.eventTitle}
          activeDraftTitle={title}
          t={t}
          onInsertText={(text, ref) => {
            userEditedRef.current = true;
            editorRef.current?.chain().focus().insertContent(`<p>${text}</p>`).run();
            if (ref) setUsedRefs((prev) => new Set([...prev, ref]));
          }}
          onInsertQuote={(q: TapeQuoteItem, ref: string) => {
            userEditedRef.current = true;
            const cite = [q.speaker, q.timeLabel].filter(Boolean).join(" · ");
            editorRef.current?.chain().focus().insertContent(`<blockquote><p>“${q.text}” — ${cite}</p></blockquote>`).run();
            if (ref) setUsedRefs((prev) => new Set([...prev, ref]));
          }}
          onAttachQuoteCard={(asset: AssetRef) => {
            setAttachedAssets((prev) => [...prev, asset]);
            if (asset.fromRef) setUsedRefs((prev) => new Set([...prev, asset.fromRef ?? ""]));
            setStatusMessage(t("studio.quoteCardAdded"));
          }}
          onConvertDeckToArticle={(item) => {
            userEditedRef.current = true;
            setTitle(item.title);
            setLead(item.excerpt ?? initialSeed.lead);
            setUsedRefs((prev) => new Set([...prev, item.ref]));
            setStatusMessage(t("studio.deckLoaded"));
          }}
          onUseDeckForLinkedIn={(item) => {
            setFocusedChannel("linkedin");
            if (!selectedChannels.includes("linkedin")) {
              setSelectedChannels((prev) => [...prev, "linkedin"]);
            }
            setUsedRefs((prev) => new Set([...prev, item.ref]));
            setStatusMessage(t("studio.deckLinkedIn", { title: item.title }));
          }}
        />

        <section className="zp-manuscript">
          <div className="zp-kicker">
            <span>{t("studio.loroStatus", { count: usedRefs.size })}</span>
            <span className="zp-badge zp-badge-ok">{t("studio.draftActive")}</span>
          </div>

          <input
            aria-label={t("studio.titlePlaceholder")}
            placeholder={t("studio.titlePlaceholder")}
            className="zp-title-input"
            value={title}
            onChange={(e) => {
              userEditedRef.current = true;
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
              userEditedRef.current = true;
              setLead(e.target.value);
              storeRef.current?.setMeta({ lead: e.target.value });
            }}
          />

          <TiptapLoroEditor
            loroDoc={pmLoroDoc}
            initialHtml={initialSeed.html}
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
        </section>

        <aside className="zp-channels">
          <div className="zp-kicker">
            <span>{t("studio.wave1")}</span>
            <span>{t("studio.canonical")}</span>
          </div>
          <div className="zp-pill-wrap">
            {WAVE1_CHANNELS.map((ch) => {
              const adapter = getComposerAdapter(ch);
              if (!adapter) return null;
              const on = selectedChannels.includes(ch);
              return (
                <button
                  key={ch}
                  type="button"
                  className={`zp-net-pill${focusedChannel === ch ? " focused" : ""}`}
                  onClick={() => toggleChannel(ch)}
                >
                  <span className={`zp-badge ${on ? "zp-badge-ok" : "zp-badge-soft"}`}>
                    {on ? t("studio.on") : t("studio.off")}
                  </span>
                  <span>{adapter.label}</span>
                </button>
              );
            })}
          </div>

          <div className="zp-kicker">
            <span>{t("studio.wave2")}</span>
            <button type="button" className="zp-btn" onClick={() => setRelayCanonical((v) => !v)}>
              {relayCanonical ? t("studio.relayOn") : t("studio.relayOff")}
            </button>
          </div>
          <div className="zp-pill-wrap">
            {WAVE2_CHANNELS.map((ch) => {
              const adapter = getComposerAdapter(ch);
              if (!adapter) return null;
              const on = selectedChannels.includes(ch);
              return (
                <button
                  key={ch}
                  type="button"
                  className={`zp-net-pill${focusedChannel === ch ? " focused" : ""}`}
                  onClick={() => toggleChannel(ch)}
                >
                  <span className={`zp-badge ${on ? "zp-badge-soft" : "zp-badge-clay"}`}>
                    {on ? t("studio.on") : t("studio.off")}
                  </span>
                  <span>{adapter.label}</span>
                </button>
              );
            })}
          </div>

          {focusedChannel === "reddit" ? (
            <div style={{ marginBottom: 12 }}>
              <div className="zp-kicker">
                <label htmlFor="zp-reddit-sub">{t("studio.redditSub")}</label>
                <span>{t("studio.required")}</span>
              </div>
              <input
                id="zp-reddit-sub"
                className="zp-input"
                value={redditSub}
                onChange={(e) => setRedditSub(e.target.value)}
              />
            </div>
          ) : null}

          {focusedIssues.length > 0 && focusedAdapter ? (
            <div className="zp-sp-row">
              {focusedIssues.map((iss) => (
                <div key={`${iss.channel}-${iss.code}`} className="zp-badge zp-badge-clay" style={{ marginBottom: 6 }}>
                  {formatIssueMessage(iss.code, iss.message, focusedAdapter.label)}
                </div>
              ))}
            </div>
          ) : null}

          {focusedAdapter && focusedDelivery ? (
            <div className="zp-proof">
              <div className="zp-kicker">
                <strong>{t("studio.preview", { channel: focusedAdapter.label })}</strong>
                <button
                  type="button"
                  className="zp-btn"
                  onClick={() => {
                    storeRef.current?.resetChannelOverride(focusedAdapter.channel);
                    setOverrides((prev) => {
                      const next = { ...prev };
                      delete next[focusedAdapter.channel];
                      return next;
                    });
                  }}
                >
                  {t("studio.reset")}
                </button>
              </div>

              {focusedDelivery.kind === "article" ? (
                <div>
                  <div className="zp-mat-title">{focusedDelivery.title}</div>
                  <div className="zp-mat-quote">{focusedDelivery.plainText.slice(0, 220)}…</div>
                </div>
              ) : focusedDelivery.kind === "carousel" ? (
                <div>
                  <div className="zp-mat-quote">{focusedDelivery.caption.slice(0, 220)}</div>
                  <span className="zp-badge zp-badge-soft">
                    {t("studio.slidesMeta", {
                      count: focusedDelivery.slides.length,
                      aspect: focusedDelivery.preferredAspect,
                    })}
                  </span>
                </div>
              ) : focusedDelivery.kind === "thread" ? (
                <div>
                  {focusedDelivery.segments.slice(0, 3).map((seg, i) => (
                    <div key={`${i}-${seg.text.slice(0, 12)}`} className="zp-sp-row">
                      <div className="zp-mat-quote">{seg.text}</div>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </aside>
      </main>
    </div>
  );
}
