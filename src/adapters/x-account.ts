import { X_HANDLE } from "../core/channel-settings.ts";
import { navigateTabAndWait, waitForTabComplete } from "../core/scripting-deadline.ts";
import { firstScriptResult, waitForActiveHandle } from "./active-handle.ts";
import type { XAccountMenuResult } from "./inject-types.ts";
import { runXAccountMenuMainWorld } from "./x-mainworld.ts";

const MENU_TIMEOUT_MS = 28000;
const RELOAD_TIMEOUT_MS = 24000;

function sameHandle(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

async function runMenu(tabId: number, switchTo: string, signal?: AbortSignal, earlyLogin = false): Promise<XAccountMenuResult | undefined> {
  signal?.throwIfAborted();
  return firstScriptResult(
    chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: runXAccountMenuMainWorld,
      args: [{ switchTo, earlyLogin }],
    }),
    MENU_TIMEOUT_MS,
    signal,
  );
}

async function verifySwitch(tabId: number, handle: string, previous: string, signal?: AbortSignal): Promise<string> {
  const accept = (seen: string): boolean => sameHandle(seen, handle) || Boolean(previous && !sameHandle(seen, previous));
  const active = await waitForActiveHandle(tabId, accept, RELOAD_TIMEOUT_MS, signal);
  if (!active) return "";
  await waitForTabComplete(tabId, RELOAD_TIMEOUT_MS, signal);
  return waitForActiveHandle(tabId, accept, 3000, signal, true);
}

async function selectLogin(tabId: number, handle: string, menu: XAccountMenuResult, signal?: AbortSignal): Promise<string> {
  const landed = await verifySwitch(tabId, handle, menu.previousHandle ?? "", signal);
  if (!landed || sameHandle(landed, handle)) return landed;
  const login = menu.accounts.find((account) => sameHandle(account.handle, handle));
  if (login?.kind !== "multi") return "";
  const current = await runMenu(tabId, "", signal);
  const delegate = current?.accounts.find((account) => account.isActive && account.kind === "delegated");
  const owner = current?.accounts.find((account) => account.kind !== "delegated" && sameHandle(account.handle, handle));
  return delegate && owner && sameHandle(delegate.handle, landed) ? landed : "";
}

async function selectAccount(tabId: number, target: string, restore: boolean, signal?: AbortSignal): Promise<boolean> {
  const visited = new Set<string>();
  let origin = "";
  let triedHome = false;
  let retriedOwner = false;
  const refreshed = new Set<string>();
  let freshMenu = false;

  for (;;) {
    let menu = await runMenu(tabId, target, signal, freshMenu);
    freshMenu = false;
    if (!menu) {
      await waitForTabComplete(tabId, RELOAD_TIMEOUT_MS, signal);
      const active = await waitForActiveHandle(tabId, () => true, 3000, signal, true);
      if (sameHandle(active, target)) return true;
      menu = await runMenu(tabId, target, signal);
      if (!menu) break;
    }

    if (menu.needsHome || (!menu.switching && !menu.accounts.length)) {
      if (triedHome) break;
      triedHome = true;
      await navigateTabAndWait(tabId, "https://x.com/home", RELOAD_TIMEOUT_MS, signal);
      continue;
    }
    if (menu.switching) {
      origin ||= menu.previousHandle ?? "";
      if (origin) visited.add(origin.toLowerCase());
      const landed = await selectLogin(tabId, target, menu, signal);
      if (sameHandle(landed, target)) return true;
      if (!landed || retriedOwner) break;
      visited.add(landed.toLowerCase());
      retriedOwner = true;
      continue;
    }

    const active = menu.accounts.find((account) => account.isActive)?.handle ?? "";
    if (active && sameHandle(active, target)) {
      return sameHandle(await verifySwitch(tabId, target, "", signal), target);
    }

    origin ||= active;
    if (active) visited.add(active.toLowerCase());

    const owner = menu.accounts.find(
      (account) => account.kind !== "delegated" && !visited.has(account.handle.toLowerCase()),
    );
    if (!owner) {
      const key = active.toLowerCase();
      if (!active || refreshed.has(key) || !menu.accounts.some((account) => account.kind === "delegated")) break;
      const page = await chrome.tabs.get(tabId).catch(() => undefined);
      if (!page?.url || !/^https:\/\/x\.com\/(?:home|compose\/articles)\/?(?:[?#].*)?$/.test(page.url)) break;
      refreshed.add(key);
      signal?.throwIfAborted();
      await chrome.tabs.reload(tabId);
      freshMenu = true;
      await waitForTabComplete(tabId, RELOAD_TIMEOUT_MS, signal);
      continue;
    }
    visited.add(owner.handle.toLowerCase());
    const next = await runMenu(tabId, owner.handle, signal);
    if (next && !next.switching) break;
    const landed = await selectLogin(tabId, owner.handle, next ?? { ...menu, previousHandle: active }, signal);
    if (!landed) break;
    if (sameHandle(landed, target)) return true;
  }

  if (restore && origin && visited.size > 1) await selectAccount(tabId, origin, false, signal);
  return false;
}

export async function switchXAccount(tabId: number, handle: string, signal?: AbortSignal): Promise<boolean> {
  signal?.throwIfAborted();
  if (!X_HANDLE.test(handle.trim())) return false;
  return selectAccount(tabId, handle.trim().replace(/^@/, ""), true, signal);
}

export async function restoreXDelegate(tabId: number, handle: string, signal?: AbortSignal): Promise<boolean> {
  if (!X_HANDLE.test(handle)) return false;
  const menu = await runMenu(tabId, "", signal);
  const row = menu?.accounts.find((a) => a.kind === "delegated" && sameHandle(a.handle, handle));
  if (!row) return false;
  if (row.isActive) return true;
  const chosen = await runMenu(tabId, handle, signal);
  return Boolean(chosen?.switching && sameHandle(await verifySwitch(tabId, handle, chosen.previousHandle ?? "", signal), handle));
}
