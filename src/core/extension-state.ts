import type {
  CityBridgeBundle,
  CityIdentitySession,
} from "../contracts/composer.ts";
import type {
  ActiveDeliveryRun,
  ExtensionStateChannelWire,
  ExtensionStatePayloadWire,
  ExtensionStateRunWire,
  ExtensionStateTargetWire,
} from "../contracts/messages.ts";
import {
  mergeCityAndBrowserAccounts,
  type ConnectedChannelAccount,
} from "./channel-accounts.ts";
import { canAccessDelivery } from "./city-scope.ts";
import { workTitle } from "./delivery-run.ts";

export function toExtensionStateChannels(
  accounts: readonly ConnectedChannelAccount[],
): readonly ExtensionStateChannelWire[] {
  return accounts.map((acc) => ({
    id: acc.id,
    channel: acc.defaultChannel,
    handle: acc.handle,
    label: acc.displayName,
    entityScope: acc.entityId ?? "",
    ...(acc.subtarget ? { subtarget: acc.subtarget } : {}),
    source: acc.source === "city" ? "city" : "browser",
  }));
}

export function toExtensionStateRuns(
  runs: readonly ActiveDeliveryRun[],
): readonly ExtensionStateRunWire[] {
  return runs.map((run) => {
    const targets: ExtensionStateTargetWire[] = run.job.targets.map((target) => {
      const st = run.states[target.id];
      const handle =
        (st && "activeHandle" in st && st.activeHandle) ||
        target.expectedHandle ||
        undefined;
      const draftUrl = st && "draftUrl" in st ? st.draftUrl : undefined;
      const publishedUrl = st?.state === "published" ? st.publishedUrl : undefined;
      const error = st?.state === "stopped" ? st.detail : undefined;
      return {
        id: target.id,
        channel: target.channel,
        ...(handle ? { handle } : {}),
        state: st?.state ?? "queued",
        ...(draftUrl ? { draftUrl } : {}),
        ...(publishedUrl ? { publishedUrl } : {}),
        ...(error ? { error } : {}),
      };
    });
    return {
      runId: run.job.jobId,
      draftId: run.job.draftId,
      title: workTitle(run.job.work),
      ...(run.noteKey ? { noteKey: run.noteKey } : {}),
      targets,
    };
  });
}

export function buildExtensionStatePayload(input: {
  readonly version: string;
  readonly bundle?: CityBridgeBundle;
  readonly session?: CityIdentitySession;
  readonly browserAccounts: readonly ConnectedChannelAccount[];
  readonly runs: readonly ActiveDeliveryRun[];
}): ExtensionStatePayloadWire {
  const mergedAccounts = input.bundle
    ? mergeCityAndBrowserAccounts(input.bundle, input.browserAccounts)
    : input.browserAccounts;
  const scopedRuns = input.session
    ? input.runs.filter((run) => canAccessDelivery(run.job, input.session))
    : input.runs;
  return {
    version: input.version,
    channels: toExtensionStateChannels(mergedAccounts),
    runs: toExtensionStateRuns(scopedRuns),
  };
}
