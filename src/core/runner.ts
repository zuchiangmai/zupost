import { editionAccount, hasTargetEditions, jobForTarget, validTargetEditions } from "./target-edition.ts";
import type {
  ChannelId,
  ChannelOverride,
  ChannelRunState,
  ComposerAdapter,
  DeliveryTarget,
  DraftInspectionSnapshot,
  PublishJob,
  UpsertReceiptRequest,
} from "../contracts/composer.ts";
import type {
  ActiveDeliveryRun,
  BrowserDiscoveredAccount,
  ChannelSessionInfo,
  DeliveryTargetRef,
} from "../contracts/messages.ts";
import { waitForActiveHandle } from "../adapters/active-handle.ts";
import { restoreXDelegate } from "../adapters/x-account.ts";
import { followDelegateArticles } from "../adapters/x-article-navigation.ts";
import {
  probePageActiveHandleMainWorld,
  probePublishedPermalinkMainWorld,
  runXAccountMenuMainWorld,
} from "../adapters/overseas-injectors.ts";
import { AdapterStopError, getComposerAdapter, verifySavedXArticle } from "../adapters/registry.ts";
import { canQueueFill, matchesAccount } from "./auto-fill.ts";
import { resolveAssetToFile } from "./asset-resolver.ts";
import { hasChannelHostPermissions } from "./channel-permissions.ts";
import { FAMILY_LOGIN_URLS, FAMILY_SWITCH_URLS, normalizeChannelHandle, X_HANDLE } from "./channel-settings.ts";
import {
  articleSaveWait,
  canonicalTargetId,
  enqueueJob,
  familyOfChannel,
  findTargetByTab,
  isTargetDone,
  needsOwnBrowserAccount,
  nextFillable,
  openTabId,
  patchRun,
  patchTarget,
  pauseDelivery,
  retryState,
  targetArticleUrl,
  xArticleUrl,
  withWaitReasons,
  workTitle,
} from "./delivery-run.ts";
import { resolveDeliveryForChannel } from "./format-engine.ts";
import { receiptEdition } from "./receipt-ledger.ts";
import { inspectPastArticles, stoppedBeforeArticleCreate, validDirectArticles } from "./x-draft-history.ts";
import { PLATFORM_FAMILIES } from "./material-usage.ts";
import { navigateTabAndWait, waitForTabComplete, withDeadline } from "./scripting-deadline.ts";

const CHANNEL_TAB_PATTERNS: Readonly<Record<string, readonly string[]>> = {
  x: ["https://x.com/*", "https://twitter.com/*"],
  "x-article": ["https://x.com/*", "https://twitter.com/*"],
  "x-long": ["https://x.com/*", "https://twitter.com/*"],
  substack: ["https://substack.com/*", "https://*.substack.com/*"],
  "substack-note": ["https://substack.com/*", "https://*.substack.com/*"],
  linkedin: ["https://www.linkedin.com/*"],
  "linkedin-article": ["https://www.linkedin.com/*"],
  bsky: ["https://bsky.app/*"],
  instagram: ["https://www.instagram.com/*"],
  reddit: ["https://www.reddit.com/*"],
  medium: ["https://medium.com/*"],
  farcaster: ["https://farcaster.xyz/*", "https://warpcast.com/*"],
};

const SWITCHABLE_HANDLE_WAIT_MS = 2500;
const READ_ONLY_HANDLE_WAIT_MS = 3000;
const TAB_GROUP_TITLE_CHARS = 24;
const X_HOME = "https://x.com/home";
const MEDIA_READ_MS = 30000;
const AUTHORIZATION_WAIT_MS = 45000;
const KEEP_ALIVE_MS = 20000;

async function checkAuthorization(
  job: PublishJob,
  check: (job: PublishJob) => Promise<boolean>,
): Promise<boolean> {
  return withDeadline(check(job), AUTHORIZATION_WAIT_MS,
    new AdapterStopError("ZuPost couldn’t verify your current account and draft. Check the connection to Post."));
}

async function preferredXTab(tabs: readonly chrome.tabs.Tab[]): Promise<chrome.tabs.Tab | undefined> {
  if (tabs.length < 2) return tabs[0];
  const focused = await chrome.windows?.getLastFocused?.().catch(() => undefined);
  const rank = (tab: chrome.tabs.Tab): number => !tab.active ? 0 : focused && tab.windowId === focused.id ? 2 : 1;
  return tabs.filter((tab) => tab.id !== undefined).sort((a, b) =>
    rank(b) - rank(a) || (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0),
  )[0];
}

