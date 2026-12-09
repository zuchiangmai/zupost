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
  DEFAULT_CITY_MATERIALS,
  DEFAULT_CITY_SESSION,
  fetchCityBridgeState,
  probeChannelSessions,
  startDeliveryJob,
} from "../core/pol-bridge.ts";
import { runChannelPreflight } from "../core/preflight.ts";
import { MaterialShelf } from "./MaterialShelf.tsx";
import { TiptapLoroEditor } from "./TiptapLoroEditor.tsx";

const WAVE1_CHANNELS: readonly ChannelId[] = ["substack", "x-article", "medium", "linkedin-article"];
const WAVE2_CHANNELS: readonly ChannelId[] = ["x", "linkedin", "bsky", "threads", "instagram", "reddit", "substack-note"];

const INITIAL_HTML = [
  "<p>Quarterly ApoB checks paired with two-week continuous glucose curves catch metabolic drift years before annual fasting bloodwork shifts outside reference bounds.</p>",
  "<h2>Cohort Findings</h2>",
  "<p>Standardized post-meal recovery slopes separated insulin-sensitive participants from early drift cohorts across the 90-day ZuChiangMai roundtable dataset.</p>",
].join("");

const INITIAL_PLAIN =
  "Quarterly ApoB checks paired with two-week continuous glucose curves catch metabolic drift years before annual fasting bloodwork shifts outside reference bounds.\n\nCohort Findings\n\nStandardized post-meal recovery slopes separated insulin-sensitive participants from early drift cohorts across the 90-day ZuChiangMai roundtable dataset.";

