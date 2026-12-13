import { probePageActiveHandleMainWorld } from "./overseas-injectors.ts";

const POLL_MS = 300;

export async function waitForActiveHandle(
  tabId: number,
  accept: (handle: string) => boolean,
  timeoutMs: number,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  do {
    last = await chrome.scripting
      .executeScript({ target: { tabId }, world: "MAIN", func: probePageActiveHandleMainWorld })
      .then((frames) => frames[0]?.result ?? "")
      .catch(() => "");
    if (last && accept(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  } while (Date.now() < deadline);
  return last;
}