async function readXPostEditor(tabId: number, draftUrl: string, expected: string): Promise<string> {
  const missing = new AdapterStopError("The X composer is unavailable. Check the draft in X before retrying.", "dom-changed");
  const frames = await withDeadline(
    chrome.scripting.executeScript({
      target: { tabId },
      args: [new URL(draftUrl).pathname, expected],
      func: (path: string, handle: string): string => {
        if (location.pathname !== path || !/^https:\/\/(x|twitter)\.com$/.test(location.origin)) return "missing";
        const dialog = document.querySelector('[role="dialog"]');
        if (!dialog && !/^\/compose\/(post|tweet)\/?$/.test(path)) return "missing";
        const root = dialog ?? document;
        const boxes = Array.from(root.querySelectorAll(
          '[data-testid^="tweetTextarea_"][contenteditable="true"], [data-testid^="tweetTextarea_"] [contenteditable="true"], ' +
          '.public-DraftEditor-content[contenteditable="true"], textarea',
        )).filter((box) => !box.closest('[hidden], [aria-hidden="true"], [aria-disabled="true"]') &&
          !(box instanceof HTMLTextAreaElement && (box.disabled || box.readOnly)));
        if (!boxes.length) return "missing";
        const texts = boxes.map((box) => (box instanceof HTMLTextAreaElement ? box.value : box.textContent ?? "")
          .replace(/[\u200b\ufeff]/g, ""));
        const images = Array.from(root.querySelectorAll('[data-testid="attachments"] img[src]'), (img) => img.getAttribute("src"));
        const controls = root.querySelectorAll('[data-testid="attachments"] [aria-label="Remove media" i], [data-testid="attachments"] [aria-label="移除媒体"]').length;
        if (!texts.some((t) => t.trim()) && !images.length && !controls) return "empty";
        const avatar = dialog?.querySelector('img[alt^="@"]')?.getAttribute("alt");
        if (avatar && avatar.toLowerCase() !== '@' + handle.toLowerCase()) return "mismatch";
        return JSON.stringify([texts, images, controls]);
      },
    }).catch(() => undefined),
    3000,
    missing,
  );
  const content = frames?.[0]?.result;
  if (content === "mismatch") {
    throw new AdapterStopError('The X composer is using another account. Check the draft before switching.', "account-mismatch");
  }
  if (content === "empty") return "";
  if (!content || content === "missing") throw missing;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function requireArticleAccount(tabId: number, target: DeliveryTarget, signal: AbortSignal): Promise<string> {
  const expected = normalizeChannelHandle(target.channel, target.expectedHandle);
  const active = await waitForActiveHandle(tabId, () => true, READ_ONLY_HANDLE_WAIT_MS, signal, true);
  signal.throwIfAborted();
  if (!expected || normalizeChannelHandle(target.channel, active).toLowerCase() !== expected.toLowerCase()) {
    throw new AdapterStopError("Check the signed-in X account before opening this article.", "account-mismatch", active);
  }
  return expected;
}

function interruptedState(target: DeliveryTarget, state: ChannelRunState, tabId?: number): ChannelRunState {
  const draftUrl = targetArticleUrl(target, state);
  if (target.edition && target.channel !== "x-article" && state.state === "draft-ready") {
    const { tabId: removed, inspection: stale, ...detached } = state;
    return detached;
  }
  if (draftUrl && state.state === "running") {
    return {
      state: "stopped", code: "save-pending", draftUrl,
      detail: "Saving was interrupted. Retry to check the same X article.",
      ...(tabId !== undefined ? { tabId } : {}),
    };
  }
  if (draftUrl && (state.state === "draft-ready" || state.state === "queued" || state.state === "stopped")) {
    const { tabId: removed, ...detached } = state;
    return detached;
  }
  if (state.state === "running" && tabId !== undefined) {
    return { state: "stopped", code: "dom-changed", detail: "Filling was interrupted. Check the editor before retrying.", tabId };
  }
  return { state: "stopped", code: "tab-closed", detail: "The tab closed before this draft was ready." };
}

function resolveTargetOverride(job: PublishJob, target: DeliveryTarget): ChannelOverride | undefined {
  const base = job.overrides?.[target.id] ?? (target.edition ? undefined : job.overrides?.[target.channel]);
  const destinationSubtarget = target.edition && target.channel === "substack" ? editionAccount(target) : target.destinationSubtarget;
  if (!base && !destinationSubtarget) return undefined;
  return { mode: "synced", ...base, ...(destinationSubtarget ? { destinationSubtarget } : {}) };
}

function buildComposeUrl(
  adapter: ComposerAdapter,
  job: PublishJob,
  override: ChannelOverride | undefined,
): string {
  if (adapter.channel === "reddit") {
    const sub =
      override?.destinationSubtarget ??
      (job.work.kind === "short" ? job.work.destinationSubtarget : undefined);
    if (sub && /^r\/[A-Za-z0-9_]+$/.test(sub.trim())) {
      return `https://www.reddit.com/${sub.trim()}/submit`;
    }
  }
  if (adapter.channel === "substack") {
    const rawPub = override?.destinationSubtarget?.trim().toLowerCase() ?? "";
    const pub = rawPub.replace(/^https?:\/\//, "").replace(/\.substack\.com.*$/, "").replace(/\/.*$/, "");
    if (pub && /^[a-z0-9-]+$/i.test(pub)) {
      return `https://${pub}.substack.com/publish/post`;
    }
  }
  if (adapter.channel === "farcaster") {
    const rawChannel =
      override?.destinationSubtarget ??
      (job.work.kind === "short" ? job.work.destinationSubtarget : undefined) ??
      "";
    const channelKey = rawChannel.trim().replace(/^\/+/, "");
    const params = new URLSearchParams();
    if (channelKey && /^[A-Za-z0-9_-]{1,64}$/.test(channelKey)) {
      params.set("channelKey", channelKey);
    }
    const qs = params.toString();
    return qs ? `https://farcaster.xyz/~/compose?${qs}` : adapter.composeUrl;
  }
  return adapter.composeUrl;
}

function inferHandleFromPublishedUrl(channel: ChannelId, url: string): string | undefined {
  if (channel === "x" || channel === "x-article" || channel === "x-long") {
    const m = /^https:\/\/(?:x|twitter)\.com\/([^\/?#]+)\/(?:article|articles|status)\/\d+/.exec(url);
    if (m?.[1] && m[1] !== "i") return m[1];
  }
  if (channel === "substack") {
    const m = /^https:\/\/([a-z0-9-]+)\.substack\.com\/p\//i.exec(url);
    if (m?.[1]) return m[1];
  }
  if (channel === "medium") {
    const m = /^https:\/\/medium\.com\/@([^\/?#]+)\//.exec(url);
    if (m?.[1]) return m[1];
  }
  if (channel === "farcaster") {
    const m = /^https:\/\/(?:farcaster\.xyz|warpcast\.com)\/([^\/~?#][^\/?#]*)\/0x[a-f0-9]+/i.exec(url);
    if (m?.[1]) return m[1];
  }
  return undefined;
}

export function receiptPermalink(
  channel: ChannelId,
  candidate: string,
  expected?: string,
  observed?: string,
): string | undefined {
  try {
    const url = new URL(candidate);
    if (url.protocol !== "https:" || url.username || url.password) return undefined;
    url.hash = "";
    if (url.hostname !== "www.youtube.com") url.search = "";
    const permalink = getComposerAdapter(channel)?.matchPublishedUrl?.(url.href);
    if (!permalink) return undefined;
    const named = inferHandleFromPublishedUrl(channel, permalink)?.toLowerCase();
    const targets = channel === "substack" ? [expected] : [expected, observed];
    if (named && targets.some((raw) => {
      const handle = normalizeChannelHandle(channel, raw);
      return handle && handle.toLowerCase() !== named;
    })) return undefined;
    return permalink;
  } catch {
    return undefined;
  }
}

function resolveEntityOwner(entityId: string): "city" | "delegated" | "me" {
  if (entityId.startsWith("entity:") || entityId.startsWith("city:")) return "city";
  if (entityId.startsWith("delegated:")) return "delegated";
  return "me";
}

export interface RunnerBridgeCallbacks {
  readonly readOriginalImage?: (tab: number, cid: string) => Promise<Uint8Array>;
  readonly stillCurrent?: (job: PublishJob) => Promise<boolean>;
  readonly canRun?: (job: PublishJob) => Promise<boolean>;
  readonly captureInspection?: (input: {
    readonly tabId: number;
    readonly channel: ChannelId;
    readonly draftId: string;
    readonly draftUrl: string;
    readonly activeHandle?: string;
  }) => Promise<DraftInspectionSnapshot | undefined>;
  readonly onRunsChanged?: (runs: readonly ActiveDeliveryRun[]) => void;
  readonly onReceipt: (
    req: UpsertReceiptRequest,
  ) => Promise<{ readonly noteKey: string; readonly receiptCount: number }>;
  readonly readBlobBytes?: (cid: string, origin: "archive" | "pod") => Promise<Uint8Array | undefined>;
  readonly loadRuns?: () => Promise<readonly ActiveDeliveryRun[]>;
  readonly saveRuns?: (runs: readonly ActiveDeliveryRun[]) => Promise<void>;
}

export class SequentialRunner {
  private readonly readOriginalImage: RunnerBridgeCallbacks["readOriginalImage"];
  private readonly stillCurrent: RunnerBridgeCallbacks["stillCurrent"];
  private readonly captureInspection: RunnerBridgeCallbacks["captureInspection"];
  private readonly onRunsChanged: RunnerBridgeCallbacks["onRunsChanged"];
  private runs: readonly ActiveDeliveryRun[] = [];
  private pumping: Promise<void> | null = null;
  private activeTask: { ref: DeliveryTargetRef; controller: AbortController } | undefined;
  private pendingFocus: { ref: DeliveryTargetRef; tabId: number | undefined } | undefined;
  private saving = Promise.resolve(true);
  private readonly ready: Promise<void>;
  private readonly canRun: RunnerBridgeCallbacks["canRun"];
  private readonly saveRuns: ((runs: readonly ActiveDeliveryRun[]) => Promise<void>) | undefined;
  private readonly handleCache = new Map<string, { readonly cookieFp: string; readonly handle: string }>();
  private readonly browserAccount = new Map<string, string>();
  private readonly onReceipt: (req: UpsertReceiptRequest) => Promise<{ readonly noteKey: string; readonly receiptCount: number }>;
  private readonly readBlobBytes: ((cid: string, origin: "archive" | "pod") => Promise<Uint8Array | undefined>) | undefined;

  constructor(callbacks: RunnerBridgeCallbacks) {
    this.readOriginalImage = callbacks.readOriginalImage;
    this.stillCurrent = callbacks.stillCurrent;
    this.captureInspection = callbacks.captureInspection;
    this.onRunsChanged = callbacks.onRunsChanged;
    this.onReceipt = callbacks.onReceipt;
    this.canRun = callbacks.canRun;
    this.readBlobBytes = callbacks.readBlobBytes;
    this.saveRuns = callbacks.saveRuns;
    this.ready = this.restore(callbacks.loadRuns).then(() => {
      if (nextFillable(this.runs)) this.pump();
    });
  }

  async getRuns(): Promise<readonly ActiveDeliveryRun[]> {
    await this.ready;
    return this.runs;
  }

  invalidateXSession(): void {
    this.browserAccount.delete("x");
    for (const channel of ["x", "x-long", "x-article"]) this.handleCache.delete(channel);
  }

  rememberDetectedHandle(channel: ChannelId, handle: string | undefined): void {
    const clean = (handle ?? "").trim().replace(/^@+/, "");
    if (!clean) return;
    const prev = this.handleCache.get(channel);
    this.handleCache.set(channel, { cookieFp: prev?.cookieFp ?? "live", handle: clean });
  }

  private async probeHandleFromOpenTab(channel: ChannelId, cookieFp: string): Promise<string | undefined> {
    const patterns = CHANNEL_TAB_PATTERNS[channel];
    const isX = familyOfChannel(channel) === "x";
    if (patterns && chrome.tabs?.query && chrome.scripting?.executeScript) {
      try {
        const tabs = await chrome.tabs.query({ url: [...patterns] });
        for (const tab of isX ? [await preferredXTab(tabs)] : tabs) {
          if (tab?.id === undefined) continue;
          const res = await withDeadline(chrome.scripting.executeScript({
            target: { tabId: tab.id },
            world: "MAIN",
            func: probePageActiveHandleMainWorld,
          }), READ_ONLY_HANDLE_WAIT_MS, new Error("The account check timed out.")).catch(() => undefined);
          const detected = typeof res?.[0]?.result === "string" ? res[0].result.trim().replace(/^@+/, "") : "";
          if (detected) {
            this.handleCache.set(channel, { cookieFp, handle: detected });
            return detected;
          }
        }
      } catch {
        if (isX) return undefined;
        return this.handleCache.get(channel)?.cookieFp === cookieFp
          ? this.handleCache.get(channel)?.handle
          : undefined;
      }
    }
    if (isX) return undefined;
    const cached = this.handleCache.get(channel);
    if (cached && (cached.cookieFp === cookieFp || cached.cookieFp === "live")) {
      return cached.handle;
    }
    return undefined;
  }

  async probeSessions(channels: readonly ChannelId[]): Promise<readonly ChannelSessionInfo[]> {
    const results: ChannelSessionInfo[] = [];
    const familyHandleMemo = new Map<string, string>();

    for (const ch of channels) {
      const adapter = getComposerAdapter(ch);
      if (!adapter) continue;
      const granted = await hasChannelHostPermissions([ch]);
      if (!granted) {
        results.push({
          channel: ch,
          signedIn: false,
          permissionGranted: false,
        });
        continue;
      }
      try {
        const cookie = await chrome.cookies
          .get({
            url: adapter.loginCookie.url,
            name: adapter.loginCookie.name,
          })
          .catch(() => null);
        const signedIn = Boolean(cookie && cookie.value.length > 0);
        if (!signedIn || !cookie) {
          this.handleCache.delete(ch);
          results.push({
            channel: ch,
            signedIn: false,
            permissionGranted: true,
          });
          continue;
        }
        const cookieFp = cookie.value.slice(0, 18);
        const memoKey = `${adapter.loginCookie.url}::${adapter.loginCookie.name}`;
        let activeHandle = familyHandleMemo.get(memoKey);
        if (!activeHandle) {
          activeHandle = await this.probeHandleFromOpenTab(ch, cookieFp);
          if (activeHandle) {
            familyHandleMemo.set(memoKey, activeHandle);
          }
        }
        results.push({
          channel: ch,
          signedIn: true,
          permissionGranted: true,
          ...(activeHandle ? { activeHandle } : {}),
        });
      } catch {
        results.push({
          channel: ch,
          signedIn: false,
          permissionGranted: false,
        });
      }
    }
    return results;
  }

  async discoverPlatformAccounts(
    familyId: string,
    openTabIfMissing = false,
  ): Promise<{
    readonly signedIn: boolean;
    readonly accounts: readonly BrowserDiscoveredAccount[];
    readonly openedTab?: boolean;
  }> {
    const family = PLATFORM_FAMILIES.find((f) => f.id === familyId);
    const channel = family?.defaultChannel ?? familyId;
    const adapter = getComposerAdapter(channel);
    if (!adapter) {
      return { signedIn: false, accounts: [] };
    }
    const granted = await hasChannelHostPermissions([channel]);
    if (!granted) {
      return { signedIn: false, accounts: [] };
    }
    const cookie = await chrome.cookies
      .get({ url: adapter.loginCookie.url, name: adapter.loginCookie.name })
      .catch(() => null);
    const cookieSignedIn = Boolean(cookie && cookie.value.length > 0);
    if (familyId === "x") {
      if (!cookieSignedIn || !cookie) {
        if (openTabIfMissing && chrome.tabs?.create) {
          const login = await chrome.tabs.create({ url: FAMILY_LOGIN_URLS.x ?? "https://x.com/i/flow/login", active: true })
            .catch(() => undefined);
          if (login) return { signedIn: false, accounts: [], openedTab: true };
        }
        return { signedIn: false, accounts: [] };
      }

      if (!openTabIfMissing) {
        const handle = await this.probeHandleFromOpenTab(channel, cookie.value.slice(0, 18));
        return {
          signedIn: true,
          accounts: handle ? [{ familyId, handle, displayName: `@${handle}`, kind: "primary", isActive: true }] : [],
        };
      }

      if (chrome.tabs?.create && chrome.scripting?.executeScript) {
        const probeTab = await chrome.tabs.create({ url: "https://x.com/home", active: false }).catch(() => undefined);
        if (probeTab?.id !== undefined) {
          try {
            await waitForTabComplete(probeTab.id, 12000);
            await new Promise((resolve) => setTimeout(resolve, 1400));
            const res = await chrome.scripting
              .executeScript({
                target: { tabId: probeTab.id },
                world: "MAIN",
                func: runXAccountMenuMainWorld,
                args: [{}],
              })
              .catch(() => undefined);
            const discovered = res?.[0]?.result;
            if (discovered && discovered.accounts.length > 0) {
              const active = discovered.accounts.find((a) => a.isActive);
              if (active?.handle) {
                this.rememberDetectedHandle("x", active.handle);
                this.rememberDetectedHandle("x-article", active.handle);
                this.rememberDetectedHandle("x-long", active.handle);
              }
              return discovered;
            }
          } finally {
            await chrome.tabs.remove(probeTab.id).catch(() => {});
          }
        }
      }
      return { signedIn: cookieSignedIn, accounts: [] };
    }

    const patterns = CHANNEL_TAB_PATTERNS[channel];
    const openTabs =
      patterns && chrome.tabs?.query
        ? await chrome.tabs.query({ url: [...patterns] }).catch(() => [])
        : [];

    const existingTab = openTabs.find((t) => t.id !== undefined);
    let detectedHandle = "";
    if (existingTab?.id !== undefined && chrome.scripting?.executeScript) {
      const res = await chrome.scripting
        .executeScript({
          target: { tabId: existingTab.id },
          world: "MAIN",
          func: probePageActiveHandleMainWorld,
        })
        .catch(() => undefined);
      detectedHandle = typeof res?.[0]?.result === "string" ? res[0].result.trim().replace(/^@+/, "") : "";
    }
    if (!cookieSignedIn && !detectedHandle) {
      if (openTabIfMissing && chrome.tabs?.create) {
        const loginUrl = FAMILY_LOGIN_URLS[familyId] ?? FAMILY_SWITCH_URLS[familyId] ?? adapter.composeUrl;
        await chrome.tabs.create({ url: loginUrl, active: true }).catch(() => {});
        return { signedIn: false, accounts: [], openedTab: true };
      }
      return { signedIn: false, accounts: [] };
    }

    const displayName = detectedHandle || family?.name || familyId;
    const kind =
      familyId === "substack"
        ? "publication"
        : familyId === "linkedin"
          ? "org"
          : "primary";
    const account: BrowserDiscoveredAccount = {
      familyId,
      handle: detectedHandle,
      displayName,
      kind,
      isActive: true,
      ...(familyId === "substack" && detectedHandle ? { subtarget: detectedHandle } : {}),
    };
    return { signedIn: true, accounts: [account] };
  }

  async start(input: PublishJob): Promise<readonly ActiveDeliveryRun[]> {
    if (!validTargetEditions(input)) throw new Error("Check the selected account and article version for each destination.");
    const locked = hasTargetEditions(input);
    const job = locked ? structuredClone(input) : input;
    await this.ready;
    if (locked && ((!job.directXArticles && job.targets.some((target) => target.channel === "x-article")) ||
      this.runs.some((run) => run.job.jobId === job.jobId))) throw new Error("Check the existing delivery in Studio.");
    if (job.directXArticles !== undefined) {
      if (!validDirectArticles(job)) throw new Error("Check the selected X accounts in Studio.");
      const scope = { cityHost: job.cityHost, ...(job.cityDid ? { cityDid: job.cityDid } : {}), viewerDid: job.authorDid };
      if (this.runs.some((run) => run.job.jobId === job.jobId) || job.targets.some((target) =>
        target.channel === "x-article" && inspectPastArticles(this.runs, scope, job, target.expectedHandle ?? "").blocked
      )) throw new Error("Check the existing X draft before starting another delivery.");
    }
    if (job.automatic && !canQueueFill(this.runs, job)) return this.runs;
    const queued = enqueueJob(this.runs, job, Date.now());
    if (this.activeTask) {
      const { ref } = this.activeTask;
      const tabId = openTabId(this.locate(ref)?.state);
      if (tabId !== undefined && queued.staleTabIds.includes(tabId)) this.interrupt(ref.runId, ref.targetId);
    }
    this.commit(queued.runs);
    for (const tabId of queued.staleTabIds) await this.closeTab(tabId);
    this.pump();
    return this.runs;
  }

  async retryTarget(
    ref: DeliveryTargetRef,
    options?: { readonly ignoreExpectedHandle?: boolean; readonly nextChannel?: ChannelId },
  ): Promise<readonly ActiveDeliveryRun[]> {
    await this.ready;
    const found = this.locate(ref);
    if (!found || found.run.paused || found.run.job.automatic || found.state?.state === "running" || isTargetDone(found.state)) return this.runs;
    if (found.target.edition && (options?.ignoreExpectedHandle || options?.nextChannel)) return this.runs;
    const article = found.target.channel === "x-article";
    if (found.run.job.directXArticles && (article || options?.nextChannel === "x-article")) {
      if (options?.nextChannel) return this.runs;
      if (found.state?.state === "stopped" && !targetArticleUrl(found.target, found.state) &&
        !stoppedBeforeArticleCreate(found.state) &&
        (found.state.code === "save-pending" || found.state.code === "dom-changed" || found.state.code === "tab-closed")) {
        this.commit(patchTarget(this.runs, ref, {
          ...found.state, detail: "Check X Drafts before resuming this account in Studio.",
        }));
        return this.runs;
      }
    }
    if ((article || found.target.edition) && found.state?.state === "draft-ready") return this.focusTargetTab(ref);
    if (article && found.state?.state === "stopped" && found.state.code === "save-pending" && options?.nextChannel) return this.runs;
    this.interrupt(ref.runId, ref.targetId);
    const ignoreHandle = options?.ignoreExpectedHandle && !article && options.nextChannel !== "x-article";
    if (ignoreHandle || options?.nextChannel) {
      this.commit(
        patchRun(this.runs, ref.runId, (run) => ({
          ...run,
          job: {
            ...run.job,
            targets: run.job.targets.map((target) => {
              if (target.id !== ref.targetId) return target;
              const { expectedHandle, ...rest } = target;
              return {
                ...rest,
                ...(ignoreHandle || !expectedHandle ? {} : { expectedHandle }),
                ...(options.nextChannel ? { channel: options.nextChannel } : {}),
              };
            }),
          },
        })),
      );
    }
    const next = options?.nextChannel ? { state: "queued" as const } : retryState(found.target, found.state);
    this.commit(patchTarget(this.runs, ref, next));
    if (openTabId(next) === undefined && !targetArticleUrl(found.target, found.state)) {
      await this.closeTab(openTabId(found.state));
    }
    this.pump();
    return this.runs;
  }

  async skipTarget(ref: DeliveryTargetRef): Promise<readonly ActiveDeliveryRun[]> {
    await this.ready;
    const found = this.locate(ref);
    if (!found || isTargetDone(found.state)) return this.runs;
    this.interrupt(ref.runId, ref.targetId);
    this.commit(patchTarget(this.runs, ref, { state: "skipped" }));
    if (!targetArticleUrl(found.target, found.state)) await this.closeTab(openTabId(found.state));
    this.pump();
    return this.runs;
  }

  private interrupt(runId: string, targetId?: string): void {
    const matches = (ref: DeliveryTargetRef): boolean =>
      ref.runId === runId && (targetId === undefined || ref.targetId === targetId);
    if (this.pendingFocus && matches(this.pendingFocus.ref)) this.pendingFocus = undefined;
    if (this.activeTask && matches(this.activeTask.ref)) this.activeTask.controller.abort();
  }

  async pauseRun(runId: string): Promise<readonly ActiveDeliveryRun[]> {
    await this.ready;
    const run = this.runs.find((item) => item.job.jobId === runId);
    if (!run || run.paused) return this.runs;
    this.interrupt(runId);
    this.commit(pauseDelivery(this.runs, runId));
    for (const state of Object.values(run.states)) {
      if (state.state === "running" && !state.draftUrl) await this.closeTab(state.tabId);
    }
    this.pump();
    return this.runs;
  }

  async endRun(runId: string): Promise<readonly ActiveDeliveryRun[]> {
    await this.ready;
    const run = this.runs.find((item) => item.job.jobId === runId);
    if (!run) return this.runs;
    this.interrupt(runId);
    this.commit(this.runs.filter((item) => item !== run));
    for (const state of Object.values(run.states)) {
      if ((state.state === "stopped" && state.code === "save-pending") ||
        (state.state === "running" && state.draftUrl)) continue;
      await this.closeTab(openTabId(state));
    }
    this.pump();
    return this.runs;
  }

  private async focusAndRestore(ref: DeliveryTargetRef, signal: AbortSignal): Promise<void> {
    const found = this.locate(ref);
    if (!found || found.run.paused || found.run.job.automatic || found.state?.state !== "draft-ready") return;
    const { target, state } = found;
    const { draftUrl } = state;
    let tabId = state.tabId;
    const adapter = getComposerAdapter(target.channel);
    const expected = target.edition ? editionAccount(target) : normalizeChannelHandle(target.channel, target.expectedHandle ?? state.activeHandle);
    const saved = targetArticleUrl(target, state);
    try {
      if (target.channel === "x-article") {
        if (!saved || !adapter) throw new AdapterStopError("Check this article and its original X account.", "account-mismatch");
        const job = jobForTarget(found.run.job, target);
        const verify = (id: number) => verifySavedXArticle(id, saved, job, target, resolveTargetOverride(job, target));
        const old = tabId !== undefined ? await chrome.tabs.get(tabId).catch(() => undefined) : undefined;
        if (signal.aborted || this.locate(ref)?.state !== state) return;
        if (tabId !== undefined && xArticleUrl(old?.url) === saved) {
          const seen = await waitForActiveHandle(tabId, () => true, READ_ONLY_HANDLE_WAIT_MS, signal, true);
          if (normalizeChannelHandle(target.channel, seen).toLowerCase() === expected.toLowerCase()) {
            await verify(tabId);
            if (signal.aborted || this.locate(ref)?.state !== state) return;
            if (this.browserAccount.get("x")?.toLowerCase() === expected.toLowerCase()) {
              await chrome.tabs.update(tabId, { active: true });
              return;
            }
          } else {
            tabId = undefined;
          }
        } else if (!old || old.url !== X_HOME) {
          tabId = undefined;
        }
        if (signal.aborted || this.locate(ref)?.state !== state) return;
        this.commit(patchTarget(this.runs, ref, {
          state: "running", uploaded: 0, total: 1, draftUrl: saved,
          ...(tabId === undefined ? {} : { tabId }),
        }));
        if (tabId === undefined) tabId = await this.openTargetTab(ref, X_HOME, signal);
        else if (old?.url !== X_HOME) await navigateTabAndWait(tabId, X_HOME, 20000, signal);
        await this.enterArticle(tabId, target, adapter, saved, signal);
        await verify(tabId);
        if (signal.aborted || this.locate(ref)?.state?.state !== "running") return;
        this.commit(patchTarget(this.runs, ref, { ...state, tabId }));
        return;
      }
      if (tabId === undefined && target.edition) return;
      if (tabId === undefined) throw new AdapterStopError("The tab is closed.", "tab-closed");
      if (target.edition && adapter && !adapter.switchAccount) {
        await this.useExpectedAccount(adapter, target, tabId, draftUrl, signal);
        if (signal.aborted || this.locate(ref)?.state !== state) return;
      }
      const tab = await chrome.tabs.update(tabId, { active: true });
      if (signal.aborted) return;
      if (tab?.windowId !== undefined) {
        await chrome.windows?.update(tab.windowId, { focused: true }).catch(() => {});
      }
      if (signal.aborted || !adapter?.switchAccount || !expected) return;
      const family = familyOfChannel(target.channel);
      const live = await waitForActiveHandle(tabId, () => true, 0, signal);
      if (signal.aborted || this.locate(ref)?.state !== state) return;
      const matches = (handle: string | undefined): boolean =>
        normalizeChannelHandle(target.channel, handle)?.toLowerCase() === expected.toLowerCase();
      const sameAccount = matches(live) && matches(this.browserAccount.get(family));
      if (target.channel === "x" || target.channel === "x-long") {
        const current = await readXPostEditor(tabId, draftUrl, expected);
        if (signal.aborted || this.locate(ref)?.state !== state) return;
        if (sameAccount && !current) {
          throw new AdapterStopError("The X composer is empty. Check the draft before retrying.", "dom-changed");
        }
        if (!sameAccount && current && current !== state.composerDigest) {
          throw new AdapterStopError("This draft was edited in X. Save your edits before switching accounts.", "dom-changed");
        }
      }
      if (sameAccount) return;

      this.commit(patchTarget(this.runs, ref, { state: "running", uploaded: 0, total: 1, tabId }));
      await navigateTabAndWait(tabId, FAMILY_SWITCH_URLS[family] ?? "https://x.com/home", 20000, signal);
      if (signal.aborted) return;
      if (!(await adapter.switchAccount(tabId, expected, signal))) {
        throw new Error(`Couldn’t switch back to @${expected}. Switch in X, then retry.`);
      }
      if (signal.aborted) return;
      this.browserAccount.set(family, expected);
      await this.fillTarget(ref, signal, tabId);
    } catch (error) {
      if (signal.aborted) return;
      const open = await this.liveTabId(tabId);
      if (signal.aborted || this.locate(ref)?.state?.state === "published") return;
      if (target.edition && target.channel !== "x-article" && this.locate(ref)?.state === state) {
        this.commit(patchTarget(this.runs, ref, interruptedState(target, state)));
        return;
      }
      this.commit(patchTarget(this.runs, ref, {
        state: "stopped",
        code: error instanceof AdapterStopError ? error.code : open === undefined ? "tab-closed" : "account-mismatch",
        detail: error instanceof Error ? error.message : "Check the active account and retry.",
        ...(saved ? { draftUrl: saved } : {}),
        ...(open === undefined ? {} : { tabId: open }),
      }));
    }
  }

  async focusTargetTab(ref: DeliveryTargetRef): Promise<readonly ActiveDeliveryRun[]> {
    await this.ready;
    const state = this.locate(ref)?.state;
    if (state?.state === "draft-ready") {
      this.pendingFocus = { ref, tabId: state.tabId };
      this.pump();
      await this.settled();
    }
    return this.runs;
  }

  async inspectTargetTab(ref: DeliveryTargetRef): Promise<readonly ActiveDeliveryRun[]> {
    await this.ready;
    const prior = this.locate(ref)?.state;
    if (prior?.state === "draft-ready" && prior.inspection) {
      const { inspection: previous, ...fresh } = prior;
      this.commit(patchTarget(this.runs, ref, fresh));
    }
    await this.focusTargetTab(ref);
    const found = this.locate(ref);
    if (!found || found.state?.state !== "draft-ready" || found.state.tabId === undefined || !this.captureInspection) {
      return this.runs;
    }
    const inspection = await this.captureInspection({
      tabId: found.state.tabId,
      channel: found.target.channel,
      draftId: found.target.edition?.draftId ?? found.run.job.draftId,
      draftUrl: found.state.draftUrl,
      ...(found.state.activeHandle ? { activeHandle: found.state.activeHandle } : {}),
    }).catch(() => undefined);
    const latest = this.locate(ref);
    if (inspection && latest?.state === found.state &&
        inspection.draftId === (found.target.edition?.draftId ?? found.run.job.draftId) &&
        inspection.channel === found.target.channel && inspection.draftUrl === found.state.draftUrl &&
        inspection.activeHandle === found.state.activeHandle) {
      this.commit(patchTarget(this.runs, ref, { ...latest.state, inspection }));
    }
    return this.runs;
  }

  async handleTabActivated(tabId: number): Promise<void> {
    await this.ready;
    const ref = findTargetByTab(this.runs, tabId);
    if (!ref || this.locate(ref)?.state?.state !== "draft-ready") return;
    if (this.activeTask?.ref.runId === ref.runId && this.activeTask.ref.targetId === ref.targetId) return;
    const tab = await chrome.tabs.get(tabId).catch(() => undefined);
    if (!tab || tab.active === false || openTabId(this.locate(ref)?.state) !== tabId) return;
    await this.focusTargetTab(ref);
  }

  private async probeTabPublishedPermalink(
    tabId: number | undefined,
    channel: ChannelId,
    expected: string | undefined,
    observed: string | undefined,
  ): Promise<string | undefined> {
    if (tabId === undefined || !chrome.scripting?.executeScript) return undefined;
    const frames = await chrome.scripting
      .executeScript({
        target: { tabId },
        world: "MAIN",
        func: probePublishedPermalinkMainWorld,
      })
      .catch(() => undefined);
    const candidates = frames?.[0]?.result;
    if (!Array.isArray(candidates)) return undefined;
    for (const item of candidates) {
      if (typeof item !== "string") continue;
      const hit = receiptPermalink(channel, item, expected, observed);
      if (hit) return hit;
    }
    return undefined;
  }

  async confirmTargetPublished(
    ref: DeliveryTargetRef,
    explicitUrl?: string,
  ): Promise<readonly ActiveDeliveryRun[]> {
    await this.ready;
    const found = this.locate(ref);
    if (!found || found.run.paused || found.state?.state !== "draft-ready") return this.runs;
    const tabId = openTabId(found.state);
    const tab = tabId === undefined ? undefined : await chrome.tabs.get(tabId).catch(() => undefined);
    const candidate = explicitUrl?.trim() || (familyOfChannel(found.target.channel) === "x" ? undefined : tab?.url);
    const expected =
      found.target.channel === "substack"
        ? resolveTargetOverride(found.run.job, found.target)?.destinationSubtarget
        : found.target.expectedHandle;
    let publishedUrl = candidate
      ? receiptPermalink(found.target.channel, candidate, expected, found.state.activeHandle)
      : undefined;
    if (!publishedUrl && !explicitUrl?.trim()) {
      publishedUrl = await this.probeTabPublishedPermalink(
        tabId,
        found.target.channel,
        expected,
        found.state.activeHandle,
      );
    }
    if (publishedUrl && this.locate(ref)?.state === found.state) {
      await this.recordPublished(ref, publishedUrl);
    }
    return this.runs;
  }

  async handleTabUpdated(tabId: number, url: string | undefined): Promise<void> {
    await this.ready;
    const ref = url ? findTargetByTab(this.runs, tabId) : undefined;
    const found = ref ? this.locate(ref) : undefined;
    if (!url || !ref || !found || found.state?.state !== "draft-ready") return;
    if (found.run.paused || familyOfChannel(found.target.channel) === "x") return;
    const expected =
      found.target.channel === "substack"
        ? resolveTargetOverride(found.run.job, found.target)?.destinationSubtarget
        : found.target.expectedHandle;
    const matched = receiptPermalink(found.target.channel, url, expected, found.state.activeHandle);
    if (matched && this.locate(ref)?.state === found.state) await this.recordPublished(ref, matched);
  }

  async handleTabRemoved(tabId: number): Promise<void> {
    await this.ready;
    const ref = findTargetByTab(this.runs, tabId);
    const found = ref ? this.locate(ref) : undefined;
    if (!ref || !found?.state) return;
    this.interrupt(ref.runId, ref.targetId);
    this.commit(patchTarget(this.runs, ref, interruptedState(found.target, found.state)));
    this.pump();
  }

  private async restore(load: (() => Promise<readonly ActiveDeliveryRun[]>) | undefined): Promise<void> {
    if (!load) return;
    const saved = await load().catch(() => []);
    if (!saved.length) return;
    const restored: ActiveDeliveryRun[] = [];
    for (const run of saved) {
      const states = { ...run.states };
      for (const target of run.job.targets) {
        const state = states[target.id];
        if (!state) continue;
        const tabId = await this.liveTabId(openTabId(state));
        if (state.state === "running" || (openTabId(state) !== undefined && tabId === undefined)) {
          states[target.id] = interruptedState(target, state, tabId);
        }
      }
      restored.push({ ...run, states });
    }
    this.commit(restored);
  }

  private commit(runs: readonly ActiveDeliveryRun[]): void {
    const snapshot = withWaitReasons(runs);
    this.runs = snapshot;
    if (this.saveRuns) {
      this.saving = this.saving.then(() => this.saveRuns?.(snapshot)).then(() => true, () => false);
    }
    this.onRunsChanged?.(snapshot);
  }

  private locate(ref: DeliveryTargetRef):
    | { readonly run: ActiveDeliveryRun; readonly target: DeliveryTarget; readonly state: ChannelRunState | undefined }
    | undefined {
    const run = this.runs.find((item) => item.job.jobId === ref.runId);
    const target = run?.job.targets.find((item) => item.id === ref.targetId);
    return run && target ? { run, target, state: run.states[target.id] } : undefined;
  }

  private async liveTabId(tabId: number | undefined): Promise<number | undefined> {
    if (tabId === undefined) return undefined;
    return (await chrome.tabs.get(tabId).catch(() => undefined))?.id;
  }

  private async closeTab(tabId: number | undefined): Promise<void> {
    if (tabId !== undefined) await chrome.tabs.remove(tabId).catch(() => {});
  }

  private pump(): void {
    this.pumping ??= this.drain().finally(() => {
      this.pumping = null;
      if (nextFillable(this.runs) || this.pendingFocus) this.pump();
    });
  }

  private async savedSnapshot(): Promise<boolean> {
    return withDeadline(this.saving, 5000, new Error("Saving the delivery timed out.")).catch(() => false);
  }

  async settled(): Promise<void> {
    await this.ready;
    while (this.pumping) await this.pumping;
    await this.savedSnapshot();
  }

  private async perform(ref: DeliveryTargetRef, focusing: boolean): Promise<void> {
    const controller = new AbortController();
    this.activeTask = { ref, controller };
    const { signal } = controller;
    const interrupted = new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
    const execute = async (): Promise<void> => {
      const found = this.locate(ref);
      if (!found || found.run.paused) return;
      if (focusing && articleSaveWait(this.runs, found.run, found.target)) return;
      if (!validTargetEditions(found.run.job) ||
        (this.canRun && !await checkAuthorization(found.run.job, this.canRun).catch(() => false))) {
        if (!signal.aborted) await this.pauseRun(ref.runId);
        return;
      }
      if (signal.aborted) return;
      if (focusing) await this.focusAndRestore(ref, signal);
      else await this.fillTarget(ref, signal);
    };
    const keepAlive = setInterval(() => {
      void chrome.runtime?.getPlatformInfo?.().catch(() => {});
    }, KEEP_ALIVE_MS);
    try {
      await Promise.race([execute(), interrupted]);
    } finally {
      clearInterval(keepAlive);
      this.activeTask = undefined;
    }
  }

  private async drain(): Promise<void> {
    let first: DeliveryTargetRef | undefined;
    let last: DeliveryTargetRef | undefined;
    for (let ref = nextFillable(this.runs); ref; ref = nextFillable(this.runs)) {
      last = ref;
      await this.perform(ref, false);
      if (!first && this.locate(ref)?.state?.state === "draft-ready") first = ref;
    }
    const requested = this.pendingFocus;
    this.pendingFocus = undefined;
    if (requested && openTabId(this.locate(requested.ref)?.state) === requested.tabId) {
      await this.perform(requested.ref, true);
    } else if (first && first !== last) {
      await this.perform(first, true);
    }
  }

  private async recordPublished(ref: DeliveryTargetRef, publishedUrl: string): Promise<void> {
    const found = this.locate(ref);
    if (!found || found.run.paused || found.state?.state !== "draft-ready") return;
    if (found.run.job.automatic && !inferHandleFromPublishedUrl(found.target.channel, publishedUrl)) return;
    const { run, target, state } = found;
    const job = jobForTarget(run.job, target);
    if (this.canRun && !await checkAuthorization(run.job, this.canRun).catch(() => false)) return;
    if (this.locate(ref)?.state !== state || this.locate(ref)?.run.paused) return;
    const activeHandle =
      (state && "activeHandle" in state ? state.activeHandle : undefined) ??
      inferHandleFromPublishedUrl(target.channel, publishedUrl) ??
      (target.expectedHandle || this.handleCache.get(target.channel)?.handle);
    if (activeHandle) {
      this.rememberDetectedHandle(target.channel, activeHandle);
    }
    const published: ChannelRunState = {
      state: "published",
      publishedUrl,
      ...(activeHandle ? { activeHandle } : {}),
    };
    this.commit(
      patchRun(patchTarget(this.runs, ref, published), ref.runId, (item) => ({
        ...item,
        ...(canonicalTargetId(job) === target.id ? { canonicalUrl: publishedUrl } : {}),
      })),
    );

    const adapter = getComposerAdapter(target.channel);
    const override = resolveTargetOverride(job, target);
    const delivery = resolveDeliveryForChannel(target.channel, job.work, {
      ...(override ? { override } : {}),
      ...(run.canonicalUrl ? { canonicalUrl: run.canonicalUrl } : {}),
      ...(adapter?.preferredAspect ? { preferredAspect: adapter.preferredAspect } : {}),
      ...(adapter?.maxSegmentChars ? { maxSegmentChars: adapter.maxSegmentChars } : {}),
      ...(adapter?.maxMediaPerSegment ? { maxMediaPerSegment: adapter.maxMediaPerSegment } : {}),
    });
    const excerpt = (delivery.kind === "thread" ? delivery.segments.map((item) => item.text).join(" ")
      : delivery.kind === "article" ? delivery.lead ?? delivery.plainText
      : delivery.kind === "carousel" ? delivery.caption : delivery.description).slice(0, 200);
    const receipt = await this.onReceipt({
      cityHost: job.cityHost,
      ...(job.cityDid ? { cityDid: job.cityDid } : {}),
      viewerDid: job.authorDid,
      draftId: job.draftId,
      ...(target.edition ? { edition: await receiptEdition(target.edition, override) } : run.noteKey ? { noteKey: run.noteKey } : {}),
      title: delivery.title || workTitle(job.work) || "Published Post",
      excerpt,
      channel: target.channel,
      publishedUrl,
      ...(activeHandle ? { activeHandle } : {}),
      ...(job.entityId ? { entityId: job.entityId } : {}),
      owner: job.owner ?? resolveEntityOwner(job.entityId),
      ...(job.eventId ? { eventId: job.eventId } : {}),
      ...(job.sourceRefs ? { sourceRefs: job.sourceRefs } : {}),
      ...(job.workKind ? { workKind: job.workKind } : {}),
      ...(job.creator?.length ? { creator: job.creator } : {}),
      ...(job.creditText ? { creditText: job.creditText } : {}),
      archiveDraftWhenComplete: false,
      publishedAt: Date.now(),
    });
    this.commit(
      patchRun(
        patchTarget(this.runs, ref, { ...published, noteKey: receipt.noteKey }),
        ref.runId,
        (item) => target.edition ? { ...item, receiptCount: item.receiptCount + 1 }
          : { ...item, noteKey: receipt.noteKey, receiptCount: receipt.receiptCount },
      ),
    );
    this.pump();
  }

  private async openTargetTab(ref: DeliveryTargetRef, url: string, signal: AbortSignal): Promise<number> {
    const tab = await chrome.tabs.create({ url, active: false });
    if (tab.id === undefined) throw new Error("Couldn’t open target tab.");
    if (signal.aborted) {
      await this.closeTab(tab.id);
      signal.throwIfAborted();
    }
    const state = this.locate(ref)?.state;
    if (state?.state !== "running") {
      await this.closeTab(tab.id);
      throw new Error("The draft is no longer active.");
    }
    this.commit(patchTarget(this.runs, ref, { ...state, tabId: tab.id }));
    const tabIds: [number] = [tab.id];
    const run = this.locate(ref)?.run;
    const joined =
      run?.tabGroupId === undefined
        ? undefined
        : await chrome.tabs.group({ groupId: run.tabGroupId, tabIds }).catch(() => undefined);
    if (!signal.aborted && joined === undefined) {
      const tabGroupId = await chrome.tabs.group({ tabIds });
      const title = run ? workTitle(run.job.work).slice(0, TAB_GROUP_TITLE_CHARS) : "";
      await chrome.tabGroups.update(tabGroupId, { title: title || "ZuPost", color: "blue" });
      if (!signal.aborted) this.commit(patchRun(this.runs, ref.runId, (item) => ({ ...item, tabGroupId })));
    }
    return tab.id;
  }

  private async useExpectedAccount(
    adapter: ComposerAdapter,
    target: DeliveryTarget,
    tabId: number,
    composeUrl: string,
    signal: AbortSignal,
  ): Promise<void> {
    const expected = target.edition ? editionAccount(target) : normalizeChannelHandle(target.channel, target.expectedHandle);
    if (!expected || (!target.edition && !needsOwnBrowserAccount(target.channel))) return;
    const family = familyOfChannel(target.channel);
    const seen = await waitForActiveHandle(
      tabId,
      () => true,
      adapter.switchAccount ? SWITCHABLE_HANDLE_WAIT_MS : READ_ONLY_HANDLE_WAIT_MS,
      signal,
      target.channel === "x-article",
    );
    signal.throwIfAborted();
    const active = normalizeChannelHandle(target.channel, seen);
    if (active && active.toLowerCase() === expected.toLowerCase()) {
      this.browserAccount.set(family, expected);
      return;
    }
    if (!active && !adapter.switchAccount && !target.edition) return;
    if (await adapter.switchAccount?.(tabId, expected, signal)) {
      signal.throwIfAborted();
      this.browserAccount.set(family, expected);
      if (target.channel === "x-article" && target.xDelegated) return;
      await navigateTabAndWait(tabId, composeUrl, 20000, signal);
      return;
    }
    const mismatchLabel = active ? `@${active}` : "another account";
    throw new AdapterStopError(
      `${adapter.label} is signed in as ${mismatchLabel}, not @${expected}. Switch to @${expected} in the browser, then retry.`,
      "account-mismatch",
      active || undefined,
    );
  }

  private async enterArticle(
    tabId: number,
    target: DeliveryTarget,
    adapter: ComposerAdapter,
    destination: string,
    signal: AbortSignal,
  ): Promise<void> {
    await waitForTabComplete(tabId, 20000, signal);
    signal.throwIfAborted();
    await chrome.tabs.update(tabId, { active: true });
    await this.useExpectedAccount(adapter, target, tabId, X_HOME, signal);
    if (target.xDelegated) {
      const expected = normalizeChannelHandle(target.channel, target.expectedHandle);
      if (!await followDelegateArticles(tabId, expected, destination, signal)) {
        throw new AdapterStopError(
          xArticleUrl(destination) ? "Open the original draft in the delegated account’s Articles list."
            : "Check Articles in the delegated account. No new article was created.",
          xArticleUrl(destination) ? "save-pending" : "account-mismatch",
        );
      }
    } else {
      await requireArticleAccount(tabId, target, signal);
      await navigateTabAndWait(tabId, destination, 20000, signal);
    }
    await requireArticleAccount(tabId, target, signal);
    if (xArticleUrl(destination) && xArticleUrl((await chrome.tabs.get(tabId)).url) !== destination) {
      throw new AdapterStopError("The saved article didn’t open. Check it in X before retrying.");
    }
  }

  private async fillTarget(ref: DeliveryTargetRef, signal: AbortSignal, reuseTabId?: number): Promise<void> {
    const found = this.locate(ref);
    if (!found) return;
    const { target } = found;
    const adapter = getComposerAdapter(target.channel);
    const article = target.channel === "x-article";
    const resumeArticleUrl = targetArticleUrl(target, found.state) ?? target.original?.url;
    let articleUrl = resumeArticleUrl;
    const reference = () => articleUrl ? { draftUrl: articleUrl } : {};
    const stop = (state: Omit<Extract<ChannelRunState, { readonly state: "stopped" }>, "state">): void =>
      this.commit(patchTarget(this.runs, ref, { state: "stopped", ...reference(), ...state }));
    if (target.original && (!article || target.original.url !== resumeArticleUrl || xArticleUrl(resumeArticleUrl) !== resumeArticleUrl ||
        this.runs.some((run) => run.job.targets.some((other) =>
          (run.job.jobId !== ref.runId || other.id !== ref.targetId) &&
          targetArticleUrl(other, run.states[other.id]) === resumeArticleUrl)))) {
      stop({ code: "save-pending", detail: "Check the original X draft before continuing." });
      return;
    }
    if (article && !X_HANDLE.test(target.expectedHandle?.trim() ?? "")) {
      stop({ code: "account-mismatch", detail: "Select the X account for this article." });
      return;
    }
    if (!adapter) {
      stop({ code: "dom-changed", detail: `No adapter registered for ${target.channel}.` });
      return;
    }
    const previousTab = resumeArticleUrl ? openTabId(found.state) : undefined;
    if (reuseTabId === undefined) this.commit(patchTarget(this.runs, ref, {
      state: "running", uploaded: 0, total: 1, ...reference(),
      ...(previousTab === undefined ? {} : { tabId: previousTab }),
    }));
    const granted = await hasChannelHostPermissions([target.channel]);
    if (signal.aborted) return;
    if (!granted) {
      stop({ code: "not-signed-in", detail: `Allow site access for ${adapter.label} and retry.` });
      return;
    }

    let tabId: number | undefined;
    try {
      const job = jobForTarget((this.locate(ref)?.run ?? found.run).job, target);
      if (target.edition && !await this.savedSnapshot()) {
        throw new AdapterStopError("ZuPost couldn’t save this version. Check local storage and retry.", "dom-changed");
      }
      signal.throwIfAborted();
      const override = resolveTargetOverride(job, target);
      const composeUrl = buildComposeUrl(adapter, job, override);
      const manualArticle = article && !job.automatic;
      const existing = previousTab === undefined ? undefined : await chrome.tabs.get(previousTab).catch(() => undefined);
      signal.throwIfAborted();
      const reuseArticle = manualArticle && previousTab !== undefined && xArticleUrl(existing?.url) === resumeArticleUrl;
      if (reuseArticle) {
        tabId = previousTab;
        const home = await chrome.tabs.create({ url: X_HOME, active: false });
        if (home.id === undefined) throw new AdapterStopError("Check your signed-in account in X.", "save-pending");
        try {
          await waitForTabComplete(home.id, 20000, signal);
          if (target.xDelegated && !await restoreXDelegate(home.id, normalizeChannelHandle(target.channel, target.expectedHandle), signal)) {
            throw new AdapterStopError("Check the delegated account in X.", "save-pending");
          }
          await requireArticleAccount(home.id, target, signal);
        } catch (error) {
          if (error instanceof AdapterStopError) {
            throw new AdapterStopError("The signed-in X account changed. Return to this article’s account before retrying.", "save-pending");
          }
          throw error;
        } finally {
          await this.closeTab(home.id);
        }
      } else if (reuseTabId !== undefined) {
        tabId = reuseTabId;
        await navigateTabAndWait(tabId, composeUrl, 20000, signal);
      } else {
        tabId = await this.openTargetTab(ref, manualArticle ? X_HOME : composeUrl, signal);
      }
      if (signal.aborted) return;
      const filling = tabId;
      if (this.locate(ref)?.state?.state !== "running") {
        await this.closeTab(filling);
        return;
      }
      const report = (uploaded: number, total: number): void => {
        if (signal.aborted || this.locate(ref)?.state?.state !== "running") return;
        this.commit(patchTarget(this.runs, ref, { state: "running", uploaded, total, tabId: filling, ...reference() }));
      };
      report(0, 1);

      if (manualArticle && !reuseArticle) {
        await this.enterArticle(filling, target, adapter, resumeArticleUrl ?? composeUrl, signal);
      } else {
        await waitForTabComplete(filling, 20000, signal);
        signal.throwIfAborted();
        await chrome.tabs.update(filling, { active: true });
      }
      signal.throwIfAborted();
      const images = new Map<string, File>();
      if (job.automatic) {
        if (job.work.kind !== "article") throw new Error("Expected an article.");
        const media = [job.work.cover, ...job.work.figures.flatMap((f) => [f.asset, ...(f.gallery ?? [])])];
        for (const asset of media) {
          if (!asset || images.has(asset.cid)) continue;
          signal.throwIfAborted();
          const bytes = this.readOriginalImage ? await withDeadline(
            this.readOriginalImage(job.automatic.tab, asset.cid), MEDIA_READ_MS, new Error("The image from Post timed out."),
          ) : undefined;
          if (!bytes?.byteLength || (asset.size && bytes.byteLength !== asset.size))
            throw new Error("Check images in Post.");
          images.set(asset.cid, new File([new Uint8Array(bytes)], asset.name, { type: asset.mime }));
        }
        const handle = await waitForActiveHandle(filling, () => true, READ_ONLY_HANDLE_WAIT_MS, signal);
        const expected = normalizeChannelHandle(target.channel, target.expectedHandle);
        const [session] = await this.probeSessions([target.channel]);
        if (
          !matchesAccount(target, session) ||
          normalizeChannelHandle(target.channel, handle).toLowerCase() !== expected.toLowerCase()
        ) {
          throw new AdapterStopError(
            "Check the signed-in account before preparing this draft.",
            "account-mismatch",
            handle,
          );
        }
        if (!this.stillCurrent || !await checkAuthorization(job, this.stillCurrent) || this.locate(ref)?.state?.state !== "running") {
          throw new AdapterStopError(
            "The draft or its settings changed. Check the current version in Post.",
            "dom-changed",
          );
        }
      } else if (!article) {
        await this.useExpectedAccount(adapter, target, filling, composeUrl, signal);
      }
      if ((article && !manualArticle) || reuseArticle) await requireArticleAccount(filling, target, signal);
      if (signal.aborted || this.locate(ref)?.state?.state !== "running") return;

      const onArticleOpened = (raw: string): void => {
        const state = this.locate(ref)?.state;
        if (signal.aborted || state?.state !== "running" || state.tabId !== filling) return;
        const opened = xArticleUrl(raw);
        if (!opened || (articleUrl && articleUrl !== opened)) {
          throw new AdapterStopError("The X article changed. Check the original draft.", "save-pending");
        }
        if (this.runs.some((run) => run.job.targets.some((other) =>
          (run.job.jobId !== ref.runId || other.id !== ref.targetId) && targetArticleUrl(other, run.states[other.id]) === opened))) {
          throw new AdapterStopError("This X article is already assigned to another draft. Check the account.", "save-pending");
        }
        if (state.draftUrl === opened) return;
        articleUrl = opened;
        this.commit(patchTarget(this.runs, ref, { ...state, draftUrl: articleUrl }));
      };
      const canonicalUrl = this.locate(ref)?.run.canonicalUrl;
      const res = await adapter.fillDraft({
        tabId: filling,
        job,
        target,
        override,
        signal,
        ...(article ? { onArticleOpened } : {}),
        ...(resumeArticleUrl ? { resumeArticleUrl } : {}),
        ...(canonicalUrl ? { canonicalUrl } : {}),
        resolveAsset: async (asset, aspect) => {
          if (job.automatic) {
            const image = images.get(asset.cid);
            if (!image) throw new Error("Check images in Post.");
            return image;
          }
          signal.throwIfAborted();
          const file = resolveAssetToFile(asset, aspect, this.readBlobBytes ? { readBlobBytes: this.readBlobBytes } : undefined);
          if (!article) return file;
          return withDeadline(file, MEDIA_READ_MS, new AdapterStopError("An article image timed out. Retry to check the draft."));
        },
        reportProgress: report,
      });

      if (signal.aborted) return;
      const expected = normalizeChannelHandle(target.channel, target.expectedHandle);
      const actual = normalizeChannelHandle(target.channel, res.activeHandle);
      if ((article || adapter.switchAccount || (target.edition && needsOwnBrowserAccount(target.channel))) &&
        expected && actual && expected.toLowerCase() !== actual.toLowerCase()) {
        throw new AdapterStopError(`Expected @${expected}, but ${adapter.label} is using @${actual}.`, "account-mismatch", actual);
      }
      if (article) {
        if (!actual) throw new AdapterStopError("X didn’t confirm this article’s account.", "account-mismatch");
        await requireArticleAccount(filling, target, signal);
        onArticleOpened(res.draftUrl);
        const retained = await this.savedSnapshot();
        if (signal.aborted || this.locate(ref)?.state?.state !== "running") return;
        if (!retained) {
          throw new AdapterStopError("ZuPost couldn’t keep this draft address. Leave the article open and retry.", "save-pending");
        }
      }
      if (res.activeHandle) {
        this.rememberDetectedHandle(target.channel, res.activeHandle);
        if (actual) this.browserAccount.set(familyOfChannel(target.channel), actual);
      }
      const post = target.channel === "x" || target.channel === "x-long";
      const composerDigest = post ? await readXPostEditor(filling, res.draftUrl, expected ?? actual ?? "") : undefined;
      if (signal.aborted || this.locate(ref)?.state?.state !== "running") return;
      if (post && !composerDigest) throw new AdapterStopError("X did not keep this draft.", "dom-changed");
      const finalDraftUrl = articleUrl ?? res.draftUrl;
      const inspection = this.captureInspection
        ? await this.captureInspection({
            tabId: filling,
            channel: target.channel,
            draftId: job.draftId,
            draftUrl: finalDraftUrl,
            ...(res.activeHandle ? { activeHandle: res.activeHandle } : {}),
          }).catch(() => undefined)
        : undefined;
      if (signal.aborted || this.locate(ref)?.state?.state !== "running") return;
      this.commit(
        patchTarget(this.runs, ref, {
          state: "draft-ready",
          ...(composerDigest ? { composerDigest } : {}),
          draftUrl: finalDraftUrl,
          tabId: filling,
          ...(res.activeHandle ? { activeHandle: res.activeHandle } : {}),
          ...(inspection ? { inspection } : {}),
        }),
      );
    } catch (err) {
      if (signal.aborted) return;
      const stopped = err instanceof AdapterStopError ? err : undefined;
      if (stopped?.activeHandle) this.rememberDetectedHandle(target.channel, stopped.activeHandle);
      const mismatch = stopped?.code === "account-mismatch" && !articleUrl;
      const openTab = mismatch ? undefined : await this.liveTabId(tabId);
      if (signal.aborted || this.locate(ref)?.state?.state !== "running") return;
      const closedByPerson = tabId !== undefined && openTab === undefined && !mismatch && stopped?.code !== "save-pending";
      stop({
        code: closedByPerson ? "tab-closed" : stopped?.code ?? "dom-changed",
        detail: err instanceof Error ? err.message : `Couldn’t prepare ${adapter.label} draft.`,
        ...(openTab !== undefined ? { tabId: openTab } : {}),
        ...(stopped?.activeHandle ? { activeHandle: stopped.activeHandle } : {}),
      });
      if (mismatch) await this.closeTab(tabId);
    }
  }
}
