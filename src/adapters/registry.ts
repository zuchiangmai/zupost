import type { ChannelId, ChannelStopCode, ComposerAdapter, ComposerContext } from "../contracts/composer.ts";
import { serializeFileForPage, type SerializedFileTransfer } from "../core/asset-resolver.ts";
import { resolveDeliveryForChannel } from "../core/format-engine.ts";
import { isPageAccessError, navigateTabAndWait, waitForTabComplete, withDeadline } from "../core/scripting-deadline.ts";
import {
  injectBlueskyMainWorld,
  injectFarcasterMainWorld,
  injectInstagramMainWorld,
  injectLinkedInArticleMainWorld,
  injectLinkedInMainWorld,
  injectMediumArticleMainWorld,
  injectRedditMainWorld,
  injectSubstackArticleMainWorld,
  injectSubstackNoteMainWorld,
  injectThreadsMainWorld,
  injectXArticleMainWorld,
  injectXArticleMediaMainWorld,
  injectXThreadMainWorld,
  injectYouTubeVideoMainWorld,
  probePageActiveHandleMainWorld,
  waitForXArticleDraftSavedMainWorld,
  type ArticleInjectPayload,
  type InjectResult,
  type ThreadInjectPayload,
  type VideoInjectPayload,
  type XMediaInjectPayload,
} from "./overseas-injectors.ts";
import { switchXAccount } from "./x-account.ts";

export class AdapterStopError extends Error {
  readonly code: ChannelStopCode;
  readonly activeHandle?: string;

  constructor(message: string, code: ChannelStopCode = "dom-changed", activeHandle?: string) {
    super(message);
    this.name = "AdapterStopError";
    this.code = code;
    if (activeHandle) {
      this.activeHandle = activeHandle;
    }
  }
}

const FILL_TIMEOUT_DETAIL =
  "Filling the draft timed out. Copy the formatted text and paste it into the open tab. ZuPost will not click Publish.";

async function runInjected<TArg>(
  tabId: number,
  func: (arg: TArg) => Promise<InjectResult>,
  arg: TArg,
  timeoutMs: number,
): Promise<InjectResult> {
  try {
    const results = await withDeadline(
      chrome.scripting.executeScript({
        target: { tabId },
        world: "MAIN",
        func,
        args: [arg],
      }),
      timeoutMs,
      new AdapterStopError(FILL_TIMEOUT_DETAIL, "dom-changed"),
    );
    const first = results[0]?.result;
    if (!first) {
      throw new AdapterStopError(
        "The composer tab closed before the draft was filled. Copy the text and paste it manually.",
        "dom-changed",
      );
    }
    return first;
  } catch (err) {
    if (err instanceof AdapterStopError) throw err;
    if (isPageAccessError(err)) {
      throw new AdapterStopError(
        "Allow site access for this platform and retry. You can also copy the text and paste it manually.",
        "not-signed-in",
      );
    }
    throw new AdapterStopError(
      err instanceof Error ? err.message : "Couldn’t reach the composer tab.",
      "dom-changed",
    );
  }
}

function settledInject(result: InjectResult): { readonly draftUrl: string; readonly activeHandle?: string } {
  if (!result.ok) {
    throw new AdapterStopError(
      result.detail || "Couldn’t fill draft on target page.",
      result.code ?? "dom-changed",
      result.activeHandle,
    );
  }
  return {
    draftUrl: result.draftUrl,
    ...(result.activeHandle ? { activeHandle: result.activeHandle } : {}),
  };
}

async function execMainWorld<TArg>(
  tabId: number,
  func: (arg: TArg) => Promise<InjectResult>,
  arg: TArg,
  timeoutMs = 45000,
): Promise<{ readonly draftUrl: string; readonly activeHandle?: string }> {
  return settledInject(await runInjected(tabId, func, arg, timeoutMs));
}

