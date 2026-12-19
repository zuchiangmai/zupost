import type {
  ChannelId,
  CityDraftSummary,
  CityEntityOption,
  CityMaterialItem,
  CityPostedNote,
  CityPostedReceipt,
} from "../contracts/composer.ts";
import { normalizeChannelHandle } from "./channel-settings.ts";

export function platformToFamilyId(platform: string): string {
  const low = platform.trim().toLowerCase();
  if (low === "x" || low === "x-article" || low === "x-long" || low === "twitter") return "x";
  if (low === "substack" || low === "substack-note") return "substack";
  if (low === "linkedin" || low === "linkedin-article") return "linkedin";
  if (low === "ins" || low === "instagram") return "instagram";
  if (low === "bsky" || low === "bluesky") return "bsky";
  if (low === "threads") return "threads";
  if (low === "reddit") return "reddit";
  if (low === "medium") return "medium";
  if (low === "farcaster" || low === "warpcast") return "farcaster";
  if (low === "fb" || low === "facebook") return "fb";
  return low;
}

function buildFamilyHandleMap(
  expectedHandles: Readonly<Partial<Record<ChannelId, string>>> | undefined,
): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  if (!expectedHandles) return map;
  for (const [ch, raw] of Object.entries(expectedHandles)) {
    const norm = normalizeChannelHandle(ch, raw).toLowerCase();
    if (!norm) continue;
    const family = platformToFamilyId(ch);
    if (!map.has(family)) {
      map.set(family, norm);
    }
  }
  return map;
}

export function isArchiveSynthesizedDraft(
  draft: CityDraftSummary,
  materials: readonly CityMaterialItem[],
): boolean {
  if (draft.workKind === "replay") return true;
  if (draft.origin === "archive-deck") return true;
  if (draft.origin === "draft") return false;
  if (draft.deckSections && draft.deckSections.length > 0) return true;
  if (draft.deckManuscripts && Object.keys(draft.deckManuscripts).length > 0) return true;
  return materials.some((m) => m.ref === draft.id || m.id === draft.id);
}

export function filterRealCityDraftsForEntity(input: {
  readonly drafts: readonly CityDraftSummary[];
  readonly materials: readonly CityMaterialItem[];
  readonly activeEntity: CityEntityOption | undefined;
  readonly allEntities: readonly CityEntityOption[];
}): readonly CityDraftSummary[] {
  const { drafts, materials, activeEntity, allEntities } = input;
  const realDrafts = drafts.filter((d) => d.workKind !== "replay" && !isArchiveSynthesizedDraft(d, materials));
  if (!activeEntity) return realDrafts;

  return realDrafts.filter((draft) => {
    if (draft.entityId) {
      return draft.entityId === activeEntity.id;
    }
    if (draft.owner) {
      if (activeEntity.kind === "me") return draft.owner === "me";
      if (activeEntity.kind === "delegated") return draft.owner === "delegated";
      return draft.owner === "city";
    }
    return allEntities.length <= 1 || activeEntity.kind === "me";
  });
}

export function filterLocalDraftsForEntity<
  T extends { readonly id: string; readonly entityId?: string },
>(input: {
  readonly drafts: readonly T[];
  readonly activeEntity: CityEntityOption | undefined;
  readonly allEntities: readonly CityEntityOption[];
}): readonly T[] {
  const { drafts, activeEntity, allEntities } = input;
  if (!activeEntity) return drafts;
  return drafts.filter((d) => {
    if (d.entityId) return d.entityId === activeEntity.id;
    return allEntities.length <= 1 || activeEntity.kind === "me";
  });
}

function receiptMatchesCityEntity(
  receipt: CityPostedReceipt,
  myHandles: ReadonlyMap<string, string>,
  otherCityHandles: ReadonlyMap<string, ReadonlySet<string>>,
  isPrimaryCityEntity: boolean,
): boolean {
  if (receipt.owner !== "city" && receipt.owner !== "delegated") {
    return false;
  }
  const family = platformToFamilyId(receipt.platform);
  const normHandle = normalizeChannelHandle(receipt.platform, receipt.handle).toLowerCase();
  if (!normHandle) {
    return isPrimaryCityEntity;
  }
  const expected = myHandles.get(family);
  if (expected) {
    return normHandle === expected;
  }
  const claimedByOther = otherCityHandles.get(family)?.has(normHandle) ?? false;
  if (claimedByOther) {
    return false;
  }
  return isPrimaryCityEntity;
}

export function filterPostedForEntity(input: {
  readonly posted: readonly CityPostedNote[];
  readonly activeEntity: CityEntityOption | undefined;
  readonly allEntities: readonly CityEntityOption[];
  readonly activeExpectedHandles?: Readonly<Partial<Record<ChannelId, string>>>;
}): readonly CityPostedNote[] {
  const { posted, activeEntity, allEntities, activeExpectedHandles } = input;
  if (!activeEntity) return posted;

  const myHandles = buildFamilyHandleMap(activeExpectedHandles ?? activeEntity.expectedHandles);
  const otherCityHandles = new Map<string, Set<string>>();

  for (const ent of allEntities) {
    if (ent.id === activeEntity.id || ent.kind === "me") continue;
    const entMap = buildFamilyHandleMap(ent.expectedHandles);
    for (const [fam, handle] of entMap.entries()) {
      if (myHandles.get(fam) === handle) continue;
      const set = otherCityHandles.get(fam) ?? new Set<string>();
      set.add(handle);
      otherCityHandles.set(fam, set);
    }
  }

  if (activeEntity.kind === "me") {
    const allCityHandles = new Map<string, Set<string>>();
    for (const ent of allEntities) {
      if (ent.kind === "me") continue;
      const entMap = buildFamilyHandleMap(ent.expectedHandles);
      for (const [fam, handle] of entMap.entries()) {
        if (myHandles.get(fam) === handle) continue;
        const set = allCityHandles.get(fam) ?? new Set<string>();
        set.add(handle);
        allCityHandles.set(fam, set);
      }
    }
    return posted.filter((note) => {
      if (note.entityId) return note.entityId === activeEntity.id;
      if (note.receipts.length === 0) return true;
      return note.receipts.some((r) => {
        if (r.owner === "city" || r.owner === "delegated") return false;
        const fam = platformToFamilyId(r.platform);
        const norm = normalizeChannelHandle(r.platform, r.handle).toLowerCase();
        if (norm && (allCityHandles.get(fam)?.has(norm) ?? false)) return false;
        return true;
      });
    });
  }

  const cityEntities = allEntities.filter((e) => e.kind === "city" || e.kind === "delegated");
  const primaryCityEntity =
    cityEntities.find((e) => e.name.toLowerCase() === "zuchiangmai") ?? cityEntities[0];
  const isPrimaryCityEntity = primaryCityEntity ? primaryCityEntity.id === activeEntity.id : true;

  return posted.filter((note) => {
    if (note.entityId) return note.entityId === activeEntity.id;
    if (note.receipts.length === 0) return false;
    return note.receipts.some((r) =>
      receiptMatchesCityEntity(r, myHandles, otherCityHandles, isPrimaryCityEntity),
    );
  });
}
