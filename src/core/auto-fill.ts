import type { CityDraftSummary, CityIdentitySession, DeliveryTarget, PublishJob } from "../contracts/composer.ts";
import type { ActiveDeliveryRun, ChannelSessionInfo } from "../contracts/messages.ts";
import { normalizeChannelHandle } from "./channel-settings.ts";
import { editionAccount } from "./target-edition.ts";
import { cityScopeKey } from "./city-scope.ts";
import { cityArticleContent } from "./city-article.ts";
import { isRecord } from "./city-bridge-parser.ts";
import { extractInlineFiguresFromHtml } from "./article-figures.ts";

export interface FillRule {
  readonly id: string;
  readonly scope: string;
  readonly bot: string;
  readonly source: string;
  readonly lang: string;
  readonly after: number;
  readonly target: DeliveryTarget;
}

const channels = ["x-article", "medium", "substack"] as const;
export const ruleKey = (scope: string, channel?: string) =>
  channel ? "zupost_auto_fill_v2:" + scope + ":" + channel : "zupost_auto_fill_v1:" + scope;

export const ruleKeys = (scope: string) => [...channels.map((ch) => ruleKey(scope, ch)), ruleKey(scope)];

function validTarget(target: unknown): target is DeliveryTarget {
  if (!isRecord(target) || typeof target.id !== "string" || !target.id ||
    typeof target.expectedHandle !== "string" || !target.expectedHandle.trim() ||
    target.edition !== undefined || target.xDelegated !== undefined) return false;
  if (target.channel === "substack") {
    const pub = target.destinationSubtarget;
    return typeof pub === "string" && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(pub) &&
      pub !== "www" && target.expectedHandle.toLowerCase() === pub;
  }
  return (target.channel === "x-article" || target.channel === "medium") && target.destinationSubtarget === undefined;
}

export function fillRules(scope: string, storage: Readonly<Record<string, unknown>>) {
  return ruleKeys(scope).flatMap((key) => {
    const rule = storage[key];
    if (!scope || !isRecord(rule) || rule.scope !== scope || typeof rule.id !== "string" || !rule.id ||
      typeof rule.bot !== "string" || !rule.bot || typeof rule.source !== "string" || !rule.source ||
      typeof rule.lang !== "string" || !rule.lang || typeof rule.after !== "number" || !Number.isSafeInteger(rule.after) ||
      !validTarget(rule.target)) return [];
    const { id, bot, source, lang, after, target } = rule;
    if (key === ruleKey(scope) ? target.channel === "substack" : key !== ruleKey(scope, target.channel)) return [];
    return [{ key, rule: { scope, id, bot, source, lang, after, target } }];
  });
}

export async function readFillRules(scope: string) {
  return fillRules(scope, await chrome.storage.local.get(ruleKeys(scope)));
}

export function matchesAccount(target: DeliveryTarget, session?: ChannelSessionInfo): boolean {
  const handle = normalizeChannelHandle(target.channel, target.expectedHandle).toLowerCase();
  return Boolean(
    validTarget(target) && handle &&
      session?.channel === target.channel &&
      session.signedIn &&
      session.permissionGranted &&
      normalizeChannelHandle(target.channel, session.activeHandle).toLowerCase() === handle,
  );
}

export function canQueueFill(runs: readonly ActiveDeliveryRun[], job: PublishJob): boolean {
  const target = job.targets[0];
  if (!target || job.targets.length !== 1 || !job.automatic) return false;
  const account = editionAccount(target).toLowerCase();
  return !runs.some(({ job: prior }) => {
    if (prior.cityHost !== job.cityHost || prior.cityDid !== job.cityDid || prior.authorDid !== job.authorDid) return false;
    if (prior.draftId === job.draftId && (!prior.automatic || prior.contentCid !== job.contentCid ||
      prior.targets.some((t) => t.channel === target.channel))) return true;
    return prior.targets.some((t) => t.edition?.draftId === job.draftId && t.channel === target.channel &&
      editionAccount(t).toLowerCase() === account);
  });
}

