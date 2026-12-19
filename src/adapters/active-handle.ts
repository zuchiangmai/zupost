import { probePageActiveHandleMainWorld } from "./overseas-injectors.ts";

const POLL_MS = 250;
const READ_TIMEOUT_MS = 1800;

export async function firstScriptResult<T>(
  frames: Promise<readonly { readonly result?: T }[]>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T | undefined> {
  const value = await new Promise<T | undefined>((resolve) => {
    const finish = (result: T | undefined): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      resolve(result);
    };
    const stop = (): void => finish(undefined);
    const timer = setTimeout(stop, timeoutMs);
    signal?.addEventListener("abort", stop, { once: true });
    frames.then((result) => finish(result[0]?.result), stop);
    if (signal?.aborted) stop();
  });
  signal?.throwIfAborted();
  return value;
}

export async function waitForActiveHandle(
  tabId: number,
  accept: (handle: string) => boolean,
  timeoutMs: number,
  signal?: AbortSignal,
  stable = false,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let previous = "";
  do {
    signal?.throwIfAborted();
    const remaining = timeoutMs > 0 ? Math.max(1, deadline - Date.now()) : READ_TIMEOUT_MS;
    const handle = await firstScriptResult(
      chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", func: probePageActiveHandleMainWorld }),
      Math.min(READ_TIMEOUT_MS, remaining),
      signal,
    );
    if (typeof handle === "string" && handle && accept(handle)) {
      if (!stable || handle.toLowerCase() === previous) return handle;
      previous = handle.toLowerCase();
    } else {
      previous = "";
    }
    const delay = Math.min(POLL_MS, deadline - Date.now());
    if (delay <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, delay));
  } while (Date.now() < deadline);
  signal?.throwIfAborted();
  return "";
}
