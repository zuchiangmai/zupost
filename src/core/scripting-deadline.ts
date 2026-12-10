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

export function waitForTabComplete(tabId: number, timeoutMs = 12000): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdate);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    function onUpdate(updatedId: number, info: chrome.tabs.TabChangeInfo): void {
      if (updatedId === tabId && info.status === "complete") finish();
    }
    chrome.tabs.onUpdated.addListener(onUpdate);
    chrome.tabs
      .get(tabId)
      .then((tab) => {
        if (tab.status === "complete") finish();
      })
      .catch(() => {});
  });
}
