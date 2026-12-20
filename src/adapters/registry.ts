import { articleIntro } from "./article-intro.ts";
import type { ChannelId, ChannelStopCode, ComposerAdapter, ComposerContext, PublishJob, ChannelOverride, DeliveryTarget } from "../contracts/composer.ts";
import { serializeFileForPage, type SerializedFileTransfer } from "../core/asset-resolver.ts";
import { xArticleUrl } from "../core/delivery-run.ts";
import { buildAnchoredArticleHtml } from "../core/article-figures.ts";
import { waitForActiveHandle } from "./active-handle.ts";
import { type XArticleMediaRequest, writeXArticleCaptionMainWorld } from "./x-article.ts";
import type { XArticleCheck, XArticleProgress } from "./inject-types.ts";
import { manuscriptToCleanHtml, resolveDeliveryForChannel } from "../core/format-engine.ts";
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
  waitForXArticleDraftSavedMainWorld,
  type ArticleInjectPayload,
  type InjectResult,
  type ThreadInjectPayload,
  type VideoInjectPayload,
} from "./overseas-injectors.ts";
import { restoreXDelegate, switchXAccount } from "./x-account.ts";
import { followDelegateArticles } from "./x-article-navigation.ts";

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

class XArticleTimeout extends AdapterStopError {
  constructor() {
    super("Check the open X article before retrying. Its save hasn’t been confirmed.", "save-pending");
  }
}

