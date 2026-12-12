import type {
  ChannelId,
  ChannelRunState,
  ComposerAdapter,
  PublishJob,
  UpsertReceiptRequest,
} from "../contracts/composer.ts";
import type {
  ActiveDeliveryRun,
  BrowserDiscoveredAccount,
  ChannelSessionInfo,
} from "../contracts/messages.ts";
import {
  discoverXAccountsMainWorld,
  probePageActiveHandleMainWorld,
} from "../adapters/overseas-injectors.ts";
import { AdapterStopError, getComposerAdapter } from "../adapters/registry.ts";
import { resolveAssetToFile } from "./asset-resolver.ts";
import { hasChannelHostPermissions } from "./channel-permissions.ts";
import { FAMILY_LOGIN_URLS, FAMILY_SWITCH_URLS, normalizeChannelHandle } from "./channel-settings.ts";
import { PLATFORM_FAMILIES } from "./material-usage.ts";
import { waitForTabComplete } from "./scripting-deadline.ts";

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
};

function buildComposeUrl(adapter: ComposerAdapter, job: PublishJob): string {
  const override = job.overrides?.[adapter.channel];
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
  readonly onReceipt: (
    req: UpsertReceiptRequest,
  ) => Promise<{ readonly noteKey: string; readonly receiptCount: number }>;
  readonly readBlobBytes?: (cid: string, origin: "archive" | "pod") => Promise<Uint8Array | undefined>;
}

export class SequentialRunner {
  private activeRun: ActiveDeliveryRun | null = null;
  private readonly tabToChannel = new Map<number, ChannelId>();
  private readonly channelToTab = new Map<ChannelId, number>();
  private readonly idempotency = new Map<string, string>();
  private readonly handleCache = new Map<string, { readonly cookieFp: string; readonly handle: string }>();
  private readonly onReceipt: (req: UpsertReceiptRequest) => Promise<{ readonly noteKey: string; readonly receiptCount: number }>;
  private readonly readBlobBytes: ((cid: string, origin: "archive" | "pod") => Promise<Uint8Array | undefined>) | undefined;

  constructor(callbacks: RunnerBridgeCallbacks) {
    this.onReceipt = callbacks.onReceipt;
    this.readBlobBytes = callbacks.readBlobBytes;
  }

