import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { CityDraftSummary, CityIdentitySession, DeliveryTarget } from "../contracts/composer.ts";
import type { ActiveDeliveryRun, DeliveryTargetRef, ExtensionRequest } from "../contracts/messages.ts";
import { oldArticleQueue } from "../core/x-draft-history.ts";
import {
  coerceAccountForWorkKind,
  type ConnectedChannelAccount,
  filterConnectedAccountsForEntity,
  loadConnectedAccounts,
} from "../core/channel-accounts.ts";
import { canAccessDelivery } from "../core/city-scope.ts";
import { requestChannelHostPermissions } from "../core/channel-permissions.ts";
import { FAMILY_SWITCH_URLS } from "../core/channel-settings.ts";
import { buildSidePanelQuickJob } from "../core/draft-inspector.ts";
import {
  articleSaveWait,
  currentTarget,
  familyOfChannel,
  isRunFinished,
  isTargetDone,
  pendingArticle,
  workTitle,
} from "../core/delivery-run.ts";
import {
  consumeStudioHandoff,
  EMPTY_CITY_SESSION,
  fetchCityBridgeState,
  openChannelBrowserTab,
  openCityLoginTab,
  refreshCityBridgeState,
  requestDeliveries,
  sendExtensionRequest,
  startQuickDelivery,
  subscribeChannelSessionChanges,
  subscribeCityBridgeUpdates,
  subscribeStudioHandoffUpdates,
} from "../core/pol-bridge.ts";
import { buildTargetClipboardParts, writeRichClipboard } from "../core/rich-clipboard.ts";
import { PublicationConfirmation } from "./PublicationConfirmation.tsx";
import { ChannelBrandIcon } from "./ChannelBrandIcon.tsx";
import { progressText, targetName, waitText } from "./delivery-text.ts";
import { useLocale } from "./i18n.ts";

