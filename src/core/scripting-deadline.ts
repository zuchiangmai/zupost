export function withDeadline<T>(promise: Promise<T>, timeoutMs: number, timeoutError: Error): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(timeoutError), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export function isPageAccessError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /cannot access contents|must request permission|host permission|specified site|the extensions gallery cannot/i.test(
    message,
  );
}

export function waitForTabComplete(tabId: number, timeoutMs = 12000, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      chrome.tabs.onUpdated.removeListener(onUpdate);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    function onUpdate(updatedId: number, info: chrome.tabs.TabChangeInfo): void {
      if (updatedId === tabId && info.status === "complete") finish();
    }
    signal?.addEventListener("abort", finish, { once: true });
    chrome.tabs.onUpdated.addListener(onUpdate);
    chrome.tabs
      .get(tabId)
      .then((tab) => {
        if (tab.status === "complete") finish();
      })
      .catch(finish);
  });
}

export async function navigateTabAndWait(
  tabId: number,
  url: string,
  timeoutMs = 15000,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return;
  let targetPath = url;
  try {
    const parsed = new URL(url);
    targetPath = `${parsed.origin}${parsed.pathname}`;
  } catch {}
  const initialUrl = (await chrome.tabs.get(tabId).catch(() => undefined))?.url;
  if (signal?.aborted) return;
  const matchesTarget = (tabUrl: string | undefined): boolean =>
    Boolean(tabUrl && (tabUrl === url || tabUrl.startsWith(targetPath)));
  const isStaleOrigin = (tabUrl: string | undefined): boolean =>
    Boolean(
      tabUrl &&
        !matchesTarget(tabUrl) &&
        (tabUrl === initialUrl || /\/home(?:$|[?#])/i.test(tabUrl)),
    );
  await new Promise<void>((resolve) => {
    let settled = false;
    let sawLoading = false;
    let retried = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (retryTimer !== undefined) clearTimeout(retryTimer);
      clearInterval(poll);
      signal?.removeEventListener("abort", finish);
      chrome.tabs.onUpdated.removeListener(onUpdate);
      resolve();
    };
    const maybeComplete = (tabUrl: string | undefined): void => {
      if (matchesTarget(tabUrl)) {
        finish();
        return;
      }
      if (isStaleOrigin(tabUrl)) {
        if (!retried) {
          retried = true;
          sawLoading = false;
          retryTimer = setTimeout(() => {
            if (settled) return;
            void chrome.tabs.update(tabId, { url, active: true }).catch(() => finish());
          }, 250);
        }
        return;
      }
      if (sawLoading) {
        finish();
      }
    };
    const onUpdate = (updatedId: number, info: chrome.tabs.TabChangeInfo, tab?: chrome.tabs.Tab): void => {
      if (updatedId !== tabId) return;
      if (info.status === "loading") sawLoading = true;
      if (info.status === "complete") {
        maybeComplete(tab?.url);
      }
    };
    const timer = setTimeout(finish, timeoutMs);
    signal?.addEventListener("abort", finish, { once: true });
    chrome.tabs.onUpdated.addListener(onUpdate);
    const poll = setInterval(() => {
      void chrome.tabs
        .get(tabId)
        .then((tab) => {
          if (tab.status === "loading") {
            sawLoading = true;
            return;
          }
          if (tab.status === "complete") {
            maybeComplete(tab.url);
          }
        })
        .catch(() => finish());
    }, 150);
    void chrome.tabs
      .update(tabId, { url, active: true })
      .then((updated) => {
        if (updated?.status === "loading") {
          sawLoading = true;
          return;
        }
        if (updated?.status === "complete" && matchesTarget(updated.url)) {
          finish();
        }
      })
      .catch(() => finish());
  });
}
