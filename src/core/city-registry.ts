import type { CityIdentitySession } from "../contracts/composer.ts";

export const STORAGE_CITIES_KEY = "zupost_cities_v1";
export const STORAGE_ACTIVE_CITY_KEY = "zupost_active_city_v1";
export const DEFAULT_CITY_HOST = "zuchiangmai.com";

export interface CityRegistryEntry {
  readonly host: string;
  readonly label: string;
  readonly protocol: "https" | "http";
  readonly cityDid?: string;
  readonly lastSyncedAt?: number;
}

export const DEFAULT_CITY_ENTRY: CityRegistryEntry = {
  host: DEFAULT_CITY_HOST,
  label: "ZuChiangMai",
  protocol: "https",
};

function isRecord(val: unknown): val is Readonly<Record<string, unknown>> {
  return typeof val === "object" && val !== null;
}

function isLocalDevHost(host: string): boolean {
  const lower = host.toLowerCase();
  return (
    lower === "127.0.0.1" ||
    lower.startsWith("127.0.0.1:") ||
    lower === "localhost" ||
    lower.startsWith("localhost:")
  );
}

export function normalizeCityHost(
  raw: string,
  preferredProtocol?: "https" | "http",
): { readonly host: string; readonly protocol: "https" | "http" } | null {
  const trimmed = raw.trim();
  if (!trimmed || /[\s\\*]/.test(trimmed)) return null;
  const hasProto = /^https?:\/\//i.test(trimmed);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) && !hasProto) return null;
  const candidate = hasProto
    ? trimmed
    : `${preferredProtocol ?? (isLocalDevHost(trimmed.split("/")[0] ?? "") ? "http" : "https")}://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const host = parsed.host.toLowerCase();
  if (!host || (!isLocalDevHost(host) && !host.includes("."))) return null;
  if (!/^[a-z0-9.-]+(?::\d{1,5})?$/.test(host)) return null;
  const protocol: "https" | "http" =
    parsed.protocol === "http:" ? "http" : "https";
  if (protocol === "http" && !isLocalDevHost(host)) return null;
  return { host, protocol };
}

export function isBuiltInCityHost(host: string): boolean {
  const hostname = host.toLowerCase().split(":")[0] ?? "";
  return (
    hostname === "zuchiangmai.com" ||
    hostname === "polis.exe.xyz" ||
    hostname.endsWith(".zuzalu.ink") ||
    hostname === "127.0.0.1" ||
    hostname === "localhost"
  );
}

export function cityOriginFromEntry(entry: {
  readonly host: string;
  readonly protocol?: "https" | "http";
}): string {
  const normalized = normalizeCityHost(entry.host, entry.protocol);
  if (!normalized) return `https://${DEFAULT_CITY_HOST}`;
  return `${normalized.protocol}://${normalized.host}`;
}

export function cityOriginPattern(entry: {
  readonly host: string;
  readonly protocol?: "https" | "http";
}): string {
  const normalized = normalizeCityHost(entry.host, entry.protocol);
  if (!normalized) return `https://${DEFAULT_CITY_HOST}/*`;
  const hostname = normalized.host.split(":")[0] ?? normalized.host;
  return `${normalized.protocol}://${hostname}/*`;
}

export function cityWorkspaceUrl(
  host: string,
  opts?: {
    readonly protocol?: "https" | "http";
    readonly fromPath?: string;
  },
): string {
  const origin = cityOriginFromEntry({
    host,
    ...(opts?.protocol ? { protocol: opts.protocol } : {}),
  });
  const rawFrom = opts?.fromPath?.trim() ?? "";
  if (rawFrom && rawFrom.startsWith("/") && !rawFrom.startsWith("//") && !/^\/post(?:\/|\?|$)/.test(rawFrom)) {
    return `${origin}/post?from=${encodeURIComponent(rawFrom)}`;
  }
  return `${origin}/post`;
}

export function labelForCityHost(host: string): string {
  const lower = host.toLowerCase();
  if (lower === DEFAULT_CITY_HOST) return "ZuChiangMai";
  if (isLocalDevHost(lower)) return `Local (${lower})`;
  const first = lower.split(".")[0] ?? lower;
  return first.length > 0 ? first : lower;
}

function parseEntry(raw: unknown): CityRegistryEntry | null {
  if (!isRecord(raw) || typeof raw.host !== "string") return null;
  const preferred = raw.protocol === "http" ? "http" : raw.protocol === "https" ? "https" : undefined;
  const normalized = normalizeCityHost(raw.host, preferred);
  if (!normalized) return null;
  const label =
    typeof raw.label === "string" && raw.label.trim()
      ? raw.label.trim()
      : labelForCityHost(normalized.host);
  const cityDid = typeof raw.cityDid === "string" && raw.cityDid.trim() ? raw.cityDid.trim() : undefined;
  const lastSyncedAt =
    typeof raw.lastSyncedAt === "number" && Number.isFinite(raw.lastSyncedAt)
      ? raw.lastSyncedAt
      : undefined;
  return {
    host: normalized.host,
    label,
    protocol: normalized.protocol,
    ...(cityDid ? { cityDid } : {}),
    ...(lastSyncedAt !== undefined ? { lastSyncedAt } : {}),
  };
}