async function attachXArticleMedia(
  tabId: number,
  payload: XMediaInjectPayload,
  activeHandle: string | undefined,
): Promise<InjectResult> {
  try {
    return await runInjected(tabId, injectXArticleMediaMainWorld, payload, 30000);
  } catch (err) {
    if (err instanceof AdapterStopError) {
      throw new AdapterStopError(
        "The article text is in the editor, but an image didn’t finish uploading. Paste that image, or copy the article and paste it again.",
        "dom-changed",
        activeHandle,
      );
    }
    throw err;
  }
}

async function fillXArticleText(tabId: number, payload: ArticleInjectPayload): Promise<InjectResult> {
  const attempt = async (next: ArticleInjectPayload, timeoutMs: number): Promise<InjectResult> =>
    runInjected(tabId, injectXArticleMainWorld, next, timeoutMs);

  let result: InjectResult;
  try {
    result = await attempt(payload, 18000);
  } catch (err) {
    if (!(err instanceof AdapterStopError) || payload.skipOpen || !/timed out/i.test(err.message)) throw err;
    await waitForTabComplete(tabId, 8000);
    result = await attempt({ ...payload, skipOpen: true }, 18000);
  }

  if (!result.ok && result.reopenUrl !== undefined && !payload.skipOpen) {
    if (result.reopenUrl) {
      await navigateTabAndWait(tabId, result.reopenUrl, 10000);
      result = await attempt({ ...payload, skipOpen: true }, 18000);
    } else {
      await waitForTabComplete(tabId, 10000);
      result = await attempt(payload, 18000);
    }
  }
  return result;
}

async function fillXThreadDraft(
  tabId: number,
  payload: ThreadInjectPayload,
): Promise<{ readonly draftUrl: string; readonly activeHandle?: string }> {
  return settledInject(await runInjected(tabId, injectXThreadMainWorld, payload, 45000));
}

async function fillXArticleDraft(
  ctx: ComposerContext,
): Promise<{ readonly draftUrl: string; readonly activeHandle?: string }> {
  const delivery = resolveDeliveryForChannel("x-article", ctx.job.work, {
    ...(ctx.override ? { override: ctx.override } : {}),
    preferredAspect: "16:9",
  });
  if (delivery.kind !== "article") {
    throw new Error("This channel requires an article manuscript.");
  }
  const { expectedHandle } = ctx.target;
  const mediaGuard = ctx.job.automatic ? { automatic: true as const, expectedHandle: expectedHandle ?? "" } : {};
  const textPayload: ArticleInjectPayload = {
    ...(ctx.job.automatic ? { automatic: true } : {}),
    title: delivery.title,
    ...(delivery.lead ? { lead: delivery.lead } : {}),
    htmlContent: delivery.cleanHtml,
    ...(delivery.inlineFigures.length > 0 ? { anchoredHtml: delivery.anchoredHtml } : {}),
    plainText: delivery.plainText,
    ...(expectedHandle ? { expectedHandle } : {}),
    ...(ctx.override?.destinationSubtarget ? { destinationSubtarget: ctx.override.destinationSubtarget } : {}),
    reverseFigures: [],
  };
  const total = 1 + (delivery.cover ? 1 : 0) + delivery.inlineFigures.length;
  ctx.reportProgress(0, total);
  await chrome.tabs.update(ctx.tabId, { active: true }).catch(() => {});
  const textResult = settledInject(
    ctx.job.automatic
      ? await runInjected(ctx.tabId, injectXArticleMainWorld, textPayload, 18000)
      : await fillXArticleText(ctx.tabId, textPayload),
  );
  const expected = (expectedHandle || textResult.activeHandle || "").replace(/^@+/, "").toLowerCase();
  const checkAccount = async (): Promise<void> => {
    if (!expected) return;
    const frames = await withDeadline(chrome.scripting.executeScript({
      target: { tabId: ctx.tabId },
      world: "MAIN",
      func: probePageActiveHandleMainWorld,
    }), 3000, new AdapterStopError("Couldn’t check the account in X Articles."));
    const seen = frames[0]?.result;
    if (seen && seen.toLowerCase() !== expected) {
      throw new AdapterStopError("The X account changed during article preparation. Check the draft before retrying.", "account-mismatch", seen);
    }
  };
  ctx.reportProgress(1, total);
  let uploaded = 1;
  if (delivery.cover) {
    const file = await serializeFileForPage(await ctx.resolveAsset(delivery.cover, "16:9"));
    await checkAccount();
    const media = await attachXArticleMedia(ctx.tabId, { ...mediaGuard, file, role: "cover" }, textResult.activeHandle);
    if (!media.ok) {
      throw new AdapterStopError(
        media.detail || "The article text is in the editor, but the cover image was not attached.",
        media.code ?? "dom-changed",
        textResult.activeHandle,
      );
    }
    uploaded += 1;
    ctx.reportProgress(uploaded, total);
  }
  for (const fig of delivery.inlineFigures) {
    const file = await serializeFileForPage(await ctx.resolveAsset(fig.asset, "16:9"));
    await checkAccount();
    const media = await attachXArticleMedia(
      ctx.tabId,
      {
        file,
        ...mediaGuard,
        role: "inline",
        blockIndex: fig.blockIndex,
        anchorToken: fig.anchorToken,
        ...(fig.caption ? { caption: fig.caption } : {}),
      },
      textResult.activeHandle,
    );
    if (!media.ok) {
      throw new AdapterStopError(
        media.detail || "The article text is in the editor, but an inline image was not attached.",
        media.code ?? "dom-changed",
        textResult.activeHandle,
      );
    }
    uploaded += 1;
    ctx.reportProgress(uploaded, total);
    await new Promise((resolve) => setTimeout(resolve, 220));
  }
  const saved = settledInject(await runInjected(ctx.tabId, waitForXArticleDraftSavedMainWorld, {}, 12000));
  await checkAccount();
  return { ...textResult, draftUrl: saved.draftUrl };
}

