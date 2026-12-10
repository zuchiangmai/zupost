import { type ReactNode, useEffect, useMemo, useState } from "react";
import { getComposerAdapter } from "../adapters/registry.ts";
import type {
  ChannelId,
  CityDraftSummary,
  CityIdentitySession,
} from "../contracts/composer.ts";
import type { ActiveDeliveryRun, ClippedSnippet } from "../contracts/messages.ts";
import {
  buildVenuePublishJob,
  groupVenueDraftPairs,
  hydrateVenueDraftPair,
  type VenueDraftVariant,
} from "../core/format-engine.ts";
import {
  EMPTY_CITY_SESSION,
  fetchCityBridgeState,
  fetchClippedSnippets,
  fetchDeliveryState,
  openChannelBrowserTab,
  openCityLoginTab,
  refreshCityBridgeState,
  sendExtensionRequest,
  startDeliveryJob,
  subscribeChannelSessionChanges,
  subscribeCityBridgeUpdates,
} from "../core/pol-bridge.ts";
import { requestChannelHostPermissions } from "../core/channel-permissions.ts";
import { buildRichClipboardParts, writeRichClipboard } from "../core/rich-clipboard.ts";
import { useLocale } from "./i18n.ts";

const QUICK_VENUE_CHANNELS: readonly ChannelId[] = [
  "substack",
  "x-article",
  "medium",
  "linkedin-article",
  "x",
  "linkedin",
  "instagram",
  "threads",
  "bsky",
];

