import { editionAccount, hasTargetEditions, sameTargetEdition } from "./target-edition.ts";
import type {
  ChannelId,
  ChannelRunState,
  DeliveryTarget,
  DeliveryWait,
  PublishJob,
  PublishWork,
} from "../contracts/composer.ts";
import type { ActiveDeliveryRun, DeliveryTargetRef } from "../contracts/messages.ts";
import { X_HANDLE } from "./channel-settings.ts";
import { PLATFORM_FAMILIES } from "./material-usage.ts";

const FAMILIES_SHARING_ONE_LOGIN: ReadonlySet<string> = new Set(["substack", "linkedin"]);
const FINISHED_RUNS_KEPT = 10;

export function familyOfChannel(channel: ChannelId): string {
  return PLATFORM_FAMILIES.find((family) => family.formats.some((f) => f.channel === channel))?.id ?? channel;
}

export function needsOwnBrowserAccount(channel: ChannelId): boolean {
  return !FAMILIES_SHARING_ONE_LOGIN.has(familyOfChannel(channel));
}

export function cleanHandle(handle: string | undefined): string {
  return (handle ?? "").trim().replace(/^@+/, "");
}

export function workTitle(work: PublishWork): string {
  if (work.kind !== "short") return work.title;
  return work.title ?? work.segments[0]?.text.slice(0, 64) ?? "";
}

export function isTargetDone(state: ChannelRunState | undefined): boolean {
  return state?.state === "published" || state?.state === "skipped";
}

export function isRunFinished(run: ActiveDeliveryRun): boolean {
  return run.job.targets.every((target) => isTargetDone(run.states[target.id]));
}

export function openTabId(state: ChannelRunState | undefined): number | undefined {
  return state && "tabId" in state ? state.tabId : undefined;
}