  getState(): ActiveDeliveryRun | null {
    return this.activeRun;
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
            func: discoverXAccountsMainWorld,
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
                func: discoverXAccountsMainWorld,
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

  async start(job: PublishJob): Promise<ActiveDeliveryRun> {
    const initialStates: Record<ChannelId, ChannelRunState> = {};
    const canonicalSource = job.canonicalSourceChannel;

    for (const ch of job.targets) {
      const waitingOnCanonical =
        Boolean(canonicalSource) &&
        ch !== canonicalSource &&
        Boolean(job.overrides?.[ch]?.appendCanonicalFrom === canonicalSource);
      initialStates[ch] = waitingOnCanonical && canonicalSource
        ? { state: "awaiting-canonical", waitingOn: canonicalSource }
        : { state: "idle", signedIn: true };
    }

    this.tabToChannel.clear();
    this.channelToTab.clear();
    this.activeRun = {
      job,
      startedAt: Date.now(),
      states: initialStates,
      ...(job.noteKey ? { noteKey: job.noteKey } : {}),
      receiptCount: 0,
    };

    const wave1 = job.targets.filter((ch) => initialStates[ch]?.state !== "awaiting-canonical");
    await this.runBatch(wave1);
    await this.focusNextReadyTab();
    return this.activeRun;
  }

  async retryChannel(
    channel: ChannelId,
    options?: { readonly ignoreExpectedHandle?: boolean },
  ): Promise<ActiveDeliveryRun | null> {
    if (!this.activeRun) return null;
    if (options?.ignoreExpectedHandle && this.activeRun.job.expectedHandles) {
      const nextExpected: Record<ChannelId, string> = {};
      const xFamily = channel === "x" || channel === "x-article" || channel === "x-long";
      const subFamily = channel === "substack" || channel === "substack-note";
      const liFamily = channel === "linkedin" || channel === "linkedin-article";
      for (const [k, v] of Object.entries(this.activeRun.job.expectedHandles)) {
        if (typeof v !== "string") continue;
        if (k === channel) continue;
        if (xFamily && (k === "x" || k === "x-article" || k === "x-long")) continue;
        if (subFamily && (k === "substack" || k === "substack-note")) continue;
        if (liFamily && (k === "linkedin" || k === "linkedin-article")) continue;
        nextExpected[k] = v;
      }
      this.activeRun = {
        ...this.activeRun,
        job: {
          ...this.activeRun.job,
          expectedHandles: nextExpected,
        },
      };
    }
    const job = this.activeRun.job;
    this.idempotency.delete(`${job.draftId}::${channel}::${job.contentCid}`);
    await this.runSingleChannel(channel, { reuseExistingTab: true });
    await this.focusChannelTab(channel);
    return this.activeRun;
  }

  async skipChannel(channel: ChannelId): Promise<ActiveDeliveryRun | null> {
    if (!this.activeRun) return null;
    const job = this.activeRun.job;
    this.patchState(channel, { state: "skipped" });

    if (job.canonicalSourceChannel === channel) {
      const wave2 = job.targets.filter(
        (ch) => this.activeRun?.states[ch]?.state === "awaiting-canonical",
      );
      if (wave2.length > 0) {
        await this.runBatch(wave2);
      }
    }
    await this.focusNextReadyTab();
    return this.activeRun;
  }

  async focusChannelTab(channel: ChannelId): Promise<void> {
    const st = this.activeRun?.states[channel];
    if (st && st.state === "draft-ready") {
      await chrome.tabs.update(st.tabId, { active: true }).catch(() => {});
    }
  }

  private async focusNextReadyTab(): Promise<void> {
    if (!this.activeRun) return;
    const nextReady = this.activeRun.job.targets.find(
      (ch) => this.activeRun?.states[ch]?.state === "draft-ready",
    );
    if (nextReady) {
      await this.focusChannelTab(nextReady);
    }
  }

  async confirmChannelPublished(channel: ChannelId, explicitUrl?: string): Promise<ActiveDeliveryRun | null> {
    if (!this.activeRun) return null;
    const run = this.activeRun;
    const st = run.states[channel];
    if (st?.state !== "draft-ready") return run;
    let candidate = explicitUrl?.trim();
    if (!candidate) {
      const tab = await chrome.tabs.get(st.tabId).catch(() => undefined);
      candidate = tab?.url;
    }
    if (candidate && this.activeRun?.states[channel] === st) {
      await this.recordPublished(channel, candidate);
    }
    return this.activeRun;
  }

  async handleTabUpdated(tabId: number, url: string | undefined): Promise<void> {
    if (!url || !this.activeRun) return;
    const channel = this.tabToChannel.get(tabId);
    if (!channel) return;
    const state = this.activeRun.states[channel];
    if (state?.state !== "draft-ready" || state.tabId !== tabId) return;
    await this.recordPublished(channel, url);
  }

  private async recordPublished(channel: ChannelId, candidate: string): Promise<void> {
    if (!this.activeRun) return;
    const currentState = this.activeRun.states[channel];
    if (currentState?.state !== "draft-ready") return;

    const job = this.activeRun.job;
    const expected = channel === "substack"
      ? job.overrides?.[channel]?.destinationSubtarget
      : job.expectedHandles?.[channel];
    const publishedUrl = receiptPermalink(channel, candidate, expected, currentState.activeHandle);
    if (!publishedUrl) return;
    const workTitle =
      job.work.kind === "article"
        ? job.work.title
        : job.work.kind === "video" || job.work.kind === "audio"
          ? job.work.title
          : job.work.title ?? (job.work.segments[0]?.text.slice(0, 64) || "Published Post");
    const workExcerpt =
      job.work.kind === "article"
        ? job.work.lead ?? job.work.plainText.slice(0, 200)
        : job.work.kind === "short"
          ? job.work.segments.map((s) => s.text).join(" ").slice(0, 200)
          : "";

    const activeHandle =
      currentState.activeHandle ??
      inferHandleFromPublishedUrl(channel, publishedUrl) ??
      this.handleCache.get(channel)?.handle;
    if (activeHandle) {
      this.rememberDetectedHandle(channel, activeHandle);
    }

    const receiptRes = await this.onReceipt({
      cityHost: job.cityHost,
      ...(job.cityDid ? { cityDid: job.cityDid } : {}),
      viewerDid: job.authorDid,
      draftId: job.draftId,
      ...(this.activeRun.noteKey ? { noteKey: this.activeRun.noteKey } : {}),
      title: workTitle,
      excerpt: workExcerpt,
      channel,
      publishedUrl,
      ...(activeHandle ? { activeHandle } : {}),
      ...(job.entityId ? { entityId: job.entityId } : {}),
      owner: job.owner ?? resolveEntityOwner(job.entityId),
      ...(job.eventId ? { eventId: job.eventId } : {}),
      ...(job.sourceRefs ? { sourceRefs: job.sourceRefs } : {}),
      archiveDraftWhenComplete: false,
      publishedAt: Date.now(),
    });

    if (this.activeRun?.states[channel] !== currentState) return;
    this.patchState(channel, {
      state: "published",
      publishedUrl,
      noteKey: receiptRes.noteKey,
      ...(activeHandle ? { activeHandle } : {}),
    });
    this.activeRun = {
      ...this.activeRun,
      noteKey: receiptRes.noteKey,
      receiptCount: receiptRes.receiptCount,
      ...(job.canonicalSourceChannel === channel ? { canonicalUrl: publishedUrl } : {}),
    };

    if (job.canonicalSourceChannel === channel) {
      const wave2 = job.targets.filter(
        (ch) => this.activeRun?.states[ch]?.state === "awaiting-canonical",
      );
      if (wave2.length > 0) {
        await this.runBatch(wave2);
      }
    }
    await this.focusNextReadyTab();
  }

  private async runBatch(channels: readonly ChannelId[]): Promise<void> {
    for (const ch of channels) {
      await this.runSingleChannel(ch);
    }
  }

  private async runSingleChannel(
    channel: ChannelId,
    options?: { readonly reuseExistingTab?: boolean },
  ): Promise<void> {
    if (!this.activeRun) return;
    const job = this.activeRun.job;
    const adapter = getComposerAdapter(channel);
    if (!adapter) {
      this.patchState(channel, {
        state: "stopped",
        code: "dom-changed",
        detail: `No adapter registered for ${channel}.`,
      });
      return;
    }

    const granted = await hasChannelHostPermissions([channel]);
    if (!granted) {
      this.patchState(channel, {
        state: "stopped",
        code: "not-signed-in",
        detail: `Allow site access for ${adapter.label} and retry.`,
      });
      return;
    }

    const idemKey = `${job.draftId}::${channel}::${job.contentCid}`;
    const existingUrl = this.idempotency.get(idemKey);
    const current = this.activeRun.states[channel];
    if (existingUrl && current?.state === "draft-ready") {
      return;
    }

    this.patchState(channel, { state: "running", uploaded: 0, total: 1 });

    try {
      let tabId: number | undefined;
      if (options?.reuseExistingTab) {
        const prevTabId = this.channelToTab.get(channel);
        if (prevTabId !== undefined) {
          const prevTab = await chrome.tabs.get(prevTabId).catch(() => undefined);
          const expectedOrigin = new URL(adapter.composeUrl).origin;
          if (prevTab?.id !== undefined && typeof prevTab.url === "string" && prevTab.url.startsWith(expectedOrigin)) {
            tabId = prevTab.id;
          }
        }
      }
      if (tabId === undefined) {
        const createdTab = await chrome.tabs.create({
          url: buildComposeUrl(adapter, job),
          active: false,
        });
        if (createdTab.id === undefined) {
          throw new Error("Couldn’t open target tab.");
        }
        tabId = createdTab.id;
        this.tabToChannel.set(tabId, channel);
        this.channelToTab.set(channel, tabId);

        if (this.activeRun.tabGroupId === undefined) {
          const groupId = await chrome.tabs.group({ tabIds: [tabId] });
          await chrome.tabGroups.update(groupId, { title: "ZuPost", color: "blue" });
          this.activeRun = { ...this.activeRun, tabGroupId: groupId };
        } else {
          await chrome.tabs.group({ groupId: this.activeRun.tabGroupId, tabIds: [tabId] });
        }
      }

      await waitForTabComplete(tabId, 20000);
      await chrome.tabs.update(tabId, { active: true }).catch(() => {});

      const res = await adapter.fillDraft({
        tabId,
        job,
        override: job.overrides?.[channel],
        ...(this.activeRun.canonicalUrl ? { canonicalUrl: this.activeRun.canonicalUrl } : {}),
        resolveAsset: (ref, aspect) =>
          resolveAssetToFile(
            ref,
            aspect,
            this.readBlobBytes ? { readBlobBytes: this.readBlobBytes } : undefined,
          ),
        reportProgress: (uploaded, total) => {
          this.patchState(channel, { state: "running", uploaded, total });
        },
      });

      if (res.activeHandle) {
        this.rememberDetectedHandle(channel, res.activeHandle);
      }

      this.idempotency.set(idemKey, res.draftUrl);
      this.patchState(channel, {
        state: "draft-ready",
        draftUrl: res.draftUrl,
        tabId,
        ...(res.activeHandle ? { activeHandle: res.activeHandle } : {}),
      });
    } catch (err) {
      if (err instanceof AdapterStopError) {
        if (err.activeHandle) {
          this.rememberDetectedHandle(channel, err.activeHandle);
        }
        this.patchState(channel, {
          state: "stopped",
          code: err.code,
          detail: err.message,
          ...(err.activeHandle ? { activeHandle: err.activeHandle } : {}),
        });
        return;
      }
      this.patchState(channel, {
        state: "stopped",
        code: "dom-changed",
        detail: err instanceof Error ? err.message : `Couldn’t prepare ${adapter.label} draft.`,
      });
    }
  }

  private patchState(channel: ChannelId, next: ChannelRunState): void {
    if (!this.activeRun) return;
    this.activeRun = {
      ...this.activeRun,
      states: {
        ...this.activeRun.states,
        [channel]: next,
      },
    };
  }
}