async function runInjected<TArg>(
  tabId: number,
  func: (arg: TArg) => Promise<InjectResult>,
  arg: TArg,
  timeoutMs: number,
  timeout = new AdapterStopError(FILL_TIMEOUT_DETAIL),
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
      timeout,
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

async function fillXThreadDraft(
  tabId: number,
  payload: ThreadInjectPayload,
): Promise<{ readonly draftUrl: string; readonly activeHandle?: string }> {
  return settledInject(await runInjected(tabId, injectXThreadMainWorld, payload, 45000));
}

function xArticleEdition(job: PublishJob, target: DeliveryTarget, override?: ChannelOverride) {
  const expectedHandle = target.expectedHandle?.trim().replace(/^@/, "").toLowerCase() ?? "";
  if (!/^[a-z0-9_]{1,15}$/.test(expectedHandle) || expectedHandle === "unknown") {
    throw new AdapterStopError("Choose the X account for this article.", "account-mismatch");
  }
  const delivery = resolveDeliveryForChannel("x-article", job.work, {
    ...(override ? { override } : {}),
    preferredAspect: "16:9",
  });
  if (delivery.kind !== "article") throw new AdapterStopError("This channel requires an article manuscript.");
  if (!delivery.title.trim()) throw new AdapterStopError("Add an article title before filling X.");
  const clean = delivery.cleanHtml.trim() || manuscriptToCleanHtml(delivery.plainText, delivery.title).cleanHtml;
  const intro = articleIntro(delivery);
  const { anchoredHtml, placements } = buildAnchoredArticleHtml(clean, delivery.orderedFigures, undefined, intro.plain);
  if (!anchoredHtml) throw new AdapterStopError("Add the article body before filling X.");
  const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const html = intro.html + anchoredHtml;
  let legacyHtml = html;
  const figures = placements.map(({ anchorToken, caption }) => {
    if (caption?.trim()) {
      const marker = "<p>" + anchorToken + "</p>";
      legacyHtml = legacyHtml.replace(marker, () => marker + "<p><em>" + escape(caption.trim()) + "</em></p>");
    }
    return { anchorToken, ...(caption ? { caption } : {}) };
  });
  const check = {
    title: delivery.title, html, expectedHandle, cover: Boolean(delivery.cover), figures,
    ...(legacyHtml === html ? {} : { legacyHtml }),
  };
  const payload: ArticleInjectPayload = {
    ...(target.xDelegated && !job.automatic ? { xDelegated: true } : {}),
    expectedHandle, title: delivery.title, htmlContent: html, plainText: intro.plain + delivery.plainText, reverseFigures: [],
    ...(job.automatic ? { automatic: true } : {}),
    ...(legacyHtml === html ? {} : { legacyHtml }),
  };
  return { check, payload, placements, cover: delivery.cover };
}

async function inspectXArticle(
  tabId: number,
  check: XArticleCheck,
): Promise<XArticleProgress> {
  const timeoutMs = check.mode === "readback" ? 36000 : check.mode === "partial" ? 55000 : 12000;
  const read = () => runInjected(tabId, waitForXArticleDraftSavedMainWorld, { ...check, timeoutMs }, timeoutMs + 15000, new XArticleTimeout());
  const result = await read().catch((error: unknown) => {
    if (error instanceof XArticleTimeout) return read();
    throw error;
  });
  settledInject(result);
  if (!result.article || result.activeHandle?.toLowerCase() !== check.expectedHandle ||
      !check.draftUrl || xArticleUrl(result.draftUrl) !== check.draftUrl) {
    throw new AdapterStopError("X didn’t confirm this draft. Keep it open and retry.", "save-pending");
  }
  return result.article;
}

export async function verifySavedXArticle(
  tabId: number,
  draftUrl: string,
  job: PublishJob,
  target: DeliveryTarget,
  override: ChannelOverride | undefined,
): Promise<void> {
  const url = xArticleUrl(draftUrl);
  if (!url) throw new AdapterStopError("Open the saved article in X.");
  const { check } = xArticleEdition(job, target, override);
  await inspectXArticle(tabId, { ...check, mode: "complete", draftUrl: url });
}

async function readBackXArticle(
  draftUrl: string,
  check: Omit<XArticleCheck, "mode">,
  delegated: boolean,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const tab = await chrome.tabs.create({ url: delegated ? "https://x.com/home" : draftUrl, active: false });
  if (tab.id === undefined) throw new AdapterStopError("X couldn’t reopen this draft.", "save-pending");
  const id = tab.id;
  try {
    await waitForTabComplete(id, 16000, signal);
    signal?.throwIfAborted();
    if (delegated && (!await restoreXDelegate(id, check.expectedHandle, signal) ||
      !await followDelegateArticles(id, check.expectedHandle, draftUrl, signal))) {
      throw new AdapterStopError("Check the original article in the delegated account’s drafts.", "save-pending");
    }
    await inspectXArticle(id, { ...check, draftUrl, mode: "readback" });
  } finally {
    await chrome.tabs.remove(id).catch(() => {});
  }
}

async function fillXArticleText(
  ctx: ComposerContext,
  payload: ArticleInjectPayload,
): Promise<InjectResult> {
  const { tabId, signal, resumeArticleUrl } = ctx;
  signal?.throwIfAborted();
  const attempt = (next: ArticleInjectPayload) => runInjected(tabId, injectXArticleMainWorld, next, 65000, new XArticleTimeout());
  if (ctx.target.original) {
    if (!resumeArticleUrl || ctx.target.original.url !== resumeArticleUrl || ctx.job.automatic || !ctx.target.edition)
      throw new AdapterStopError("Check the selected X draft.", "save-pending");
    return attempt({ ...payload, skipOpen: true, resumeUrl: resumeArticleUrl, original: ctx.target.original });
  }
  if (resumeArticleUrl) return { ok: true, draftUrl: resumeArticleUrl };
  const recover = async (err: unknown): Promise<InjectResult> => {
    signal?.throwIfAborted();
    const url = xArticleUrl((await chrome.tabs.get(tabId).catch(() => undefined))?.url);
    if (!url) throw err;
    const handle = await waitForActiveHandle(tabId, () => true, 10000, signal, true);
    if (!handle || handle.toLowerCase() !== payload.expectedHandle) throw err;
    return { ok: true, draftUrl: url, activeHandle: handle };
  };
  let result = await attempt(payload).catch(recover);
  signal?.throwIfAborted();
  if (!result.ok && result.reopenUrl !== undefined) {
    if (result.reopenUrl) {
      if (payload.xDelegated || !/^https:\/\/x\.com\/compose\/articles\/new\/?(?:[?#].*)?$/.test(result.reopenUrl)) {
        throw new AdapterStopError("Open a new X article for this account.");
      }
      await navigateTabAndWait(tabId, result.reopenUrl, 12000, signal);
    } else {
      await waitForTabComplete(tabId, 10000, signal);
    }
    signal?.throwIfAborted();
    result = await attempt({ ...payload, skipOpen: true }).catch(recover);
  }
  return result;
}

async function fillXArticleDraft(
  ctx: ComposerContext,
): Promise<{ readonly draftUrl: string; readonly activeHandle: string }> {
  const { signal, tabId, resumeArticleUrl } = ctx;
  const { check, payload, placements, cover } = xArticleEdition(ctx.job, ctx.target, ctx.override);
  const { expectedHandle } = check;
  const total = 2 + (cover ? 1 : 0) + placements.length;
  const files = new Map<string, File>();
  ctx.reportProgress(0, total);
  for (const asset of [cover, ...placements.map((figure) => figure.asset)]) {
    if (!asset || files.has(asset.cid)) continue;
    signal?.throwIfAborted();
    const file = await withDeadline(ctx.resolveAsset(asset, "16:9"), 25000,
      new AdapterStopError("An article image took too long to load. Reconnect and retry."));
    if (!file.size || !file.type.startsWith("image/") || /^image\/svg/i.test(file.type)) {
      throw new AdapterStopError("Check the original images before filling X.");
    }
    files.set(asset.cid, file);
  }
  signal?.throwIfAborted();
  if (resumeArticleUrl && xArticleUrl(resumeArticleUrl) !== resumeArticleUrl) {
    throw new AdapterStopError("Open the original X article before retrying.");
  }
  await chrome.tabs.update(tabId, { active: true });
  const assertAccount = async (stable = false): Promise<void> => {
    const current = await waitForActiveHandle(tabId, () => true, 10000, signal, stable);
    if (current.toLowerCase() !== expectedHandle) {
      throw new AdapterStopError("Check the signed-in X account before continuing.", "account-mismatch", current);
    }
  };
  await assertAccount(true);
  let opened = resumeArticleUrl;
  try {
    const text = await fillXArticleText(ctx, ctx.target.original && resumeArticleUrl ?
      { ...payload, originalCheck: { ...check, mode: "partial", draftUrl: resumeArticleUrl } } : payload);
    signal?.throwIfAborted();
    const prior = !resumeArticleUrl && !ctx.job.automatic ? xArticleUrl(text.existingDraftUrl) : undefined;
    const draftUrl = prior ?? xArticleUrl(text.draftUrl);
    if (prior) {
      if (payload.xDelegated) {
        if (!await followDelegateArticles(tabId, expectedHandle, prior, signal)) {
          throw new AdapterStopError("Check the existing draft in the delegated account.", "save-pending");
        }
      } else {
        await navigateTabAndWait(tabId, prior, 16000, signal);
      }
      await assertAccount(true);
      const stored = await inspectXArticle(tabId, { ...check, mode: "partial", draftUrl: prior });
      signal?.throwIfAborted();
      if ((stored.missing.length || stored.needsCover || stored.captions.length) &&
        !stored.missing.some((item) => item.anchorToken)) {
        throw new AdapterStopError("An existing draft has this title. Check it in X before adding images.", "save-pending");
      }
    }
    if (draftUrl && (prior || text.ok || text.code === "save-pending")) {
      if (opened && opened !== draftUrl) throw new AdapterStopError("The X article address changed.");
      opened = draftUrl;
      ctx.onArticleOpened?.(draftUrl);
    }
    if (!prior) settledInject(text);
    if (!draftUrl) throw new AdapterStopError("X hasn’t assigned a draft address. Keep the article open.", "save-pending");
    const progress = async (): Promise<XArticleProgress> => {
      signal?.throwIfAborted();
      const status = await inspectXArticle(tabId, { ...check, mode: "partial", draftUrl });
      signal?.throwIfAborted();
      ctx.reportProgress(total - 1 - status.missing.length - status.captions.length - Number(status.needsCover), total);
      return status;
    };
    const writeOnce = async <T>(func: (arg: T) => Promise<InjectResult>, arg: NoInfer<T>, timeoutMs: number) => {
      try {
        settledInject(await runInjected(tabId, func, arg, timeoutMs, new XArticleTimeout()));
      } catch (error) {
        if (!(error instanceof XArticleTimeout)) throw error;
      }
      return progress();
    };
    let status = await progress();
    while (status.needsCover || status.missing.length || status.captions.length) {
      const captionIndex = status.captions[0];
      if (captionIndex !== undefined) {
        await assertAccount();
        signal?.throwIfAborted();
        const revised = await writeOnce(writeXArticleCaptionMainWorld, {
          ...check, mode: "partial", draftUrl, captionIndex,
        }, 30000);
        if (revised.captions.includes(captionIndex) || revised.missing.length !== status.missing.length ||
          revised.captions.length !== status.captions.length - 1 || revised.needsCover !== status.needsCover) {
          throw new AdapterStopError("Check the caption on the last X image.", "save-pending");
        }
        status = revised;
        continue;
      }
      const missing = status.needsCover ? undefined : status.missing[0];
      const placement = missing && placements[missing.index];
      const asset = status.needsCover ? cover : placement?.asset;
      const original = asset && files.get(asset.cid);
      if (!original) throw new AdapterStopError("Check the source for this image.", "save-pending");
      const file = await serializeFileForPage(original);
      await assertAccount();
      signal?.throwIfAborted();
      const media: XArticleMediaRequest = {
        file, expectedHandle, draftUrl,
        check: { ...check, mode: "partial", draftUrl },
        ...(ctx.job.automatic ? { automatic: true } : {}),
        ...(placement && missing ? {
          role: "inline", figureIndex: missing.index, blockIndex: placement.blockIndex, offset: missing.offset,
          markers: check.figures.map((item) => item.anchorToken),
          ...(missing.anchorToken ? { anchorToken: missing.anchorToken } : {}),
        } : { role: "cover" }),
      };
      const next = await writeOnce(injectXArticleMediaMainWorld, media, 60000);
      if (next.needsCover || (missing && next.missing.some((item) => item.index === missing.index)) ||
          next.missing.length !== status.missing.length - Number(Boolean(missing))) {
        throw new AdapterStopError("X didn’t keep the last image in place. Check this draft before retrying.", "save-pending");
      }
      status = next;
    }
    await readBackXArticle(draftUrl, check, Boolean(payload.xDelegated), signal);
    await assertAccount();
    signal?.throwIfAborted();
    ctx.reportProgress(total, total);
    return { draftUrl, activeHandle: expectedHandle };
  } catch (error) {
    signal?.throwIfAborted();
    if (!opened) throw error;
    throw new AdapterStopError(
      error instanceof Error ? error.message : "Keep the X draft open and retry the save.",
      "save-pending", error instanceof AdapterStopError ? error.activeHandle ?? expectedHandle : expectedHandle,
    );
  }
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
  const intro = articleIntro(delivery, channel === "substack");
  const substackHeroCover = channel === "substack" ? delivery.cover : undefined;
  const firstInline = delivery.inlineFigures[0];
  const hasBodyText = Boolean(delivery.cleanHtml.trim());
  const substackCoverAlreadyLeading = Boolean(
    substackHeroCover &&
      firstInline &&
      (!hasBodyText || firstInline.blockIndex < 0) &&
      firstInline.asset.cid === substackHeroCover.cid,
  );
  const anchored =
    substackHeroCover && !substackCoverAlreadyLeading
      ? buildAnchoredArticleHtml(delivery.cleanHtml, [
          { blockIndex: -1, asset: substackHeroCover },
          ...delivery.orderedFigures,
        ])
      : { anchoredHtml: delivery.anchoredHtml, placements: delivery.inlineFigures };
  const dedicatedCover = channel === "substack" ? undefined : delivery.cover;
  const total = (dedicatedCover ? 1 : 0) + anchored.placements.length;
  let uploaded = 0;
  let cover: SerializedFileTransfer | undefined;
  if (dedicatedCover) {
    cover = await serializeFileForPage(await ctx.resolveAsset(dedicatedCover, preferredAspect));
    uploaded += 1;
    ctx.reportProgress(uploaded, total);
  }
  const inlineFigures: Array<{
    readonly blockIndex: number;
    readonly anchorToken: string;
    readonly caption?: string;
    readonly file: SerializedFileTransfer;
  }> = [];
  for (const fig of anchored.placements) {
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
  let anchoredWithCaptions = anchored.anchoredHtml;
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
    ...(intro.field ? { subtitle: intro.field } : {}),
    ...((ctx.target.edition || ctx.job.automatic) && channel === "substack" && ctx.override?.destinationSubtarget
      ? { expectedPublication: ctx.override.destinationSubtarget } : {}),
    htmlContent: intro.html + delivery.cleanHtml,
    ...(inlineFigures.length > 0 ? { anchoredHtml: intro.html + anchoredWithCaptions } : {}),
    plainText: intro.plain + delivery.plainText,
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