export function xArticleUrl(url: string | undefined): string | undefined {
  return /^https:\/\/(?:x|twitter)\.com\/compose\/articles\/edit\/\d+\/?(?:[?#].*)?$/.test(url ?? "")
    ? url?.split(/[?#]/)[0]?.replace(/\/$/, "") : undefined;
}

export function targetArticleUrl(target: DeliveryTarget, state: ChannelRunState | undefined): string | undefined {
  if (target.channel !== "x-article" || !X_HANDLE.test(target.expectedHandle?.trim() ?? "") || !state || !("draftUrl" in state)) return;
  if (state.state === "draft-ready" &&
    cleanHandle(state.activeHandle).toLowerCase() !== cleanHandle(target.expectedHandle).toLowerCase()) return;
  return xArticleUrl(state.draftUrl);
}

export function pendingArticle(run: ActiveDeliveryRun): DeliveryTarget | undefined {
  return run.job.targets.find((target) => {
    const state = run.states[target.id];
    return target.channel === "x-article" && state?.state === "stopped" && state.code === "save-pending";
  });
}

export function currentTarget(run: ActiveDeliveryRun, picked?: DeliveryTargetRef): DeliveryTarget | undefined {
  const active = run.job.targets.find((target) => run.states[target.id]?.state === "running") ?? pendingArticle(run);
  if (active) return active;
  if (picked?.runId === run.job.jobId) {
    const selected = run.job.targets.find((target) => target.id === picked.targetId);
    if (selected && !isTargetDone(run.states[selected.id])) return selected;
  }
  for (const wanted of ["draft-ready", "stopped", "queued"] as const) {
    const hit = run.job.targets.find((target) => run.states[target.id]?.state === wanted);
    if (hit) return hit;
  }
  return undefined;
}

export function runForDraft(
  runs: readonly ActiveDeliveryRun[],
  draftId: string,
): ActiveDeliveryRun | undefined {
  return runs.filter((run) => run.job.draftId === draftId).at(-1);
}

export function findTargetByTab(
  runs: readonly ActiveDeliveryRun[],
  tabId: number,
): DeliveryTargetRef | undefined {
  for (const run of runs) {
    const target = run.job.targets.find((item) => openTabId(run.states[item.id]) === tabId);
    if (target) return { runId: run.job.jobId, targetId: target.id };
  }
  return undefined;
}

export function canonicalTargetId(job: PublishJob): string | undefined {
  return job.targets.find((target) => target.channel === job.canonicalSourceChannel)?.id;
}

function canonicalWait(run: ActiveDeliveryRun, target: DeliveryTarget): DeliveryWait | undefined {
  const { job } = run;
  const sourceId = canonicalTargetId(job);
  if (!sourceId || !job.canonicalSourceChannel || target.id === sourceId) return undefined;
  const override = job.overrides?.[target.id] ?? job.overrides?.[target.channel];
  if (override?.appendCanonicalFrom !== job.canonicalSourceChannel) return undefined;
  if (isTargetDone(run.states[sourceId])) return undefined;
  return { reason: "link", channel: job.canonicalSourceChannel };
}

function sameViewer(a: ActiveDeliveryRun, b: ActiveDeliveryRun): boolean {
  return a.job.authorDid === b.job.authorDid && a.job.cityDid === b.job.cityDid && a.job.cityHost === b.job.cityHost;
}

export function manualCityArticleQueue(job: PublishJob): boolean {
  return !job.automatic && Boolean(job.cityDid) && job.targets.length > 0 &&
    job.targets.every((target) => target.channel === "x-article");
}

export function articleSaveWait(
  runs: readonly ActiveDeliveryRun[],
  current: ActiveDeliveryRun,
  target: DeliveryTarget,
): DeliveryWait | undefined {
  if (familyOfChannel(target.channel) !== "x") return undefined;
  for (const run of runs) {
    if (!sameViewer(current, run)) continue;
    const other = pendingArticle(run);
    if (other) {
      if (current.job.directXArticles && run.paused && !run.job.directXArticles && manualCityArticleQueue(run.job) &&
        !run.job.targets.some((item) => {
          const state = run.states[item.id];
          return state?.state === "running" || (state?.state === "stopped" && state.code === "save-pending" && state.tabId !== undefined);
        })) continue;
      const handle = cleanHandle(other.expectedHandle);
      return { reason: "save-pending", channel: other.channel, ...(handle ? { handle } : {}) };
    }
  }
  return undefined;
}

export function targetWait(
  runs: readonly ActiveDeliveryRun[],
  current: ActiveDeliveryRun,
  target: DeliveryTarget,
): DeliveryWait | undefined {
  const required = articleSaveWait(runs, current, target) ?? canonicalWait(current, target);
  if (required) return required;
  for (const run of runs) {
    if (run.paused) continue;
    for (const other of run.job.targets) {
      const state = run.states[other.id];
      if (state?.state !== "running") continue;
      const visible = sameViewer(current, run);
      const handle = visible && cleanHandle(other.expectedHandle);
      return {
        reason: current === run ? "account" : "other-draft",
        channel: other.channel,
        ...(handle ? { handle } : {}),
        ...(visible ? { uploaded: state.uploaded, total: state.total } : {}),
      };
    }
  }
  return undefined;
}

export function nextFillable(runs: readonly ActiveDeliveryRun[]): DeliveryTargetRef | undefined {
  let next: DeliveryTargetRef | undefined;
  for (const run of runs) {
    if (run.paused) continue;
    for (const target of run.job.targets) {
      const state = run.states[target.id];
      if (state?.state !== "queued" || targetWait(runs, run, target)) continue;
      const ref = { runId: run.job.jobId, targetId: target.id };
      if (targetArticleUrl(target, state)) return ref;
      next ??= ref;
    }
  }
  return next;
}

export function withWaitReasons(runs: readonly ActiveDeliveryRun[]): readonly ActiveDeliveryRun[] {
  return runs.map((run) => {
    const states: Record<string, ChannelRunState> = { ...run.states };
    for (const target of run.job.targets) {
      const state = states[target.id];
      if (state?.state !== "queued") continue;
      const { waitingOn, ...queued } = state;
      const wait = targetWait(runs, run, target);
      states[target.id] = wait ? { ...queued, waitingOn: wait } : queued;
    }
    return { ...run, states };
  });
}

export function patchRun(
  runs: readonly ActiveDeliveryRun[],
  runId: string,
  patch: (run: ActiveDeliveryRun) => ActiveDeliveryRun,
): readonly ActiveDeliveryRun[] {
  return runs.map((run) => (run.job.jobId === runId ? patch(run) : run));
}

export function patchTarget(
  runs: readonly ActiveDeliveryRun[],
  ref: DeliveryTargetRef,
  state: ChannelRunState,
): readonly ActiveDeliveryRun[] {
  return patchRun(runs, ref.runId, (run) => ({ ...run, states: { ...run.states, [ref.targetId]: state } }));
}

export function pauseDelivery(
  runs: readonly ActiveDeliveryRun[],
  runId: string,
): readonly ActiveDeliveryRun[] {
  return withWaitReasons(patchRun(runs, runId, (run) => {
    const states = { ...run.states };
    for (const [id, state] of Object.entries(states)) {
      if (state.state !== "running") continue;
      states[id] = state.draftUrl
        ? { state: "stopped", draftUrl: state.draftUrl, code: "save-pending", detail: "Check this article before switching accounts.",
            ...(state.tabId !== undefined ? { tabId: state.tabId } : {}) }
        : { state: "queued" };
    }
    return { ...run, paused: true, states };
  }));
}

export function retryState(target: DeliveryTarget, state: ChannelRunState | undefined): ChannelRunState {
  const draftUrl = targetArticleUrl(target, state);
  if (!draftUrl) return { state: "queued" };
  if (state?.state === "draft-ready") return state;
  const tabId = openTabId(state);
  return { state: "queued", draftUrl, ...(tabId !== undefined ? { tabId } : {}) };
}

function sameArticle(previous: PublishJob, job: PublishJob, target: DeliveryTarget): boolean {
  const prior = previous.targets.find((item) => item.id === target.id);
  if (target.channel !== "x-article" || prior?.channel !== target.channel || !sameTargetEdition(previous, prior, job, target) ||
    cleanHandle(prior.expectedHandle).toLowerCase() !== cleanHandle(target.expectedHandle).toLowerCase() ||
    prior.destinationSubtarget !== target.destinationSubtarget || previous.owner !== job.owner ||
    previous.automatic?.rule !== job.automatic?.rule || previous.canonicalSourceChannel !== job.canonicalSourceChannel) return false;
  const override = (item: PublishJob) => item.overrides?.[target.id] ?? item.overrides?.[target.channel];
  return JSON.stringify(previous.work) === JSON.stringify(job.work) &&
    JSON.stringify(override(previous)) === JSON.stringify(override(job));
}

function canResumeMixed({ job: prior, states, paused }: ActiveDeliveryRun, job: PublishJob): boolean {
  if (!paused || job.origin !== "extension" || job.surface !== "studio" || !job.targets.length ||
    prior.owner !== job.owner || prior.canonicalSourceChannel !== job.canonicalSourceChannel ||
    JSON.stringify(prior.work) !== JSON.stringify(job.work)) return false;
  if (!job.targets.every((target) => target.channel !== "x-article" && prior.targets.some((item) =>
    item.id === target.id && item.channel === target.channel && item.expectedHandle === target.expectedHandle &&
    sameTargetEdition(prior, item, job, target) &&
    item.destinationSubtarget === target.destinationSubtarget &&
    JSON.stringify(prior.overrides?.[item.id] ?? prior.overrides?.[item.channel]) ===
      JSON.stringify(job.overrides?.[target.id] ?? job.overrides?.[target.channel])))) return false;
  return prior.targets.every((item) => {
    const state = states[item.id];
    if (isTargetDone(state)) return true;
    if (item.channel === "x-article") return state?.state === "draft-ready" && !!targetArticleUrl(item, state);
    return job.targets.some((target) => target.id === item.id);
  });
}

function normalizedPublication(target: DeliveryTarget): DeliveryTarget {
  if (target.channel !== "substack") return target;
  const publication = editionAccount(target);
  return { ...target, expectedHandle: publication, destinationSubtarget: publication };
}

function hasPreparedEdition(runs: readonly ActiveDeliveryRun[], job: PublishJob, target: DeliveryTarget): boolean {
  if (!target.edition || target.channel === "x-article") return false;
  const edition = target.edition;
  const requested = normalizedPublication(target);
  return runs.some(({ job: prior, states, paused }) => {
    if (prior.authorDid !== job.authorDid || prior.entityId !== job.entityId || prior.owner !== job.owner ||
      prior.cityDid !== job.cityDid || prior.cityHost !== job.cityHost) return false;
    return prior.targets.some((item) => {
      if (item.channel !== target.channel) return false;
      if (prior.automatic) {
        return prior.draftId === edition.draftId && states[item.id]?.state !== "skipped" &&
          editionAccount(item).toLowerCase() === editionAccount(requested).toLowerCase();
      }
      if (!item.edition) return false;
      const state = states[item.id]?.state;
      return (state === "draft-ready" || state === "published" || state === "running" ||
        (state === "queued" && !paused)) && sameTargetEdition(prior, normalizedPublication(item), job, requested);
    });
  });
}

export function enqueueJob(
  runs: readonly ActiveDeliveryRun[],
  job: PublishJob,
  now: number,
): { readonly runs: readonly ActiveDeliveryRun[]; readonly staleTabIds: readonly number[] } {
  const finished = runs.filter(isRunFinished);
  const expired = new Set(finished.slice(0, Math.max(0, finished.length - FINISHED_RUNS_KEPT)));
  const kept = runs.filter((run) => !expired.has(run));
  const previous = job.directXArticles ? undefined : kept.findLast((run) => {
    const { job: other, states } = run;
    if (other.draftId !== job.draftId || other.authorDid !== job.authorDid || other.entityId !== job.entityId ||
      other.cityHost !== job.cityHost || other.cityDid !== job.cityDid || other.sourceRevision !== job.sourceRevision ||
      Boolean(other.automatic) !== Boolean(job.automatic)) return false;
    if (job.automatic && job.jobId !== other.jobId) return false;
    if (other.directXArticles) return canResumeMixed(run, job);
    if (hasTargetEditions(other) || hasTargetEditions(job)) {
      return !isRunFinished(run) && other.owner === job.owner && other.targets.length === job.targets.length &&
        job.targets.every((target) => other.targets.some((item) =>
          item.id === target.id && sameTargetEdition(other, item, job, target)));
    }
    if (run.paused && manualCityArticleQueue(other) && job.targets.some((item) => item.channel !== "x-article")) return false;
    return !other.targets.some((target) => {
      const state = states[target.id];
      if (target.channel !== "x-article" || !(state?.state === "running" ||
        (state?.state === "stopped" && state.code === "save-pending"))) return false;
      const requested = job.targets.find((item) => item.id === target.id);
      return !requested || !sameArticle(other, job, requested);
    });
  });
  if (previous?.job.directXArticles) {
    const resumed = patchRun(kept, previous.job.jobId, (run) => ({ ...run, paused: false }));
    return { runs: withWaitReasons(resumed), staleTabIds: [] };
  }
  const resend = job.targets.filter((target) => {
    const state = previous?.states[target.id]?.state;
    return state !== "published" && state !== "running" && !(target.edition && state === "draft-ready");
  });

  if (!previous || isRunFinished(previous)) {
    const targets = job.targets.filter((target) => !hasPreparedEdition(kept, job, target));
    if (!targets.length && job.targets.length) return { runs: kept, staleTabIds: [] };
    const states: Record<string, ChannelRunState> = {};
    for (const target of targets) states[target.id] = { state: "queued" };
    const run: ActiveDeliveryRun = {
      job: targets.length === job.targets.length ? job : { ...job, targets },
      startedAt: now,
      states,
      ...(job.noteKey && !hasTargetEditions(job) ? { noteKey: job.noteKey } : {}),
      receiptCount: 0,
    };
    return { runs: withWaitReasons([...kept, run]), staleTabIds: [] };
  }

  if (resend.length === 0) return { runs: kept, staleTabIds: [] };

  const resendIds = new Set(resend.map((target) => target.id));
  const keptTargets = previous.job.targets.filter((target) => {
    const state = previous.states[target.id]?.state;
    return !resendIds.has(target.id) && (state === "published" || state === "running" || Boolean(target.edition && state === "draft-ready"));
  });
  const keptIds = new Set(keptTargets.map((target) => target.id));
  const states: Record<string, ChannelRunState> = {};
  const staleTabIds: number[] = [];
  for (const target of resend) {
    states[target.id] = sameArticle(previous.job, job, target)
      ? retryState(target, previous.states[target.id]) : { state: "queued" };
  }
  for (const [targetId, state] of Object.entries(previous.states)) {
    const tabId = openTabId(state);
    if (keptIds.has(targetId)) states[targetId] = state;
    else if (tabId !== undefined && tabId !== openTabId(states[targetId]) &&
      !("draftUrl" in state && xArticleUrl(state.draftUrl))) staleTabIds.push(tabId);
  }
  const { canonicalUrl, ...retained } = previous;
  const canonicalId = canonicalTargetId(previous.job);
  const keepCanonical = canonicalId && keptIds.has(canonicalId) &&
    previous.job.canonicalSourceChannel === job.canonicalSourceChannel;
  const merged: ActiveDeliveryRun = {
    ...retained,
    paused: false,
    ...(keepCanonical && canonicalUrl ? { canonicalUrl } : {}),
    job: {
      ...job,
      jobId: previous.job.jobId,
      targets: [...keptTargets, ...resend],
    },
    states,
  };
  return {
    runs: withWaitReasons(patchRun(kept, previous.job.jobId, () => merged)),
    staleTabIds,
  };
}
