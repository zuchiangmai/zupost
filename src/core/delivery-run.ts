import type {
  ChannelId,
  ChannelRunState,
  DeliveryTarget,
  DeliveryWait,
  PublishJob,
  PublishWork,
} from "../contracts/composer.ts";
import type { ActiveDeliveryRun, DeliveryTargetRef } from "../contracts/messages.ts";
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
  if (state?.state === "running" || state?.state === "draft-ready" || state?.state === "stopped") return state.tabId;
  return undefined;
}

function holdsBrowserAccount(state: ChannelRunState | undefined): boolean {
  return state?.state === "running";
}

export function currentTarget(run: ActiveDeliveryRun, picked?: DeliveryTargetRef): DeliveryTarget | undefined {
  if (picked?.runId === run.job.jobId) {
    const selected = run.job.targets.find((target) => target.id === picked.targetId);
    if (selected && !isTargetDone(run.states[selected.id])) return selected;
  }
  for (const wanted of ["draft-ready", "running", "stopped", "queued"] as const) {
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

function accountWait(runs: readonly ActiveDeliveryRun[], target: DeliveryTarget): DeliveryWait | undefined {
  if (!needsOwnBrowserAccount(target.channel)) return undefined;
  const family = familyOfChannel(target.channel);
  const handle = cleanHandle(target.expectedHandle).toLowerCase();
  for (const run of runs) {
    for (const other of run.job.targets) {
      if (!holdsBrowserAccount(run.states[other.id])) continue;
      if (familyOfChannel(other.channel) !== family) continue;
      const otherHandle = cleanHandle(other.expectedHandle);
      if (otherHandle.toLowerCase() === handle) continue;
      return { reason: "account", channel: other.channel, ...(otherHandle ? { handle: otherHandle } : {}) };
    }
  }
  return undefined;
}

export function targetWait(
  runs: readonly ActiveDeliveryRun[],
  run: ActiveDeliveryRun,
  target: DeliveryTarget,
): DeliveryWait | undefined {
  return canonicalWait(run, target) ?? accountWait(runs, target);
}

export function nextFillable(runs: readonly ActiveDeliveryRun[]): DeliveryTargetRef | undefined {
  for (const run of runs) {
    if (run.paused) continue;
    const target = run.job.targets.find(
      (item) => run.states[item.id]?.state === "queued" && !targetWait(runs, run, item),
    );
    if (target) return { runId: run.job.jobId, targetId: target.id };
  }
  return undefined;
}

export function withWaitReasons(runs: readonly ActiveDeliveryRun[]): readonly ActiveDeliveryRun[] {
  return runs.map((run) => {
    const states: Record<string, ChannelRunState> = { ...run.states };
    for (const target of run.job.targets) {
      if (states[target.id]?.state !== "queued") continue;
      const waitingOn = targetWait(runs, run, target);
      states[target.id] = { state: "queued", ...(waitingOn ? { waitingOn } : {}) };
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
      if (state.state === "running") states[id] = { state: "queued" };
    }
    return { ...run, paused: true, states };
  }));
}

export function enqueueJob(
  runs: readonly ActiveDeliveryRun[],
  job: PublishJob,
  now: number,
): { readonly runs: readonly ActiveDeliveryRun[]; readonly staleTabIds: readonly number[] } {
  const finished = runs.filter(isRunFinished);
  const expired = new Set(finished.slice(0, Math.max(0, finished.length - FINISHED_RUNS_KEPT)));
  const kept = runs.filter((run) => !expired.has(run));
  const previous = kept.findLast(({ job: other }) =>
    other.draftId === job.draftId && other.authorDid === job.authorDid && other.entityId === job.entityId &&
    other.cityHost === job.cityHost && other.cityDid === job.cityDid && other.sourceRevision === job.sourceRevision,
  );
  const resend = job.targets.filter((target) => {
    const state = previous?.states[target.id]?.state;
    return state !== "published" && state !== "running";
  });

  if (!previous || isRunFinished(previous)) {
    const states: Record<string, ChannelRunState> = {};
    for (const target of job.targets) states[target.id] = { state: "queued" };
    const run: ActiveDeliveryRun = {
      job,
      startedAt: now,
      states,
      ...(job.noteKey ? { noteKey: job.noteKey } : {}),
      receiptCount: 0,
    };
    return { runs: withWaitReasons([...kept, run]), staleTabIds: [] };
  }

  if (resend.length === 0) return { runs: kept, staleTabIds: [] };

  const resendIds = new Set(resend.map((target) => target.id));
  const keptTargets = previous.job.targets.filter((target) => {
    const state = previous.states[target.id]?.state;
    return !resendIds.has(target.id) && (state === "published" || state === "running");
  });
  const keptIds = new Set(keptTargets.map((target) => target.id));
  const states: Record<string, ChannelRunState> = {};
  const staleTabIds: number[] = [];
  for (const [targetId, state] of Object.entries(previous.states)) {
    const tabId = openTabId(state);
    if (keptIds.has(targetId)) states[targetId] = state;
    else if (tabId !== undefined) staleTabIds.push(tabId);
  }
  for (const target of resend) states[target.id] = { state: "queued" };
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
