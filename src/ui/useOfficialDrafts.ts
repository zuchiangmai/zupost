import { useCallback, useEffect, useMemo, useState } from "react";
import type { CityIdentitySession, CitySchedulableAccount, PublishJob, TargetEdition } from "../contracts/composer.ts";
import { jobForTarget } from "../core/target-edition.ts";
import type { ActiveDeliveryRun } from "../contracts/messages.ts";
import { type ConnectedChannelAccount } from "../core/channel-accounts.ts";
import { normalizeHandle } from "../core/channel-settings.ts";
import { cityScopeKey } from "../core/city-scope.ts";
import { requestDeliveries } from "../core/pol-bridge.ts";
import { inspectPastArticles } from "../core/x-draft-history.ts";
import { buildXDraft, draftKey, readDraft, saveOneDraft, type XDraftResult } from "../core/official-x.ts";
import { articleSourceId, clearUnconfirmedRoute, readRoute, rememberBrowserUrls, rememberRoute, routeKey } from "../core/x-draft-route.ts";
import { directArticleIds, resolveArticleAccount } from "../core/x-draft-accounts.ts";
import { saveCityXDraft } from "../core/x-draft-rpc.ts";
import { prepareSlideImages } from "../core/recap-media.ts";

export interface XRow extends Omit<XDraftResult, "state"> {
  readonly edition?: TargetEdition;
  readonly state: XDraftResult["state"] | "connect";
  readonly handle: string;
}

