import type { CityIdentitySession, PublishJob, TargetEdition } from "../contracts/composer.ts";
import type { ActiveDeliveryRun } from "../contracts/messages.ts";
import { normalizeHandle } from "./channel-settings.ts";
import { canAccessDelivery } from "./city-scope.ts";
import { targetArticleUrl, xArticleUrl } from "./delivery-run.ts";
import { stoppedBeforeArticleCreate } from "./x-draft-history.ts";

interface Route {
  readonly via: "browser" | "post";
  readonly runId: string;
  readonly url?: string;
}

type Store = Pick<Storage, "getItem" | "setItem"> & Partial<Pick<Storage, "removeItem">>;

export function articleSourceId(source: string, edition?: TargetEdition | null): string {
  if (!edition) return source;
  return edition.lang === "und" ? edition.draftId : JSON.stringify([edition.draftId, edition.lang]);
}

export function routeKey(session: CityIdentitySession, source: string, handle: string) {
  return "zupost.xroute.1." + JSON.stringify([
    session.cityHost, session.cityDid, session.viewerDid, source, normalizeHandle(handle).toLowerCase(),
  ]);
}

export function readRoute(store: Store, key: string): Route | undefined {
  const raw = store.getItem(key);
  if (raw === null) return;
  const data = JSON.parse(raw);
  if ((data?.via !== "browser" && data?.via !== "post") ||
      typeof data.runId !== "string" || !data.runId ||
      (data.url !== undefined && (typeof data.url !== "string" || !xArticleUrl(data.url)))) {
    throw new Error("Check this article in X Drafts.");
  }
  return data;
}

export function rememberRoute(store: Store, key: string, route: Route) {
  const prior = readRoute(store, key);
  if (prior?.url || (prior && prior.via !== route.via)) return false;
  store.setItem(key, JSON.stringify(route));
  return true;
}

export function clearUnconfirmedRoute(store: Store, key: string, runId?: string): boolean {
  const prior = readRoute(store, key);
  if (!prior || prior.url || (runId !== undefined && prior.runId !== runId)) return false;
  store.removeItem?.(key);
  return true;
}

export function rememberBrowserUrls(
  store: Store,
  session: CityIdentitySession,
  source: string,
  runs: readonly ActiveDeliveryRun[],
) {
  for (const {job, states} of runs) {
    if (!job.directXArticles || !canAccessDelivery(job, session)) continue;
    for (const target of job.targets) {
      if (target.channel !== "x-article" || !target.expectedHandle) continue;
      const key = routeKey(session, articleSourceId(source, target.edition), target.expectedHandle);
      const state = states[target.id];
      const url = targetArticleUrl(target, state) ?? xArticleUrl(target.original?.url);
      if (url) {
        const prior = readRoute(store, key);
        if (prior?.via === "browser" && prior.runId === job.jobId) rememberRoute(store, key, { ...prior, url });
      } else if (stoppedBeforeArticleCreate(state)) {
        clearUnconfirmedRoute(store, key, job.jobId);
      }
    }
  }
}

export function releaseRejectedRoutes(store: Store, session: CityIdentitySession, job: PublishJob) {
  if (!job.directXArticles || !canAccessDelivery(job, session)) return;
  for (const target of job.targets) {
    if (target.channel !== "x-article" || !target.expectedHandle || !target.edition) continue;
    const key = routeKey(session, articleSourceId(job.draftId, target.edition), target.expectedHandle);
    if (readRoute(store, key)?.via === "browser") clearUnconfirmedRoute(store, key, job.jobId);
  }
}

export function reservePanelRoutes(store: Store, session: CityIdentitySession, job: PublishJob): boolean {
  if (!job.directXArticles) return true;
  if (job.automatic || job.surface !== "side-panel" || job.entityId !== session.activeEntityId ||
      !canAccessDelivery(job,session)) return false;
  const pending = new Map<string,Route>();
  const saved: string[] = [];
  try {
    for (const target of job.targets) {
      if (target.channel !== "x-article") continue;
      if (!target.expectedHandle || !target.edition) return false;
      const source = articleSourceId(job.draftId,target.edition);
      const key = routeKey(session,source,target.expectedHandle);
      if (pending.has(key) || readRoute(store,key) || readRoute(store,routeKey(session,job.draftId,target.expectedHandle))) return false;
      pending.set(key,{via:"browser",runId:job.jobId});
    }
    for (const [key,route] of pending) {
      store.setItem(key,JSON.stringify(route));
      saved.push(key);
    }
    return true;
  } catch {
    for (const key of saved) if (readRoute(store,key)?.runId === job.jobId) store.removeItem?.(key);
    return false;
  }
}

export function originalTabs(
  tabs: readonly { readonly id?: number | undefined; readonly url?: string | undefined; readonly active?: boolean | undefined }[],
  panelTab: number | undefined,
) {
  const candidates = new Map<string, number>();
  for (const tab of tabs) {
    if (tab.id === undefined || (panelTab === undefined ? !tab.active : tab.id === panelTab)) continue;
    const url = xArticleUrl(tab.url);
    if (url?.startsWith("https://x.com/") && !candidates.has(url)) candidates.set(url,tab.id);
  }
  return [...candidates].map(([url,id]) => ({url,id}));
}
