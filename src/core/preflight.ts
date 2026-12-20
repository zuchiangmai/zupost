import type {
  ChannelId,
  ChannelOverride,
  CityCreatorCredit,
  CityWorkKind,
  PublishWork,
  ComposerAdapter,
  DeliveryTarget,
  PreflightHook,
  PreflightIssue,
  PublishJob,
} from "../contracts/composer.ts";
import type { ChannelSessionInfo } from "../contracts/messages.ts";
import { X_HANDLE } from "./channel-settings.ts";
import { buildCarouselPayload, resolveDeliveryForChannel, resolveWorkCityKind } from "./format-engine.ts";

function normalizeHandle(raw: string | undefined): string {
  return (raw ?? "").trim().replace(/^@/, "").toLowerCase();
}

export function runChannelPreflight(input: {
  readonly job: PublishJob;
  readonly target?: DeliveryTarget;
  readonly adapter: ComposerAdapter;
  readonly session?: ChannelSessionInfo;
  readonly hooks?: readonly PreflightHook[];
}): readonly PreflightIssue[] {
  const { job, adapter, session, hooks = [] } = input;
  const channel: ChannelId = adapter.channel;
  const target = input.target ?? job.targets.find((item) => item.channel === channel);
  const override = (target && job.overrides?.[target.id]) ?? job.overrides?.[channel];
  const issues: PreflightIssue[] = [];

  if (session && session.permissionGranted !== false && !session.signedIn) {
    issues.push({
      channel,
      code: "not-signed-in",
      message: `Sign in to ${adapter.label} in Chrome first.`,
    });
  }

  const expected = normalizeHandle(target?.expectedHandle);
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
      override?.destinationSubtarget ?? target?.destinationSubtarget ??
      (job.work.kind === "short" ? job.work.destinationSubtarget : undefined);
    if (!sub || !/^r\/[A-Za-z0-9_]{2,32}$/.test(sub.trim())) {
      issues.push({
        channel,
        code: "missing-subtarget",
        message: "Choose a target subreddit, like r/longevity.",
      });
    }
  }

  if (adapter.switchAccount && target && !X_HANDLE.test(target.expectedHandle?.trim() ?? "")) {
    issues.push({ channel, code: "missing-account", message: "Choose a valid X account before preparing a draft." });
  }
  issues.push(...previewDelivery(job.work, adapter, override, job.workKind, job.creator).issues);

  for (const hook of hooks) {
    if (hook.appliesTo.includes(channel)) {
      issues.push(...hook.inspect(job, channel));
    }
  }

  return issues;
}

export function previewDelivery(
  work: PublishWork,
  adapter: ComposerAdapter,
  override?: ChannelOverride,
  workKind?: CityWorkKind,
  creator?: readonly CityCreatorCredit[],
) {
  const { channel } = adapter;
  const issues: PreflightIssue[] = [];
  const effectiveWorkKind = workKind ?? resolveWorkCityKind(work);
  if (effectiveWorkKind === "recap" && (channel === "x" || channel === "x-long")) {
    issues.push({
      channel,
      code: "unsupported-format",
      message: "Recaps publish on X as X Articles only.",
    });
  }
  const carousel = channel === "instagram" || channel === "linkedin";
  const longPost = channel === "x-long";
  const options = {
    ...(effectiveWorkKind ? { workKind: effectiveWorkKind } : {}),
    ...(creator ? { creator } : {}),
    ...(override ? { override } : {}),
    ...(adapter.preferredAspect ? { preferredAspect: adapter.preferredAspect } : {}),
    ...(adapter.maxSegmentChars !== undefined ? { maxSegmentChars: adapter.maxSegmentChars } : {}),
    ...(adapter.maxMediaPerSegment !== undefined ? { maxMediaPerSegment: adapter.maxMediaPerSegment } : {}),
  };
  const delivery = carousel && (work.kind === "article" || work.kind === "short")
    ? buildCarouselPayload(work, {
        ...options,
        preferredAspect: adapter.preferredAspect ?? "16:9",
        maxSlides: Number.MAX_SAFE_INTEGER,
      })
    : resolveDeliveryForChannel(channel, work, longPost
        ? { ...options, maxSegmentChars: Number.MAX_SAFE_INTEGER, maxMediaPerSegment: Number.MAX_SAFE_INTEGER }
        : options);
  if (effectiveWorkKind === "recap" && (channel === "x-article" || channel === "medium" || channel === "substack")
      && (delivery.kind !== "article" || !delivery.title.trim() || !delivery.opening)) {
    issues.push({ channel, code: "unsupported-format", message: "The recap needs a title and body." });
  }
  if (delivery.kind === "carousel" || (longPost && delivery.kind === "thread")) {
    const text = delivery.kind === "carousel" ? delivery.caption : delivery.segments[0]?.text ?? "";
    const count = delivery.kind === "carousel" ? delivery.slides.length : delivery.segments[0]?.media.length ?? 0;
    const mediaLimit = channel === "instagram" ? 10 : channel === "linkedin" ? 9 : adapter.maxMediaPerSegment ?? 4;
    const tagLength = delivery.tags.reduce((length, tag) => length + tag.length + 2, 0);
    if (adapter.maxSegmentChars && text.length + tagLength > adapter.maxSegmentChars) {
      issues.push({ channel, code: "length-limit", message: adapter.label + " exceeds the character limit." });
    }
    if (count > mediaLimit) {
      issues.push({ channel, code: "media-limit", message: adapter.label + " supports up to " + mediaLimit + " images." });
    }
  }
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

  return { delivery, issues };
}
