import type {
  ChannelId,
  ChannelRunState,
  ComposerAdapter,
  PublishJob,
  UpsertReceiptRequest,
} from "../contracts/composer.ts";
import type { ActiveDeliveryRun, ChannelSessionInfo } from "../contracts/messages.ts";
import { getComposerAdapter } from "../adapters/registry.ts";
import { resolveAssetToFile } from "./asset-resolver.ts";
import { hasChannelHostPermissions } from "./channel-permissions.ts";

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
    const pub = override?.destinationSubtarget?.trim();
    if (pub && /^[a-z0-9-]+$/i.test(pub)) {
      return `https://${pub}.substack.com/publish/post`;
    }
  }
  return adapter.composeUrl;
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
  private readonly onReceipt: (req: UpsertReceiptRequest) => Promise<{ readonly noteKey: string; readonly receiptCount: number }>;
  private readonly readBlobBytes: ((cid: string, origin: "archive" | "pod") => Promise<Uint8Array | undefined>) | undefined;

  constructor(callbacks: RunnerBridgeCallbacks) {
    this.onReceipt = callbacks.onReceipt;
    this.readBlobBytes = callbacks.readBlobBytes;
  }

  getState(): ActiveDeliveryRun | null {
    return this.activeRun;
  }

  async probeSessions(channels: readonly ChannelId[]): Promise<readonly ChannelSessionInfo[]> {
    const results: ChannelSessionInfo[] = [];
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
        const cookie = await chrome.cookies.get({
          url: adapter.loginCookie.url,
          name: adapter.loginCookie.name,
        });
        results.push({
          channel: ch,
          signedIn: Boolean(cookie && cookie.value.length > 0),
          permissionGranted: true,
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
    return this.activeRun;
  }

  async retryChannel(channel: ChannelId): Promise<ActiveDeliveryRun | null> {
    if (!this.activeRun) return null;
    await this.runSingleChannel(channel);
    return this.activeRun;
  }

  async focusChannelTab(channel: ChannelId): Promise<void> {
    const st = this.activeRun?.states[channel];
    if (st && st.state === "draft-ready") {
      await chrome.tabs.update(st.tabId, { active: true });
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

    const receiptRes = await this.onReceipt({
      cityHost: job.cityHost,
      draftId: job.draftId,
      ...(this.activeRun.noteKey ? { noteKey: this.activeRun.noteKey } : {}),
      title: workTitle,
      excerpt: workExcerpt,
      channel,
      publishedUrl,
      owner: job.entityId.startsWith("city:") ? "city" : "me",
      ...(job.eventId ? { eventId: job.eventId } : {}),
      ...(job.sourceRefs ? { sourceRefs: job.sourceRefs } : {}),
      archiveDraftWhenComplete: false,
      publishedAt: Date.now(),
    });

    this.patchState(channel, {
      state: "published",
      publishedUrl,
      noteKey: receiptRes.noteKey,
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

      this.idempotency.set(idemKey, res.draftUrl);
      this.patchState(channel, { state: "draft-ready", draftUrl: res.draftUrl, tabId });
    } catch (err) {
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
