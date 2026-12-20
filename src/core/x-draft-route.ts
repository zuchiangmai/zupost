import type { CityIdentitySession, TargetEdition } from "../contracts/composer.ts";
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
      const url = targetArticleUrl(target, state);
      if (url) {
        const prior = readRoute(store, key);
        if (prior?.via === "browser" && prior.runId === job.jobId) rememberRoute(store, key, { ...prior, url });
      } else if (stoppedBeforeArticleCreate(state)) {
        clearUnconfirmedRoute(store, key, job.jobId);
      }
    }
  }
}
