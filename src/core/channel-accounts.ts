import type { ChannelId, CityWorkKind } from "../contracts/composer.ts";
import type { ChannelSessionInfo } from "../contracts/messages.ts";
import {
  DEFAULT_FAMILY_FORMATS,
  normalizeChannelHandle,
  normalizeSubstackSubdomain,
} from "./channel-settings.ts";
import { PLATFORM_FAMILIES } from "./material-usage.ts";

const STORAGE_CONNECTED_ACCOUNTS_KEY = "zupost_connected_accounts_v1";

export type ConnectedAccountKind =
  | "primary"
  | "delegated"
  | "multi"
  | "publication"
  | "org"
  | "manual";

export interface DiscoveredBrowserAccount {
  readonly familyId: string;
  readonly handle: string;
  readonly displayName: string;
  readonly kind: ConnectedAccountKind;
  readonly isActive: boolean;
  readonly subtarget?: string;
}

export type XDraftVia = "browser" | "post";

export interface ConnectedChannelAccount {
  readonly id: string;
  readonly entityId?: string;
  readonly familyId: string;
  readonly defaultChannel: ChannelId;
  readonly handle: string;
  readonly displayName: string;
  readonly kind: ConnectedAccountKind;
  readonly subtarget?: string;
  readonly xDraftVia?: XDraftVia;
  readonly addedAt: number;
}

export function accountOverrideKey(account: ConnectedChannelAccount): string {
  return JSON.stringify([account.id, account.defaultChannel, account.handle.toLowerCase(), account.subtarget]);
}

export function isXFamilyChannel(channel: ChannelId): boolean {
  return channel === "x" || channel === "x-long" || channel === "x-article";
}

export function resolveEffectiveAccountChannel(
  account: Pick<ConnectedChannelAccount, "familyId" | "defaultChannel">,
  workKind?: CityWorkKind,
): ChannelId {
  if (
    workKind === "recap" &&
    (account.familyId === "x" || isXFamilyChannel(account.defaultChannel))
  ) {
    return "x-article";
  }
  return account.defaultChannel;
}

export function coerceAccountForWorkKind(
  account: ConnectedChannelAccount,
  workKind?: CityWorkKind,
): ConnectedChannelAccount {
  const nextChannel = resolveEffectiveAccountChannel(account, workKind);
  return nextChannel === account.defaultChannel ? account : { ...account, defaultChannel: nextChannel };
}

export interface ConnectedAccountSummary {
  readonly account: ConnectedChannelAccount;
  readonly status: "ready" | "auto-switch" | "mismatch" | "offline";
  readonly activeHandle?: string;
}

export const DEMO_CONNECTED_ACCOUNTS: readonly ConnectedChannelAccount[] = [
  {
    id: "substack::zuchiangmai",
    familyId: "substack",
    defaultChannel: "substack",
    handle: "zuchiangmai",
    displayName: "ZuChiangMai",
    kind: "publication",
    subtarget: "zuchiangmai",
    addedAt: 1733500000000,
  },
  {
    id: "x::zuchiangmai",
    familyId: "x",
    defaultChannel: "x-article",
    handle: "ZuChiangMai",
    displayName: "ZuChiangMai",
    kind: "multi",
    addedAt: 1733500001000,
  },
  {
    id: "x::4seasdesoc",
    familyId: "x",
    defaultChannel: "x-article",
    handle: "4seasDeSoc",
    displayName: "4Seas",
    kind: "delegated",
    addedAt: 1733500002000,
  },
  {
    id: "linkedin::zuchiangmai",
    familyId: "linkedin",
    defaultChannel: "linkedin",
    handle: "",
    displayName: "ZuChiangMai",
    kind: "org",
    subtarget: "organization",
    addedAt: 1733500003000,
  },
  {
    id: "bsky::zuchiangmai",
    familyId: "bsky",
    defaultChannel: "bsky",
    handle: "zuchiangmai.bsky.social",
    displayName: "ZuChiangMai",
    kind: "primary",
    addedAt: 1733500004000,
  },
  {
    id: "farcaster::zuchiangmai",
    familyId: "farcaster",
    defaultChannel: "farcaster",
    handle: "zuchiangmai",
    displayName: "ZuChiangMai",
    kind: "primary",
    subtarget: "/zuzalu",
    addedAt: 1733500005000,
  },
];

function isRecord(val: unknown): val is Readonly<Record<string, unknown>> {
  return typeof val === "object" && val !== null;
}

