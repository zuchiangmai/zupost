import { firstScriptResult, waitForActiveHandle } from "./active-handle.ts";

const articles = "https://x.com/compose/articles";

export function followArticleLink(destination: string): "waiting" | "opened" | "blocked" {
  if (location.origin !== "https://x.com" || !/^https:\/\/x\.com\/compose\/articles(?:\/edit\/\d+)?$/.test(destination)) return "blocked";
  if (location.href === destination) return "opened";
  const list = destination.endsWith("/articles");
  if (!list && location.pathname !== "/compose/articles") return "blocked";
  const scope = list ? 'nav a[href],header a[href],[role="navigation"] a[href]' : 'main a[href],[role="main"] a[href]';
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>(scope)).filter((link) => {
    if (link.href !== destination || (link.target && link.target !== "_self") || link.hasAttribute("download")) return false;
    if (link.closest('aside,[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"],[role="dialog"],[contenteditable="true"]')) return false;
    const box = link.getBoundingClientRect();
    const style = getComputedStyle(link);
    return box.width > 0 && box.height > 0 && style.visibility === "visible" && style.display !== "none";
  });
  if (links.length > 1) return "blocked";
  const link = links[0];
  if (!link) return "waiting";
  link.click();
  return "opened";
}

export async function followDelegateArticles(
  tabId: number, expected: string, destination: string, signal?: AbortSignal,
): Promise<boolean> {
  if (!expected || !/^https:\/\/x\.com\/compose\/articles(?:\/edit\/\d+)?$/.test(destination)) return false;
  const matches = async () => {
    const active = await waitForActiveHandle(tabId, () => true, 7000, signal, true);
    return active.toLowerCase() === expected.toLowerCase();
  };
  if (!await matches()) return false;
  for (const url of destination === articles ? [articles] : [articles, destination]) {
    const deadline = Date.now() + 10000;
    let opened = false;
    for (;;) {
      signal?.throwIfAborted();
      if (Date.now() >= deadline) return false;
      const tab = await chrome.tabs.get(tabId);
      if (tab.url === url) break;
      if (!opened) {
        signal?.throwIfAborted();
        const step = await firstScriptResult(chrome.scripting.executeScript({
          target: { tabId }, world: "MAIN", func: followArticleLink, args: [url],
        }), 3000, signal);
        if (!step || step === "blocked") return false;
        opened = step === "opened";
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (!await matches()) return false;
  }
  return true;
}
