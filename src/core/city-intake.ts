import type { AssetRef, CityEntityOption, CityIdentitySession, TargetEdition, CityDraftSummary, CityMaterialItem, CitySchedulableAccount } from "../contracts/composer.ts";
import type { ConnectedChannelAccount } from "./channel-accounts.ts";
import { normalizeHandle, normalizeSubstackSubdomain, X_HANDLE } from "./channel-settings.ts";

import type { ActiveDeliveryRun } from "../contracts/messages.ts";
import { editionAccount } from "./target-edition.ts";
import { targetArticleUrl } from "./delivery-run.ts";

export function sessionForHandoff(session: CityIdentitySession, entities: readonly CityEntityOption[], draft?: CityDraftSummary) {
  if (!draft?.targetEditions?.length || !draft.entityId) return session;
  if (draft.entityId === session.activeEntityId && (!draft.owner || draft.owner === session.activeEntityKind)) return session;
  const matches = entities.filter((entity) => entity.id === draft.entityId && entity.kind === draft.owner);
  const entity = matches[0];
  if (matches.length !== 1 || !entity || !session.viewerDid ||
      (entity.kind === "me" && entity.id !== "me:" + session.viewerDid)) return;
  return { ...session, activeEntityId: entity.id, activeEntityName: entity.name, activeEntityKind: entity.kind,
    expectedHandles: entity.expectedHandles };
}

export function matchesHandoff(
  {job, states}: ActiveDeliveryRun, session: CityIdentitySession, draft: CityDraftSummary,
  accounts: readonly ConnectedChannelAccount[], editions?: ReadonlyMap<string, TargetEdition | null | undefined>,
): boolean {
  if (!draft.targetEditions?.length || job.automatic || job.authorDid !== session.viewerDid ||
      job.cityDid !== session.cityDid || job.cityHost !== session.cityHost || job.entityId !== session.activeEntityId ||
      job.owner !== session.activeEntityKind || job.draftId !== draft.id ||
      job.targets.length !== draft.targetEditions.length || accounts.length !== job.targets.length) return false;
  return job.targets.every((target) => {
    const account = accounts.find((a) => a.id === target.id);
    const chosen = editions?.get(target.id);
    const state = states[target.id];
    if (!account || !chosen || !target.edition || !state || state.state === "skipped" || state.state === "published" ||
        account.defaultChannel !== target.channel ||
        Boolean(target.xDelegated) !== (account.kind === "delegated" && target.channel === "x-article") ||
        (account.entityId && account.entityId !== session.activeEntityId)) return false;
    const url = targetArticleUrl(target, state);
    if (target.original && ((url && target.original.url !== url) || (state.state === "draft-ready" && !url))) return false;
    const expected = editionAccount({ id:account.id, channel:account.defaultChannel, expectedHandle:account.handle,
      ...(account.subtarget ? {destinationSubtarget:account.subtarget} : {}) });
    return expected.toLowerCase() === editionAccount(target).toLowerCase() &&
      chosen.draftId === target.edition.draftId && chosen.lang === target.edition.lang &&
      chosen.revision === target.edition.revision;
  });
}

export function selectedCityAccounts(
  draft: CityDraftSummary | undefined,
  entityId: string,
  accounts: readonly CitySchedulableAccount[],
  connected: readonly ConnectedChannelAccount[],
): string[] {
  if (!draft || !entityId || (draft.entityId !== entityId && (draft.entityId || !draft.targetEditions))) return [];
  const targets = draft.targetEditions ?? draft.targets;
  if (!targets?.length) return [];
  const selected = new Set<string>();
  for (const target of targets) {
    if (target.platform === "substack" && "handle" in target && typeof target.handle === "string") {
      const publication = normalizeSubstackSubdomain(target.handle);
      const local = connected.filter((item) => (!item.entityId || item.entityId === entityId) &&
        item.familyId === "substack" && normalizeSubstackSubdomain(item.subtarget || item.handle) === publication);
      if (publication && local.length === 1 && local[0]) selected.add(local[0].id);
      continue;
    }
    if (draft.owner && draft.owner !== target.owner) return [];
    const matches = accounts.filter((a) => a.platform === target.platform && a.id === target.account &&
      a.owner === target.owner && a.holder === target.holder && a.entityIds.includes(entityId));
    const account = matches[0];
    if (!account?.handle || matches.length !== 1 || (account.platform === "x" && !X_HANDLE.test(account.handle))) return [];
    if ("handle" in target && typeof target.handle === "string" &&
      normalizeHandle(account.handle).toLowerCase() !== normalizeHandle(target.handle).toLowerCase()) return [];
    const family = account.platform === "ins" ? "instagram" : account.platform;
    const candidates = connected.filter((item) => (!item.entityId || item.entityId === entityId) &&
      item.familyId === family && normalizeHandle(item.handle).toLowerCase() === normalizeHandle(account.handle).toLowerCase());
    const local = candidates.length > 1 && account.platform === "x"
      ? candidates.filter((item) => item.defaultChannel === "x-article")
      : candidates;
    if (local.length !== 1 || !local[0] || selected.has(local[0].id)) return [];
    selected.add(local[0].id);
  }
  return [...selected];
}

export function cityDraftAttachments(draft: CityDraftSummary, materials: readonly CityMaterialItem[]) {
  const segments = draft.format === "short" && draft.segments?.length ? draft.segments : undefined;
  const segmentCids = segments?.map((segment) => segment.assetCids);
  const cids = segmentCids?.flat() ?? draft.assetCids ?? draft.assets?.map((asset) => asset.cid);
  const available = new Map((draft.assets ?? []).map((asset) => [asset.cid, asset]));
  if (cids?.some((cid) => !available.has(cid))) {
    for (const item of materials) {
      if (item.asset && !available.has(item.asset.cid)) available.set(item.asset.cid, { ...item.asset, fromRef: item.ref });
    }
  }
  const media: AssetRef[] = [];
  for (const cid of new Set(cids)) {
    const asset = available.get(cid);
    if (!asset) return null;
    media.push(asset);
  }
  const refs = new Set(draft.fromRefs);
  for (const asset of media) if (asset.fromRef) refs.add(asset.fromRef);
  return {
    shortSegments: segments?.map((segment) => segment.text) ?? [draft.plainText],
    sourceRefs: [...refs],
    ...(segmentCids ? { segmentCids } : {}),
    ...(cids ? { media } : {}),
  };
}

export function photosBySegment<T extends { readonly asset: AssetRef }>(
  segments: readonly string[],
  segmentCids: readonly (readonly string[])[],
  media: readonly T[],
): T[][] {
  const byCid = new Map(media.map((item) => [item.asset.cid, item]));
  const assigned = new Set(segmentCids.flat());
  return segments.map((_, index) => {
    const photos: T[] = [];
    for (const cid of segmentCids[index] ?? []) {
      const item = byCid.get(cid);
      if (item) photos.push(item);
    }
    if (index === 0) photos.push(...media.filter(({ asset }) => !assigned.has(asset.cid)));
    return photos;
  });
}
