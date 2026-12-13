import { getComposerAdapter } from "../adapters/registry.ts";
import type { DeliveryTarget, DeliveryWait } from "../contracts/composer.ts";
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
  return t("dist.statusWaitAccount", { account: wait.handle ? `@${wait.handle}` : label });
}
