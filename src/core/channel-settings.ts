import type { ChannelId, ChannelOverride } from "../contracts/composer.ts";
import type { ChannelSessionInfo } from "../contracts/messages.ts";
import { PLATFORM_FAMILIES, type PlatformFamily } from "./material-usage.ts";

const STORAGE_CHANNEL_PRESETS_KEY = "zupost_channel_presets_v2";

export const X_HANDLE = /^@?[A-Za-z0-9_]{1,15}$/;

export const DEFAULT_ENABLED_FAMILIES: readonly string[] = [];

export const DEMO_ENABLED_FAMILIES: readonly string[] = [
  "substack",
  "x",
  "linkedin",
  "bsky",
];

export const DEFAULT_FAMILY_FORMATS: Readonly<Record<string, ChannelId>> = {
  substack: "substack",
  x: "x-article",
  linkedin: "linkedin",
  bsky: "bsky",
  threads: "threads",
  instagram: "instagram",
  reddit: "reddit",
  medium: "medium",
  farcaster: "farcaster",
};

export const FAMILY_LOGIN_URLS: Readonly<Record<string, string>> = {
  substack: "https://substack.com/sign-in",
  x: "https://x.com/i/flow/login",
  linkedin: "https://www.linkedin.com/login",
  bsky: "https://bsky.app",
  threads: "https://www.threads.net/login",
  instagram: "https://www.instagram.com/accounts/login/",
  reddit: "https://www.reddit.com/login/",
  medium: "https://medium.com/m/signin",
  farcaster: "https://farcaster.xyz",
};

export const FAMILY_SWITCH_URLS: Readonly<Record<string, string>> = {
  substack: "https://substack.com/settings",
  x: "https://x.com/home",
  linkedin: "https://www.linkedin.com/feed/",
  bsky: "https://bsky.app/settings",
  threads: "https://www.threads.net/",
  instagram: "https://www.instagram.com/",
  reddit: "https://www.reddit.com/",
  medium: "https://medium.com/",
  farcaster: "https://farcaster.xyz/~/settings",
};

export interface EntityChannelPreset {
  readonly enabledFamilies: readonly string[];
  readonly defaultFormats: Readonly<Record<string, ChannelId>>;
  readonly subtargets: Readonly<Partial<Record<ChannelId, string>>>;
  readonly customExpectedHandles: Readonly<Partial<Record<ChannelId, string>>>;
}

export type AllEntityChannelPresets = Readonly<Record<string, EntityChannelPreset>>;

function isRecord(val: unknown): val is Readonly<Record<string, unknown>> {
  return typeof val === "object" && val !== null;
}

export function normalizeHandle(raw: string | undefined): string {
  return (raw ?? "").trim().replace(/^@+/, "");
}

export function normalizeChannelHandle(channel: ChannelId, raw: string | undefined): string {
  const clean = normalizeHandle(raw);
  if (!clean) return "";
  if (channel === "substack" || channel === "substack-note") {
    return normalizeSubstackSubdomain(clean) || clean;
  }
  return clean;
}

export function normalizeSubstackSubdomain(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim().toLowerCase();
  if (!trimmed) return "";
  const withoutProto = trimmed.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const withoutDomain = withoutProto.replace(/\.substack\.com$/, "");
  return /^[a-z0-9-]+$/.test(withoutDomain) ? withoutDomain : "";
}

export function formatSubstackDomainDisplay(raw: string | undefined): string {
  const sub = normalizeSubstackSubdomain(raw);
  if (!sub) return "";
  return `${sub}.substack.com`;
}

export function buildDefaultEntityChannelPreset(
  entityId: string,
  cityExpected?: Readonly<Partial<Record<ChannelId, string>>>,
  options?: { readonly demoMode?: boolean },
): EntityChannelPreset {
  const substackHint = normalizeSubstackSubdomain(cityExpected?.substack);
  const inferredSubstack =
    substackHint ||
    (entityId.toLowerCase().includes("zuchiangmai") || entityId === "city:main"
      ? normalizeSubstackSubdomain(cityExpected?.x)
      : "");

  const subtargets: Partial<Record<ChannelId, string>> = {};
  if (inferredSubstack) {
    subtargets.substack = inferredSubstack;
  }
  if (entityId.startsWith("entity:") || entityId.startsWith("city:")) {
    subtargets.linkedin = "organization";
    subtargets["linkedin-article"] = "organization";
  } else {
    subtargets.linkedin = "personal";
    subtargets["linkedin-article"] = "personal";
  }

  return {
    enabledFamilies: options?.demoMode ? [...DEMO_ENABLED_FAMILIES] : [...DEFAULT_ENABLED_FAMILIES],
    defaultFormats: { ...DEFAULT_FAMILY_FORMATS },
    subtargets,
    customExpectedHandles: {},
  };
}

function parsePreset(raw: unknown): EntityChannelPreset | null {
  if (!isRecord(raw)) return null;
  const enabledFamilies = Array.isArray(raw.enabledFamilies)
    ? raw.enabledFamilies.filter((x): x is string => typeof x === "string" && x.length > 0)
    : [...DEFAULT_ENABLED_FAMILIES];
  const defaultFormats: Record<string, ChannelId> = { ...DEFAULT_FAMILY_FORMATS };
  if (isRecord(raw.defaultFormats)) {
    for (const [k, v] of Object.entries(raw.defaultFormats)) {
      if (typeof v === "string" && v.length > 0) defaultFormats[k] = v;
    }
  }
  const subtargets: Record<ChannelId, string> = {};
  if (isRecord(raw.subtargets)) {
    for (const [k, v] of Object.entries(raw.subtargets)) {
      if (typeof v === "string") subtargets[k] = v.trim();
    }
  }
  const customExpectedHandles: Record<ChannelId, string> = {};
  if (isRecord(raw.customExpectedHandles)) {
    for (const [k, v] of Object.entries(raw.customExpectedHandles)) {
      if (typeof v === "string") {
        const clean = normalizeHandle(v);
        if (clean) customExpectedHandles[k] = clean;
      }
    }
  }
  return {
    enabledFamilies,
    defaultFormats,
    subtargets,
    customExpectedHandles,
  };
}

