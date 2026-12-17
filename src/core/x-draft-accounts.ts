import type { CitySchedulableAccount } from "../contracts/composer.ts";
import type { ConnectedChannelAccount } from "./channel-accounts.ts";
import { normalizeHandle, X_HANDLE } from "./channel-settings.ts";
import { matchXAccount } from "./official-x.ts";

const prefix = "pol-x-draft:";
export const isPolDraftRow = (id: string) => id.startsWith(prefix);

function bindingId(scope: string, entity: string, account: CitySchedulableAccount): string {
  return (
    prefix +
    JSON.stringify([
      scope,
      entity,
      account.owner,
      account.holder,
      account.id,
      normalizeHandle(account.handle).toLowerCase(),
    ])
  );
}

function validAccount(account: CitySchedulableAccount): boolean {
  return (
    account.platform === "x" &&
    !!account.id.trim() &&
    X_HANDLE.test(account.handle?.trim() ?? "") &&
    (account.owner === "delegated" ? Boolean(account.holder?.trim()) : account.holder === undefined)
  );
}

export function articleAccounts(
  local: readonly ConnectedChannelAccount[],
  authorized: readonly CitySchedulableAccount[],
  scope: string | undefined,
  entity: string,
): readonly ConnectedChannelAccount[] {
  if (!scope || !entity || entity.startsWith("local-entity:")) return local;
  const rows = [...local];
  for (const account of authorized) {
    const handle = normalizeHandle(account.handle);
    if (!validAccount(account)) continue;
    if (
      authorized.filter((a) => a.platform === "x" && normalizeHandle(a.handle).toLowerCase() === handle.toLowerCase())
        .length !== 1
    )
      continue;
    const index = rows.findIndex(
      (a) => a.defaultChannel === "x-article" && normalizeHandle(a.handle).toLowerCase() === handle.toLowerCase(),
    );
    if (index >= 0 && account.entityIds.includes(entity)) continue;
    const row: ConnectedChannelAccount = {
      id: bindingId(scope, entity, account),
      familyId: "x",
      defaultChannel: "x-article",
      handle,
      displayName: account.name || "@" + handle,
      kind: account.owner === "delegated" ? "delegated" : "multi",
      addedAt: 0,
    };
    if (index === -1) rows.push(row);
    else rows[index] = row;
  }
  return rows;
}

export function resolveArticleAccount(
  authorized: readonly CitySchedulableAccount[],
  scope: string | undefined,
  entity: string,
  id: string,
  handle: string,
) {
  if (!scope || !entity || entity.startsWith("local-entity:") || !X_HANDLE.test(handle)) return;
  const matches = authorized.filter(
    (a) => a.platform === "x" && normalizeHandle(a.handle).toLowerCase() === normalizeHandle(handle).toLowerCase(),
  );
  const account = matches[0];
  if (!account || matches.length !== 1 || !validAccount(account)) return;
  if (!isPolDraftRow(id)) return matchXAccount(matches, entity, handle);
  if (bindingId(scope, entity, account) !== id) return;
  return {
    platform: "x" as const,
    account: account.id,
    owner: account.owner,
    ...(account.holder ? { holder: account.holder } : {}),
  };
}

export function directArticleIds(
  rows: readonly ConnectedChannelAccount[],
  authorized: readonly CitySchedulableAccount[],
): ReadonlySet<string> {
  const direct = new Set<string>();
  const articles = rows.filter((r) => r.familyId === "x" && r.defaultChannel === "x-article");
  const key = (handle?: string) => normalizeHandle(handle).toLowerCase();
  for (const row of articles) {
    if (isPolDraftRow(row.id) || !X_HANDLE.test(row.handle)) continue;
    const handle = key(row.handle);
    if (articles.filter((a) => key(a.handle) === handle).length !== 1) continue;
    if (authorized.some((a) => a.platform === "x" && key(a.handle) === handle)) continue;
    direct.add(row.id);
  }
  return direct;
}