async function prepareArticleInjectPayload(
  channel: ChannelId,
  ctx: ComposerContext,
  preferredAspect: ComposerAdapter["preferredAspect"],
): Promise<ArticleInjectPayload> {
  const delivery = resolveDeliveryForChannel(channel, ctx.job.work, {
    ...(ctx.override ? { override: ctx.override } : {}),
    ...(preferredAspect ? { preferredAspect } : {}),
  });
  if (delivery.kind !== "article") {
    throw new Error("This channel requires an article manuscript.");
  }
  const total = (delivery.cover ? 1 : 0) + delivery.inlineFigures.length;
  let uploaded = 0;
  let cover: SerializedFileTransfer | undefined;
  if (delivery.cover) {
    cover = await serializeFileForPage(await ctx.resolveAsset(delivery.cover, preferredAspect));
    uploaded += 1;
    ctx.reportProgress(uploaded, total);
  }
  const inlineFigures: Array<{
    readonly blockIndex: number;
    readonly anchorToken: string;
    readonly caption?: string;
    readonly file: SerializedFileTransfer;
  }> = [];
  for (const fig of delivery.inlineFigures) {
    const file = await serializeFileForPage(await ctx.resolveAsset(fig.asset, preferredAspect));
    inlineFigures.push({
      blockIndex: fig.blockIndex,
      anchorToken: fig.anchorToken,
      ...(fig.caption ? { caption: fig.caption } : {}),
      file,
    });
    uploaded += 1;
    ctx.reportProgress(uploaded, total);
  }
  const reverseFigures = [...inlineFigures].reverse();
  let anchoredWithCaptions = delivery.anchoredHtml;
  for (const fig of inlineFigures) {
    const cap = fig.caption?.trim();
    if (cap) {
      const safeCap = cap
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
      anchoredWithCaptions = anchoredWithCaptions.replace(
        `<p>${fig.anchorToken}</p>`,
        `<p>${fig.anchorToken}</p><p><em>${safeCap}</em></p>`,
      );
    }
  }
  const { expectedHandle } = ctx.target;
  return {
    ...(ctx.job.automatic ? { automatic: true } : {}),
    title: delivery.title,
    ...(delivery.lead ? { lead: delivery.lead } : {}),
    htmlContent: delivery.cleanHtml,
    ...(inlineFigures.length > 0 ? { anchoredHtml: anchoredWithCaptions } : {}),
    plainText: delivery.plainText,
    ...(expectedHandle ? { expectedHandle } : {}),
    ...(ctx.override?.destinationSubtarget ? { destinationSubtarget: ctx.override.destinationSubtarget } : {}),
    ...(cover ? { cover } : {}),
    reverseFigures,
    inlineFigures,
  };
}