export function automaticJob(
  session: CityIdentitySession,
  rule: FillRule,
  draft: CityDraftSummary,
  tab: number,
): PublishJob | undefined {
  const scope = cityScopeKey(session);
  const proof = draft.autoFill;
  if (
    !scope ||
    rule.scope !== scope ||
    !validTarget(rule.target) ||
    !proof ||
    proof.bot !== rule.bot ||
    proof.source !== rule.source ||
    draft.lang !== rule.lang ||
    proof.received <= rule.after ||
    !draft.eventId ||
    !draft.fromRefs?.length ||
    draft.format !== "article" ||
    draft.targets?.length ||
    draft.targetEditions?.length ||
    draft.owner !== "me" ||
    draft.entityId !== "me:" + session.viewerDid ||
    !draft.title.trim() ||
    !draft.plainText.trim() ||
    !draft.articleBlocks?.length ||
    !/^(?:recap|article)-[a-f0-9]{32}-[a-zA-Z0-9-]+$/.test(draft.id) ||
    !draft.id.endsWith("-" + draft.lang)
  )
    return;
  const content = cityArticleContent(draft);
  if (
    draft.mediaCount !== content.assets.length ||
    draft.articleBlocks.some(
      (b) =>
        b.kind === "image" &&
        (!b.assetCids?.length || b.assetCids.some((cid) => !content.assets.some((a) => a.cid === cid))),
    )
  )
    return;
  for (const asset of content.assets) {
    if (asset.source.kind !== "url") return;
    try {
      const url = new URL(asset.source.url);
      if (
        url.host !== session.cityHost ||
        !url.pathname.startsWith("/.well-known/") ||
        (url.protocol !== "https:" && url.hostname !== "127.0.0.1")
      )
        return;
    } catch {
      return;
    }
  }
  const { cleanHtml, figures } = extractInlineFiguresFromHtml({
    rawHtml: content.bodyHtml,
    fallbackHtml: "",
    attachedMedia: content.assets,
    cityHost: session.cityHost,
    ...(content.cover ? { coverAsset: content.cover } : {}),
  });
  if (!cleanHtml) return;
  const handle = normalizeChannelHandle(rule.target.channel, rule.target.expectedHandle).toLowerCase();
  const jobId = JSON.stringify([scope, draft.id, proof.revision, rule.target.channel, handle]);
  return {
    jobId,
    origin: "agent",
    surface: "studio",
    cityDid: session.cityDid,
    cityHost: session.cityHost,
    authorDid: session.viewerDid,
    entityId: draft.entityId,
    owner: "me",
    draftId: draft.id,
    eventId: draft.eventId,
    sourceRefs: content.sourceRefs,
    ...(draft.workKind ? { workKind: draft.workKind } : {}),
    ...(draft.creator?.length ? { creator: draft.creator } : {}),
    ...(draft.creditText ? { creditText: draft.creditText } : {}),
    contentCid: proof.revision,
    targets: [rule.target],
    automatic: { rule: rule.id, tab },
    work: {
      kind: "article",
      ...(draft.workKind ? { workKind: draft.workKind } : {}),
      title: draft.title,
      ...(draft.subtitle ? { subtitle: draft.subtitle } : {}),
      lead: draft.lead,
      plainText: draft.plainText,
      links: [],
      cleanHtml,
      figures,
      ...(content.cover ? { cover: content.cover } : {}),
    },
  };
}

export function serializedFills(
  reserved: (key: string) => Promise<boolean>,
  reserve: (key: string) => Promise<void>,
  ready: (job: PublishJob) => Promise<boolean>,
  start: (job: PublishJob) => Promise<unknown>,
) {
  let tail = Promise.resolve();
  const pending = new Set<string>();
  return (job: PublishJob) => {
    const key = "zupost_fill_claim_v1:" + job.jobId;
    if (pending.has(key)) return tail;
    pending.add(key);
    const work = tail
      .then(async () => {
        if ((await reserved(key)) || !(await ready(job))) return;
        await reserve(key);
        await start(job);
      })
      .finally(() => pending.delete(key));
    tail = work.catch(() => {});
    return work;
  };
}