export function SidePanelApp(): ReactNode {
  const { toggleLocale, t } = useLocale();

  const [runs, setRuns] = useState<readonly ActiveDeliveryRun[]>([]);
  const [pickedTarget, setPickedTarget] = useState<DeliveryTargetRef>();
  const [pickedRunId, setPickedRunId] = useState<string>("");
  const [citySession, setCitySession] = useState<CityIdentitySession>(EMPTY_CITY_SESSION);
  const [cityDrafts, setCityDrafts] = useState<readonly CityDraftSummary[]>([]);
  const [focusedDraftId, setFocusedDraftId] = useState<string>("");
  const [accounts, setAccounts] = useState<readonly ConnectedChannelAccount[]>(() => loadConnectedAccounts());
  const [selectedAccountIds, setSelectedAccountIds] = useState<readonly string[]>(() =>
    loadConnectedAccounts().map((a) => a.id),
  );
  const [preparingQuick, setPreparingQuick] = useState(false);
  const [materialCount, setMaterialCount] = useState<number>(0);
  const [cityConnected, setCityConnected] = useState(false);
  const [copiedId, setCopiedId] = useState<string>("");
  const [syncNotice, setSyncNotice] = useState<string>("");

  const refresh = async (): Promise<void> => {
    const [nextRuns, city] = await Promise.all([
      requestDeliveries({ type: "GET_DELIVERIES" }),
      fetchCityBridgeState(),
    ]);
    if (nextRuns) {
      setRuns(nextRuns.filter((item) => canAccessDelivery(item.job, city.bundle.session)));
    }
    setCitySession(city.bundle.session);
    setCityDrafts(city.bundle.drafts);
    if (city.handoff?.draftId) {
      setFocusedDraftId(city.handoff.draftId);
      void consumeStudioHandoff(city.handoff.handoffId);
    }
    setAccounts(loadConnectedAccounts());
    setMaterialCount(city.bundle.materials.length);
    setCityConnected(city.connected);
  };

  useEffect(() => {
    void refresh();
    const unsub = subscribeCityBridgeUpdates((bundle) => {
      setRuns((prev) => prev.filter((item) => canAccessDelivery(item.job, bundle.session)));
      setCitySession(bundle.session);
      setCityDrafts(bundle.drafts);
      setMaterialCount(bundle.materials.length);
      setCityConnected(Boolean(bundle.session.viewerDid));
      setSyncNotice("");
    });
    const unsubHandoff = subscribeStudioHandoffUpdates((handoff) => {
      if (handoff.draftId) {
        setFocusedDraftId(handoff.draftId);
        void consumeStudioHandoff(handoff.handoffId);
      }
      void refresh();
    });
    const unsubSessions = subscribeChannelSessionChanges(() => {
      void refresh();
    });
    const onStorage = (): void => {
      setAccounts(loadConnectedAccounts());
    };
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("storage", onStorage);
    }
    const timer = setInterval(() => {
      void refresh();
    }, 2500);
    return () => {
      unsub();
      unsubHandoff();
      unsubSessions();
      if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        window.removeEventListener("storage", onStorage);
      }
      clearInterval(timer);
    };
  }, []);

  const update = async (req: ExtensionRequest): Promise<void> => {
    const res = await sendExtensionRequest(req);
    if (res.ok && "runs" in res) {
      setRuns(res.runs);
    } else if (!res.ok) {
      setSyncNotice(res.error);
    }
  };

  const copyText = async (key: string, text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      setSyncNotice(t("dist.copyFailed"));
      return;
    }
    setCopiedId(key);
    setTimeout(() => setCopiedId(""), 1800);
  };

  const copyDraft = async (key: string, target: DeliveryTarget): Promise<void> => {
    if (!run) return;
    const parts = buildTargetClipboardParts(run, target);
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
    if (res.handoff?.draftId) {
      setFocusedDraftId(res.handoff.draftId);
      void consumeStudioHandoff(res.handoff.handoffId);
    }
    setMaterialCount(res.bundle.materials.length);
    setCityConnected(res.connected);
    setSyncNotice(
      res.connected
        ? t("city.syncedNow", { count: res.bundle.materials.length })
        : t("city.needTab"),
    );
  };

  const entityAccounts = useMemo(
    () => filterConnectedAccountsForEntity(accounts, citySession.activeEntityId),
    [accounts, citySession.activeEntityId],
  );
  const importableDrafts = useMemo(
    () => cityDrafts.filter((d) => d.workKind !== "replay"),
    [cityDrafts],
  );
  const quickDraft = useMemo(() => {
    if (!focusedDraftId) return importableDrafts[0];
    return importableDrafts.find(
      (d) => d.id === focusedDraftId || (focusedDraftId.startsWith("city:") && d.id === focusedDraftId.slice(5)),
    );
  }, [focusedDraftId, importableDrafts]);
  const pendingFocusedDraft = Boolean(focusedDraftId && !quickDraft);
  const selectableDrafts = useMemo(() => {
    const top = importableDrafts.slice(0, 15);
    if (!quickDraft || top.some((d) => d.id === quickDraft.id)) return top;
    return [quickDraft, ...importableDrafts.slice(0, 14)];
  }, [importableDrafts, quickDraft]);
  const quickEntityAccounts = useMemo(
    () => entityAccounts.map((acc) => coerceAccountForWorkKind(acc, quickDraft?.workKind)),
    [entityAccounts, quickDraft?.workKind],
  );
  const pickedQuickAccounts = useMemo(
    () => quickEntityAccounts.filter((acc) => selectedAccountIds.includes(acc.id)),
    [quickEntityAccounts, selectedAccountIds],
  );
  const userToggledAccounts = useRef(false);
  const prevEntityAccountCount = useRef<number>(entityAccounts.length);
  useEffect(() => {
    const prevCount = prevEntityAccountCount.current;
    prevEntityAccountCount.current = entityAccounts.length;
    if (
      !userToggledAccounts.current &&
      prevCount === 0 &&
      entityAccounts.length > 0 &&
      (selectedAccountIds.length === 0 || pickedQuickAccounts.length === 0)
    ) {
      setSelectedAccountIds((prev) => [...new Set([...prev, ...entityAccounts.map((a) => a.id)])]);
    }
  }, [entityAccounts, pickedQuickAccounts.length, selectedAccountIds.length]);
  const toggleQuickAccount = (id: string): void => {
    userToggledAccounts.current = true;
    setSelectedAccountIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };
  const startQuickPrepare = async (): Promise<void> => {
    if (!quickDraft || pickedQuickAccounts.length === 0 || preparingQuick) return;
    setPreparingQuick(true);
    setSyncNotice("");
    try {
      const channels = [...new Set(pickedQuickAccounts.map((a) => a.defaultChannel))];
      const granted = await requestChannelHostPermissions(channels);
      if (!granted) {
        setSyncNotice(t("dist.permDeclined"));
        return;
      }
      const job = await buildSidePanelQuickJob({
        drafts: cityDrafts,
        draftId: quickDraft.id,
        session: citySession,
        accounts: pickedQuickAccounts,
      });
      if (!job) {
        setSyncNotice(t("dist.prepareFailed"));
        return;
      }
      const res = await startQuickDelivery(job);
      if (!res.ok) {
        setSyncNotice(res.error);
        return;
      }
      setRuns(res.runs);
      setPickedRunId(job.jobId);
    } catch (err) {
      setSyncNotice(err instanceof Error ? err.message : t("dist.prepareFailed"));
    } finally {
      setPreparingQuick(false);
    }
  };

  const liveRuns = runs.filter((item) => !oldArticleQueue(item.job, citySession));
  const openRuns = liveRuns.filter((item) => !isRunFinished(item));
  const visibleRuns = openRuns.length > 0 ? openRuns : liveRuns.slice(-1);
  const run = visibleRuns.find((item) => item.job.jobId === pickedRunId)
    ?? visibleRuns.find((item) => pendingArticle(item))
    ?? visibleRuns.find((item) => item.job.targets.some((target) => item.states[target.id]?.state === "running"))
    ?? visibleRuns.at(-1);
  const targets = run?.job.targets ?? [];
  const refOf = (targetId: string): DeliveryTargetRef => ({ runId: run?.job.jobId ?? "", targetId });
  const publishedTargets = targets.filter((target) => run?.states[target.id]?.state === "published");
  const finishedCount = targets.filter((target) => isTargetDone(run?.states[target.id])).length;
  const stoppedTargets = targets.filter((target) => run?.states[target.id]?.state === "stopped");
  const current = run ? currentTarget(run, pickedTarget) : undefined;
  const next = current && run?.states[current.id]?.state !== "stopped" ? current : undefined;
  const nextState = next ? run?.states[next.id] : undefined;
  const saveWait = run && next && nextState?.state === "draft-ready" ? articleSaveWait(runs, run, next) : undefined;
  const interrupted = run?.paused ? pendingArticle(run) : undefined;
  const waitingTargets = targets.filter(
    (target) =>
      target.id !== next?.id && !isTargetDone(run?.states[target.id]) && run?.states[target.id]?.state !== "stopped",
  );
  const allDone = Boolean(run && isRunFinished(run) && publishedTargets.length > 0);
  const publishedUrls = publishedTargets
    .map((target) => {
      const st = run?.states[target.id];
      return st?.state === "published" ? st.publishedUrl : "";
    })
    .filter(Boolean);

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
          <div style={{ fontSize: 14, fontWeight: 680, marginBottom: 6 }}>{t("city.connect")}</div>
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

      {cityConnected && syncNotice ? (
        <div
          role="status"
          className="zp-sp-notice"
          style={{
            marginTop: 8,
            padding: "8px 11px",
            borderRadius: 10,
            background: "var(--zp-surface)",
            color: "var(--zp-ink-2)",
            fontSize: 12.5,
            lineHeight: 1.45,
          }}
        >
          {syncNotice}
        </div>
      ) : null}

      {run && (openRuns.length > 0 || allDone) ? (
        <div>
          {visibleRuns.map((item) => {
            const picked = item === run;
            const done = item.job.targets.filter((target) => isTargetDone(item.states[target.id]) ||
              (target.channel === "x-article" && item.states[target.id]?.state === "draft-ready")).length;
            return (
              <button
                key={item.job.jobId}
                type="button"
                className={`zp-sp-run-row ${picked ? "on" : ""}`}
                aria-pressed={picked}
                onClick={() => setPickedRunId(item.job.jobId)}
              >
                <span className="zp-sp-run-title">{workTitle(item.job.work) || t("studio.untitled")}</span>
                <span>
                  {done} / {item.job.targets.length}
                </span>
              </button>
            );
          })}

          {publishedTargets.map((target) => {
            const st = run.states[target.id];
            return (
              <div key={target.id} className="zp-sp-done-row">
                <span style={{ display: "inline-flex", alignItems: "center", gap: 7, color: "var(--zp-ok)", fontWeight: 620 }}>
                  <ChannelBrandIcon familyOrChannel={target.channel} size="sm" />
                  <span>{t("sp.doneLine", { name: targetName(target) })}</span>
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

          {run.paused ? (
            <div className="zp-sp-focus-card">
              {t("dist.paused")}
              {interrupted && (
                <div>
                  <p>{t("dist.saveInterrupted", { name: targetName(interrupted) })}</p>
                  <button
                    type="button"
                    className="zp-link-btn"
                    onClick={() => void update({ type: "SKIP_TARGET", ref: refOf(interrupted.id) })}
                  >
                    {t("sp.skipChannel")}
                  </button>
                </div>
              )}
            </div>
          ) : allDone ? (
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
          ) : next ? (
            <div className="zp-sp-focus-card">
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                <ChannelBrandIcon familyOrChannel={next.channel} size="sm" />
                <span style={{ fontSize: 12, fontWeight: 650, color: "var(--zp-accent)" }}>
                  {t("sp.nextLabel", { cur: targets.indexOf(next) + 1, total: targets.length })}
                </span>
              </div>
              <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>
                {nextState?.state === "draft-ready"
                  ? t(next.channel === "x-article" ? "dist.savedArticleTitle" : "sp.nextTitle", { name: targetName(next) })
                  : nextState?.state === "running"
                    ? t("dist.runFillingTitle", { name: targetName(next) })
                    : t("dist.runQueuedTitle", { name: targetName(next) })}
              </div>
              <div style={{ fontSize: 13.5, color: "var(--zp-ink-2)", marginBottom: 16 }}>
                {nextState?.state === "draft-ready"
                  ? saveWait ? waitText(saveWait, t) : t("sp.nextDesc")
                  : nextState?.state === "queued"
                    ? waitText(nextState.waitingOn, t)
                    : nextState?.state === "running" ? progressText(next, nextState, t) : null}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {nextState?.state === "draft-ready" ? (
                  <>
                    {nextState.inspection ? (
                      <div
                        style={{
                          padding: "8px 10px",
                          borderRadius: 10,
                          background: "var(--zp-bg-2, rgba(0,0,0,0.04))",
                          fontSize: 12,
                          color: "var(--zp-ink-2)",
                          display: "flex",
                          flexDirection: "column",
                          gap: 6,
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                          <span>
                            {t("sp.auditSummary", {
                              chars: nextState.inspection.domAudit.bodyChars,
                              images: nextState.inspection.domAudit.imageCount,
                            })}
                          </span>
                          <button
                            type="button"
                            className="zp-link-btn"
                            style={{ minHeight: 24, padding: "0 4px", fontSize: 11.5 }}
                            onClick={() => void update({ type: "INSPECT_TARGET_TAB", ref: refOf(next.id) })}
                          >
                            {t("sp.recheckTab")}
                          </button>
                        </div>
                        {nextState.inspection.domAudit.warningText ? (
                          <div role="alert" style={{ color: "var(--zp-clay, #b45309)", fontWeight: 600 }}>
                            {nextState.inspection.domAudit.warningText}
                          </div>
                        ) : null}
                        {nextState.inspection.screenshotDataUrl ? (
                          <img
                            src={nextState.inspection.screenshotDataUrl}
                            alt={targetName(next)}
                            style={{ width: "100%", borderRadius: 8, maxHeight: 150, objectFit: "cover" }}
                          />
                        ) : null}
                      </div>
                    ) : null}
                    <button
                      type="button"
                      className="zp-cta"
                      style={{ width: "100%" }}
                      disabled={Boolean(saveWait)}
                      onClick={() => void update({ type: "FOCUS_TARGET_TAB", ref: refOf(next.id) })}
                    >
                      {t("sp.openTab", { name: targetName(next) })}
                    </button>
                    <PublicationConfirmation
                      key={run.job.jobId + next.id}
                      compact
                      t={t}
                      targetRef={refOf(next.id)}
                      last={finishedCount + 1 >= targets.length}
                      onConfirmed={setRuns}
                    />
                  </>
                ) : null}
                <button
                  type="button"
                  className="zp-link-btn"
                  style={{ width: "100%" }}
                  onClick={() => void copyDraft(`draft-${next.id}`, next)}
                >
                  {copiedId === `draft-${next.id}` ? t("sp.copied") : t("dist.copyFallback")}
                </button>
                <button
                  type="button"
                  className="zp-link-btn"
                  style={{ width: "100%" }}
                  onClick={() => void update({ type: "SKIP_TARGET", ref: refOf(next.id) })}
                >
                  {t("sp.skipChannel")}
                </button>
              </div>
            </div>
          ) : null}

          {!run.paused && waitingTargets.map((target) => {
            const st = run.states[target.id];
            return (
              <div key={target.id} className="zp-sp-muted-row">
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 620 }}>
                  <ChannelBrandIcon familyOrChannel={target.channel} size="sm" />
                  <span>{targetName(target)}</span>
                </span>
                {st?.state === "draft-ready" ? (
                  <button
                    type="button"
                    className="zp-link-btn accent"
                    disabled={Boolean(articleSaveWait(runs, run, target))}
                    aria-label={t("sp.openTab", { name: targetName(target) })}
                    onClick={() => {
                      const ref = refOf(target.id);
                      setPickedTarget(ref);
                      void update({ type: "FOCUS_TARGET_TAB", ref });
                    }}
                  >
                    {t(target.channel === "x-article" ? "dist.savedArticle" : "dist.statusReady")} ↗
                  </button>
                ) : (
                  <span>
                    {st?.state === "queued" ? waitText(st.waitingOn, t)
                      : st?.state === "running" ? progressText(target, st, t) : ""}
                  </span>
                )}
              </div>
            );
          })}

          {!run.paused && stoppedTargets.map((target) => {
            const st = run.states[target.id];
            const isMismatch = st?.state === "stopped" && st.code === "account-mismatch";
            const retry = (ignoreExpectedHandle: boolean): void => {
              void requestChannelHostPermissions([target.channel]).then((granted) => {
                if (!granted) return;
                return update({
                  type: "RETRY_TARGET",
                  ref: refOf(target.id),
                  ...(ignoreExpectedHandle ? { ignoreExpectedHandle } : {}),
                });
              });
            };
            return (
              <div
                key={target.id}
                className="zp-sp-muted-row"
                style={{ flexDirection: "column", alignItems: "stretch", gap: 6 }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 620 }}>
                  <ChannelBrandIcon familyOrChannel={target.channel} size="sm" />
                  <span>{targetName(target)}</span>
                </div>
                {st?.state === "stopped" ? (
                  <div style={{ fontSize: 12, color: "var(--zp-ink-3)", lineHeight: 1.4 }}>
                    {st.code === "tab-closed" ? t("dist.tabClosed") : st.detail}
                  </div>
                ) : null}
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  {!run.job.automatic && <button type="button" className="zp-link-btn accent" onClick={() => retry(false)}>
                    {t("sp.retry")}
                  </button>}
                  {isMismatch && !run.job.automatic ? (
                    <>
                      {target.channel !== "x-article" && <button type="button" className="zp-link-btn" onClick={() => retry(true)}>
                        {t("sp.useCurrentAccount")}
                      </button>}
                      <button
                        type="button"
                        className="zp-link-btn"
                        onClick={() =>
                          void openChannelBrowserTab(
                            FAMILY_SWITCH_URLS[familyOfChannel(target.channel)] ?? "https://x.com/home",
                          )
                        }
                      >
                        {t("sp.switchInX")}
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    className="zp-link-btn"
                    onClick={() => void update({ type: "SKIP_TARGET", ref: refOf(target.id) })}
                  >
                    {t("sp.skipChannel")}
                  </button>
                  <button
                    type="button"
                    className="zp-link-btn"
                    onClick={() => void copyDraft(`stopped-${target.id}`, target)}
                  >
                    {copiedId === `stopped-${target.id}` ? t("sp.copied") : t("dist.copyFallback")}
                  </button>
                </div>
              </div>
            );
          })}

          {publishedUrls.length > 0 && !allDone ? (
            <div className="zp-sp-muted-row">
              <span>{t("sp.linksCount", { count: publishedUrls.length })}</span>
              <button
                type="button"
                className="zp-link-btn accent"
                onClick={() => void copyText("part", publishedUrls.join("\n"))}
              >
                {copiedId === "part" ? t("sp.copied") : t("sp.copyAll")}
              </button>
            </div>
          ) : null}

          {!allDone ? (
            <button
              type="button"
              className="zp-link-btn"
              style={{ width: "100%", marginTop: 10 }}
              onClick={() => void update({ type: "END_DELIVERY", runId: run.job.jobId })}
            >
              {t("sp.endRun")}
            </button>
          ) : null}
        </div>
      ) : liveRuns.length !== runs.length ? (
        <div className="zp-sp-focus-card">
          <button className="zp-link-btn accent" type="button"
            onClick={() => void openChannelBrowserTab("https://x.com/compose/articles")}>
            {t("dist.xInspect")}
          </button>
          <button className="zp-cta" type="button" onClick={() => void sendExtensionRequest({ type: "OPEN_STUDIO" })}>
            {t("sp.openStudio")}
          </button>
        </div>
      ) : pendingFocusedDraft ? (
        <div className="zp-sp-focus-card" style={{ marginTop: 12 }}>
          <div style={{ fontSize: 11.5, fontWeight: 650, color: "var(--zp-accent)", marginBottom: 4 }}>
            {t("sp.quickHead")}
          </div>
          <div style={{ fontSize: 14.5, fontWeight: 650, color: "var(--zp-ink-2)", marginBottom: 10 }}>
            {t("city.syncing")}
          </div>
          {importableDrafts.length > 0 ? (
            <select
              className="zp-pset-select"
              style={{ width: "100%", marginBottom: 10 }}
              value={focusedDraftId}
              onChange={(ev) => setFocusedDraftId(ev.target.value)}
            >
              <option value={focusedDraftId}>{t("city.syncing")}</option>
              {importableDrafts.slice(0, 15).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title || d.plainText.slice(0, 36) || d.id}
                </option>
              ))}
            </select>
          ) : null}
          <button
            type="button"
            className="zp-ghost"
            style={{ width: "100%" }}
            onClick={() => void handleRefreshCity()}
          >
            {t("city.sync")}
          </button>
        </div>
      ) : quickDraft ? (
        <div className="zp-sp-focus-card" style={{ marginTop: 12 }}>
          <div style={{ fontSize: 11.5, fontWeight: 650, color: "var(--zp-accent)", marginBottom: 4 }}>
            {t("sp.quickHead")}
          </div>
          <div style={{ fontSize: 15.5, fontWeight: 700, marginBottom: 10 }}>
            {quickDraft.title || t("studio.untitled")}
          </div>
          {importableDrafts.length > 1 ? (
            <select
              className="zp-pset-select"
              style={{ width: "100%", marginBottom: 10 }}
              value={quickDraft.id}
              onChange={(ev) => setFocusedDraftId(ev.target.value)}
            >
              {selectableDrafts.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title || d.plainText.slice(0, 36) || d.id}
                </option>
              ))}
            </select>
          ) : null}
          {entityAccounts.length === 0 ? (
            <>
              <div style={{ fontSize: 13, color: "var(--zp-ink-2)", marginBottom: 12 }}>
                {t("sp.quickChannelsEmpty")}
              </div>
              <button
                type="button"
                className="zp-cta"
                style={{ width: "100%" }}
                onClick={() => void sendExtensionRequest({ type: "OPEN_STUDIO", draftId: quickDraft.id })}
              >
                {t("sp.quickSetupChannels")}
              </button>
            </>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {quickEntityAccounts.map((acc) => {
                const checked = selectedAccountIds.includes(acc.id);
                return (
                  <label
                    key={acc.id}
                    className="zp-sp-muted-row"
                    style={{ cursor: "pointer", margin: 0, padding: "6px 8px", borderRadius: 8 }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontWeight: 600 }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleQuickAccount(acc.id)}
                      />
                      <ChannelBrandIcon familyOrChannel={acc.defaultChannel} size="sm" />
                      <span>{acc.displayName || (acc.handle ? `@${acc.handle}` : acc.defaultChannel)}</span>
                    </span>
                    <span style={{ fontSize: 11.5, color: "var(--zp-ink-3)" }}>{acc.defaultChannel}</span>
                  </label>
                );
              })}
              <button
                type="button"
                className="zp-cta"
                style={{ width: "100%", marginTop: 4 }}
                disabled={pickedQuickAccounts.length === 0 || preparingQuick}
                onClick={() => void startQuickPrepare()}
              >
                {preparingQuick
                  ? t("dist.preparing")
                  : t("sp.quickPrepare", { count: pickedQuickAccounts.length })}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="zp-sp-focus-card" style={{ marginTop: 12 }}>
          <div style={{ fontSize: 13.5, color: "var(--zp-ink-2)", marginBottom: 12, lineHeight: 1.5 }}>
            {t("sp.emptyQueue")}
          </div>
          <button
            type="button"
            className="zp-cta"
            style={{ width: "100%" }}
            onClick={() => void sendExtensionRequest({ type: "OPEN_STUDIO", newDraft: true })}
          >
            {t("hub.newPost")}
          </button>
        </div>
      )}
    </div>
  );
}
