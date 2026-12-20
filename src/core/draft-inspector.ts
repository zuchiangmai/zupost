import type {
  ChannelId,
  CityDraftSummary,
  CityIdentitySession,
  DeliveryTarget,
  DraftDomAudit,
  DraftInspectionSnapshot,
  PublishJob,
} from "../contracts/composer.ts";
import {
  coerceAccountForWorkKind,
  type ConnectedChannelAccount,
} from "./channel-accounts.ts";
import { hasStructuredCityArticle } from "./city-article.ts";
import { assignedEdition, editionChoices } from "./edition-picker.ts";
import { buildVenuePublishJob, hydrateVenueDraftPair, resolveVenueDraftPair } from "./format-engine.ts";
import { prepareSlideImages } from "./recap-media.ts";

export function probeFilledComposerMainWorld(): DraftDomAudit {
  const norm = (s: string | null | undefined): string => (s ?? "").replace(/\s+/g, " ").trim();
  const readInputVal = (node: Element | null | undefined): string => {
    if (!node) return "";
    if ("value" in node && typeof node.value === "string") return norm(node.value);
    return norm(node.textContent);
  };

  let titleText = "";
  const titleCandidates = document.querySelectorAll(
    "textarea#post-title, textarea[placeholder*='Title' i], textarea[placeholder*='标题'], textarea[name='Article Title'], input[placeholder*='Title' i], h3[data-testid='editorTitleParagraph'], h1[contenteditable='true']",
  );
  for (const node of titleCandidates) {
    const val = readInputVal(node);
    if (val) {
      titleText = val;
      break;
    }
  }
  if (!titleText) {
    const redditTitle =
      document.querySelector('post-composer-title[name="title"]')?.shadowRoot?.querySelector("textarea") ??
      document.querySelector("faceplate-textarea-input")?.shadowRoot?.querySelector('textarea[id="innerTextArea"]');
    titleText = readInputVal(redditTitle);
  }

  const outlet = document.querySelector("div#interop-outlet");
  const roots: Array<Document | ShadowRoot> =
    outlet && outlet.shadowRoot ? [outlet.shadowRoot, document] : [document];

  let bodyChars = 0;
  let hasRichBlocks = false;
  const seenEditors = new Set<Element>();

  for (const root of roots) {
    const editors = root.querySelectorAll(
      '[data-testid^="tweetTextarea_"][contenteditable="true"], .x-article-editor[contenteditable="true"], [data-lexical-editor="true"][contenteditable="true"], .ProseMirror[contenteditable="true"], .ql-editor[contenteditable="true"], .public-DraftEditor-content[contenteditable="true"], div[contenteditable="true"], [role="dialog"] textarea',
    );
    for (const el of editors) {
      if (seenEditors.has(el)) continue;
      if (Array.from(seenEditors).some((prev) => prev.contains(el) || el.contains(prev))) continue;
      if (el.matches("h1, h3[data-testid='editorTitleParagraph']")) continue;
      seenEditors.add(el);
      const txt =
        el.tagName.toLowerCase() === "textarea" && "value" in el && typeof el.value === "string"
          ? norm(el.value)
          : norm((el as HTMLElement).innerText || el.textContent);
      bodyChars += txt.length;
      if (el.querySelector("h1, h2, h3, blockquote, strong, b, ul, ol, a")) {
        hasRichBlocks = true;
      }
    }
  }

  const visualNodes = document.querySelectorAll(
    'article img, main [data-lexical-decorator="true"] img, main figure img, .ProseMirror img, .DraftEditor-root img, [role="dialog"] [data-testid="attachments"] img, [role="dialog"] img[src^="blob:"], [role="dialog"] img[src^="data:"]',
  );
  const uniqueSrcs = new Set<string>();
  for (const img of visualNodes) {
    if (img.closest('[data-testid="SideNav_AccountSwitcher_Button"], nav, header')) continue;
    const src = img.getAttribute("src") || ("src" in img && typeof img.src === "string" ? img.src : "");
    if (src) uniqueSrcs.add(src);
  }
  if (outlet && outlet.shadowRoot) {
    for (const img of outlet.shadowRoot.querySelectorAll("img")) {
      const src = img.getAttribute("src") || ("src" in img && typeof img.src === "string" ? img.src : "");
      if (src) uniqueSrcs.add(src);
    }
  }

  let warningText = "";
  for (const alertEl of document.querySelectorAll('[role="alert"], [data-testid="paywallScrim"], [data-testid="countdown-circle"]')) {
    const txt = norm(alertEl.textContent);
    if (txt && (/^-\d+$/.test(txt) || /limit|error|exceed|premium|failed|超|错误|上限/i.test(txt))) {
      warningText = txt.slice(0, 200);
      break;
    }
  }

  return {
    titleText: titleText.slice(0, 240),
    bodyChars,
    imageCount: uniqueSrcs.size,
    hasRichBlocks,
    ...(warningText ? { warningText } : {}),
  };
}