export function loadAllEntityChannelPresets(): AllEntityChannelPresets {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_CHANNEL_PRESETS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const out: Record<string, EntityChannelPreset> = {};
    for (const [entityId, val] of Object.entries(parsed)) {
      const item = parsePreset(val);
      if (item) out[entityId] = item;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveAllEntityChannelPresets(presets: AllEntityChannelPresets): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_CHANNEL_PRESETS_KEY, JSON.stringify(presets));
  } catch {
    return;
  }
}

export function resolveEntityChannelPreset(
  presets: AllEntityChannelPresets,
  entityId: string,
  cityExpected?: Readonly<Partial<Record<ChannelId, string>>>,
  options?: { readonly demoMode?: boolean },
): EntityChannelPreset {
  const saved = presets[entityId];
  const base = buildDefaultEntityChannelPreset(entityId, cityExpected, options);
  if (!saved) {
    return base;
  }
  return {
    enabledFamilies: saved.enabledFamilies,
    defaultFormats: { ...base.defaultFormats, ...saved.defaultFormats },
    subtargets: { ...base.subtargets, ...saved.subtargets },
    customExpectedHandles: saved.customExpectedHandles,
  };
}

export function mergeEntityExpectedHandles(
  cityExpected: Readonly<Partial<Record<ChannelId, string>>>,
  preset: EntityChannelPreset,
): Readonly<Partial<Record<ChannelId, string>>> {
  const merged: Record<ChannelId, string> = {};
  for (const [ch, handle] of Object.entries(cityExpected)) {
    const clean = normalizeChannelHandle(ch, handle);
    if (clean) merged[ch] = clean;
  }
  for (const [ch, handle] of Object.entries(preset.customExpectedHandles)) {
    const clean = normalizeChannelHandle(ch, handle);
    if (clean) merged[ch] = clean;
  }
  const xHandle = merged.x ?? merged["x-article"] ?? merged["x-long"];
  if (xHandle) {
    merged.x = xHandle;
    merged["x-article"] = xHandle;
    merged["x-long"] = xHandle;
  }
  const subHandle = merged.substack ?? merged["substack-note"];
  if (subHandle) {
    merged.substack = subHandle;
    merged["substack-note"] = subHandle;
  }
  const liHandle = merged.linkedin ?? merged["linkedin-article"];
  if (liHandle) {
    merged.linkedin = liHandle;
    merged["linkedin-article"] = liHandle;
  }
  return merged;
}

export function applyPresetToChannelOverrides(
  channels: readonly ChannelId[],
  preset: EntityChannelPreset,
  overrides: Readonly<Record<ChannelId, ChannelOverride>>,
): Readonly<Record<ChannelId, ChannelOverride>> {
  const out: Record<ChannelId, ChannelOverride> = { ...overrides };
  for (const ch of channels) {
    const existing = out[ch];
    const presetSubtarget =
      ch === "substack"
        ? normalizeSubstackSubdomain(preset.subtargets.substack)
        : preset.subtargets[ch]?.trim();
    if (presetSubtarget && !existing?.destinationSubtarget) {
      out[ch] = {
        mode: existing?.mode ?? "synced",
        ...existing,
        destinationSubtarget: presetSubtarget,
      };
    }
  }
  return out;
}

export interface FamilySessionSummary {
  readonly family: PlatformFamily;
  readonly channel: ChannelId;
  readonly enabled: boolean;
  readonly status: "ready" | "mismatch" | "offline";
  readonly activeHandle?: string;
  readonly expectedHandle?: string;
  readonly subtarget?: string;
}

export function summarizeEntityChannels(
  preset: EntityChannelPreset,
  expectedHandles: Readonly<Partial<Record<ChannelId, string>>>,
  sessions: Readonly<Record<ChannelId, ChannelSessionInfo>>,
): readonly FamilySessionSummary[] {
  return PLATFORM_FAMILIES.map((family) => {
    const channel = preset.defaultFormats[family.id] ?? family.defaultChannel;
    const enabled = preset.enabledFamilies.includes(family.id);
    const sess = sessions[channel] ?? sessions[family.defaultChannel];
    const signedIn = Boolean(sess?.signedIn);
    const activeHandle = normalizeChannelHandle(channel, sess?.activeHandle);
    const expectedHandle = normalizeChannelHandle(
      channel,
      expectedHandles[channel] ?? expectedHandles[family.defaultChannel],
    );
    const mismatch = Boolean(
      signedIn &&
        activeHandle &&
        expectedHandle &&
        activeHandle.toLowerCase() !== expectedHandle.toLowerCase(),
    );
    const status: "ready" | "mismatch" | "offline" = !signedIn
      ? "offline"
      : mismatch
        ? "mismatch"
        : "ready";
    const subtarget = preset.subtargets[channel] ?? preset.subtargets[family.defaultChannel];

    return {
      family,
      channel,
      enabled,
      status,
      ...(activeHandle ? { activeHandle } : {}),
      ...(expectedHandle ? { expectedHandle } : {}),
      ...(subtarget ? { subtarget } : {}),
    };
  });
}