export function StudioApp(): ReactNode {
  const storeRef = useRef<ManuscriptLoroStore | null>(null);
  if (!storeRef.current) {
    const store = new ManuscriptLoroStore();
    store.setMeta({
      title: "Longevity Biomarkers in Clinical Practice",
      lead: "Field notes on post-meal glucose curves, ApoB thresholds, and sleep recovery.",
      eventId: "ev-longevity",
      noteKey: "note-20261209",
    });
    store.proposeSuggestion({
      id: "sug-01",
      authorLabel: "Sandbox Agent",
      kind: "insert-figure",
      summary: "Insert Deck P4 (Meal Slope) after Cohort Findings",
      targetText: "Cohort Findings",
      proposedText: "Figure 4 (Deck P4): Two-hour post-meal recovery slope separates early drift cohorts.",
      createdAt: Date.now(),
    });
    storeRef.current = store;
  }

  const pmLoroDoc = useMemo(() => new LoroDoc() as LoroDocType, []);
  const editorRef = useRef<Editor | null>(null);

  const [session, setSession] = useState<CityIdentitySession>(DEFAULT_CITY_SESSION);
  const [materials, setMaterials] = useState<readonly CityMaterialItem[]>(DEFAULT_CITY_MATERIALS);
  const [cityConnected, setCityConnected] = useState(false);

  const [title, setTitle] = useState("Longevity Biomarkers in Clinical Practice");
  const [lead, setLead] = useState("Field notes on post-meal glucose curves, ApoB thresholds, and sleep recovery.");
  const [htmlBody, setHtmlBody] = useState(INITIAL_HTML);
  const [plainBody, setPlainBody] = useState(INITIAL_PLAIN);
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
    void fetchCityBridgeState().then((res) => {
      setSession(res.session);
      setMaterials(res.materials);
      setCityConnected(res.connected);
    });
    void probeChannelSessions([...WAVE1_CHANNELS, ...WAVE2_CHANNELS]).then(setSessions);
  }, []);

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
    storeRef.current?.resolveSuggestion(id, accept);
    setSuggestions(storeRef.current?.snapshot().suggestions ?? []);
  }, []);

  const handlePrepareDrafts = async (): Promise<void> => {
    setStatusMessage("Preparing overseas drafts in ZuPost tab group…");
    const run = await startDeliveryJob(currentJob);
    if (run) {
      setStatusMessage(`Opened ${Object.keys(run.states).length} overseas channels in Chrome Side Panel.`);
    } else {
      setStatusMessage("Load unpacked extension in Chrome to run tab-group draft injection.");
    }
  };

  return (
    <div>
      <header className="zp-top-bar">
        <div className="zp-bar-group">
          <span className="zp-brand">
            <span className="zp-brand-mark" aria-hidden="true" />
            ZuPost
          </span>
          <button type="button" className="zp-identity-btn">
            <span className="zp-avatar" aria-hidden="true">
              ZC
            </span>
            <span>
              {session.activeEntityName} · {session.cityHost}
            </span>
          </button>
          <span className={`zp-badge ${cityConnected ? "zp-badge-ok" : "zp-badge-soft"}`}>
            {cityConnected ? "Bridge Live" : "Local Seed"}
          </span>
        </div>

        <div className="zp-bar-group">
          {statusMessage ? <span className="zp-badge zp-badge-soft">{statusMessage}</span> : null}
          <button type="button" className="zp-btn zp-btn-primary" onClick={() => void handlePrepareDrafts()}>
            Prepare {selectedChannels.length} Drafts
          </button>
        </div>
      </header>

      <main className="zp-studio-grid">
        <MaterialShelf
          materials={materials}
          usedRefs={usedRefs}
          eventTitle="Longevity Roundtable"
          onInsertText={(text, ref) => {
            editorRef.current?.chain().focus().insertContent(`<p>${text}</p>`).run();
            if (ref) setUsedRefs((prev) => new Set([...prev, ref]));
          }}
          onInsertQuote={(q: TapeQuoteItem, ref: string) => {
            const cite = [q.speaker, q.timeLabel].filter(Boolean).join(" · ");
            editorRef.current?.chain().focus().insertContent(`<blockquote><p>“${q.text}” — ${cite}</p></blockquote>`).run();
            if (ref) setUsedRefs((prev) => new Set([...prev, ref]));
          }}
          onAttachQuoteCard={(asset: AssetRef) => {
            setAttachedAssets((prev) => [...prev, asset]);
            if (asset.fromRef) setUsedRefs((prev) => new Set([...prev, asset.fromRef ?? ""]));
            setStatusMessage("Added 4:5 Quote Card for Instagram & X.");
          }}
          onConvertDeckToArticle={(item) => {
            setTitle(item.title);
            setLead(item.excerpt ?? "Structured field summary generated from Archive Deck.");
            setUsedRefs((prev) => new Set([...prev, item.ref]));
            setStatusMessage("Loaded Deck outline into manuscript.");
          }}
          onUseDeckForLinkedIn={(item) => {
            setFocusedChannel("linkedin");
            if (!selectedChannels.includes("linkedin")) {
              setSelectedChannels((prev) => [...prev, "linkedin"]);
            }
            setUsedRefs((prev) => new Set([...prev, item.ref]));
            setStatusMessage(`Attached ${item.title} for LinkedIn PDF Carousel.`);
          }}
        />

        <section className="zp-manuscript">
          <div className="zp-kicker">
            <span>Tiptap + Loro Synced · {usedRefs.size} Archive refs</span>
            <span className="zp-badge zp-badge-ok">Draft Active</span>
          </div>

          <input
            aria-label="Article title"
            className="zp-title-input"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              storeRef.current?.setMeta({ title: e.target.value });
            }}
          />

          <input
            aria-label="Subtitle"
            className="zp-lead-input"
            value={lead}
            onChange={(e) => {
              setLead(e.target.value);
              storeRef.current?.setMeta({ lead: e.target.value });
            }}
          />

          <TiptapLoroEditor
            loroDoc={pmLoroDoc}
            initialHtml={INITIAL_HTML}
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
            <span>Wave 1 · Long-Form Essays</span>
            <span>Canonical</span>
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
                  <span className={`zp-badge ${on ? "zp-badge-ok" : "zp-badge-soft"}`}>{on ? "On" : "Off"}</span>
                  <span>{adapter.label}</span>
                </button>
              );
            })}
          </div>

          <div className="zp-kicker">
            <span>Wave 2 · Threads &amp; Carousels</span>
            <button type="button" className="zp-btn" onClick={() => setRelayCanonical((v) => !v)}>
              {relayCanonical ? "Link Relay On" : "Link Relay Off"}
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
                  <span className={`zp-badge ${on ? "zp-badge-soft" : "zp-badge-clay"}`}>{on ? "On" : "Off"}</span>
                  <span>{adapter.label}</span>
                </button>
              );
            })}
          </div>

          {focusedChannel === "reddit" ? (
            <div style={{ marginBottom: 12 }}>
              <div className="zp-kicker">
                <label htmlFor="zp-reddit-sub">Target Subreddit</label>
                <span>Required</span>
              </div>
              <input
                id="zp-reddit-sub"
                className="zp-input"
                value={redditSub}
                onChange={(e) => setRedditSub(e.target.value)}
              />
            </div>
          ) : null}

          {focusedIssues.length > 0 ? (
            <div className="zp-sp-row">
              {focusedIssues.map((iss) => (
                <div key={`${iss.channel}-${iss.code}`} className="zp-badge zp-badge-clay" style={{ marginBottom: 6 }}>
                  {iss.message}
                </div>
              ))}
            </div>
          ) : null}

          {focusedAdapter && focusedDelivery ? (
            <div className="zp-proof">
              <div className="zp-kicker">
                <strong>{focusedAdapter.label} Preview</strong>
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
                  Reset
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
                    {focusedDelivery.slides.length} slides · {focusedDelivery.preferredAspect}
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