export async function captureTabInspection(input: {
  readonly tabId: number;
  readonly channel: ChannelId;
  readonly draftId: string;
  readonly draftUrl: string;
  readonly activeHandle?: string;
  readonly downscaleDataUrl?: (dataUrl: string) => Promise<string | undefined>;
}): Promise<DraftInspectionSnapshot | undefined> {
  if (!chrome.scripting?.executeScript || !chrome.tabs?.get) return;
  const currentTab = async () => {
    const tab = await chrome.tabs.get(input.tabId).catch(() => undefined);
    return tab?.url === input.draftUrl ? tab : undefined;
  };
  if (!await currentTab()) return;
  const frames = await chrome.scripting.executeScript({
    target: { tabId: input.tabId },
    world: "MAIN",
    func: probeFilledComposerMainWorld,
  }).catch(() => undefined);
  const domAudit = frames?.[0]?.result;
  if (!domAudit || !Number.isFinite(domAudit.bodyChars) ||
      !(domAudit.bodyChars > 0 || domAudit.imageCount > 0)) return;
  const tab = await currentTab();
  if (!tab) return;
  let screenshotDataUrl: string | undefined;
  if (chrome.tabs.captureVisibleTab && tab.active && tab.windowId !== undefined) {
    const rawUrl = await chrome.tabs
      .captureVisibleTab(tab.windowId, { format: "jpeg", quality: 70 })
      .catch(() => undefined);
    if (typeof rawUrl === "string" && rawUrl.startsWith("data:image/")) {
      screenshotDataUrl = input.downscaleDataUrl
        ? ((await input.downscaleDataUrl(rawUrl).catch(() => undefined)) ?? rawUrl)
        : rawUrl;
    }
    const after = await currentTab();
    if (!after?.active || after.windowId !== tab.windowId) return;
  }

  return {
    channel: input.channel,
    draftId: input.draftId,
    draftUrl: input.draftUrl,
    ...(input.activeHandle ? { activeHandle: input.activeHandle } : {}),
    capturedAt: Date.now(),
    ...(screenshotDataUrl ? { screenshotDataUrl } : {}),
    domAudit,
  };
}

export async function buildSidePanelQuickJob(input: {
  readonly drafts: readonly CityDraftSummary[];
  readonly draftId: string;
  readonly session: CityIdentitySession;
  readonly accounts: readonly ConnectedChannelAccount[];
}): Promise<PublishJob | null> {
  const wantedId = input.draftId.trim();
  const fallback = !wantedId ? input.drafts.find((d) => d.workKind !== "replay") : undefined;
  const pair = wantedId
    ? resolveVenueDraftPair(input.drafts, wantedId)
    : fallback
      ? resolveVenueDraftPair(input.drafts, fallback.id)
      : null;
  if (!pair || input.accounts.length === 0) return null;
  if (pair.primary.targetEditions && (pair.primary.targetEditions.length !== input.accounts.length ||
      new Set(input.accounts.map((account) => account.id)).size !== input.accounts.length)) return null;
  if (pair.primary.targetEditions || pair.primary.editionIds) {
    const entity = input.session.activeEntityId;
    if (!entity || (pair.primary.entityId && pair.primary.entityId !== entity) ||
        (pair.primary.owner && pair.primary.owner !== input.session.activeEntityKind) ||
        input.accounts.some((a) => a.entityId && a.entityId !== entity)) return null;
  }

  const hydrated = hydrateVenueDraftPair(pair);
  const effectiveAccounts = input.accounts.map((acc) =>
    coerceAccountForWorkKind(acc, hydrated.workKind),
  );
  if (effectiveAccounts.some((acc) => acc.defaultChannel === "x-article" && acc.xDraftVia === "post")) return null;
  const channels = [...new Set(effectiveAccounts.map((acc) => acc.defaultChannel))];
  const substackAcc = effectiveAccounts.find((acc) => acc.familyId === "substack" && acc.subtarget);
  const redditAcc = effectiveAccounts.find((acc) => acc.familyId === "reddit" && acc.subtarget);

  const baseJob = buildVenuePublishJob({
    hydrated,
    targets: channels,
    session: input.session,
    surface: "side-panel",
    ...(pair.primary.targetEditions?.length ? { relayCanonical: false } : {}),
    ...(substackAcc?.subtarget ? { substackPub: substackAcc.subtarget } : {}),
    ...(redditAcc?.subtarget ? { redditSub: redditAcc.subtarget } : {}),
  });

  const choices = editionChoices(pair.primary, input.drafts, hydrated.articleWork);
  const targets: DeliveryTarget[] = [];
  const seenAccounts = new Set<string>();
  for (const acc of effectiveAccounts) {
    const assigned = assignedEdition(pair.primary, choices, acc);
    if (assigned === null || (!assigned && (choices.length > 1 || pair.primary.editionIds))) return null;
    if (assigned) {
      const identity = JSON.stringify([acc.familyId, (acc.subtarget || acc.handle || acc.id).replace(/^@/, "").toLowerCase()]);
      if (seenAccounts.has(identity)) return null;
      seenAccounts.add(identity);
    }
    targets.push({
      id: acc.id,
      channel: acc.defaultChannel,
      ...(acc.defaultChannel === "x-article" && acc.kind === "delegated" ? { xDelegated: true } : {}),
      ...(assigned ? { edition: assigned } : {}),
      ...(acc.handle ? { expectedHandle: acc.handle } : {}),
      ...(acc.subtarget ? { destinationSubtarget: acc.subtarget } : {}),
    });
  }
  const hasDirectXArticle = targets.some((t) => t.channel === "x-article");

  const withTargets: PublishJob = {
    ...baseJob,
    work:
      pair.primary.format === "short" &&
      hydrated.workKind !== "recap" &&
      !hasStructuredCityArticle(pair.primary)
        ? hydrated.deckShortWork
        : hydrated.articleWork,
    targets,
    ...(hasDirectXArticle ? { directXArticles: true } : {}),
  };

  return typeof Image === "function" ? prepareSlideImages(withTargets) : withTargets;
}