export function mergeDefaultCity(entries: readonly CityRegistryEntry[]): readonly CityRegistryEntry[] {
  const byHost = new Map<string, CityRegistryEntry>();
  byHost.set(DEFAULT_CITY_HOST, DEFAULT_CITY_ENTRY);
  for (const item of entries) {
    const prev = byHost.get(item.host);
    byHost.set(item.host, prev ? { ...prev, ...item } : item);
  }
  return [...byHost.values()];
}

export function upsertCityEntry(
  entries: readonly CityRegistryEntry[],
  incoming: CityRegistryEntry,
): readonly CityRegistryEntry[] {
  const base = mergeDefaultCity(entries);
  const existing = base.find((item) => item.host === incoming.host);
  if (!existing) return [...base, incoming];
  return base.map((item) =>
    item.host === incoming.host
      ? {
          ...item,
          label: incoming.label || item.label,
          protocol: incoming.protocol,
          ...(incoming.cityDid ? { cityDid: incoming.cityDid } : item.cityDid ? { cityDid: item.cityDid } : {}),
          ...(incoming.lastSyncedAt !== undefined
            ? { lastSyncedAt: incoming.lastSyncedAt }
            : item.lastSyncedAt !== undefined
              ? { lastSyncedAt: item.lastSyncedAt }
              : {}),
        }
      : item,
  );
}

export function removeCityEntry(
  entries: readonly CityRegistryEntry[],
  host: string,
): readonly CityRegistryEntry[] {
  const lower = host.trim().toLowerCase();
  if (lower === DEFAULT_CITY_HOST) return mergeDefaultCity(entries);
  return mergeDefaultCity(entries.filter((item) => item.host !== lower));
}

export function loadCityRegistrySync(): readonly CityRegistryEntry[] {
  if (typeof window === "undefined") return [DEFAULT_CITY_ENTRY];
  try {
    const raw = window.localStorage.getItem(STORAGE_CITIES_KEY);
    if (!raw) return [DEFAULT_CITY_ENTRY];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [DEFAULT_CITY_ENTRY];
    return mergeDefaultCity(
      parsed.map(parseEntry).filter((item): item is CityRegistryEntry => Boolean(item)),
    );
  } catch {
    return [DEFAULT_CITY_ENTRY];
  }
}

export function loadActiveCityHostSync(): string {
  if (typeof window === "undefined") return DEFAULT_CITY_HOST;
  try {
    const raw = window.localStorage.getItem(STORAGE_ACTIVE_CITY_KEY);
    if (!raw) return DEFAULT_CITY_HOST;
    return normalizeCityHost(raw)?.host ?? DEFAULT_CITY_HOST;
  } catch {
    return DEFAULT_CITY_HOST;
  }
}

export async function loadCityRegistry(): Promise<readonly CityRegistryEntry[]> {
  if (typeof chrome !== "undefined" && chrome.storage?.local?.get) {
    try {
      const stored = await chrome.storage.local.get(STORAGE_CITIES_KEY);
      const raw = stored[STORAGE_CITIES_KEY];
      if (Array.isArray(raw)) {
        return mergeDefaultCity(
          raw.map(parseEntry).filter((item): item is CityRegistryEntry => Boolean(item)),
        );
      }
    } catch {}
  }
  return loadCityRegistrySync();
}

export async function saveCityRegistry(entries: readonly CityRegistryEntry[]): Promise<readonly CityRegistryEntry[]> {
  const merged = mergeDefaultCity(entries);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_CITIES_KEY, JSON.stringify(merged));
    } catch {}
  }
  if (typeof chrome !== "undefined" && chrome.storage?.local?.set) {
    try {
      await chrome.storage.local.set({ [STORAGE_CITIES_KEY]: merged });
    } catch {}
  }
  return merged;
}

export async function loadActiveCityHost(): Promise<string> {
  if (typeof chrome !== "undefined" && chrome.storage?.local?.get) {
    try {
      const stored = await chrome.storage.local.get(STORAGE_ACTIVE_CITY_KEY);
      const raw = stored[STORAGE_ACTIVE_CITY_KEY];
      if (typeof raw === "string") {
        const normalized = normalizeCityHost(raw);
        if (normalized) return normalized.host;
      }
    } catch {}
  }
  return loadActiveCityHostSync();
}

export async function saveActiveCityHost(host: string): Promise<string> {
  const normalized = normalizeCityHost(host)?.host ?? DEFAULT_CITY_HOST;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_ACTIVE_CITY_KEY, normalized);
    } catch {}
  }
  if (typeof chrome !== "undefined" && chrome.storage?.local?.set) {
    try {
      await chrome.storage.local.set({ [STORAGE_ACTIVE_CITY_KEY]: normalized });
    } catch {}
  }
  return normalized;
}

export function cityEntryFromSession(session: CityIdentitySession, syncedAt: number): CityRegistryEntry | null {
  const normalized = normalizeCityHost(session.cityHost);
  if (!normalized) return null;
  const cityLabel =
    session.activeEntityKind === "city" && session.activeEntityName.trim()
      ? session.activeEntityName.trim()
      : labelForCityHost(normalized.host);
  return {
    host: normalized.host,
    label: cityLabel,
    protocol: normalized.protocol,
    ...(session.cityDid ? { cityDid: session.cityDid } : {}),
    lastSyncedAt: syncedAt,
  };
}