export function defaultChannelForFamily(familyId: string): ChannelId {
  const fromMap = DEFAULT_FAMILY_FORMATS[familyId];
  if (fromMap) return fromMap;
  const fam = PLATFORM_FAMILIES.find((f) => f.id === familyId);
  return fam?.defaultChannel ?? familyId;
}

export function makeConnectedAccountId(
  familyId: string,
  handle?: string,
  subtarget?: string,
  entityId?: string,
): string {
  const fam = familyId.trim().toLowerCase();
  const cleanHandle = normalizeChannelHandle(defaultChannelForFamily(fam), handle).toLowerCase();
  const cleanSub = (subtarget ?? "").trim().toLowerCase();
  const key = cleanHandle || cleanSub || "default";
  const scope = (entityId ?? "").trim();
  return scope ? `${scope}::${fam}::${key}` : `${fam}::${key}`;
}

function parseAccountKind(raw: unknown): ConnectedAccountKind {
  if (
    raw === "primary" ||
    raw === "delegated" ||
    raw === "multi" ||
    raw === "publication" ||
    raw === "org" ||
    raw === "manual"
  ) {
    return raw;
  }
  return "manual";
}

function parseAccount(raw: unknown): ConnectedChannelAccount | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.familyId !== "string" || !raw.familyId.trim()) return null;
  const familyId = raw.familyId.trim().toLowerCase();
  const defaultChannel =
    typeof raw.defaultChannel === "string" && raw.defaultChannel.trim()
      ? raw.defaultChannel.trim()
      : defaultChannelForFamily(familyId);
  const rawHandle = typeof raw.handle === "string" ? raw.handle : "";
  const handle = normalizeChannelHandle(defaultChannel, rawHandle);
  const rawSub = typeof raw.subtarget === "string" ? raw.subtarget.trim() : "";
  const subtarget =
    familyId === "substack" ? normalizeSubstackSubdomain(rawSub) || rawSub : rawSub;
  const displayName =
    typeof raw.displayName === "string" && raw.displayName.trim()
      ? raw.displayName.trim()
      : handle || PLATFORM_FAMILIES.find((f) => f.id === familyId)?.name || familyId;
  const entityId =
    typeof raw.entityId === "string" && raw.entityId.trim() ? raw.entityId.trim() : undefined;
  const id =
    typeof raw.id === "string" && raw.id.trim()
      ? raw.id.trim()
      : makeConnectedAccountId(familyId, handle, subtarget, entityId);
  const addedAt = typeof raw.addedAt === "number" && Number.isFinite(raw.addedAt) ? raw.addedAt : Date.now();
  const xDraftVia = raw.xDraftVia === "post" ? ("post" as const) : undefined;

  return {
    id,
    ...(entityId ? { entityId } : {}),
    familyId,
    defaultChannel,
    handle,
    displayName,
    kind: parseAccountKind(raw.kind),
    ...(subtarget ? { subtarget } : {}),
    ...(xDraftVia ? { xDraftVia } : {}),
    addedAt,
  };
}

export function loadConnectedAccounts(options?: {
  readonly demoMode?: boolean;
}): readonly ConnectedChannelAccount[] {
  if (typeof window === "undefined") {
    return options?.demoMode ? [...DEMO_CONNECTED_ACCOUNTS] : [];
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_CONNECTED_ACCOUNTS_KEY);
    if (!raw) {
      return options?.demoMode ? [...DEMO_CONNECTED_ACCOUNTS] : [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return options?.demoMode ? [...DEMO_CONNECTED_ACCOUNTS] : [];
    }
    return parsed.map(parseAccount).filter((item): item is ConnectedChannelAccount => Boolean(item));
  } catch {
    return options?.demoMode ? [...DEMO_CONNECTED_ACCOUNTS] : [];
  }
}

export function saveConnectedAccounts(accounts: readonly ConnectedChannelAccount[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_CONNECTED_ACCOUNTS_KEY, JSON.stringify(accounts));
  } catch {
    return;
  }
}

