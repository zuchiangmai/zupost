import { navigateTabAndWait, waitForTabComplete, withDeadline } from "../core/scripting-deadline.ts";
import { waitForActiveHandle } from "./active-handle.ts";
import type { XAccountMenuResult } from "./inject-types.ts";
import { runXAccountMenuMainWorld } from "./x-mainworld.ts";

const MENU_TIMEOUT_MS = 20000;
const RELOAD_TIMEOUT_MS = 15000;

function sameHandle(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

async function runMenu(tabId: number, switchTo: string): Promise<XAccountMenuResult | undefined> {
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

async function landedOn(tabId: number, handle: string): Promise<boolean> {
  const active = await waitForActiveHandle(tabId, (seen) => sameHandle(seen, handle), RELOAD_TIMEOUT_MS);
  if (!sameHandle(active, handle)) return false;
  await waitForTabComplete(tabId);
  return true;
}

export async function switchXAccount(tabId: number, handle: string): Promise<boolean> {
  const cleanTarget = handle.trim().replace(/^@+/, "");
  if (!cleanTarget) return true;

  const visited = new Set<string>();
  let origin = "";
  let triedHome = false;

  for (;;) {
    let menu = await runMenu(tabId, cleanTarget);
    if ((!menu || menu.needsHome || (!menu.switching && menu.accounts.length === 0)) && !triedHome) {
      triedHome = true;
      await navigateTabAndWait(tabId, "https://x.com/home", RELOAD_TIMEOUT_MS);
      menu = await runMenu(tabId, cleanTarget);
      if (!menu) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        await waitForTabComplete(tabId, RELOAD_TIMEOUT_MS);
        menu = await runMenu(tabId, cleanTarget);
      }
    }

    if (!menu) return false;
    if (menu.switching) return landedOn(tabId, cleanTarget);

    const active = menu.accounts.find((account) => account.isActive)?.handle ?? "";
    if (active && sameHandle(active, cleanTarget)) {
      return true;
    }

    origin ||= active;
    if (active) visited.add(active.toLowerCase());

    const owner = menu.accounts.find(
      (account) => account.kind !== "delegated" && !visited.has(account.handle.toLowerCase()),
    );
    if (!owner) break;
    visited.add(owner.handle.toLowerCase());
    await runMenu(tabId, owner.handle);
    if (!(await landedOn(tabId, owner.handle))) break;
  }

  if (origin && visited.size > 1) {
    await runMenu(tabId, origin);
    await landedOn(tabId, origin);
  }
  return false;
}
