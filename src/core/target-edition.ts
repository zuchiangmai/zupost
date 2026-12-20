import type { DeliveryTarget, PublishJob, TargetEdition } from "../contracts/composer.ts";
import { normalizeChannelHandle, normalizeSubstackSubdomain, X_HANDLE } from "./channel-settings.ts";

export function hasTargetEditions(job: PublishJob): boolean {
  return Array.isArray(job.targets) && job.targets.some((target) => target?.edition !== undefined);
}

export function editionAccount(target: DeliveryTarget): string {
  const { channel, expectedHandle, destinationSubtarget } = target;
  if (channel === "substack") {
    return normalizeSubstackSubdomain(destinationSubtarget || normalizeChannelHandle(channel, expectedHandle));
  }
  return normalizeChannelHandle(channel, expectedHandle);
}

function validEdition(edition: TargetEdition): boolean {
  const work = edition?.work;
  return typeof edition?.draftId === "string" && Boolean(edition.draftId.trim()) &&
    typeof edition.lang === "string" && Boolean(edition.lang.trim()) &&
    Number.isSafeInteger(edition.revision) && edition.revision >= 0 &&
    work?.kind === "article" && typeof work.title === "string" &&
    typeof work.cleanHtml === "string" && typeof work.plainText === "string" &&
    Array.isArray(work.links) && Array.isArray(work.figures) &&
    (edition.sourceRefs === undefined || (Array.isArray(edition.sourceRefs) && edition.sourceRefs.every((ref) => typeof ref === "string"))) &&
    (edition.creator === undefined || Array.isArray(edition.creator)) &&
    (edition.contributor === undefined || Array.isArray(edition.contributor)) &&
    (edition.translator === undefined || Array.isArray(edition.translator)) &&
    (edition.agent === undefined || Array.isArray(edition.agent)) &&
    (edition.creditText === undefined || typeof edition.creditText === "string");
}

export function validTargetEditions(job: PublishJob): boolean {
  if (!Array.isArray(job.targets) || job.targets.some((target) => !target)) return false;
  if (job.targets.some((target) => target?.original !== undefined)) {
    if (!job.directXArticles || job.surface !== "side-panel" ||
      new Set(job.targets.map((target) => target.original?.url)).size !== job.targets.length ||
      job.targets.some((target) => !target.edition || target.channel !== "x-article" || !target.original ||
        typeof target.original.url !== "string" || typeof target.original.signature !== "string" ||
        !/^https:\/\/x\.com\/compose\/articles\/edit\/\d+$/.test(target.original.url) ||
        !/^[0-9a-f]{64}$/.test(target.original.signature))) return false;
  }
  if (!hasTargetEditions(job)) return true;
  if (job.automatic || job.origin !== "extension" || (job.surface !== "studio" && job.surface !== "side-panel")) return false;
  const ids = new Set<string>();
  const accounts = new Set<string>();
  for (const target of job.targets) {
    if (typeof target?.id !== "string" || !target.id.trim() || ids.has(target.id) ||
      !target.edition || !validEdition(target.edition)) return false;
    ids.add(target.id);
    const { channel, expectedHandle, destinationSubtarget, edition } = target;
    if ((expectedHandle !== undefined && typeof expectedHandle !== "string") ||
      (destinationSubtarget !== undefined && typeof destinationSubtarget !== "string")) return false;
    const account = editionAccount(target).toLowerCase();
    if (!account || account === "unknown") return false;
    if (channel === "x" || channel === "x-long" || channel === "x-article") {
      if (!X_HANDLE.test(expectedHandle ?? "") || (channel !== "x-article" &&
        (job.workKind === "recap" || edition.work.workKind === "recap"))) return false;
    }
    const key = JSON.stringify([channel === "x-long" || channel === "x-article" ? "x" : channel, account]);
    if (accounts.has(key)) return false;
    accounts.add(key);
  }
  return true;
}

export function jobForTarget(job: PublishJob, target: DeliveryTarget): PublishJob {
  const edition = job.targets.find((item) => item.id === target.id)?.edition;
  if (edition === undefined && !hasTargetEditions(job)) return job;
  if (!edition || !validEdition(edition)) throw new Error("This account needs a saved article version.");
  const { draftId, revision, work, sourceRefs, creator, creditText, contributor, translator, agent } = edition;
  const {
    sourceRefs: oldRefs, creator: oldCreator, creditText: oldCredit, noteKey, overrides,
    contributor: oldContributor, translator: oldTranslator, agent: oldAgent, ...rest
  } = job;
  const override = overrides?.[target.id];
  return {
    ...rest,
    draftId,
    sourceRevision: revision,
    work,
    ...(work.workKind ? { workKind: work.workKind } : {}),
    ...(sourceRefs ? { sourceRefs } : {}),
    ...(creator ? { creator } : {}),
    ...(contributor ? { contributor } : {}),
    ...(translator ? { translator } : {}),
    ...(agent ? { agent } : {}),
    ...(creditText ? { creditText } : {}),
    ...(override ? { overrides: { [target.id]: override } } : {}),
  };
}

export function sameTargetEdition(previous: PublishJob, prior: DeliveryTarget, job: PublishJob, target: DeliveryTarget): boolean {
  if (!prior.edition && !target.edition) return true;
  return Boolean(prior.edition && target.edition && prior.channel === target.channel &&
    normalizeChannelHandle(prior.channel, prior.expectedHandle).toLowerCase() ===
    normalizeChannelHandle(target.channel, target.expectedHandle).toLowerCase() &&
    prior.destinationSubtarget === target.destinationSubtarget &&
    JSON.stringify(prior.edition) === JSON.stringify(target.edition) &&
    JSON.stringify(previous.overrides?.[prior.id]) === JSON.stringify(job.overrides?.[target.id]));
}