async function prepareThreadInjectPayload(
  channel: ChannelId,
  ctx: ComposerContext,
  adapter: Pick<ComposerAdapter, "preferredAspect" | "maxSegmentChars" | "maxMediaPerSegment">,
): Promise<ThreadInjectPayload> {
  const delivery = resolveDeliveryForChannel(channel, ctx.job.work, {
    ...(ctx.override ? { override: ctx.override } : {}),
    ...(ctx.canonicalUrl ? { canonicalUrl: ctx.canonicalUrl } : {}),
    ...(adapter.preferredAspect ? { preferredAspect: adapter.preferredAspect } : {}),
    ...(adapter.maxSegmentChars !== undefined ? { maxSegmentChars: adapter.maxSegmentChars } : {}),
    ...(adapter.maxMediaPerSegment !== undefined ? { maxMediaPerSegment: adapter.maxMediaPerSegment } : {}),
  });

  const { expectedHandle } = ctx.target;

  if (delivery.kind === "carousel") {
    const total = delivery.slides.length + (delivery.deckPdf ? 1 : 0);
    let uploaded = 0;
    const files: SerializedFileTransfer[] = [];
    for (const slide of delivery.slides) {
      files.push(await serializeFileForPage(await ctx.resolveAsset(slide, delivery.preferredAspect)));
      uploaded += 1;
      ctx.reportProgress(uploaded, total);
    }
    let deckPdf: SerializedFileTransfer | undefined;
    if (delivery.deckPdf) {
      deckPdf = await serializeFileForPage(await ctx.resolveAsset(delivery.deckPdf));
      uploaded += 1;
      ctx.reportProgress(uploaded, total);
    }
    return {
      ...(delivery.title ? { title: delivery.title } : {}),
      segments: [{ text: delivery.caption, files }],
      tags: delivery.tags,
      ...(expectedHandle ? { expectedHandle } : {}),
      ...(deckPdf ? { deckPdf } : {}),
      ...(delivery.destinationSubtarget ? { destinationSubtarget: delivery.destinationSubtarget } : {}),
    };
  }

  if (delivery.kind === "thread") {
    const total = delivery.segments.reduce((acc, s) => acc + s.media.length, 0);
    let uploaded = 0;
    const segments: Array<{ readonly text: string; readonly files: readonly SerializedFileTransfer[] }> = [];
    for (const seg of delivery.segments) {
      const files: SerializedFileTransfer[] = [];
      for (const m of seg.media) {
        files.push(await serializeFileForPage(await ctx.resolveAsset(m, adapter.preferredAspect)));
        uploaded += 1;
        ctx.reportProgress(uploaded, total);
      }
      segments.push({ text: seg.text, files });
    }
    return {
      ...(delivery.title ? { title: delivery.title } : {}),
      segments,
      tags: delivery.tags,
      ...(expectedHandle ? { expectedHandle } : {}),
      ...(delivery.destinationSubtarget ? { destinationSubtarget: delivery.destinationSubtarget } : {}),
    };
  }

  throw new Error(`Channel "${channel}" does not support work kind "${delivery.kind}".`);
}

