import { useCallback, useMemo, useState } from "react";
import type { CityIdentitySession, CitySchedulableAccount, PublishJob } from "../contracts/composer.ts";
import type { ActiveDeliveryRun } from "../contracts/messages.ts";
import { type ConnectedChannelAccount } from "../core/channel-accounts.ts";
import { normalizeHandle } from "../core/channel-settings.ts";
import { canAccessDelivery, cityScopeKey } from "../core/city-scope.ts";
import { targetArticleUrl, workTitle } from "../core/delivery-run.ts";
import { buildXDraft, draftKey, readDraft, saveOneDraft, type XDraftResult } from "../core/official-x.ts";
import { resolveArticleAccount } from "../core/x-draft-accounts.ts";
import { saveCityXDraft } from "../core/x-draft-rpc.ts";
import { prepareSlideImages } from "../core/recap-media.ts";

export interface XRow extends XDraftResult {
  readonly handle: string;
}

export function useOfficialDrafts(
  session: CityIdentitySession,
  accounts: readonly CitySchedulableAccount[],
  connected: readonly ConnectedChannelAccount[],
  entity: string,
  sourceId: string,
  runs: readonly ActiveDeliveryRun[],
) {
  const scope = JSON.stringify([cityScopeKey(session), entity, sourceId]);
  const [progress, setProgress] = useState<{ scope: string; rows: Record<string, XRow> }>({ scope, rows: {} });
  const { cityDid, cityHost, viewerDid } = session;
  const statuses = useMemo(() => {
    const rows: Record<string, XRow> = {};
    for (const acc of connected) {
      if (acc.defaultChannel !== "x-article") continue;
      const target = resolveArticleAccount(accounts, cityScopeKey(session), entity, acc.id, acc.handle);
      if (!target) continue;
      const handle = normalizeHandle(acc.handle);
      try {
        const entry = readDraft(localStorage, draftKey({ cityDid, cityHost, viewerDid, sourceId, target }));
        if (entry)
          rows[acc.id] = entry.url ? { state: "created", handle, url: entry.url } : { state: "unknown", handle };
      } catch {
        rows[acc.id] = { state: "review", handle };
      }
    }
    if (progress.scope === scope) Object.assign(rows, progress.rows);
    return rows;
  }, [accounts, connected, entity, cityDid, cityHost, viewerDid, sourceId, progress, scope]);

  const save = useCallback(
    async (job: PublishJob, resume: boolean, stillActive: () => boolean) => {
      const targets = job.targets.filter((t) => t.channel === "x-article");
      if (!targets.length) return;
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
            const previous = runs.filter(
              ({ job: prev }) =>
                canAccessDelivery(prev, session) &&
                (prev.draftId === job.draftId || workTitle(prev.work).trim() === workTitle(job.work).trim()),
            );
            for (const prior of previous) {
              const item = prior.job.targets.find(
                (t) =>
                  t.channel === "x-article" && normalizeHandle(t.expectedHandle).toLowerCase() === handle.toLowerCase(),
              );
              if (!item) continue;
              const state = prior.states[item.id];
              const url = targetArticleUrl(item, state);
              if (
                url ||
                state?.state === "running" ||
                state?.state === "draft-ready" ||
                state?.state === "published" ||
                (state?.state === "stopped" && state.code === "save-pending")
              ) {
                report({ state: "review", ...(url ? { url } : {}) });
                return;
              }
            }
            const row = connected.find((a) => a.id === local.id && a.defaultChannel === "x-article");
            if (!row || normalizeHandle(row.handle).toLowerCase() !== handle.toLowerCase())
              throw new Error("Check the selected X account.");
            const target = resolveArticleAccount(accounts, cityScopeKey(session), entity, local.id, handle);
            if (!session.xDraftApi || !cityScopeKey(session))
              throw new Error("Open the updated Post workspace and sync ZuPost.");
            if (!target || entity !== job.entityId) throw new Error("Connect this X account in Post and sync ZuPost.");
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
    [session, accounts, connected, entity, sourceId, runs, scope, cityHost, cityDid, viewerDid],
  );
  return { statuses, save };
}
