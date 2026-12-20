import type { ChannelRunState, DeliveryTarget } from "../contracts/composer.ts";
import type { ActiveDeliveryRun } from "../contracts/messages.ts";
import { targetArticleUrl } from "../core/delivery-run.ts";

export function draftEvidence(target: DeliveryTarget, state: Extract<ChannelRunState, { state: "draft-ready" }>) {
  if (state.inspection?.domAudit.warningText) return "sp.needsReview";
  if (target.channel !== "x-article") return "sp.filled";
  return targetArticleUrl(target, state) ? "dist.savedArticle" : "sp.needsReview";
}

export function reviewCounts(targets: readonly DeliveryTarget[], states: ActiveDeliveryRun["states"], unavailable: (target: DeliveryTarget) => boolean = () => false) {
  let ready = 0;
  let published = 0;
  let skipped = 0;
  for (const target of targets) {
    const state = states[target.id];
    if (state?.state === "published") published++;
    if (state?.state === "skipped") skipped++;
    if (state?.state === "draft-ready" && !unavailable(target) && draftEvidence(target, state) !== "sp.needsReview") ready++;
  }
  return { ready, published, skipped };
}
