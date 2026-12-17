import type { CityIdentitySession, PublishJob } from "../contracts/composer.ts";
import type { ActiveDeliveryRun } from "../contracts/messages.ts";
import type { CityDraftSource } from "./city-article.ts";
import { canAccessDelivery, type CityScope } from "./city-scope.ts";
import { cleanHandle, targetArticleUrl, workTitle } from "./delivery-run.ts";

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

export function oldArticleQueue(job: PublishJob, session?: CityIdentitySession) {
  return !job.automatic && Boolean(job.cityDid) && job.targets.length > 0 &&
    job.targets.every((target) => target.channel === "x-article") &&
    (job.targets.length > 1 || Boolean(session?.xDraftApi));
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
  for (const { job: prev, states, paused } of history) {
    if (!canAccessDelivery(prev, session) ||
      (prev.draftId !== job.draftId && workTitle(prev.work).trim() !== workTitle(job.work).trim())) continue;
    for (const item of prev.targets) {
      if (item.channel !== "x-article" || cleanHandle(item.expectedHandle).toLowerCase() !== cleanHandle(handle).toLowerCase()) continue;
      const state = states[item.id];
      const url = targetArticleUrl(item, state);
      if (url) urls.add(url);
      if (state?.state === "draft-ready" || state?.state === "published") hasRecord = true;
      if (state?.state === "running" ||
        (state?.state === "queued" && !paused)) blocked = true;
      else if (state?.state !== "queued" || state.tabId !== undefined) uncertain = true;
    }
  }
  hasRecord ||= urls.size > 0;
  return { blocked: blocked || hasRecord, hasRecord, url: urls.size === 1 ? [...urls][0] : undefined, uncertain };
}
