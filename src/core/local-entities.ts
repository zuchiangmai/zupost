import type { CityEntityOption } from "../contracts/composer.ts";

const STORAGE_LOCAL_ENTITIES_KEY = "zupost_local_entities_v1";

export interface LocalWorkspaceEntity {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
}

function isRecord(val: unknown): val is Readonly<Record<string, unknown>> {
  return typeof val === "object" && val !== null;
}

function slugifyEntityName(raw: string): string {
  const ascii = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return ascii || `space-${Date.now().toString(36)}`;
}

export function isLocalEntityId(entityId: string): boolean {
  return entityId.startsWith("local-entity:");
}

export function loadLocalEntities(): readonly LocalWorkspaceEntity[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_LOCAL_ENTITIES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is LocalWorkspaceEntity =>
          isRecord(item) &&
          typeof item.id === "string" &&
          item.id.startsWith("local-entity:") &&
          typeof item.name === "string" &&
          item.name.trim().length > 0,
      )
      .map((item) => ({
        id: item.id,
        name: item.name.trim(),
        createdAt: typeof item.createdAt === "number" ? item.createdAt : Date.now(),
      }));
  } catch {
    return [];
  }
}

export function saveLocalEntities(list: readonly LocalWorkspaceEntity[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_LOCAL_ENTITIES_KEY, JSON.stringify(list));
  } catch {
    return;
  }
}

export function createLocalEntity(
  existing: readonly LocalWorkspaceEntity[],
  rawName: string,
): LocalWorkspaceEntity {
  const name = rawName.trim();
  const baseSlug = slugifyEntityName(name);
  let candidateId = `local-entity:${baseSlug}`;
  let suffix = 2;
  while (existing.some((e) => e.id === candidateId)) {
    candidateId = `local-entity:${baseSlug}-${suffix}`;
    suffix += 1;
  }
  return {
    id: candidateId,
    name,
    createdAt: Date.now(),
  };
}

export function mergeCityAndLocalEntities(
  cityEntities: readonly CityEntityOption[],
  localEntities: readonly LocalWorkspaceEntity[],
): readonly CityEntityOption[] {
  const localAsOptions: CityEntityOption[] = localEntities.map((item) => ({
    id: item.id,
    kind: "delegated",
    name: item.name,
    expectedHandles: {},
  }));
  return [...cityEntities, ...localAsOptions];
}
