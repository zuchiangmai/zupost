import { hasTargetEditions, jobForTarget, sameTargetEdition, validTargetEditions } from "./target-edition.ts";
import type { ChannelRunState, CityIdentitySession, PublishJob } from "../contracts/composer.ts";
import type { ActiveDeliveryRun } from "../contracts/messages.ts";
import type { CityDraftSource } from "./city-article.ts";
import { canAccessDelivery, type CityScope } from "./city-scope.ts";
import { X_HANDLE } from "./channel-settings.ts";
import { cleanHandle, manualCityArticleQueue, targetArticleUrl, workTitle, xArticleUrl } from "./delivery-run.ts";
import { isPolDraftRow } from "./x-draft-accounts.ts";

type PreviousArticle = {
  readonly id: string;
  readonly format: string;
  readonly citySource?: CityDraftSource;
};
const indexKey = "zupost.x.previous.1";

export function previousArticles(store: Pick<Storage, "getItem" | "setItem">, drafts: readonly PreviousArticle[]) {
  try {
    const saved = store.getItem(indexKey);
    if (saved !== null) {
      const values: unknown = JSON.parse(saved);
      return Array.isArray(values) && values.every((v) => typeof v === "string") ? new Set<string>(values) : null;
    }
    const ids = new Set<string>();
    for (const { id, format, citySource } of drafts) {
      if (format !== "article") continue;
      ids.add(JSON.stringify([citySource?.scope, citySource?.draftId ?? id]));
    }
    store.setItem(indexKey, JSON.stringify([...ids]));
    return ids;
  } catch {
    return null;
  }
}

export function isPreviousArticle(ids: ReadonlySet<string> | null, id: string, scope?: string) {
  return !ids || ids.has(JSON.stringify([scope, id])) || ids.has(JSON.stringify([null, id]));
}

export function validDirectArticles(job: PublishJob): boolean {
  if (!validTargetEditions(job) || job.directXArticles !== true || job.automatic || job.origin !== "extension" ||
    (job.surface !== "studio" && job.surface !== "side-panel") ||
    typeof job.draftId !== "string" || !job.draftId.trim() || typeof job.jobId !== "string" || !job.jobId.trim() ||
    !Array.isArray(job.targets)) return false;
  const ids = new Set<string>();
  const handles = new Set<string>();
  for (const target of job.targets) {
    if (typeof target?.id !== "string" || !target.id.trim() || ids.has(target.id) || isPolDraftRow(target.id)) return false;
    ids.add(target.id);
    if (target.channel !== "x-article") continue;
    if (typeof target.expectedHandle !== "string" || !X_HANDLE.test(target.expectedHandle)) return false;
    const handle = cleanHandle(target.expectedHandle).toLowerCase();
    if (handle === "unknown" || handles.has(handle)) return false;
    handles.add(handle);
  }
  return handles.size > 0;
}

export function oldArticleQueue(job: PublishJob, session?: CityIdentitySession) {
  if (job.directXArticles !== undefined) return !validDirectArticles(job);
  if (!validTargetEditions(job) || (hasTargetEditions(job) && job.targets.some((target) => target.channel === "x-article"))) return true;
  return manualCityArticleQueue(job) && (job.targets.length > 1 || Boolean(session?.xDraftApi));
}

export function stoppedBeforeArticleCreate(state: ChannelRunState | undefined): boolean {
  if (!state || ("draftUrl" in state && Boolean(xArticleUrl(state.draftUrl)))) return false;
  if (state.state === "skipped") return true;
  if (state.state !== "stopped") return false;
  if (state.code === "not-signed-in" || state.code === "account-mismatch") return true;
  return (/No new article was created\.|requires X Premium|isn[’']t on this page|didn[’']t finish loading the Articles page/i).test(state.detail);
}

export function inspectPastArticles(
  history: readonly ActiveDeliveryRun[],
  session: CityScope,
  job: PublishJob,
  handle: string,
) {
  let uncertain = false;
  let blocked = false;
  let hasRecord = false;
  const urls = new Set<string>();
  const account = cleanHandle(handle).toLowerCase();
  const target = job.targets.find((item) => item.channel === "x-article" && cleanHandle(item.expectedHandle).toLowerCase() === account);
  const current = target ? jobForTarget(job, target) : job;
  let conflict = false;
  for (const { job: prev, states, paused } of history) {
    if (!canAccessDelivery(prev, session) || prev.entityId !== job.entityId || prev.authorDid !== job.authorDid) continue;
    for (const item of prev.targets) {
      if (item.channel !== "x-article" || cleanHandle(item.expectedHandle).toLowerCase() !== account) continue;
      const previous = jobForTarget(prev, item);
      if (prev.draftId !== job.draftId && previous.draftId !== current.draftId &&
        workTitle(previous.work).trim() !== workTitle(current.work).trim()) continue;
      const state = states[item.id];
      const url = targetArticleUrl(item, state);
      if (url) urls.add(url);
      if ((url || state?.state === "draft-ready" || state?.state === "published") &&
        (target ? !sameTargetEdition(prev, item, job, target) : item.edition)) conflict = true;
      if (state?.state === "draft-ready" || state?.state === "published") hasRecord = true;
      if ((prev.automatic && target?.edition && !stoppedBeforeArticleCreate(state)) || state?.state === "running" ||
        (state?.state === "queued" && !paused)) blocked = true;
      else if ((state?.state !== "queued" || state.tabId !== undefined) && !stoppedBeforeArticleCreate(state)) uncertain = true;
    }
  }
  hasRecord ||= urls.size > 0;
  return { blocked: blocked || hasRecord, hasRecord, url: urls.size === 1 && !conflict ? [...urls][0] : undefined, uncertain: uncertain || conflict };
}