export function SidePanelApp(): ReactNode {
  const { toggleLocale, t } = useLocale();

  const [run, setRun] = useState<ActiveDeliveryRun | null>(null);
  const [clips, setClips] = useState<readonly ClippedSnippet[]>([]);
  const [citySession, setCitySession] = useState<CityIdentitySession>(EMPTY_CITY_SESSION);
  const [cityDrafts, setCityDrafts] = useState<readonly CityDraftSummary[]>([]);
  const [materialCount, setMaterialCount] = useState<number>(0);
  const [cityConnected, setCityConnected] = useState(false);
  const [copiedId, setCopiedId] = useState<string>("");
  const [syncNotice, setSyncNotice] = useState<string>("");
  const [selectedPairKey, setSelectedPairKey] = useState<string>("");
  const [venueVariant, setVenueVariant] = useState<VenueDraftVariant>("article");
  const [selectedTargets, setSelectedTargets] = useState<readonly ChannelId[]>([
    "substack",
    "x-article",
    "x",
    "linkedin",
    "instagram",
  ]);

  const refresh = async (): Promise<void> => {
    const [nextRun, nextClips, city] = await Promise.all([
      fetchDeliveryState(),
      fetchClippedSnippets(),
      fetchCityBridgeState(),
    ]);
    setRun(nextRun);
    setClips(nextClips);
    setCitySession(city.bundle.session);
    setCityDrafts(city.bundle.drafts);
    setMaterialCount(city.bundle.materials.length);
    setCityConnected(city.connected);
  };

  useEffect(() => {
    void refresh();
    const unsub = subscribeCityBridgeUpdates((bundle) => {
      setCitySession(bundle.session);
      setCityDrafts(bundle.drafts);
      setMaterialCount(bundle.materials.length);
      setCityConnected(Boolean(bundle.session.viewerDid));
      setSyncNotice("");
    });
    const unsubSessions = subscribeChannelSessionChanges(() => {
      void refresh();
    });
    const timer = setInterval(() => {
      void refresh();
    }, 2500);
    return () => {
      unsub();
      unsubSessions();
      clearInterval(timer);
    };
  }, []);

  const venuePairs = useMemo(() => groupVenueDraftPairs(cityDrafts), [cityDrafts]);

  const activePair = useMemo(() => {
    if (venuePairs.length === 0) return null;
    return venuePairs.find((p) => p.pairKey === selectedPairKey) ?? venuePairs[0] ?? null;
  }, [selectedPairKey, venuePairs]);

  const hydratedVenue = useMemo(() => {
    if (!activePair) return null;
    return hydrateVenueDraftPair({ ...activePair, activeVariant: venueVariant });
  }, [activePair, venueVariant]);

  const effectiveTargets = useMemo(() => {
    if (!hydratedVenue) return selectedTargets;
    if (hydratedVenue.curatedAssets.length === 0 && selectedTargets.includes("instagram")) {
      return selectedTargets.filter((ch) => ch !== "instagram");
    }
    return selectedTargets;
  }, [hydratedVenue, selectedTargets]);

  const copyText = async (key: string, text: string): Promise<void> => {
    await navigator.clipboard.writeText(text);
    setCopiedId(key);
    setTimeout(() => setCopiedId(""), 1800);
  };

  const copyDraft = async (key: string): Promise<void> => {
    if (!run) return;
    const parts = buildRichClipboardParts(run.job.work);
    const wrote = await writeRichClipboard(parts.html, parts.plain);
    if (!wrote) {
      setSyncNotice(t("dist.copyFailed"));
      return;
    }
    setCopiedId(key);
    setTimeout(() => setCopiedId(""), 1800);
  };

  const handleConnectCity = async (): Promise<void> => {
    const ok = await openCityLoginTab();
    setSyncNotice(ok ? t("city.openedLogin") : t("city.standaloneHint"));
  };

  const handleRefreshCity = async (): Promise<void> => {
    setSyncNotice(t("city.syncing"));
    const res = await refreshCityBridgeState();
    if (!res.runtimeAvailable) {
      setSyncNotice(t("city.standaloneHint"));
      return;
    }
    setCitySession(res.bundle.session);
    setCityDrafts(res.bundle.drafts);
    setMaterialCount(res.bundle.materials.length);
    setCityConnected(res.connected);
    setSyncNotice(
      res.connected
        ? t("city.syncedNow", { count: res.bundle.materials.length })
        : t("city.needTab"),
    );
  };

  const targets = run?.job.targets ?? [];
  const publishedChannels = targets.filter((ch) => run?.states[ch]?.state === "published");
  const finishedOrSkippedCount = targets.filter((ch) => {
    const st = run?.states[ch]?.state;
    return st === "published" || st === "skipped";
  }).length;
  const stoppedChannels = targets.filter((ch) => run?.states[ch]?.state === "stopped");
  const nextChannel =
    targets.find((ch) => run?.states[ch]?.state === "draft-ready") ??
    targets.find((ch) => run?.states[ch]?.state === "running") ??
    targets.find((ch) => run?.states[ch]?.state === "awaiting-canonical");
  const allDone = Boolean(
    run && targets.length > 0 && finishedOrSkippedCount === targets.length && publishedChannels.length > 0,
  );
  const publishedUrls = publishedChannels
    .map((ch) => {
      const st = run?.states[ch];
      return st?.state === "published" ? st.publishedUrl : "";
    })
    .filter(Boolean);

  const handlePrepareVenueDrafts = async (): Promise<void> => {
    if (!hydratedVenue || effectiveTargets.length === 0) return;
    const granted = await requestChannelHostPermissions(effectiveTargets);
    if (!granted) {
      setSyncNotice(t("dist.permDeclined"));
      return;
    }
    setSyncNotice(t("city.syncing"));
    const job = buildVenuePublishJob({
      hydrated: hydratedVenue,
      targets: effectiveTargets,
      session: citySession,
      surface: "side-panel",
      relayCanonical: true,
    });
    const nextRun = await startDeliveryJob(job);
    if (nextRun) {
      setRun(nextRun);
      setSyncNotice(t("studio.prepareDrafts", { count: Object.keys(nextRun.states).length }));
    } else {
      setSyncNotice(t("studio.loadExtHint"));
    }
  };

  return (
    <div className="zp-sp-wrap">
      <div className="zp-sp-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700 }}>
          <span className="zp-av">
            {(citySession.activeEntityName || "ZC").slice(0, 2).toUpperCase()}
          </span>
          <span>{t("app.name")}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button
            type="button"
            className="zp-link-btn"
            aria-label={t("lang.aria")}
            onClick={toggleLocale}
          >
            {t("lang.toggle")}
          </button>
          <button
            type="button"
            className="zp-ghost on"
            onClick={() => void sendExtensionRequest({ type: "OPEN_STUDIO" })}
          >
            {t("sp.openStudio")}
          </button>
        </div>
      </div>

      {!cityConnected ? (
        <div className="zp-sp-focus-card" style={{ marginTop: 8 }}>
          <div style={{ fontSize: 14, fontWeight: 680, marginBottom: 6 }}>zuchiangmai.com</div>
          <div style={{ fontSize: 13, color: "var(--zp-ink-2)", marginBottom: 14 }}>
            {syncNotice || t("hub.emptyAssetsDisconnected")}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="zp-cta" style={{ flex: 1 }} onClick={() => void handleConnectCity()}>
              {t("city.connect")}
            </button>
            <button type="button" className="zp-ghost" onClick={() => void handleRefreshCity()}>
              {t("city.sync")}
            </button>
          </div>
        </div>
      ) : (
        <div className="zp-sp-done-row">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
            <span className="zp-live-dot" aria-hidden="true" />
            {citySession.activeEntityName} · {materialCount}
          </span>
          <button
            type="button"
            className="zp-link-btn"
            style={{ minHeight: 32, padding: "0 4px" }}
            onClick={() => void handleRefreshCity()}
          >
            {t("city.sync")}
          </button>
        </div>
      )}

      {hydratedVenue && activePair ? (
        <div className="zp-sp-row">
          <div className="zp-kicker">
            <span className="zp-venue-label">{t("venue.eventDrafts")}</span>
            <div className="zp-seg" role="tablist" aria-label={t("venue.eventDrafts")}>
              <button
                type="button"
                role="tab"
                aria-selected={venueVariant === "article"}
                className={`zp-seg-btn${venueVariant === "article" ? " on" : ""}`}
                onClick={() => setVenueVariant("article")}
              >
                {t("venue.articlePill")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={venueVariant === "deck"}
                className={`zp-seg-btn${venueVariant === "deck" ? " on" : ""}`}
                onClick={() => setVenueVariant("deck")}
              >
                {t("venue.deckPill")}
              </button>
            </div>
          </div>

          {venuePairs.length > 1 ? (
            <select
              aria-label={t("venue.eventDrafts")}
              className="zp-select zp-select-sm"
              style={{ width: "100%", maxWidth: "100%", marginBottom: 8 }}
              value={activePair.pairKey}
              onChange={(e) => setSelectedPairKey(e.target.value)}
            >
              {venuePairs.map((pair) => (
                <option key={pair.pairKey} value={pair.pairKey}>
                  {pair.primary.title || t("studio.untitled")}
                </option>
              ))}
            </select>
          ) : null}

          <div className="zp-kicker" style={{ marginBottom: 6 }}>
            <div style={{ fontSize: 13.5, fontWeight: 660 }}>
              {hydratedVenue.title || t("studio.untitled")}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {hydratedVenue.deckSections.length > 0 ? (
                <span className="zp-badge zp-badge-soft">
                  {t("venue.slidesCount", { count: hydratedVenue.deckSections.length })}
                </span>
              ) : null}
              {hydratedVenue.curatedAssets.length > 0 ? (
                <span className="zp-badge zp-badge-soft">
                  {t("venue.photosCount", { count: hydratedVenue.curatedAssets.length })}
                </span>
              ) : null}
            </div>
          </div>

          {venueVariant === "article" ? (
            <div style={{ fontSize: 12.5, color: "var(--zp-ink-2)", marginBottom: 8, lineHeight: 1.5 }}>
              {(hydratedVenue.lead || hydratedVenue.plainText).slice(0, 150)}
            </div>
          ) : hydratedVenue.deckSections.length > 0 ? (
            <div style={{ marginBottom: 8 }}>
              {hydratedVenue.deckSections.slice(0, 3).map((sec) => (
                <div key={`sp-slide-${sec.slide}`} className="zp-deck-slide-row">
                  <strong>P{sec.slide}</strong> · {sec.text.slice(0, 100)}
                </div>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: 12.5, color: "var(--zp-ink-2)", marginBottom: 8, lineHeight: 1.5 }}>
              {(hydratedVenue.shortSegments[0]?.text ?? hydratedVenue.plainText).slice(0, 150)}
            </div>
          )}

          <div className="zp-pill-wrap">
            {QUICK_VENUE_CHANNELS.map((ch) => {
              const adapter = getComposerAdapter(ch);
              if (!adapter) return null;
              const disabled = ch === "instagram" && hydratedVenue.curatedAssets.length === 0;
              if (disabled) return null;
              const on = effectiveTargets.includes(ch);
              return (
                <button
                  key={ch}
                  type="button"
                  className={`zp-ghost${on ? " on" : ""}`}
                  style={{ minHeight: 30, padding: "0 10px", fontSize: 12 }}
                  onClick={() =>
                    setSelectedTargets((prev) =>
                      prev.includes(ch) ? prev.filter((x) => x !== ch) : [...prev, ch],
                    )
                  }
                >
                  {adapter.label}
                </button>
              );
            })}
          </div>

          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button
              type="button"
              className="zp-cta"
              style={{ flex: 1 }}
              onClick={() => void handlePrepareVenueDrafts()}
            >
              {t("studio.prepareDrafts", { count: effectiveTargets.length })}
            </button>
            <button
              type="button"
              className="zp-ghost"
              onClick={() =>
                void sendExtensionRequest({
                  type: "OPEN_STUDIO",
                  ...(hydratedVenue.eventId ? { eventId: hydratedVenue.eventId } : {}),
                  draftId: hydratedVenue.draftId,
                })
              }
            >
              {t("venue.openInStudio")}
            </button>
          </div>
        </div>
      ) : null}

      {run ? (
        <div>
          {publishedChannels.map((ch) => {
            const st = run.states[ch];
            const label = getComposerAdapter(ch)?.label ?? ch;
            return (
              <div key={ch} className="zp-sp-done-row">
                <span style={{ color: "var(--zp-ok)", fontWeight: 620 }}>
                  {t("sp.doneLine", { name: label })}
                </span>
                {st?.state === "published" ? (
                  <a
                    href={st.publishedUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ fontSize: 12.5, color: "var(--zp-ink-3)" }}
                  >
                    {t("sp.syncedMeta")}
                  </a>
                ) : null}
              </div>
            );
          })}

          {allDone ? (
            <div className="zp-sp-focus-card">
              <div style={{ fontSize: 12, fontWeight: 650, color: "var(--zp-ok)", marginBottom: 6 }}>
                {t("dist.doneKicker")}
              </div>
              <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 14 }}>{t("sp.allDoneTitle")}</div>
              <button
                type="button"
                className="zp-cta"
                style={{ width: "100%" }}
                onClick={() => void copyText("all", publishedUrls.join("\n"))}
              >
                {copiedId === "all" ? t("sp.copied") : t("dist.copyAllLinks")}
              </button>
            </div>
          ) : nextChannel ? (
            <div className="zp-sp-focus-card">
              <div style={{ fontSize: 12, fontWeight: 650, color: "var(--zp-accent)", marginBottom: 6 }}>
                {t("sp.nextLabel", { cur: publishedChannels.length + 1, total: targets.length })}
              </div>
              <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>
                {t("sp.nextTitle", { name: getComposerAdapter(nextChannel)?.label ?? nextChannel })}
              </div>
              <div style={{ fontSize: 13.5, color: "var(--zp-ink-2)", marginBottom: 16 }}>
                {t("sp.nextDesc")}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <button
                  type="button"
                  className="zp-cta"
                  style={{ width: "100%" }}
                  onClick={() => void sendExtensionRequest({ type: "FOCUS_CHANNEL_TAB", channel: nextChannel })}
                >
                  {t("sp.openTab", { name: getComposerAdapter(nextChannel)?.label ?? nextChannel })}
                </button>
                {run.states[nextChannel]?.state === "draft-ready" ? (
                  <button
                    type="button"
                    className="zp-ghost"
                    style={{ width: "100%" }}
                    onClick={() =>
                      void sendExtensionRequest({ type: "CONFIRM_CHANNEL_PUBLISHED", channel: nextChannel }).then(
                        () => void refresh(),
                      )
                    }
                  >
                    {finishedOrSkippedCount + 1 >= targets.length
                      ? t("dist.confirmLast")
                      : t("dist.confirmPublished")}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="zp-link-btn"
                  style={{ width: "100%" }}
                  onClick={() => void copyDraft(`draft-${nextChannel}`)}
                >
                  {copiedId === `draft-${nextChannel}` ? t("sp.copied") : t("dist.copyFallback")}
                </button>
                <button
                  type="button"
                  className="zp-link-btn"
                  style={{ width: "100%" }}
                  onClick={() =>
                    void sendExtensionRequest({ type: "SKIP_CHANNEL", channel: nextChannel }).then(
                      () => void refresh(),
                    )
                  }
                >
                  {t("sp.skipChannel")}
                </button>
              </div>
            </div>
          ) : null}

          {stoppedChannels.map((ch) => {
            const label = getComposerAdapter(ch)?.label ?? ch;
            const st = run.states[ch];
            const isMismatch = st?.state === "stopped" && st.code === "account-mismatch";
            return (
              <div
                key={ch}
                className="zp-sp-muted-row"
                style={{ flexDirection: "column", alignItems: "stretch", gap: 6 }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span style={{ fontWeight: 620 }}>{label}</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {isMismatch ? (
                      <button
                        type="button"
                        className="zp-link-btn accent"
                        onClick={() => void openChannelBrowserTab("https://x.com/home")}
                      >
                        {t("sp.switchInX")}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="zp-link-btn"
                      onClick={() =>
                        void requestChannelHostPermissions([ch]).then((granted) => {
                          if (!granted) return;
                          return sendExtensionRequest({ type: "RETRY_CHANNEL", channel: ch }).then(
                            () => void refresh(),
                          );
                        })
                      }
                    >
                      {t("sp.retry")}
                    </button>
                    <button
                      type="button"
                      className="zp-link-btn"
                      onClick={() =>
                        void sendExtensionRequest({ type: "SKIP_CHANNEL", channel: ch }).then(
                          () => void refresh(),
                        )
                      }
                    >
                      {t("sp.skipChannel")}
                    </button>
                  </div>
                </div>
                {st?.state === "stopped" && st.detail ? (
                  <div style={{ fontSize: 12, color: "var(--zp-ink-3)", lineHeight: 1.4 }}>{st.detail}</div>
                ) : null}
                <button
                  type="button"
                  className="zp-link-btn"
                  onClick={() => void copyDraft(`stopped-${ch}`)}
                >
                  {copiedId === `stopped-${ch}` ? t("sp.copied") : t("dist.copyFallback")}
                </button>
              </div>
            );
          })}

          {publishedUrls.length > 0 && !allDone ? (
            <div className="zp-sp-muted-row">
              <span>{publishedUrls.length} links</span>
              <button
                type="button"
                className="zp-link-btn accent"
                onClick={() => void copyText("part", publishedUrls.join("\n"))}
              >
                {copiedId === "part" ? t("sp.copied") : t("sp.copyAll")}
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <div style={{ padding: "18px 0", fontSize: 13.5, color: "var(--zp-ink-2)" }}>
          {t("sp.emptyQueue")}
        </div>
      )}

      <div style={{ marginTop: 18 }}>
        <div className="zp-sp-muted-row" style={{ fontWeight: 620, color: "var(--zp-ink)" }}>
          <span>{t("sp.webClips")}</span>
          <span>{clips.length}</span>
        </div>
        {clips.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "var(--zp-ink-3)", paddingTop: 6 }}>{t("sp.noClips")}</div>
        ) : (
          clips.slice(0, 5).map((clip) => (
            <div key={clip.id} className="zp-sp-muted-row" style={{ flexDirection: "column", alignItems: "stretch" }}>
              <div style={{ fontSize: 13, color: "var(--zp-ink-2)" }}>“{clip.text.slice(0, 120)}”</div>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  type="button"
                  className="zp-link-btn accent"
                  onClick={() => void sendExtensionRequest({ type: "OPEN_STUDIO", clipText: clip.text })}
                >
                  {t("sp.sendToStudio")}
                </button>
                <button
                  type="button"
                  className="zp-link-btn"
                  onClick={() =>
                    void sendExtensionRequest({ type: "CLEAR_CLIP", id: clip.id }).then(() => void refresh())
                  }
                >
                  {t("sp.remove")}
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
