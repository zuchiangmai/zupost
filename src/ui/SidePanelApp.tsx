import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { injectXArticleMainWorld } from "../adapters/x-article.ts";
import { matchesHandoff, selectedCityAccounts, sessionForHandoff } from "../core/city-intake.ts";
import type { CityEntityOption, CitySchedulableAccount, OriginalArticle, CityDraftSummary, CityIdentitySession, DeliveryTarget } from "../contracts/composer.ts";
import type { ActiveDeliveryRun, DeliveryTargetRef, ExtensionRequest } from "../contracts/messages.ts";
import { withDeadline } from "../core/scripting-deadline.ts";
import { oldArticleQueue } from "../core/x-draft-history.ts";
import { articleSourceId, originalTabs, readRoute, rememberBrowserUrls, releaseRejectedRoutes, reservePanelRoutes, routeKey } from "../core/x-draft-route.ts";
import {
  coerceAccountForWorkKind,
  type ConnectedChannelAccount,
  filterConnectedAccountsForEntity,
  loadConnectedAccounts,
} from "../core/channel-accounts.ts";
import { canAccessDelivery } from "../core/city-scope.ts";
import { requestChannelHostPermissions } from "../core/channel-permissions.ts";
import { FAMILY_SWITCH_URLS } from "../core/channel-settings.ts";
import { assignedEdition, editionChoices } from "../core/edition-picker.ts";
import { hydrateVenueDraftPair, resolveVenueDraftPair } from "../core/format-engine.ts";
import { buildSidePanelQuickJob } from "../core/draft-inspector.ts";
import {
  articleSaveWait,
  currentTarget,
  familyOfChannel,
  isRunFinished,
  isTargetDone,
  pendingArticle,
  targetArticleUrl,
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
import { formatDeckLangLabel } from "../core/deck-article.ts";
import { progressText, stoppedText, targetName, waitText } from "./delivery-text.ts";
import { draftEvidence, reviewCounts } from "./panel-status.ts";
import { useLocale } from "./i18n.ts";

export function SidePanelApp(): ReactNode {
  const { locale, toggleLocale, t } = useLocale();

  const [runs, setRuns] = useState<readonly ActiveDeliveryRun[]>([]);
  const [pickedTarget, setPickedTarget] = useState<DeliveryTargetRef>();
  const [pickedRunId, setPickedRunId] = useState<string>("");
  const [baseSession, setCitySession] = useState<CityIdentitySession>(EMPTY_CITY_SESSION);
  const [entities, setEntities] = useState<readonly CityEntityOption[]>([]);
  const [cityDrafts, setCityDrafts] = useState<readonly CityDraftSummary[]>([]);
  const [authorized,setAuthorized] = useState<readonly CitySchedulableAccount[]>([]);
  const [pendingPanel,setPendingPanel] = useState("");
  const [focusedDraftId, setFocusedDraftId] = useState<string>("");
  const [accounts, setAccounts] = useState<readonly ConnectedChannelAccount[]>(() => loadConnectedAccounts());
  const [selectedAccountIds, setSelectedAccountIds] = useState<readonly string[]>(() =>
    loadConnectedAccounts().map((a) => a.id),
  );
  const [preparingQuick, setPreparingQuick] = useState(false);
  const [readState, setReadState] = useState<"loading" | "ready" | "failed">("loading");
  const reading = useRef(false);
  const mounted = useRef(false);
  const [checking, setChecking] = useState<DeliveryTargetRef>();
  const [offline, setOffline] = useState(() => navigator.onLine === false);
  const requestId = useRef(0);
  const [cityConnected, setCityConnected] = useState(false);
  const [copiedId, setCopiedId] = useState<string>("");
  const [syncNotice, setSyncNotice] = useState<string>("");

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
  const handoffSession = sessionForHandoff(baseSession, entities, quickDraft);
  const citySession = handoffSession ?? baseSession;

  const refresh = async (): Promise<void> => {
    if (reading.current) return;
    reading.current = true;
    const id = ++requestId.current;
    try {
      const [nextRuns, city] = await withDeadline(
        Promise.all([
          requestDeliveries({ type: "GET_DELIVERIES" }),
          fetchCityBridgeState({ requireResponse: true }),
        ]),
        12000,
        new Error("The panel could not refresh in time."),
      );
      if (nextRuns === null) throw new Error("Draft status unavailable.");
      if (!mounted.current || id !== requestId.current) return;
      setRuns(nextRuns.filter((item) => canAccessDelivery(item.job, city.bundle.session)));
      setCitySession(city.bundle.session);
      setEntities(city.bundle.entities ?? []);
      setCityDrafts(city.bundle.drafts);
      setAuthorized(city.bundle.schedulableAccounts ?? []);
      if (city.handoff?.draftId) {
        setFocusedDraftId(city.handoff.draftId);
        setPendingPanel(city.handoff.panelOnly ? city.handoff.draftId : "");
        void consumeStudioHandoff(city.handoff.handoffId);
      }
      setAccounts(loadConnectedAccounts());
      setCityConnected(city.connected);
      setReadState("ready");
    } catch {
      setReadState("failed");
    } finally {
      reading.current = false;
    }
  };

  useEffect(() => {
    mounted.current = true;
    const connectivity = () => {
      setOffline(navigator.onLine === false);
      if (navigator.onLine) void refresh();
    };
    window.addEventListener("online", connectivity);
    window.addEventListener("offline", connectivity);
    void refresh();
    const unsub = subscribeCityBridgeUpdates((bundle) => {
      ++requestId.current;
      setRuns((prev) => prev.filter((item) => canAccessDelivery(item.job, bundle.session)));
      setCitySession(bundle.session);
      setEntities(bundle.entities ?? []);
      setCityDrafts(bundle.drafts);
      setAuthorized(bundle.schedulableAccounts ?? []);
      setCityConnected(Boolean(bundle.session.viewerDid));
      setSyncNotice("");
    });
    const unsubHandoff = subscribeStudioHandoffUpdates((handoff) => {
      ++requestId.current;
      if (handoff.draftId) {
        setFocusedDraftId(handoff.draftId);
        setPendingPanel(handoff.panelOnly ? handoff.draftId : "");
        void consumeStudioHandoff(handoff.handoffId);
      }
      void refresh();
    });
    const unsubSessions = subscribeChannelSessionChanges(() => {
      ++requestId.current;
      void refresh();
    });
    const onStorage = (): void => {
      setAccounts(loadConnectedAccounts());
    };
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("storage", onStorage);
    }
    return () => {
      mounted.current = false;
      window.removeEventListener("online", connectivity);
      window.removeEventListener("offline", connectivity);
      unsub();
      unsubHandoff();
      unsubSessions();
      if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        window.removeEventListener("storage", onStorage);
      }
    };
  }, []);

  useEffect(() => {
    if (readState === "failed") return;
    const timer = setInterval(() => void refresh(), 2500);
    return () => clearInterval(timer);
  }, [readState]);

  const acceptRuns = (items: readonly ActiveDeliveryRun[]) => {
    ++requestId.current;
    setRuns(items.filter((item) => canAccessDelivery(item.job, citySession)));
  };

  const update = async (req: ExtensionRequest): Promise<void> => {
    setSyncNotice("");
    try {
      const res = await sendExtensionRequest(req);
      if (res.ok && "runs" in res) acceptRuns(res.runs);
      else if (!res.ok) setSyncNotice(res.error);
    } catch {
      setSyncNotice(t("sp.syncError"));
    }
  };

  const review = async (ref: DeliveryTargetRef, capture: boolean): Promise<void> => {
    if (checking || offline) return;
    setChecking(ref);
    setPickedTarget(ref);
    try {
      const res = await sendExtensionRequest({ type: capture ? "INSPECT_TARGET_TAB" : "FOCUS_TARGET_TAB", ref });
      if (!res.ok || !("runs" in res)) {
        setSyncNotice(res.ok ? t("sp.readFailed") : res.error);
        return;
      }
      acceptRuns(res.runs);
      const state = res.runs.find((item)=>item.job.jobId===ref.runId)?.states[ref.targetId];
      setSyncNotice(capture && (state?.state!=="draft-ready" || !state.inspection) ? t("sp.readFailed") : "");
    } catch {
      setSyncNotice(t("sp.readFailed"));
    } finally {
      setChecking(undefined);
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
    setEntities(res.bundle.entities ?? []);
    setCityDrafts(res.bundle.drafts);
    setAuthorized(res.bundle.schedulableAccounts ?? []);
    if (res.handoff?.draftId) {
      setFocusedDraftId(res.handoff.draftId);
      setPendingPanel(res.handoff.panelOnly ? res.handoff.draftId : "");
      void consumeStudioHandoff(res.handoff.handoffId);
    }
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
  const locked = Boolean(quickDraft?.targetEditions?.length || pendingPanel);
  const pickedQuickAccounts = useMemo(() => {
    if (!locked) return quickEntityAccounts.filter((acc)=>selectedAccountIds.includes(acc.id));
    if (!handoffSession || !quickDraft?.targetEditions?.length) return [];
    const ids = selectedCityAccounts(quickDraft,citySession.activeEntityId,authorized,quickEntityAccounts);
    if (ids.length!==quickDraft.targetEditions.length) return [];
    return ids.flatMap((id)=>quickEntityAccounts.filter((account)=>account.id===id));
  },[locked,quickDraft,handoffSession,citySession.activeEntityId,authorized,quickEntityAccounts,selectedAccountIds]);
  const quickEditions = useMemo(() => {
    if (!quickDraft || (!quickDraft.editionIds && !quickDraft.targetEditions &&
      Object.keys(quickDraft.deckManuscripts ?? {}).length < 2)) return;
    const pair = resolveVenueDraftPair(cityDrafts, quickDraft.id);
    if (!pair) return;
    const choices = editionChoices(pair.primary, cityDrafts, hydrateVenueDraftPair(pair).articleWork);
    return new Map(quickEntityAccounts.map((account) =>
      [account.id, assignedEdition(pair.primary, choices, account)]));
  }, [cityDrafts, quickDraft, quickEntityAccounts]);
  const needsSelection = (locked && !quickEditions) || (quickEditions && pickedQuickAccounts.some((account) => !quickEditions.get(account.id)));
  useEffect(() => {
    if (!locked || !quickDraft) return;
    try {
      rememberBrowserUrls(localStorage, citySession, quickDraft.id, runs.filter((r) => r.job.surface === "side-panel" &&
        r.job.entityId === citySession.activeEntityId && r.job.draftId === quickDraft.id));
    } catch {
      setSyncNotice(t("sp.checkLocks"));
    }
  }, [locked, quickDraft, citySession, runs, t]);
  const knownDrafts = new Map<string,string>();
  const reviewInStudio = quickDraft && pickedQuickAccounts.map((account) => {
    if (account.defaultChannel !== "x-article") return false;
    if (account.xDraftVia === "post") return true;
    const primary = quickDraft.lang && !quickDraft.edition ? JSON.stringify([quickDraft.id, quickDraft.lang]) : quickDraft.id;
    const selected = articleSourceId(primary, quickEditions?.get(account.id));
    try {
      for (const id of [selected, primary, quickDraft.id]) {
        const prior = readRoute(localStorage, routeKey(citySession, id, account.handle));
        if (!prior) continue;
        if (prior.url) knownDrafts.set(account.id, prior.url);
        return true;
      }
      return false;
    } catch {
      return true;
    }
  }).some(Boolean);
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
  const startQuickPrepare = async (originals?: ReadonlyMap<string, OriginalArticle>): Promise<void> => {
    if (offline || !quickDraft || pickedQuickAccounts.length === 0 || preparingQuick) return;
    if (locked && (needsSelection || reviewInStudio || !quickDraft.targetEditions?.length)) {
      setSyncNotice(t("sp.checkLocks"));
      return;
    }
    if (needsSelection || reviewInStudio) {
      await sendExtensionRequest({ type: "OPEN_STUDIO", draftId: quickDraft.id });
      return;
    }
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
      if (originals && job.targets.some((target)=>!originals.get(target.id))) {
        setSyncNotice(t("sp.missingLink"));
        return;
      }
      const delivery = originals ? {
        ...job, targets: job.targets.map((target)=>{
          const original = originals.get(target.id);
          if (!original) throw new Error(t("sp.missingLink"));
          return {...target,original};
        }),
      } : job;
      if (locked && !reservePanelRoutes(localStorage, citySession, delivery)) {
        setSyncNotice(t("sp.checkLocks"));
        return;
      }
      const res = await startQuickDelivery(delivery);
      if (!res.ok) {
        if (locked && res.notSent) releaseRejectedRoutes(localStorage, citySession, delivery);
        setSyncNotice(res.error);
        return;
      }
      acceptRuns(res.runs);
      setPickedRunId(job.jobId);
      setPendingPanel("");
    } catch (err) {
      setSyncNotice(err instanceof Error ? err.message : t("dist.prepareFailed"));
    } finally {
      setPreparingQuick(false);
    }
  };

  const liveRuns = runs.filter((item) => !oldArticleQueue(item.job, citySession));
  const openRuns = liveRuns.filter((item) => !isRunFinished(item));
  const visibleRuns = openRuns.length > 0 ? openRuns : liveRuns.slice(-1);
  const existing = locked && quickDraft && handoffSession ? liveRuns.findLast((item) =>
    matchesHandoff(item, handoffSession, quickDraft, pickedQuickAccounts, quickEditions)) : undefined;
  const run = existing ?? visibleRuns.find((item) => item.job.jobId === pickedRunId)
    ?? visibleRuns.find((item) => pendingArticle(item))
    ?? visibleRuns.find((item) => item.job.targets.some((target) => item.states[target.id]?.state === "running"))
    ?? visibleRuns.at(-1);
  const targets = run?.job.targets ?? [];
  const refOf = (targetId: string): DeliveryTargetRef => ({ runId: run?.job.jobId ?? "", targetId });
  const counts = reviewCounts(targets, run?.states ?? {}, (target) =>
    Boolean(offline || run?.paused || (run && articleSaveWait(runs, run, target))),
  );
  const current = run ? currentTarget(run, pickedTarget) : undefined;
  const interrupted = run?.paused ? pendingArticle(run) : undefined;
  const allDone = Boolean(run && isRunFinished(run) && counts.published > 0);
  const skipAction = (target: DeliveryTarget) => (
    <details className="zp-sp-options">
      <summary>{t("sp.skipChannel")}</summary>
      <div>{t("sp.skipWarning")}</div>
      <button type="button" className="zp-link-btn clay" disabled={!!checking}
        onClick={() => void update({ type: "SKIP_TARGET", ref: refOf(target.id) })}>
        {t("sp.skipChannel")}
      </button>
    </details>
  );
  const updatingOriginals = targets.some((target) => target.original);
  const publishedUrls = targets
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

      {offline && <div role="status" className="zp-sp-warning">{t("sp.offline")}</div>}
      {readState === "failed" ? (
        <div className="zp-sp-warning zp-sp-retry">
          <span role="status">{t("sp.syncError")}</span>
          <button type="button" className="zp-link-btn accent" disabled={offline}
            onClick={() => {
              setReadState("loading");
              void refresh();
            }}>
            {t("sp.retry")}
          </button>
        </div>
      ) : readState === "loading" ? (
        <div role="status" className="zp-sp-progress">{t("sp.loading")}</div>
      ) : cityConnected ? (
        <div className="zp-sp-done-row">
          <strong>{citySession.activeEntityName}</strong>
          <button type="button" className="zp-link-btn" disabled={offline} onClick={() => void handleRefreshCity()}>
            {t("city.sync")}
          </button>
        </div>
      ) : (
        <div className="zp-sp-actions">
          <button type="button" className="zp-ghost on" disabled={offline} onClick={() => void handleConnectCity()}>
            {t("city.connect")}
          </button>
          <button type="button" className="zp-link-btn" disabled={offline} onClick={() => void handleRefreshCity()}>
            {t("city.sync")}
          </button>
        </div>
      )}

      <div hidden={readState !== "ready"} inert={readState !== "ready"}>
      {syncNotice && <div role="status" className="zp-sp-notice">{syncNotice}</div>}

      {locked && !existing && (pendingPanel || !run) ? (
        !quickDraft || !pickedQuickAccounts.length || needsSelection || reviewInStudio ?
          <div className="zp-sp-warning" role="alert">
            {knownDrafts.size ? t("sp.existingDrafts") : t("sp.checkLocks")}
            {pickedQuickAccounts.map((account) => {
              const url = knownDrafts.get(account.id);
              return url ? <div key={account.id}>@{account.handle.replace(/^@/,"")} · #{url.split("/").at(-1)}</div> : null;
            })}
          </div> :
          <LockedDrafts key={JSON.stringify([citySession.cityDid,citySession.viewerDid,citySession.activeEntityId,quickDraft.id,quickDraft.updatedAt,quickDraft.targetEditions])}
            title={quickDraft.title || t("studio.untitled")} accounts={pickedQuickAccounts}
            editions={quickEditions} offline={offline} preparing={preparingQuick} start={startQuickPrepare}/>
      ) : run && (openRuns.length > 0 || allDone || existing) ? (
        <section key={run.job.jobId}>
          {visibleRuns.length === 1 || existing ? (
            <h1 className="zp-sp-title" lang={current?.edition?.lang} dir="auto">
              {workTitle(current?.edition?.work ?? run.job.work) || t("studio.untitled")}
            </h1>
          ) : (
            <select className="zp-pset-select zp-sp-switch" aria-label={t("sp.quickHead")} value={run.job.jobId}
              onChange={(event) => setPickedRunId(event.target.value)}>
              {visibleRuns.map((item) => (
                <option key={item.job.jobId} value={item.job.jobId}>
                  {workTitle(item.job.work) || t("studio.untitled")}
                  {pendingArticle(item) ? " · " + t("sp.needsReview") : ""}
                </option>
              ))}
            </select>
          )}
          <div className="zp-sp-progress" role="status" aria-atomic="true">
            {!allDone && <span>{t("sp.readyCount", { count: counts.ready, total: targets.length })}</span>}
            {updatingOriginals ? <span>{t("sp.originalOnly")}</span> :
              <span>{t("sp.sentCount", { count: counts.published, total: targets.length })}</span>}
            {counts.skipped > 0 && <span>{t("sp.skippedCount", { count: counts.skipped })}</span>}
          </div>
          {run.paused && (
            <div className="zp-sp-focus-card">
              {t("dist.paused")}
              {interrupted && (
                <div>
                  <p>{t("dist.saveInterrupted", { name: targetName(interrupted) })}</p>
                  {skipAction(interrupted)}
                </div>
              )}
            </div>
          )}
          <ul className="zp-sp-list">
            {targets.map((target) => {
              const name = targetName(target);
              const ref = refOf(target.id);
              const st = run.states[target.id];
              const selected = target === current && !run.paused;
              const ready = st?.state === "draft-ready";
              const detached = ready && !!target.edition && target.channel !== "x-article" && st.tabId === undefined;
              const inspection = ready && !detached ? st.inspection : undefined;
              const evidence = ready ? draftEvidence(target, st) : undefined;
              const blocking = ready ? articleSaveWait(runs, run, target) : undefined;
              const opening = checking?.runId === ref.runId && checking.targetId === target.id;
              const mismatch = st?.state === "stopped" && st.code === "account-mismatch";
              const interruptedSave = st?.state === "stopped" && st.code === "save-pending";
              const needsCheck = st?.state === "stopped" || evidence === "sp.needsReview";
              const unavailable = Boolean(checking || blocking || offline);
              const retry = async (ignoreExpectedHandle: boolean): Promise<void> => {
                if (!await requestChannelHostPermissions([target.channel])) {
                  setSyncNotice(t("dist.permDeclined"));
                  return;
                }
                await update({ type: "RETRY_TARGET", ref, ...(ignoreExpectedHandle ? { ignoreExpectedHandle } : {}) });
              };
              const status = detached ? t("sp.closedDraft") : opening && target.channel === "x-article" ? t("sp.checking")
                : st?.state === "running" ? progressText(target, st, t)
                : st?.state === "queued" ? waitText(st.waitingOn, t)
                : st?.state === "published" ? t("sp.published")
                : st?.state === "skipped" ? t("sp.skipped")
                : interruptedSave ? t("sp.blockedSave")
                : blocking ? t("sp.blocked", { account: blocking.handle ? "@" + blocking.handle : "X" })
                : t(evidence ?? "sp.needsReview");
              return (
                <li key={target.id} className={selected ? "zp-sp-task zp-sp-focus-card" : "zp-sp-task"}>
                  <div className="zp-sp-account">
                    <ChannelBrandIcon familyOrChannel={target.channel} size="sm" />
                    <div className="zp-sp-identity">
                      <strong>{name}</strong>
                      {target.edition && (
                        <span>{formatDeckLangLabel(target.edition.lang, locale)} · {t("dist.editionLocked")}</span>
                      )}
                      <span role="status" className={needsCheck || blocking ? "warn" : st?.state === "published" ? "done" : ""}>
                        {status}
                      </span>
                    </div>
                    {!run.paused && ready && !detached && !run.job.automatic && (
                      <button type="button" className={selected ? "zp-cta" : "zp-ghost on"}
                        data-review={target.id} aria-label={opening ? t("sp.opening") + " " + name : t("sp.openTab", { name })}
                        aria-disabled={unavailable} aria-busy={opening}
                        onClick={() => { if (!unavailable) void review(ref, true); }}>
                        {opening ? t("sp.opening") : t("sp.review")}
                        <span className="zp-sp-sr">{name}</span>
                      </button>
                    )}
                    {st?.state === "published" && (
                      <a className="zp-sp-link" href={st.publishedUrl} target="_blank" rel="noopener noreferrer">
                        {t("sp.syncedMeta")}
                      </a>
                    )}
                  </div>
                  {!run.paused && inspection?.domAudit.warningText && (
                    <div role="alert" className="zp-sp-warning">{inspection.domAudit.warningText}</div>
                  )}
                  {!run.paused && selected && inspection && (
                    <div className="zp-sp-preview">
                      <span>{t("sp.auditSummary", { chars: inspection.domAudit.bodyChars, images: inspection.domAudit.imageCount })}</span>
                      {!run.job.automatic && (
                        <button type="button" className="zp-link-btn accent" disabled={unavailable}
                          onClick={() => void review(ref, true)}>
                          {t("sp.recheckTab")}
                        </button>
                      )}
                      {inspection.screenshotDataUrl && <img src={inspection.screenshotDataUrl} alt={name} />}
                    </div>
                  )}
                  {!run.paused && st?.state === "stopped" && (
                    <>
                      <div role="alert" className="zp-sp-warning">
                        {stoppedText(target, st, t)}
                      </div>
                      <div className="zp-sp-actions">
                        {interruptedSave && !targetArticleUrl(target, st) && (
                          <button type="button" className="zp-link-btn accent"
                            onClick={() => void openChannelBrowserTab(target.xDelegated ? "https://x.com/home" : "https://x.com/compose/articles")}>
                            {t(target.xDelegated ? "sp.switchInX" : "dist.xInspect")}
                          </button>
                        )}
                        {!run.job.automatic && <button type="button" className="zp-link-btn accent"
                          disabled={offline || !!checking} onClick={() => void retry(false)}>
                          {t("sp.retry")}
                        </button>}
                        {mismatch && !run.job.automatic && (
                          <>
                            <button type="button" className="zp-link-btn" onClick={() =>
                              void openChannelBrowserTab(FAMILY_SWITCH_URLS[familyOfChannel(target.channel)] ?? "https://x.com/home")}>
                              {t("sp.switchInX")}
                            </button>
                            {!target.edition && target.channel !== "x-article" && <button type="button" className="zp-link-btn"
                              disabled={offline || !!checking} onClick={() => void retry(true)}>
                              {t("sp.useCurrentAccount")}
                            </button>}
                          </>
                        )}
                      </div>
                    </>
                  )}
                  {!run.paused && !isTargetDone(st) && (selected || st?.state === "stopped") && (
                    <details className="zp-sp-options">
                      <summary aria-label={t("sp.more") + " · " + name}>{t("sp.more")}</summary>
                      {ready && !target.original && (
                        <PublicationConfirmation compact t={t} targetRef={ref}
                          last={counts.published + counts.skipped + 1 >= targets.length}
                          onConfirmed={acceptRuns} />
                      )}
                      <button type="button" className="zp-link-btn" onClick={() => void copyDraft(ref.runId + target.id, target)}>
                        {copiedId === ref.runId + target.id ? t("sp.copied") : t("sp.copy")}
                      </button>
                      {skipAction(target)}
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
          {publishedUrls.length > 0 && (
            <button type="button" className={allDone ? "zp-cta" : "zp-link-btn accent"}
              onClick={() => void copyText("links", publishedUrls.join("\n"))}>
              {copiedId === "links" ? t("sp.copied") : t("dist.copyAllLinks")}
            </button>
          )}
          {!allDone && (
            <details className="zp-sp-options">
              <summary>{t("sp.manage")}</summary>
              <div>{t("sp.endWarning")}</div>
              <button type="button" className="zp-link-btn clay" disabled={!!checking}
                onClick={() => void update({ type: "END_DELIVERY", runId: run.job.jobId })}>
                {t("sp.endRun")}
              </button>
            </details>
          )}
        </section>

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
              aria-label={t("sp.quickHead")}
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
      ) : quickDraft && !locked ? (
        <div className="zp-sp-focus-card" style={{ marginTop: 12 }}>
          <div style={{ fontSize: 11.5, fontWeight: 650, color: "var(--zp-accent)", marginBottom: 4 }}>
            {t("sp.quickHead")}
          </div>
          {importableDrafts.length === 1 && <h1 className="zp-sp-title">{quickDraft.title || t("studio.untitled")}</h1>}
          {importableDrafts.length > 1 ? (
            <select
              aria-label={t("sp.quickHead")}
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
                const edition = quickEditions?.get(acc.id);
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
                    <span style={{ fontSize: 12.5, color: "var(--zp-ink-2)" }}>
                      {edition ? formatDeckLangLabel(edition.lang, locale)
                        : quickEditions ? t("dist.pickEdition") : acc.defaultChannel}
                    </span>
                  </label>
                );
              })}
              <button
                type="button"
                className="zp-cta"
                style={{ width: "100%", marginTop: 4 }}
                disabled={offline || pickedQuickAccounts.length === 0 || preparingQuick}
                onClick={() => void startQuickPrepare()}
              >
                {preparingQuick
                  ? t("dist.preparing")
                  : needsSelection ? t("sp.pickEditions")
                  : reviewInStudio ? t("sp.openStudio")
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
    </div>
  );
}


function LockedDrafts({title,accounts,editions,offline,preparing,start}:{
  title:string;
  accounts:readonly ConnectedChannelAccount[];
  editions:ReadonlyMap<string,ReturnType<typeof assignedEdition>> | undefined;
  offline:boolean;
  preparing:boolean;
  start:(originals?: ReadonlyMap<string, OriginalArticle>)=>Promise<void>;
}):ReactNode {
  const {locale,t}=useLocale();
  const allX=accounts.every((a)=>a.defaultChannel==="x-article");
  const [update,setUpdate]=useState(allX);
  const [linked,setLinked]=useState<ReadonlyMap<string,OriginalArticle & {title:string}>>(new Map());
  const [reading,setReading]=useState("");
  const [errors,setErrors]=useState<ReadonlySet<string>>(new Set());
  const [picker,setPicker]=useState<{account:string;tabs:ReturnType<typeof originalTabs>}>();
  const busy=!!reading || preparing || offline;
  const link = async (account:ConnectedChannelAccount,selected?:{url:string;id:number})=>{
    if(busy || !account.handle) return;
    setReading(account.id);

    try {
      if(!await requestChannelHostPermissions(["x-article"]))throw new Error();
      const panel = await chrome.tabs.getCurrent?.();
      const tabs = await chrome.tabs.query(panel?.id === undefined
        ? {active:true,currentWindow:true}
        : {currentWindow:true,url:"https://x.com/compose/articles/edit/*"});
      const candidates = originalTabs(tabs,panel?.id).filter((tab) =>
        ![...linked.entries()].some(([id,old])=>id!==account.id && old.url===tab.url));
      if (!selected && panel?.id !== undefined && candidates.length) {
        setPicker({account:account.id,tabs:candidates});
        return;
      }
      setPicker(undefined);
      const tab = selected ? candidates.find((item)=>item.id===selected.id && item.url===selected.url) : candidates[0];
      if (!tab) throw new Error();
      const url=tab.url;
      const [frame]=await chrome.scripting.executeScript({
        target:{tabId:tab.id}, world:"MAIN",func:injectXArticleMainWorld,
        args:[{identifyOriginal:true,resumeUrl:url,skipOpen:true,title:"",expectedHandle:account.handle,
          htmlContent:"",plainText:"",reverseFigures:[]}],
      });
      const original=frame?.result?.original;
      const title=frame?.result?.originalTitle;
      if(!original || !title || original.url!==url || !frame.result?.ok)throw new Error();
      setLinked((prev)=>new Map(prev).set(account.id,{url,signature:original.signature,title}));
      setErrors((prev) => {
        const next = new Set(prev);
        next.delete(account.id);
        return next;
      });
    } catch {
      setErrors((prev) => new Set(prev).add(account.id));
    } finally {
      setReading("");
    }
  };
  const ready = !busy && !picker && errors.size === 0 && accounts.length>0 && accounts.every((a)=>editions?.get(a.id) && (!update||linked.has(a.id)));
  const confirm=()=>{
    if(!ready)return;
    if(!update){void start();return}
    const originals=new Map<string,OriginalArticle>();
    for(const [id,{url,signature}] of linked) originals.set(id,{url,signature});
    void start(originals);
  };
  return <section className="zp-locked">
    <div className="zp-sp-muted-row">{t("sp.fromPost")}</div>
    <h1 className="zp-sp-title">{title}</h1>
    {update && linked.size<accounts.length && <p>{t("sp.chooseOriginals")}</p>}
    <ol className="zp-sp-list">{accounts.map((account)=>{
      const edition=editions?.get(account.id);
      const old = errors.has(account.id) ? undefined : linked.get(account.id);
      const checking = reading === account.id;
      const label = checking ? t("sp.checking") : old
        ? old.title + " · #" + old.url.split("/").at(-1)
        : t("sp.linkDraft");
      return <li className="zp-sp-task" key={account.id}>
        <div className="zp-sp-account">
          <ChannelBrandIcon familyOrChannel={account.defaultChannel} size="sm"/>
          <div className="zp-sp-identity">
            <strong>{account.handle ? "@"+account.handle.replace(/^@/,"") : account.displayName}</strong>
            <span lang={edition?.lang} dir="auto">{edition?.work.title}</span>
          </div>
          <span>{edition && formatDeckLangLabel(edition.lang,locale)}</span>
        </div>
        {update && <button type="button" className="zp-original" aria-busy={checking}
          aria-label={label + " · " + (account.handle || account.displayName)} disabled={busy} onClick={()=>void link(account)}>
          {old && !checking && <span aria-hidden="true">✓ </span>}{label}
        </button>}
        {update && picker?.account===account.id && <div role="group" aria-label={t("sp.chooseTab")}>
          <p>{t("sp.chooseTab")}</p>
          {picker.tabs.map((tab)=><button type="button" className="zp-original" disabled={busy} key={tab.id}
            onClick={()=>void link(account,tab)}>#{tab.url.split("/").at(-1)}</button>)}
          <button type="button" className="zp-link-btn" disabled={busy} onClick={()=>setPicker(undefined)}>{t("sp.cancelChoice")}</button>
        </div>}
        {picker?.account!==account.id && errors.has(account.id) && <div role="alert" className="zp-sp-warning">{t("sp.missingLink")}</div>}
      </li>;
    })}</ol>
    <button type="button" className="zp-cta" disabled={!ready} onClick={confirm}>
      {preparing?t("dist.preparing"):t(update?"sp.updateDrafts":"sp.quickPrepare",{count:accounts.length})}
    </button>
    {allX && !picker && !errors.size && linked.size===0 && <button type="button" className="zp-link-btn" disabled={busy} onClick={()=>setUpdate(!update)}>
      {t(update?"sp.newInstead":"sp.updateInstead")}
    </button>}
  </section>;
}
