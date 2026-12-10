import type {
  ChannelId,
  ChannelRunState,
  ComposerAdapter,
  PublishJob,
  UpsertReceiptRequest,
} from "../contracts/composer.ts";
import type { ActiveDeliveryRun, ChannelSessionInfo } from "../contracts/messages.ts";
import { probePageActiveHandleMainWorld } from "../adapters/overseas-injectors.ts";
import { AdapterStopError, getComposerAdapter } from "../adapters/registry.ts";
import { resolveAssetToFile } from "./asset-resolver.ts";
import { hasChannelHostPermissions } from "./channel-permissions.ts";

const CHANNEL_TAB_PATTERNS: Readonly<Record<string, readonly string[]>> = {
  x: ["https://x.com/*"],
  "x-article": ["https://x.com/*"],
  "x-long": ["https://x.com/*"],
  substack: ["https://substack.com/*", "https://*.substack.com/*"],
  "substack-note": ["https://substack.com/*", "https://*.substack.com/*"],
  linkedin: ["https://www.linkedin.com/*"],
  "linkedin-article": ["https://www.linkedin.com/*"],
  bsky: ["https://bsky.app/*"],
  instagram: ["https://www.instagram.com/*"],
  reddit: ["https://www.reddit.com/*"],
  medium: ["https://medium.com/*"],
};

function waitForTabComplete(tabId: number, timeoutMs = 20000): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdate);
      resolve();
    }, timeoutMs);

    function onUpdate(updatedId: number, info: chrome.tabs.TabChangeInfo): void {
      if (updatedId === tabId && info.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdate);
        resolve();
      }
    }

    chrome.tabs.onUpdated.addListener(onUpdate);
  });
}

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

  async retryChannel(channel: ChannelId): Promise<ActiveDeliveryRun | null> {
    if (!this.activeRun) return null;
    const job = this.activeRun.job;
    this.idempotency.delete(`${job.draftId}::${channel}::${job.contentCid}`);
    await this.runSingleChannel(channel);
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
    const st = this.activeRun.states[channel];
    let resolvedUrl = explicitUrl?.trim() ?? "";
    if (!resolvedUrl && st && st.state === "draft-ready") {
      try {
        const tab = await chrome.tabs.get(st.tabId);
        resolvedUrl = tab.url ?? st.draftUrl;
      } catch {
        resolvedUrl = st.draftUrl;
      }
    }
    if (!resolvedUrl) {
      const adapter = getComposerAdapter(channel);
      resolvedUrl = adapter?.composeUrl ?? `https://${this.activeRun.job.cityHost}`;
    }
    await this.recordPublished(channel, resolvedUrl);
    return this.activeRun;
  }

  async handleTabUpdated(tabId: number, url: string | undefined): Promise<void> {
    if (!url || !this.activeRun) return;
    const channel = this.tabToChannel.get(tabId);
    if (!channel) return;
    const adapter = getComposerAdapter(channel);
    const matched = adapter?.matchPublishedUrl?.(url);
    if (!matched) return;
    await this.recordPublished(channel, matched);
  }

  private async recordPublished(channel: ChannelId, publishedUrl: string): Promise<void> {
    if (!this.activeRun) return;
    const currentState = this.activeRun.states[channel];
    if (currentState?.state === "published") return;

    const job = this.activeRun.job;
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
      (currentState && "activeHandle" in currentState ? currentState.activeHandle : undefined) ??
      inferHandleFromPublishedUrl(channel, publishedUrl) ??
      this.handleCache.get(channel)?.handle;
    if (activeHandle) {
      this.rememberDetectedHandle(channel, activeHandle);
    }

    const receiptRes = await this.onReceipt({
      cityHost: job.cityHost,
      draftId: job.draftId,
      ...(this.activeRun.noteKey ? { noteKey: this.activeRun.noteKey } : {}),
      title: workTitle,
      excerpt: workExcerpt,
      channel,
      publishedUrl,
      ...(activeHandle ? { activeHandle } : {}),
      owner: resolveEntityOwner(job.entityId),
      ...(job.eventId ? { eventId: job.eventId } : {}),
      ...(job.sourceRefs ? { sourceRefs: job.sourceRefs } : {}),
      archiveDraftWhenComplete: false,
      publishedAt: Date.now(),
    });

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

  private async runSingleChannel(channel: ChannelId): Promise<void> {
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
      const createdTab = await chrome.tabs.create({
        url: buildComposeUrl(adapter, job),
        active: false,
      });
      if (createdTab.id === undefined) {
        throw new Error("Couldn’t open target tab.");
      }
      const tabId = createdTab.id;
      this.tabToChannel.set(tabId, channel);

      if (this.activeRun.tabGroupId === undefined) {
        const groupId = await chrome.tabs.group({ tabIds: [tabId] });
        await chrome.tabGroups.update(groupId, { title: "ZuPost", color: "blue" });
        this.activeRun = { ...this.activeRun, tabGroupId: groupId };
      } else {
        await chrome.tabs.group({ groupId: this.activeRun.tabGroupId, tabIds: [tabId] });
      }

      await waitForTabComplete(tabId);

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