export function useOfficialDrafts(
  session: CityIdentitySession,
  accounts: readonly CitySchedulableAccount[],
  connected: readonly ConnectedChannelAccount[],
  entity: string,
  primaryId: string,
  runs: readonly ActiveDeliveryRun[],
  previousArticle: boolean,
  editions: ReadonlyMap<string, TargetEdition | null>,
) {
  const scope = JSON.stringify([cityScopeKey(session), entity, primaryId]);
  const [progress, setProgress] = useState<{ scope: string; rows: Record<string, XRow> }>({ scope, rows: {} });
  const { cityDid, cityHost, viewerDid } = session;
  const direct = useMemo(() => directArticleIds(connected, session.xDraftApi ? accounts : []), [connected, accounts, session.xDraftApi]);
  useEffect(() => {
    try {
      rememberBrowserUrls(localStorage, session, primaryId, runs);
    } catch {
      return;
    }
  }, [runs, session, primaryId]);
  const statuses = useMemo(() => {
    const rows: Record<string, XRow> = {};
    for (const acc of connected) {
      if (acc.defaultChannel !== "x-article") continue;
      const sourceId = articleSourceId(primaryId, editions.get(acc.id));
      const target = resolveArticleAccount(accounts, cityScopeKey(session), entity, acc.id, acc.handle);
      const handle = normalizeHandle(acc.handle);
      try {
        const route = readRoute(localStorage, routeKey(session, sourceId, handle));
        if (route && (route.via === "browser" || direct.has(acc.id))) {
          rows[acc.id] = route.url ? { state: "review", handle, url: route.url }
            : { state: direct.has(acc.id) ? "unknown" : "review", handle };
          continue;
        }
        if (!target) {
          if (session.xDraftApi && !direct.has(acc.id)) rows[acc.id] = { state: "connect", handle };
          continue;
        }
        const entry = readDraft(localStorage, draftKey({ cityDid, cityHost, viewerDid, sourceId, target }));
        if (route?.url && route.url !== entry?.url) {
          rows[acc.id] = { state: "review", handle, url: route.url };
          continue;
        }
        if (entry && (!direct.has(acc.id) || entry.url || entry.review))
          rows[acc.id] = entry.review || (direct.has(acc.id) && entry.url)
            ? { state: "review", handle, ...(entry.url ? { url: entry.url } : {}) }
            : entry.url ? { state: "created", handle, url: entry.url } : { state: "unknown", handle };
      } catch {
        rows[acc.id] = { state: "review", handle };
      }
    }
    if (progress.scope === scope) {
      for (const [id, row] of Object.entries(progress.rows)) {
        const saved = rows[id];
        if (row.edition && articleSourceId(primaryId, row.edition) !== articleSourceId(primaryId, editions.get(id))) continue;
        if (saved?.state !== "connect" && (!saved?.url || saved.url === row.url)) rows[id] = row;
      }
    }
    return rows;
  }, [accounts, connected, entity, cityDid, cityHost, viewerDid, primaryId, editions, progress, scope, session, runs, direct]);

  const rollback = useCallback(
    (job: PublishJob, approvedIds: ReadonlySet<string>) => {
      if (!approvedIds.size) return;
      for (const target of job.targets) {
        if (!approvedIds.has(target.id) || target.channel !== "x-article") continue;
        const handle = normalizeHandle(target.expectedHandle);
        if (!handle) continue;
        try {
          clearUnconfirmedRoute(localStorage, routeKey(session, articleSourceId(primaryId, target.edition), handle), job.jobId);
        } catch {}
      }
      setProgress((prev) => {
        if (prev.scope !== scope) return prev;
        const rows = { ...prev.rows };
        let changed = false;
        for (const id of approvedIds) {
          if (id in rows) {
            delete rows[id];
            changed = true;
          }
        }
        return changed ? { scope, rows } : prev;
      });
    },
    [scope, session, primaryId],
  );

  const save = useCallback(
    async (job: PublishJob, resume: boolean, stillActive: () => boolean, granted: boolean) => {
      const approved = new Set<string>();
      const outcomes = new Map<string, XDraftResult>();
      const targets = job.targets.filter((t) => t.channel === "x-article");
      if (!targets.length) return { approved, outcomes };
      const live = await requestDeliveries({ type: "GET_DELIVERIES" });
      if (!stillActive()) return { approved, outcomes };
      const post = targets.filter((t) => !direct.has(t.id));
      const images = post.length ? prepareSlideImages({ ...job, targets: post }) : undefined;
      await Promise.allSettled(
        targets.map(async (local) => {
          const handle = normalizeHandle(local.expectedHandle);
          const sourceId = articleSourceId(primaryId, local.edition);
          const report = (status: XDraftResult) => {
            outcomes.set(local.id, status);
            if (!stillActive()) return;
            setProgress((prev) => ({
              scope,
              rows: {
                ...(prev.scope === scope ? prev.rows : {}),
                [local.id]: { ...status, handle, ...(local.edition && status.state !== "review" ? { edition: local.edition } : {}) },
              },
            }));
          };
          try {
            if (!live) throw new Error("Reopen Studio to check previous X drafts.");
            const row = connected.find((a) => a.id === local.id && a.defaultChannel === "x-article");
            if (!row || entity !== job.entityId || normalizeHandle(row.handle).toLowerCase() !== handle.toLowerCase())
              throw new Error("Check the selected X account.");
            const key = routeKey(session, sourceId, handle);
            const via = direct.has(local.id) ? "browser" : "post";
            const previous = readRoute(localStorage, key);
            if (!previous && sourceId !== primaryId) {
              const older = readRoute(localStorage, routeKey(session, primaryId, handle));
              const bound = resolveArticleAccount(accounts, cityScopeKey(session), entity, local.id, handle);
              const oldDraft = bound && readDraft(localStorage, draftKey({ cityDid, cityHost, viewerDid, sourceId: primaryId, target: bound }));
              if (older || oldDraft) {
                const url = older?.url ?? oldDraft?.url;
                report({ state: "review", ...(url ? { url } : {}) });
                return;
              }
            }
            const canSwitchUnconfirmed = Boolean(previous && !previous.url && previous.via !== via && via === "browser");
            if (previous && !canSwitchUnconfirmed && (previous.via !== via || (via === "browser" && previous.url))) {
              report({ state: "review", ...(previous.url ? { url: previous.url } : {}) });
              return;
            }
            const past = inspectPastArticles([...runs, ...live], session, job, handle);
            if (past.blocked) {
              const bound = resolveArticleAccount(accounts, cityScopeKey(session), entity, local.id, handle);
              if (bound && past.hasRecord) {
                const key = draftKey({ cityDid, cityHost, viewerDid, sourceId, target: bound });
                const stored = readDraft(localStorage, key);
                if (!stored?.url && !stored?.review)
                  localStorage.setItem(key, JSON.stringify({ review: true, url: past.url }));
              }
              if (past.hasRecord && via === "browser") {
                rememberRoute(localStorage, key, { via, runId:job.jobId, ...(past.url ? {url:past.url} : {}) });
              }
              report({ state: "review", ...(past.url ? { url: past.url } : {}) });
              return;
            }
            if (via === "browser") {
              if (!granted || !stillActive()) return;
              const reserve = () => {
                if (!stillActive()) return;
                const latest = readRoute(localStorage, key);
                const switchingUnconfirmed = Boolean(
                  latest && !latest.url && latest.via !== via && latest.runId === previous?.runId,
                );
                if (latest && !switchingUnconfirmed && (latest.url || latest.via !== via || latest.runId !== previous?.runId)) {
                  report({ state: "review", ...(latest.url ? { url: latest.url } : {}) });
                  return;
                }
                const uncertain = latest || previousArticle || past.uncertain;
                if (uncertain && !(resume && targets.length === 1)) {
                  if (!latest) rememberRoute(localStorage, key, { via, runId: job.jobId });
                  report({ state: "unknown" });
                  return;
                }
                if (switchingUnconfirmed && latest) clearUnconfirmedRoute(localStorage, key, latest.runId);
                if (rememberRoute(localStorage, key, { via, runId: job.jobId })) approved.add(local.id);
              };
              if (navigator.locks) await navigator.locks.request(key, reserve);
              else reserve();
              return;
            }
            const target = resolveArticleAccount(accounts, cityScopeKey(session), entity, local.id, handle);
            if (!session.xDraftApi || !cityScopeKey(session))
              throw new Error("Open the updated Post workspace and sync ZuPost.");
            if (!target || !images) {
              report({state:"failed", detail:"Connect this X account in Post and sync ZuPost."});
              return;
            }
            if (previous?.url && previous.url !== readDraft(localStorage, draftKey({
              cityDid, cityHost, viewerDid, sourceId, target,
            }))?.url) {
              report({ state: "review", url: previous.url });
              return;
            }
            report({ state: "saving" });
            const prepared = await images;
            const targetRow = prepared.targets.find((item) => item.id === local.id);
            if (!targetRow || (local.edition && !targetRow.edition)) throw new Error("Check this account’s edition.");
            const delivery = jobForTarget(prepared, targetRow);
            const article = await buildXDraft(delivery.work, delivery.overrides?.[local.id]);
            if (!stillActive()) return;
            if (!previous?.url && !rememberRoute(localStorage, key, { via, runId: job.jobId })) {
              report({ state:"review" });
              return;
            }
            const result = await saveOneDraft(
                { cityHost, cityDid, viewerDid, sourceId, target, expectedHandle: handle, article },
                localStorage,
                saveCityXDraft,
                resume && targets.length === 1,
                previousArticle || past.uncertain,
              );
            if (result.url) rememberRoute(localStorage, key, {via, runId:job.jobId, url: result.url});
            else if (result.state === "failed" && !previous?.url) clearUnconfirmedRoute(localStorage, key, job.jobId);
            report(result);
          } catch (e) {
            report({ state: "failed", detail: e instanceof Error ? e.message : "Check this account in Post." });
          }
        }),
      );
      await images?.catch(() => undefined);
      return { approved, outcomes };
    },
    [session, accounts, connected, direct, entity, primaryId, runs, previousArticle, scope, cityHost, cityDid, viewerDid],
  );
  return { statuses, save, rollback, direct };
}
