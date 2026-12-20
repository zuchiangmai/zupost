import { getComposerAdapter } from "../adapters/registry.ts";
import type { ChannelRunState, DeliveryTarget, DeliveryWait, PreflightIssue } from "../contracts/composer.ts";
import { cleanHandle } from "../core/delivery-run.ts";
import type { MessageKey } from "./i18n.ts";

type Translate = (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;

export function targetName(target: DeliveryTarget): string {
  const label = getComposerAdapter(target.channel)?.label ?? target.channel;
  const handle = cleanHandle(target.expectedHandle);
  return handle ? `${label} @${handle}` : label;
}

export function waitText(wait: DeliveryWait | undefined, t: Translate): string {
  if (!wait) return t("dist.statusQueued");
  if (wait.reason === "link") return t("dist.statusWaiting");
  const label = getComposerAdapter(wait.channel)?.label ?? wait.channel;
  const account = wait.handle ? "@" + wait.handle : label;
  if (wait.reason === "save-pending") return t("dist.waitForSave", { account });
  if (wait.reason === "other-draft") {
    return t("dist.otherDraft", { account, done: wait.uploaded ?? 0, total: wait.total ?? 1 });
  }
  return t("dist.statusWaitAccount", { account });
}

export function progressText(target: DeliveryTarget, state: Extract<ChannelRunState, { state: "running" }>, t: Translate): string {
  if (target.channel === "x-article" && state.total >= 2 && state.uploaded >= state.total - 1) return t("dist.checkingSave");
  if (target.channel === "x-article" && target.xDelegated && state.total === 1 && !state.uploaded) return t("dist.delegatedCheck");
  return t("dist.statusRunning", { done: state.uploaded, total: state.total });
}

export function stoppedText(target: DeliveryTarget, state: Extract<ChannelRunState, { state: "stopped" }>, t: Translate): string {
  if (state.code === "tab-closed") return t("dist.tabClosed");
  if (target.channel === "x-article" && target.xDelegated &&
    (state.code === "account-mismatch" || /delegated account/i.test(state.detail))) {
    return t("dist.delegatedRetry", { account: "@" + cleanHandle(target.expectedHandle) });
  }
  return state.detail;
}

export function preflightText(issue: PreflightIssue, name: string, t: Translate): string {
  switch (issue.code) {
    case "not-signed-in": return name + " · " + t("dist.notSignedIn");
    case "missing-account": return t("dist.missingAccount");
    case "missing-subtarget": return t("dist.redditSub");
    case "missing-visual": return t("dist.missingVisual", { name });
    case "media-limit": return t("dist.removePhotos", { name });
    case "length-limit": return t("dist.shorten", { name });
    default: return issue.message;
  }
}