export function createConnectedAccount(input: {
  readonly entityId?: string;
  readonly familyId: string;
  readonly handle?: string;
  readonly displayName?: string;
  readonly kind?: ConnectedAccountKind;
  readonly defaultChannel?: ChannelId;
  readonly subtarget?: string;
  readonly xDraftVia?: XDraftVia;
}): ConnectedChannelAccount {
  const entityId = input.entityId?.trim() || undefined;
  const familyId = input.familyId.trim().toLowerCase();
  const defaultChannel = input.defaultChannel ?? defaultChannelForFamily(familyId);
  const handle = normalizeChannelHandle(defaultChannel, input.handle);
  const subtarget =
    familyId === "substack"
      ? normalizeSubstackSubdomain(input.subtarget ?? handle) || (input.subtarget ?? "").trim()
      : (input.subtarget ?? "").trim();
  const familyName = PLATFORM_FAMILIES.find((f) => f.id === familyId)?.name ?? familyId;
  const displayName = input.displayName?.trim() || (handle ? `@${handle}` : familyName);
  return {
    id: makeConnectedAccountId(familyId, handle, subtarget, entityId),
    ...(entityId ? { entityId } : {}),
    familyId,
    defaultChannel,
    handle,
    displayName,
    kind: input.kind ?? "manual",
    ...(subtarget ? { subtarget } : {}),
    ...(input.xDraftVia === "post" ? { xDraftVia: "post" as const } : {}),
    addedAt: Date.now(),
  };
}

export function filterConnectedAccountsForEntity(
  list: readonly ConnectedChannelAccount[],
  entityId: string,
): readonly ConnectedChannelAccount[] {
  const cleanId = entityId.trim();
  return list.filter((item) => !item.entityId || item.entityId === cleanId);
}

export function removeConnectedAccountsForEntity(
  list: readonly ConnectedChannelAccount[],
  entityId: string,
): readonly ConnectedChannelAccount[] {
  const cleanId = entityId.trim();
  return list.filter((item) => item.entityId !== cleanId);
}

export function upsertConnectedAccount(
  list: readonly ConnectedChannelAccount[],
  account: ConnectedChannelAccount,
): readonly ConnectedChannelAccount[] {
  const idx = list.findIndex((item) => item.id === account.id);
  if (idx === -1) return [...list, account];
  return list.map((item, i) => (i === idx ? { ...item, ...account, addedAt: item.addedAt } : item));
}

export function removeConnectedAccount(
  list: readonly ConnectedChannelAccount[],
  accountId: string,
): readonly ConnectedChannelAccount[] {
  return list.filter((item) => item.id !== accountId);
}

export function updateConnectedAccount(
  list: readonly ConnectedChannelAccount[],
  accountId: string,
  patch: Partial<Pick<ConnectedChannelAccount, "defaultChannel" | "displayName" | "handle" | "subtarget" | "kind" | "xDraftVia">>,
): readonly ConnectedChannelAccount[] {
  return list.map((item) => {
    if (item.id !== accountId) return item;
    const { subtarget: _oldSub, xDraftVia: _oldVia, ...rest } = item;
    const nextChannel = patch.defaultChannel ?? item.defaultChannel;
    const nextHandle =
      patch.handle !== undefined ? normalizeChannelHandle(nextChannel, patch.handle) : item.handle;
    const rawSub = patch.subtarget !== undefined ? patch.subtarget.trim() : (item.subtarget ?? "");
    const nextSub =
      item.familyId === "substack" ? normalizeSubstackSubdomain(rawSub) || rawSub : rawSub;
    const nextVia = patch.xDraftVia !== undefined ? patch.xDraftVia : item.xDraftVia;
    return {
      ...rest,
      defaultChannel: nextChannel,
      handle: nextHandle,
      displayName: patch.displayName?.trim() || item.displayName,
      kind: patch.kind ?? item.kind,
      ...(nextSub ? { subtarget: nextSub } : {}),
      ...(nextVia === "post" ? { xDraftVia: "post" as const } : {}),
    };
  });
}

export function summarizeConnectedAccount(
  account: ConnectedChannelAccount,
  sessions: Readonly<Record<ChannelId, ChannelSessionInfo>>,
): ConnectedAccountSummary {
  const family = PLATFORM_FAMILIES.find((f) => f.id === account.familyId);
  const sess =
    sessions[account.defaultChannel] ??
    (family ? sessions[family.defaultChannel] : undefined);
  const signedIn = Boolean(sess?.signedIn);
  const activeHandle = normalizeChannelHandle(account.defaultChannel, sess?.activeHandle);
  const expected = normalizeChannelHandle(account.defaultChannel, account.handle);

  if (!signedIn) {
    return { account, status: "offline" };
  }
  if (expected && activeHandle && activeHandle.toLowerCase() !== expected.toLowerCase()) {
    return {
      account,
      status: account.familyId === "x" ? "auto-switch" : "mismatch",
      activeHandle,
    };
  }
  return {
    account,
    status: "ready",
    ...(activeHandle ? { activeHandle } : {}),
  };
}
