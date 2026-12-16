import { X_HANDLE } from "../core/channel-settings.ts";
import { navigateTabAndWait, waitForTabComplete, withDeadline } from "../core/scripting-deadline.ts";
import { waitForActiveHandle } from "./active-handle.ts";
import type { XAccountMenuResult } from "./inject-types.ts";
import { runXAccountMenuMainWorld } from "./x-mainworld.ts";

const MENU_TIMEOUT_MS = 20000;
const RELOAD_TIMEOUT_MS = 15000;

function sameHandle(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

async function runMenu(tabId: number, switchTo: string, signal?: AbortSignal): Promise<XAccountMenuResult | undefined> {
  signal?.throwIfAborted();
  return withDeadline(
    chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: runXAccountMenuMainWorld,
      args: [{ switchTo }],
    }),
    MENU_TIMEOUT_MS,
    new Error("The X account menu timed out."),
  )
    .then((frames) => frames[0]?.result ?? undefined)
    .catch(() => undefined);
}

async function verifySwitch(tabId: number, handle: string, previous: string, signal?: AbortSignal): Promise<string> {
  const accept = (seen: string): boolean => sameHandle(seen, handle) || Boolean(previous && !sameHandle(seen, previous));
  const active = await waitForActiveHandle(tabId, accept, RELOAD_TIMEOUT_MS, signal);
  if (!active || !accept(active)) return "";
  await waitForTabComplete(tabId, RELOAD_TIMEOUT_MS, signal);
  const confirmed = await waitForActiveHandle(tabId, () => true, 1200, signal);
  return sameHandle(confirmed, active) ? confirmed : "";
}

async function selectLogin(tabId: number, handle: string, menu: XAccountMenuResult, signal?: AbortSignal): Promise<string> {
  const landed = await verifySwitch(tabId, handle, menu.previousHandle ?? "", signal);
  if (!landed || sameHandle(landed, handle)) return landed;
  const login = menu.accounts.find((account) => sameHandle(account.handle, handle));
  if (login?.kind !== "multi") return "";
  const current = await runMenu(tabId, "", signal);
  const delegate = current?.accounts.find((account) => account.isActive && account.kind === "delegated");
  const owner = current?.accounts.find((account) => account.kind === "primary" && sameHandle(account.handle, handle));
  return delegate && owner && sameHandle(delegate.handle, landed) ? landed : "";
}

export async function switchXAccount(tabId: number, handle: string, signal?: AbortSignal): Promise<boolean> {
  const cleanTarget = handle.trim().replace(/^@+/, "");
  signal?.throwIfAborted();
  if (!X_HANDLE.test(handle.trim())) return false;

  const visited = new Set<string>();
  let origin = "";
  let triedHome = false;
  let retriedOwner = false;

  for (;;) {
    let menu = await runMenu(tabId, cleanTarget, signal);
    if ((!menu || menu.needsHome || (!menu.switching && menu.accounts.length === 0)) && !triedHome) {
      triedHome = true;
      await navigateTabAndWait(tabId, "https://x.com/home", RELOAD_TIMEOUT_MS, signal);
      menu = await runMenu(tabId, cleanTarget, signal);
      if (!menu) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        await waitForTabComplete(tabId, RELOAD_TIMEOUT_MS, signal);
        menu = await runMenu(tabId, cleanTarget, signal);
      }
    }

    signal?.throwIfAborted();
    if (!menu) break;
    if (menu.switching) {
      origin ||= menu.previousHandle ?? "";
      if (origin) visited.add(origin.toLowerCase());
      const landed = await selectLogin(tabId, cleanTarget, menu, signal);
      if (sameHandle(landed, cleanTarget)) return true;
      if (!landed || retriedOwner) break;
      visited.add(landed.toLowerCase());
      retriedOwner = true;
      continue;
    }

    const active = menu.accounts.find((account) => account.isActive)?.handle ?? "";
    if (active && sameHandle(active, cleanTarget)) {
      return sameHandle(await verifySwitch(tabId, cleanTarget, "", signal), cleanTarget);
    }

    origin ||= active;
    if (active) visited.add(active.toLowerCase());

    const owner = menu.accounts.find(
      (account) => account.kind !== "delegated" && !visited.has(account.handle.toLowerCase()),
    );
    if (!owner) break;
    visited.add(owner.handle.toLowerCase());
    const next = await runMenu(tabId, owner.handle, signal);
    if (!next?.switching) break;
    const landed = await selectLogin(tabId, owner.handle, next, signal);
    if (!landed) break;
    if (sameHandle(landed, cleanTarget)) return true;
  }

  if (origin && visited.size > 1) {
    const reset = await runMenu(tabId, origin, signal);
    if (reset?.switching) {
      const restored = await selectLogin(tabId, origin, reset, signal);
      if (restored && !sameHandle(restored, origin)) {
        await runMenu(tabId, origin, signal);
        await verifySwitch(tabId, origin, "", signal);
      }
    }
  }
  return false;
}
