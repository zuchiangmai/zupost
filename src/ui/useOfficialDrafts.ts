import { useCallback, useMemo, useState } from "react";
import type { CityIdentitySession, CitySchedulableAccount, PublishJob } from "../contracts/composer.ts";
import type { ActiveDeliveryRun } from "../contracts/messages.ts";
import { type ConnectedChannelAccount } from "../core/channel-accounts.ts";
import { normalizeHandle } from "../core/channel-settings.ts";
import { cityScopeKey } from "../core/city-scope.ts";
import { requestDeliveries } from "../core/pol-bridge.ts";
import { inspectPastArticles } from "../core/x-draft-history.ts";
import { buildXDraft, draftKey, readDraft, saveOneDraft, type XDraftResult } from "../core/official-x.ts";
import { resolveArticleAccount } from "../core/x-draft-accounts.ts";
import { saveCityXDraft } from "../core/x-draft-rpc.ts";
import { prepareSlideImages } from "../core/recap-media.ts";

export interface XRow extends Omit<XDraftResult, "state"> {
  readonly state: XDraftResult["state"] | "connect";
  readonly handle: string;
}

export function useOfficialDrafts(
  session: CityIdentitySession,
  accounts: readonly CitySchedulableAccount[],
  connected: readonly ConnectedChannelAccount[],
  entity: string,
  sourceId: string,
  runs: readonly ActiveDeliveryRun[],
  previousArticle: boolean,
) {
  const scope = JSON.stringify([cityScopeKey(session), entity, sourceId]);
  const [progress, setProgress] = useState<{ scope: string; rows: Record<string, XRow> }>({ scope, rows: {} });
  const { cityDid, cityHost, viewerDid } = session;
  const statuses = useMemo(() => {
    const rows: Record<string, XRow> = {};
    for (const acc of connected) {
      if (acc.defaultChannel !== "x-article") continue;
      const target = resolveArticleAccount(accounts, cityScopeKey(session), entity, acc.id, acc.handle);
      const handle = normalizeHandle(acc.handle);
      if (!target) {
        if (session.xDraftApi) rows[acc.id] = { state: "connect", handle };
        continue;
      }
      try {
        const entry = readDraft(localStorage, draftKey({ cityDid, cityHost, viewerDid, sourceId, target }));
        if (entry)
          rows[acc.id] = entry.review
            ? { state: "review", handle, ...(entry.url ? { url: entry.url } : {}) }
            : entry.url ? { state: "created", handle, url: entry.url } : { state: "unknown", handle };
      } catch {
        rows[acc.id] = { state: "review", handle };
      }
    }
    if (progress.scope === scope) {
      for (const [id, row] of Object.entries(progress.rows)) {
        if (rows[id]?.state !== "connect") rows[id] = row;
      }
    }
    return rows;
  }, [accounts, connected, entity, cityDid, cityHost, viewerDid, sourceId, progress, scope, session.xDraftApi]);

  const save = useCallback(
    async (job: PublishJob, resume: boolean, stillActive: () => boolean) => {
      const targets = job.targets.filter((t) => t.channel === "x-article");
      if (!targets.length) return;
      const live = await requestDeliveries({ type: "GET_DELIVERIES" });
      if (!stillActive()) return;
      const images = prepareSlideImages({ ...job, targets });
      const results = await Promise.allSettled(
        targets.map(async (local) => {
          const handle = normalizeHandle(local.expectedHandle);
          const report = (status: XDraftResult) => {
            if (!stillActive()) return;
            setProgress((prev) => ({
              scope,
              rows: {
                ...(prev.scope === scope ? prev.rows : {}),
                [local.id]: { ...status, handle },
              },
            }));
          };
          try {
            if (!live) throw new Error("Reopen Studio to check previous X drafts.");
            const past = inspectPastArticles([...runs, ...live], session, job, handle);
            if (past.blocked) {
              const bound = resolveArticleAccount(accounts, cityScopeKey(session), entity, local.id, handle);
              if (bound && past.hasRecord) {
                const key = draftKey({ cityDid, cityHost, viewerDid, sourceId, target: bound });
                const stored = readDraft(localStorage, key);
                if (!stored?.url && !stored?.review)
                  localStorage.setItem(key, JSON.stringify({ review: true, url: past.url }));
              }
              report({ state: "review", ...(past.url ? { url: past.url } : {}) });
              return;
            }
            const row = connected.find((a) => a.id === local.id && a.defaultChannel === "x-article");
            if (!row || normalizeHandle(row.handle).toLowerCase() !== handle.toLowerCase())
              throw new Error("Check the selected X account.");
            const target = resolveArticleAccount(accounts, cityScopeKey(session), entity, local.id, handle);
            if (!session.xDraftApi || !cityScopeKey(session))
              throw new Error("Open the updated Post workspace and sync ZuPost.");
            if (!target || entity !== job.entityId) {
              report({state:"failed", detail:"Connect this X account in Post and sync ZuPost."});
              return;
            }
            report({ state: "saving" });
            const prepared = await images;
            const article = await buildXDraft(prepared.work, prepared.overrides?.[local.id]);
            if (!stillActive()) return;
            report(
              await saveOneDraft(
                { cityHost, cityDid, viewerDid, sourceId, target, expectedHandle: handle, article },
                localStorage,
                saveCityXDraft,
                resume && targets.length === 1,
                previousArticle || past.uncertain,
              ),
            );
          } catch (e) {
            report({ state: "failed", detail: e instanceof Error ? e.message : "Check this account in Post." });
          }
        }),
      );
      await images.catch(() => undefined);
      return results;
    },
    [session, accounts, connected, entity, sourceId, runs, previousArticle, scope, cityHost, cityDid, viewerDid],
  );
  return { statuses, save };
}
