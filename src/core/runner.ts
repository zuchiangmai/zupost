import type {
  ChannelId,
  ChannelOverride,
  ChannelRunState,
  ComposerAdapter,
  DeliveryTarget,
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
import {
  probePageActiveHandleMainWorld,
  probePublishedPermalinkMainWorld,
  runXAccountMenuMainWorld,
} from "../adapters/overseas-injectors.ts";
import { AdapterStopError, getComposerAdapter } from "../adapters/registry.ts";
import { matchesAccount } from "./auto-fill.ts";
import { resolveAssetToFile } from "./asset-resolver.ts";
import { hasChannelHostPermissions } from "./channel-permissions.ts";
import { FAMILY_LOGIN_URLS, FAMILY_SWITCH_URLS, normalizeChannelHandle } from "./channel-settings.ts";
import {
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
  withWaitReasons,
  workTitle,
} from "./delivery-run.ts";
import { PLATFORM_FAMILIES } from "./material-usage.ts";
import { navigateTabAndWait, waitForTabComplete } from "./scripting-deadline.ts";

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

function resolveTargetOverride(job: PublishJob, target: DeliveryTarget): ChannelOverride | undefined {
  const base = job.overrides?.[target.channel];
  const { destinationSubtarget } = target;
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
  private runs: readonly ActiveDeliveryRun[] = [];
  private pumping: Promise<void> | null = null;
  private restoringTask: Promise<void> | null = null;
  private readonly ready: Promise<void>;
  private readonly saveRuns: ((runs: readonly ActiveDeliveryRun[]) => Promise<void>) | undefined;
  private readonly handleCache = new Map<string, { readonly cookieFp: string; readonly handle: string }>();
  private readonly browserAccount = new Map<string, string>();
  private readonly onReceipt: (req: UpsertReceiptRequest) => Promise<{ readonly noteKey: string; readonly receiptCount: number }>;
  private readonly readBlobBytes: ((cid: string, origin: "archive" | "pod") => Promise<Uint8Array | undefined>) | undefined;

  constructor(callbacks: RunnerBridgeCallbacks) {
    this.readOriginalImage = callbacks.readOriginalImage;
    this.stillCurrent = callbacks.stillCurrent;
    this.onReceipt = callbacks.onReceipt;
    this.readBlobBytes = callbacks.readBlobBytes;
    this.saveRuns = callbacks.saveRuns;
    this.ready = this.restore(callbacks.loadRuns);
  }

  async getRuns(): Promise<readonly ActiveDeliveryRun[]> {
    await this.ready;
    return this.runs;
  }

  rememberDetectedHandle(channel: ChannelId, handle: string | undefined): void {
    const clean = (handle ?? "").trim().replace(/^@+/, "");
    if (!clean) return;
    const prev = this.handleCache.get(channel);
    this.handleCache.set(channel, { cookieFp: prev?.cookieFp ?? "live", handle: clean });
  }

  private async probeHandleFromOpenTab(channel: ChannelId, cookieFp: string): Promise<string | undefined> {
    const patterns = CHANNEL_TAB_PATTERNS[channel];
    if (patterns && chrome.tabs?.query && chrome.scripting?.executeScript) {
      try {
        const tabs = await chrome.tabs.query({ url: [...patterns] });
        for (const tab of tabs) {
          if (tab.id === undefined) continue;
          const res = await chrome.scripting
            .executeScript({
              target: { tabId: tab.id },
              world: "MAIN",
              func: probePageActiveHandleMainWorld,
            })
            .catch(() => undefined);
          const detected = typeof res?.[0]?.result === "string" ? res[0].result.trim().replace(/^@+/, "") : "";
          if (detected) {
            this.handleCache.set(channel, { cookieFp, handle: detected });
            return detected;
          }
        }
      } catch {
        return this.handleCache.get(channel)?.cookieFp === cookieFp
          ? this.handleCache.get(channel)?.handle
          : undefined;
      }
    }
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
    const patterns = CHANNEL_TAB_PATTERNS[channel];
    const openTabs =
      patterns && chrome.tabs?.query
        ? await chrome.tabs.query({ url: [...patterns] }).catch(() => [])
        : [];

    if (familyId === "x") {
      const existingTab = openTabs.find((t) => t.id !== undefined);
      if (existingTab?.id !== undefined && chrome.scripting?.executeScript) {
        const res = await chrome.scripting
          .executeScript({
            target: { tabId: existingTab.id },
            world: "MAIN",
            func: runXAccountMenuMainWorld,
            args: [{}],
          })
          .catch(() => undefined);
        const discovered = res?.[0]?.result;
        if (discovered && (discovered.accounts.length > 0 || discovered.signedIn)) {
          const active = discovered.accounts.find((a) => a.isActive);
          if (active?.handle) {
            this.rememberDetectedHandle("x", active.handle);
            this.rememberDetectedHandle("x-article", active.handle);
            this.rememberDetectedHandle("x-long", active.handle);
          }
          return discovered;
        }
      }

      if (!cookieSignedIn) {
        if (openTabIfMissing && chrome.tabs?.create) {
          await chrome.tabs.create({ url: FAMILY_LOGIN_URLS.x ?? "https://x.com/i/flow/login", active: true }).catch(() => {});
          return { signedIn: false, accounts: [], openedTab: true };
        }
        return { signedIn: false, accounts: [] };
      }

      if (openTabIfMissing && chrome.tabs?.create && chrome.scripting?.executeScript) {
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

  async start(job: PublishJob): Promise<readonly ActiveDeliveryRun[]> {
    await this.ready;
    if (job.automatic && this.runs.some((run) => run.job.draftId === job.draftId)) return this.runs;
    const queued = enqueueJob(this.runs, job, Date.now());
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
    if (!found || found.state?.state === "running" || isTargetDone(found.state)) return this.runs;
    if (found.run.job.automatic) return this.runs;
    if (options?.ignoreExpectedHandle || options?.nextChannel) {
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
                ...(options.ignoreExpectedHandle || !expectedHandle ? {} : { expectedHandle }),
                ...(options.nextChannel ? { channel: options.nextChannel } : {}),
              };
            }),
          },
        })),
      );
    }
    this.commit(patchTarget(this.runs, ref, { state: "queued" }));
    await this.closeTab(openTabId(found.state));
    this.pump();
    return this.runs;
  }

  async skipTarget(ref: DeliveryTargetRef): Promise<readonly ActiveDeliveryRun[]> {
    await this.ready;
    const found = this.locate(ref);
    if (!found || isTargetDone(found.state)) return this.runs;
    this.commit(patchTarget(this.runs, ref, { state: "skipped" }));
    await this.closeTab(openTabId(found.state));
    this.pump();
    return this.runs;
  }

  async endRun(runId: string): Promise<readonly ActiveDeliveryRun[]> {
    await this.ready;
    const run = this.runs.find((item) => item.job.jobId === runId);
    if (!run) return this.runs;
    this.commit(this.runs.filter((item) => item !== run));
    for (const state of Object.values(run.states)) await this.closeTab(openTabId(state));
    this.pump();
    return this.runs;
  }

  private async runRestore(ref: DeliveryTargetRef): Promise<void> {
    const found = this.locate(ref);
    if (!found || found.state?.state !== "draft-ready") return;
    if (found.run.job.automatic) return;
    const { target, state } = found;
    const adapter = getComposerAdapter(target.channel);
    if (!adapter?.switchAccount || !needsOwnBrowserAccount(target.channel)) return;
    const expected = normalizeChannelHandle(target.channel, target.expectedHandle);
    if (!expected) return;
    const family = familyOfChannel(target.channel);
    const current = this.browserAccount.get(family);
    if (current && current.toLowerCase() === expected.toLowerCase()) return;

    const { tabId, draftUrl } = state;
    const switchUrl = FAMILY_SWITCH_URLS[family] ?? "https://x.com/home";
    await navigateTabAndWait(tabId, switchUrl, 20000);
    if (!(await adapter.switchAccount(tabId, expected))) {
      this.commit(
        patchTarget(this.runs, ref, {
          state: "stopped",
          code: "account-mismatch",
          detail: `Couldn’t switch back to @${expected}. Switch in X, then retry.`,
          tabId,
        }),
      );
      return;
    }
    this.browserAccount.set(family, expected);
    if (target.channel === "x-article" && /\/compose\/articles\/edit\//.test(draftUrl)) {
      await navigateTabAndWait(tabId, draftUrl, 20000);
      return;
    }
    await this.fillTarget(ref, tabId);
  }

  private async restoreAccount(ref: DeliveryTargetRef): Promise<void> {
    if (this.restoringTask) return this.restoringTask;
    const task = this.runRestore(ref).finally(() => {
      if (this.restoringTask === task) this.restoringTask = null;
    });
    this.restoringTask = task;
    return task;
  }

  private async focusAndRestore(ref: DeliveryTargetRef): Promise<void> {
    const tabId = openTabId(this.locate(ref)?.state);
    if (tabId !== undefined) {
      const tab = await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
      if (tab?.windowId !== undefined) {
        await chrome.windows?.update(tab.windowId, { focused: true }).catch(() => {});
      }
    }
    await this.restoreAccount(ref);
  }

  async focusTargetTab(ref: DeliveryTargetRef): Promise<readonly ActiveDeliveryRun[]> {
    await this.ready;
    await this.settled();
    await this.focusAndRestore(ref);
    return this.runs;
  }

  async handleTabActivated(tabId: number): Promise<void> {
    await this.ready;
    if (this.pumping || this.restoringTask) return;
    const ref = findTargetByTab(this.runs, tabId);
    if (!ref || this.locate(ref)?.state?.state !== "draft-ready") return;
    await this.restoreAccount(ref);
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
    if (!found || found.state?.state !== "draft-ready") return this.runs;
    const tabId = openTabId(found.state);
    const tab = tabId === undefined ? undefined : await chrome.tabs.get(tabId).catch(() => undefined);
    const candidate = explicitUrl?.trim() || tab?.url;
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
    if (publishedUrl) {
      await this.recordPublished(ref, publishedUrl);
    }
    return this.runs;
  }

  async handleTabUpdated(tabId: number, url: string | undefined): Promise<void> {
    await this.ready;
    if (this.restoringTask) return;
    const ref = url ? findTargetByTab(this.runs, tabId) : undefined;
    const found = ref ? this.locate(ref) : undefined;
    if (!url || !ref || !found || found.state?.state !== "draft-ready") return;
    const expected =
      found.target.channel === "substack"
        ? resolveTargetOverride(found.run.job, found.target)?.destinationSubtarget
        : found.target.expectedHandle;
    let matched = receiptPermalink(found.target.channel, url, expected, found.state.activeHandle);
    if (
      !matched &&
      (found.target.channel === "x" || found.target.channel === "x-article" || found.target.channel === "x-long") &&
      /^https:\/\/(?:x|twitter)\.com\/home\b/i.test(url)
    ) {
      await new Promise((resolve) => setTimeout(resolve, 650));
      matched = await this.probeTabPublishedPermalink(
        tabId,
        found.target.channel,
        expected,
        found.state.activeHandle,
      );
    }
    if (matched) await this.recordPublished(ref, matched);
  }

  async handleTabRemoved(tabId: number): Promise<void> {
    await this.ready;
    const ref = findTargetByTab(this.runs, tabId);
    const state = ref ? this.locate(ref)?.state : undefined;
    if (!ref || !state || state.state === "running") return;
    this.commit(
      patchTarget(this.runs, ref, {
        state: "stopped",
        code: "tab-closed",
        detail: "The tab was closed before this draft was published.",
      }),
    );
    this.pump();
  }

  private async restore(load: (() => Promise<readonly ActiveDeliveryRun[]>) | undefined): Promise<void> {
    if (!load) return;
    const saved = await load().catch(() => []);
    for (const run of saved) {
      const states: Record<string, ChannelRunState> = { ...run.states };
      for (const [targetId, state] of Object.entries(states)) {
        const tabId = await this.liveTabId(openTabId(state));
        if (state.state === "running") {
          states[targetId] = {
            state: "stopped",
            code: "dom-changed",
            detail: "Filling was interrupted. Retry opens a fresh tab.",
            ...(tabId !== undefined ? { tabId } : {}),
          };
        } else if (openTabId(state) !== undefined && tabId === undefined) {
          states[targetId] = {
            state: "stopped",
            code: "tab-closed",
            detail: "The tab was closed before this draft was published.",
          };
        }
      }
      this.runs = [...this.runs, { ...run, states }];
    }
    this.runs = withWaitReasons(this.runs);
  }

  private commit(runs: readonly ActiveDeliveryRun[]): void {
    this.runs = withWaitReasons(runs);
    void this.saveRuns?.(this.runs).catch(() => {});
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
      if (nextFillable(this.runs)) this.pump();
    });
  }

  async settled(): Promise<void> {
    while (this.pumping || this.restoringTask) {
      if (this.pumping) await this.pumping;
      if (this.restoringTask) await this.restoringTask;
    }
  }

  private async drain(): Promise<void> {
    let first: DeliveryTargetRef | undefined;
    for (let ref = nextFillable(this.runs); ref; ref = nextFillable(this.runs)) {
      await this.fillTarget(ref);
      if (!first && this.locate(ref)?.state?.state === "draft-ready") first = ref;
    }
    if (first) await this.focusAndRestore(first);
  }

  private async recordPublished(ref: DeliveryTargetRef, publishedUrl: string): Promise<void> {
    const found = this.locate(ref);
    if (!found || found.state?.state === "published") return;
    if (found.run.job.automatic && !inferHandleFromPublishedUrl(found.target.channel, publishedUrl)) return;
    const { run, target, state } = found;
    const { job } = run;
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

    const excerpt =
      job.work.kind === "article"
        ? job.work.lead ?? job.work.plainText.slice(0, 200)
        : job.work.kind === "short"
          ? job.work.segments.map((s) => s.text).join(" ").slice(0, 200)
          : "";
    const receipt = await this.onReceipt({
      cityHost: job.cityHost,
      ...(job.cityDid ? { cityDid: job.cityDid } : {}),
      viewerDid: job.authorDid,
      draftId: job.draftId,
      ...(run.noteKey ? { noteKey: run.noteKey } : {}),
      title: workTitle(job.work) || "Published Post",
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
        (item) => ({ ...item, noteKey: receipt.noteKey, receiptCount: receipt.receiptCount }),
      ),
    );
    this.pump();
  }

  private async openTargetTab(ref: DeliveryTargetRef, url: string): Promise<number> {
    const tab = await chrome.tabs.create({ url, active: false });
    if (tab.id === undefined) throw new Error("Couldn’t open target tab.");
    const tabIds: [number] = [tab.id];
    const run = this.locate(ref)?.run;
    const joined =
      run?.tabGroupId === undefined
        ? undefined
        : await chrome.tabs.group({ groupId: run.tabGroupId, tabIds }).catch(() => undefined);
    if (joined === undefined) {
      const tabGroupId = await chrome.tabs.group({ tabIds });
      const title = run ? workTitle(run.job.work).slice(0, TAB_GROUP_TITLE_CHARS) : "";
      await chrome.tabGroups.update(tabGroupId, { title: title || "ZuPost", color: "blue" });
      this.commit(patchRun(this.runs, ref.runId, (item) => ({ ...item, tabGroupId })));
    }
    return tab.id;
  }

  private async useExpectedAccount(
    adapter: ComposerAdapter,
    target: DeliveryTarget,
    tabId: number,
    composeUrl: string,
  ): Promise<void> {
    const expected = normalizeChannelHandle(target.channel, target.expectedHandle);
    if (!expected || !needsOwnBrowserAccount(target.channel)) return;
    const family = familyOfChannel(target.channel);
    const seen = await waitForActiveHandle(
      tabId,
      () => true,
      adapter.switchAccount ? SWITCHABLE_HANDLE_WAIT_MS : READ_ONLY_HANDLE_WAIT_MS,
    );
    const active = normalizeChannelHandle(target.channel, seen);
    if (active && active.toLowerCase() === expected.toLowerCase()) {
      this.browserAccount.set(family, expected);
      return;
    }
    if (!active && !adapter.switchAccount) return;
    if (await adapter.switchAccount?.(tabId, expected)) {
      this.browserAccount.set(family, expected);
      await navigateTabAndWait(tabId, composeUrl, 20000);
      return;
    }
    const mismatchLabel = active ? `@${active}` : "another account";
    throw new AdapterStopError(
      `${adapter.label} is signed in as ${mismatchLabel}, not @${expected}. Switch to @${expected} in the browser, then retry.`,
      "account-mismatch",
      active || undefined,
    );
  }

  private async fillTarget(ref: DeliveryTargetRef, reuseTabId?: number): Promise<void> {
    const found = this.locate(ref);
    if (!found) return;
    const { target } = found;
    const adapter = getComposerAdapter(target.channel);
    const stop = (state: Omit<Extract<ChannelRunState, { readonly state: "stopped" }>, "state">): void =>
      this.commit(patchTarget(this.runs, ref, { state: "stopped", ...state }));
    if (!adapter) {
      stop({ code: "dom-changed", detail: `No adapter registered for ${target.channel}.` });
      return;
    }
    if (!(await hasChannelHostPermissions([target.channel]))) {
      stop({ code: "not-signed-in", detail: `Allow site access for ${adapter.label} and retry.` });
      return;
    }

    this.commit(patchTarget(this.runs, ref, { state: "running", uploaded: 0, total: 1 }));
    let tabId: number | undefined;
    try {
      const { job } = this.locate(ref)?.run ?? found.run;
      const override = resolveTargetOverride(job, target);
      const composeUrl = buildComposeUrl(adapter, job, override);
      if (reuseTabId !== undefined) {
        tabId = reuseTabId;
        await navigateTabAndWait(tabId, composeUrl, 20000);
      } else {
        tabId = await this.openTargetTab(ref, composeUrl);
      }
      const filling = tabId;
      if (this.locate(ref)?.state?.state !== "running") {
        await this.closeTab(filling);
        return;
      }
      const report = (uploaded: number, total: number): void => {
        if (this.locate(ref)?.state?.state !== "running") return;
        this.commit(patchTarget(this.runs, ref, { state: "running", uploaded, total, tabId: filling }));
      };
      report(0, 1);

      await waitForTabComplete(filling, 20000);
      await chrome.tabs.update(filling, { active: true }).catch(() => {});
      const images = new Map<string, File>();
      if (job.automatic) {
        if (job.work.kind !== "article") throw new Error("Expected an article.");
        const media = [job.work.cover, ...job.work.figures.flatMap((f) => [f.asset, ...(f.gallery ?? [])])];
        for (const asset of media) {
          if (!asset || images.has(asset.cid)) continue;
          const bytes = await this.readOriginalImage?.(job.automatic.tab, asset.cid);
          if (!bytes?.byteLength || (asset.size && bytes.byteLength !== asset.size))
            throw new Error("Check images in Post.");
          images.set(asset.cid, new File([new Uint8Array(bytes)], asset.name, { type: asset.mime }));
        }
        const handle = await waitForActiveHandle(filling, () => true, READ_ONLY_HANDLE_WAIT_MS);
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
        if (!(await this.stillCurrent?.(job)) || this.locate(ref)?.state?.state !== "running") {
          throw new AdapterStopError(
            "The draft or its settings changed. Check the current version in Post.",
            "dom-changed",
          );
        }
      } else {
        await this.useExpectedAccount(adapter, target, filling, composeUrl);
      }

      const canonicalUrl = this.locate(ref)?.run.canonicalUrl;
      const res = await adapter.fillDraft({
        tabId: filling,
        job,
        target,
        override,
        ...(canonicalUrl ? { canonicalUrl } : {}),
        resolveAsset: async (asset, aspect) => {
          if (job.automatic) {
            const image = images.get(asset.cid);
            if (!image) throw new Error("Check images in Post.");
            return image;
          }
          return resolveAssetToFile(
            asset,
            aspect,
            this.readBlobBytes ? { readBlobBytes: this.readBlobBytes } : undefined,
          );
        },
        reportProgress: report,
      });

      if (res.activeHandle) {
        this.rememberDetectedHandle(target.channel, res.activeHandle);
        const normalized = normalizeChannelHandle(target.channel, res.activeHandle);
        if (normalized) this.browserAccount.set(familyOfChannel(target.channel), normalized);
      }
      if (this.locate(ref)?.state?.state !== "running") return;
      this.commit(
        patchTarget(this.runs, ref, {
          state: "draft-ready",
          draftUrl: res.draftUrl,
          tabId: filling,
          ...(res.activeHandle ? { activeHandle: res.activeHandle } : {}),
        }),
      );
    } catch (err) {
      const stopped = err instanceof AdapterStopError ? err : undefined;
      if (stopped?.activeHandle) this.rememberDetectedHandle(target.channel, stopped.activeHandle);
      if (stopped?.code === "account-mismatch") await this.closeTab(tabId);
      const openTab = await this.liveTabId(tabId);
      if (this.locate(ref)?.state?.state !== "running") return;
      const closedByPerson = tabId !== undefined && openTab === undefined && stopped?.code !== "account-mismatch";
      stop({
        code: closedByPerson ? "tab-closed" : stopped?.code ?? "dom-changed",
        detail: err instanceof Error ? err.message : `Couldn’t prepare ${adapter.label} draft.`,
        ...(openTab !== undefined ? { tabId: openTab } : {}),
        ...(stopped?.activeHandle ? { activeHandle: stopped.activeHandle } : {}),
      });
    }
  }
}