export const OVERSEAS_ADAPTERS: readonly ComposerAdapter[] = [
  {
    channel: "x-article",
    label: "X Articles",
    region: "overseas",
    supportedKinds: ["article"],
    composeUrl: "https://x.com/compose/articles",
    loginCookie: { url: "https://x.com", name: "auth_token" },
    switchAccount: switchXAccount,
    preferredAspect: "16:9",
    async fillDraft(ctx) {
      return fillXArticleDraft(ctx);
    },
    matchPublishedUrl(url) {
      return /^https:\/\/(?:x|twitter)\.com\/(?:i\/articles\/\d+|[^/]+\/(?:article|articles|status)\/\d+)/.test(url)
        ? url
        : undefined;
    },
  },
  {
    channel: "substack",
    label: "Substack",
    region: "overseas",
    supportedKinds: ["article"],
    composeUrl: "https://substack.com/publish/post",
    loginCookie: { url: "https://substack.com", name: "substack.sid" },
    requiresSubtarget: "publication",
    preferredAspect: "16:9",
    async fillDraft(ctx) {
      const payload = await prepareArticleInjectPayload("substack", ctx, "16:9");
      return execMainWorld(ctx.tabId, injectSubstackArticleMainWorld, payload);
    },
    matchPublishedUrl(url) {
      return /^https:\/\/[^/]+\.substack\.com\/p\/[^/?#]+/.test(url) ? url : undefined;
    },
  },
  {
    channel: "medium",
    label: "Medium",
    region: "overseas",
    supportedKinds: ["article"],
    composeUrl: "https://medium.com/new-story",
    loginCookie: { url: "https://medium.com", name: "sid" },
    preferredAspect: "16:9",
    async fillDraft(ctx) {
      const payload = await prepareArticleInjectPayload("medium", ctx, "16:9");
      return execMainWorld(ctx.tabId, injectMediumArticleMainWorld, payload);
    },
    matchPublishedUrl(url) {
      return /^https:\/\/medium\.com\/@[^/]+\/[^/?#]+-[a-f0-9]{8,}/.test(url) ? url : undefined;
    },
  },
  {
    channel: "linkedin-article",
    label: "LinkedIn Article",
    region: "overseas",
    supportedKinds: ["article"],
    composeUrl: "https://www.linkedin.com/article/new/",
    loginCookie: { url: "https://www.linkedin.com", name: "li_at" },
    requiresSubtarget: "linkedin-actor",
    preferredAspect: "16:9",
    async fillDraft(ctx) {
      const payload = await prepareArticleInjectPayload("linkedin-article", ctx, "16:9");
      return execMainWorld(ctx.tabId, injectLinkedInArticleMainWorld, payload);
    },
    matchPublishedUrl(url) {
      return /^https:\/\/www\.linkedin\.com\/pulse\/[^/?#]+/.test(url) ? url : undefined;
    },
  },
  {
    channel: "x",
    label: "X Thread",
    region: "overseas",
    supportedKinds: ["article", "short"],
    composeUrl: "https://x.com/compose/post",
    loginCookie: { url: "https://x.com", name: "auth_token" },
    switchAccount: switchXAccount,
    maxSegmentChars: 280,
    maxMediaPerSegment: 4,
    preferredAspect: "16:9",
    async fillDraft(ctx) {
      const payload = await prepareThreadInjectPayload("x", ctx, this);
      return fillXThreadDraft(ctx.tabId, payload);
    },
    matchPublishedUrl(url) {
      return /^https:\/\/(?:x|twitter)\.com\/(?:i\/articles\/\d+|[^/]+\/(?:article|articles|status)\/\d+)/.test(url)
        ? url
        : undefined;
    },
  },
  {
    channel: "x-long",
    label: "X Long Post",
    region: "overseas",
    supportedKinds: ["article", "short"],
    composeUrl: "https://x.com/compose/post",
    loginCookie: { url: "https://x.com", name: "auth_token" },
    switchAccount: switchXAccount,
    maxSegmentChars: 25000,
    maxMediaPerSegment: 4,
    preferredAspect: "16:9",
    async fillDraft(ctx) {
      const payload = await prepareThreadInjectPayload("x-long", ctx, this);
      return fillXThreadDraft(ctx.tabId, payload);
    },
    matchPublishedUrl(url) {
      return /^https:\/\/(?:x|twitter)\.com\/(?:i\/articles\/\d+|[^/]+\/(?:article|articles|status)\/\d+)/.test(url)
        ? url
        : undefined;
    },
  },
  {
    channel: "linkedin",
    label: "LinkedIn",
    region: "overseas",
    supportedKinds: ["article", "short"],
    composeUrl: "https://www.linkedin.com/feed/",
    loginCookie: { url: "https://www.linkedin.com", name: "li_at" },
    requiresSubtarget: "linkedin-actor",
    maxSegmentChars: 3000,
    preferredAspect: "16:9",
    async fillDraft(ctx) {
      const payload = await prepareThreadInjectPayload("linkedin", ctx, this);
      return execMainWorld(ctx.tabId, injectLinkedInMainWorld, payload);
    },
    matchPublishedUrl(url) {
      return /^https:\/\/www\.linkedin\.com\/(?:feed\/update\/urn:li:activity:|posts\/)/.test(url) ? url : undefined;
    },
  },
  {
    channel: "threads",
    label: "Threads",
    region: "overseas",
    supportedKinds: ["article", "short"],
    composeUrl: "https://www.threads.net/",
    loginCookie: { url: "https://www.threads.net", name: "sessionid" },
    maxSegmentChars: 500,
    maxMediaPerSegment: 10,
    preferredAspect: "4:5",
    async fillDraft(ctx) {
      const payload = await prepareThreadInjectPayload("threads", ctx, this);
      return execMainWorld(ctx.tabId, injectThreadsMainWorld, payload);
    },
    matchPublishedUrl(url) {
      return /^https:\/\/www\.threads\.net\/@[^/]+\/post\/[^/?#]+/.test(url) ? url : undefined;
    },
  },
  {
    channel: "bsky",
    label: "Bluesky",
    region: "overseas",
    supportedKinds: ["article", "short"],
    composeUrl: "https://bsky.app/",
    loginCookie: { url: "https://bsky.app", name: "bsky_session" },
    maxSegmentChars: 300,
    maxMediaPerSegment: 4,
    preferredAspect: "16:9",
    async fillDraft(ctx) {
      const payload = await prepareThreadInjectPayload("bsky", ctx, this);
      return execMainWorld(ctx.tabId, injectBlueskyMainWorld, payload);
    },
    matchPublishedUrl(url) {
      return /^https:\/\/bsky\.app\/profile\/[^/]+\/post\/[^/?#]+/.test(url) ? url : undefined;
    },
  },
  {
    channel: "instagram",
    label: "Instagram",
    region: "overseas",
    supportedKinds: ["article", "short"],
    composeUrl: "https://www.instagram.com/",
    loginCookie: { url: "https://www.instagram.com", name: "sessionid" },
    requiresVisualMedia: true,
    maxSegmentChars: 2200,
    preferredAspect: "4:5",
    async fillDraft(ctx) {
      const payload = await prepareThreadInjectPayload("instagram", ctx, this);
      return execMainWorld(ctx.tabId, injectInstagramMainWorld, payload);
    },
    matchPublishedUrl(url) {
      return /^https:\/\/www\.instagram\.com\/p\/[^/?#]+/.test(url) ? url : undefined;
    },
  },
  {
    channel: "reddit",
    label: "Reddit",
    region: "overseas",
    supportedKinds: ["article", "short"],
    composeUrl: "https://www.reddit.com/submit",
    loginCookie: { url: "https://www.reddit.com", name: "reddit_session" },
    requiresSubtarget: "subreddit",
    maxTitleChars: 300,
    preferredAspect: "16:9",
    async fillDraft(ctx) {
      const payload = await prepareThreadInjectPayload("reddit", ctx, this);
      return execMainWorld(ctx.tabId, injectRedditMainWorld, payload);
    },
    matchPublishedUrl(url) {
      return /^https:\/\/www\.reddit\.com\/r\/[^/]+\/comments\/[^/?#]+/.test(url) ? url : undefined;
    },
  },
  {
    channel: "substack-note",
    label: "Substack Notes",
    region: "overseas",
    supportedKinds: ["article", "short"],
    composeUrl: "https://substack.com/home",
    loginCookie: { url: "https://substack.com", name: "substack.sid" },
    maxSegmentChars: 1200,
    preferredAspect: "16:9",
    async fillDraft(ctx) {
      const payload = await prepareThreadInjectPayload("substack-note", ctx, this);
      return execMainWorld(ctx.tabId, injectSubstackNoteMainWorld, payload);
    },
    matchPublishedUrl(url) {
      return /^https:\/\/substack\.com\/home\/post\/p-\d+/.test(url) ? url : undefined;
    },
  },
  {
    channel: "farcaster",
    label: "Farcaster",
    region: "overseas",
    supportedKinds: ["article", "short"],
    composeUrl: "https://farcaster.xyz/~/compose",
    loginCookie: { url: "https://farcaster.xyz", name: "auth_token" },
    maxSegmentChars: 320,
    maxMediaPerSegment: 2,
    preferredAspect: "16:9",
    async fillDraft(ctx) {
      const payload = await prepareThreadInjectPayload("farcaster", ctx, this);
      return execMainWorld(ctx.tabId, injectFarcasterMainWorld, payload);
    },
    matchPublishedUrl(url) {
      return /^https:\/\/(?:farcaster\.xyz|warpcast\.com)\/[^/~?#][^/?#]*\/0x[a-f0-9]+/i.test(url)
        ? url
        : undefined;
    },
  },
  {
    channel: "youtube",
    label: "YouTube Studio",
    region: "overseas",
    supportedKinds: ["video"],
    composeUrl: "https://studio.youtube.com/",
    loginCookie: { url: "https://studio.youtube.com", name: "SAPISID" },
    preferredAspect: "16:9",
    async fillDraft(ctx) {
      if (ctx.job.work.kind !== "video") {
        throw new Error("YouTube Studio requires a video work payload.");
      }
      const videoFile = await serializeFileForPage(await ctx.resolveAsset(ctx.job.work.video));
      ctx.reportProgress(1, ctx.job.work.coverHorizontal ? 2 : 1);
      const cover = ctx.job.work.coverHorizontal
        ? await serializeFileForPage(await ctx.resolveAsset(ctx.job.work.coverHorizontal, "16:9"))
        : undefined;
      if (cover) ctx.reportProgress(2, 2);
      const payload: VideoInjectPayload = {
        title: ctx.job.work.title,
        description: ctx.job.work.description,
        video: videoFile,
        ...(cover ? { cover } : {}),
        tags: ctx.job.work.tags,
      };
      return execMainWorld(ctx.tabId, injectYouTubeVideoMainWorld, payload);
    },
    matchPublishedUrl(url) {
      return /^https:\/\/(?:www\.youtube\.com\/watch\?v=|youtu\.be\/)[\w-]+/.test(url) ? url : undefined;
    },
  },
];

const ADAPTER_MAP = new Map<ChannelId, ComposerAdapter>(
  OVERSEAS_ADAPTERS.map((adapter) => [adapter.channel, adapter]),
);

export function getComposerAdapter(channel: ChannelId): ComposerAdapter | undefined {
  return ADAPTER_MAP.get(channel);
}
