import type {
  ChannelId,
  ComposerAdapter,
  PreflightHook,
  PreflightIssue,
  PublishJob,
} from "../contracts/composer.ts";
import type { ChannelSessionInfo } from "../contracts/messages.ts";
import { resolveDeliveryForChannel } from "./format-engine.ts";

function normalizeHandle(raw: string | undefined): string {
  return (raw ?? "").trim().replace(/^@/, "").toLowerCase();
}

export function runChannelPreflight(input: {
  readonly job: PublishJob;
  readonly adapter: ComposerAdapter;
  readonly session?: ChannelSessionInfo;
  readonly hooks?: readonly PreflightHook[];
}): readonly PreflightIssue[] {
  const { job, adapter, session, hooks = [] } = input;
  const channel: ChannelId = adapter.channel;
  const override = job.overrides?.[channel];
  const issues: PreflightIssue[] = [];

  if (session && session.permissionGranted !== false && !session.signedIn) {
    issues.push({
      channel,
      code: "not-signed-in",
      message: `Sign in to ${adapter.label} in Chrome first.`,
    });
  }

  const expected = normalizeHandle(job.targets.find((target) => target.channel === channel)?.expectedHandle);
  const actual = normalizeHandle(session?.activeHandle);
  if (session?.signedIn && expected && actual && expected !== actual) {
    issues.push({
      channel,
      code: "account-mismatch",
      message: `Signed in as @${actual}, not @${expected}.`,
    });
  }

  if (adapter.requiresSubtarget === "subreddit") {
    const sub =
      override?.destinationSubtarget ??
      (job.work.kind === "short" ? job.work.destinationSubtarget : undefined);
    if (!sub || !/^r\/[A-Za-z0-9_]{2,32}$/.test(sub.trim())) {
      issues.push({
        channel,
        code: "missing-subtarget",
        message: "Choose a target subreddit, like r/longevity.",
      });
    }
  }

  const delivery = resolveDeliveryForChannel(channel, job.work, {
    ...(override ? { override } : {}),
    ...(adapter.preferredAspect ? { preferredAspect: adapter.preferredAspect } : {}),
    ...(adapter.maxSegmentChars !== undefined ? { maxSegmentChars: adapter.maxSegmentChars } : {}),
    ...(adapter.maxMediaPerSegment !== undefined ? { maxMediaPerSegment: adapter.maxMediaPerSegment } : {}),
  });

  if (adapter.requiresVisualMedia) {
    const hasVisual =
      (delivery.kind === "carousel" && (delivery.slides.length > 0 || Boolean(delivery.deckPdf))) ||
      (delivery.kind === "thread" && delivery.segments.some((s) => s.media.length > 0)) ||
      (delivery.kind === "video");
    if (!hasVisual) {
      issues.push({
        channel,
        code: "missing-visual",
        message: `${adapter.label} requires at least 1 image or Quote Card.`,
      });
    }
  }

  if (delivery.kind === "video" && delivery.requiresStreamUpload) {
    issues.push({
      channel,
      code: "aspect-ratio",
      message: "Large video streams are scheduled for v2 chunked upload.",
      assetCid: delivery.video.cid,
    });
  }

  for (const hook of hooks) {
    if (hook.appliesTo.includes(channel)) {
      issues.push(...hook.inspect(job, channel));
    }
  }

  return issues;
}
