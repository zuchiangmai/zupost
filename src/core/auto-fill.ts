import type { CityDraftSummary, CityIdentitySession, DeliveryTarget, PublishJob } from "../contracts/composer.ts";
import type { ChannelSessionInfo } from "../contracts/messages.ts";
import { normalizeChannelHandle } from "./channel-settings.ts";
import { cityScopeKey } from "./city-scope.ts";
import { cityArticleContent } from "./city-article.ts";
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

export const ruleKey = (scope: string) => "zupost_auto_fill_v1:" + scope;

export function matchesAccount(target: DeliveryTarget, session?: ChannelSessionInfo): boolean {
  const handle = normalizeChannelHandle(target.channel, target.expectedHandle).toLowerCase();
  return Boolean(
    (target.channel === "x-article" || target.channel === "medium") &&
      handle &&
      !target.destinationSubtarget &&
      session?.channel === target.channel &&
      session.signedIn &&
      session.permissionGranted &&
      normalizeChannelHandle(target.channel, session.activeHandle).toLowerCase() === handle,
  );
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
    !proof ||
    proof.bot !== rule.bot ||
    proof.source !== rule.source ||
    draft.lang !== rule.lang ||
    proof.received <= rule.after ||
    !draft.eventId ||
    !draft.fromRefs?.length ||
    draft.format !== "article" ||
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
      ...(content.subtitle ? { subtitle: content.subtitle } : {}),
      lead: content.lead,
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
