import { getComposerAdapter } from "../adapters/registry.ts";
import type {
  AssetRef,
  ChannelId,
  ChannelOverride,
  CityCreatorCredit,
  CityIdentitySession,
  CitySchedulableAccount,
  CitySchedulablePlatform,
  CityWorkKind,
  PublishWork,
  ServerScheduleMediaInput,
  ServerScheduleRequest,
  ServerScheduleSegmentInput,
  ServerScheduleTargetInput,
} from "../contracts/composer.ts";
import { fileToBase64, resolveAssetToFile } from "./asset-resolver.ts";
import type { ConnectedChannelAccount } from "./channel-accounts.ts";
import { normalizeHandle, X_HANDLE } from "./channel-settings.ts";
import { resolveDeliveryForChannel, resolveWorkCityKind } from "./format-engine.ts";

export function channelToSchedulablePlatform(channel: ChannelId): CitySchedulablePlatform | undefined {
  if (channel === "x" || channel === "x-long") return "x";
  if (channel === "bsky") return "bsky";
  if (channel === "farcaster") return "farcaster";
  if (channel === "threads") return "threads";
  if (channel === "instagram") return "ins";
  return undefined;
}

export interface MatchedSchedulableTarget {
  readonly account: ConnectedChannelAccount;
  readonly cityAccount: CitySchedulableAccount;
  readonly target: ServerScheduleTargetInput;
}

export function matchSchedulableTargets(
  selectedAccounts: readonly ConnectedChannelAccount[],
  schedulableAccounts: readonly CitySchedulableAccount[],
  activeEntityId: string,
  workKind?: CityWorkKind,
): readonly MatchedSchedulableTarget[] {
  if (selectedAccounts.length === 0 || schedulableAccounts.length === 0) return [];
  if (activeEntityId.startsWith("local-entity:")) return [];
  const matched: MatchedSchedulableTarget[] = [];
  const seenKeys = new Set<string>();

  for (const selected of selectedAccounts) {
    const platform = channelToSchedulablePlatform(selected.defaultChannel);
    if (workKind === "recap" && (selected.familyId === "x" || platform === "x")) continue;
    if (!platform || (platform === "x" && !X_HANDLE.test(selected.handle.trim()))) continue;
    const wantedHandle = normalizeHandle(selected.handle).toLowerCase();
    const candidates = schedulableAccounts.filter((item) =>
      item.entityIds.includes(activeEntityId) && item.platform === platform &&
      (!wantedHandle || normalizeHandle(item.handle).toLowerCase() === wantedHandle),
    );
    const hit = candidates[0];
    if (selected.entityId !== activeEntityId || !hit || candidates.length !== 1) continue;

    const dedupeKey = `${hit.platform}::${hit.owner}::${hit.id}::${hit.holder ?? ""}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    matched.push({
      account: selected,
      cityAccount: hit,
      target: {
        platform: hit.platform,
        account: hit.id,
        owner: hit.owner,
        ...(hit.holder ? { holder: hit.holder } : {}),
      },
    });
  }

  return matched;
}

async function resolveScheduleMediaItem(asset: AssetRef): Promise<ServerScheduleMediaInput> {
  const isRemoteCityCid =
    (asset.origin === "archive" || asset.origin === "pod") &&
    asset.cid.length > 0 &&
    !asset.cid.startsWith("local-") &&
    !asset.cid.startsWith("quote-");
  if (isRemoteCityCid) {
    return {
      cid: asset.cid,
      mime: asset.mime || "image/jpeg",
      origin: asset.origin ?? "archive",
      ...(asset.alt ? { alt: asset.alt } : {}),
      ...(asset.fromRef ? { fromRef: asset.fromRef } : {}),
    };
  }
  const file = await resolveAssetToFile(asset);
  const bytesBase64 = await fileToBase64(file);
  return {
    bytesBase64,
    mime: file.type || asset.mime || "image/jpeg",
    origin: "local",
    ...(asset.alt ? { alt: asset.alt } : {}),
    ...(asset.fromRef ? { fromRef: asset.fromRef } : {}),
  };
}

interface ScheduleInput {
  readonly session: CityIdentitySession;
  readonly runAt: number;
  readonly title?: string;
  readonly eventId?: string;
  readonly sourceRefs?: readonly string[];
  readonly workKind?: CityWorkKind;
  readonly creator?: readonly CityCreatorCredit[];
  readonly creditText?: string;
  readonly work: PublishWork;
  readonly overrides: Readonly<Record<ChannelId, ChannelOverride>>;
  readonly matched: readonly MatchedSchedulableTarget[];
}

export async function buildServerScheduleRequests(input: ScheduleInput): Promise<readonly ServerScheduleRequest[]> {
  const effectiveWorkKind = input.workKind ?? resolveWorkCityKind(input.work);
  const eligibleMatched =
    effectiveWorkKind === "recap"
      ? input.matched.filter(
          (item) =>
            item.target.platform !== "x" &&
            item.cityAccount.platform !== "x" &&
            item.account.familyId !== "x",
        )
      : input.matched;
  const batches = new Map<string, {
    matched: MatchedSchedulableTarget[];
    overrides: ScheduleInput["overrides"];
  }>();
  for (const item of eligibleMatched) {
    const { id, defaultChannel, subtarget } = item.account;
    const override = input.overrides[id] ?? input.overrides[defaultChannel];
    const key = JSON.stringify([defaultChannel, subtarget, override ? id : null]);
    const batch = batches.get(key);
    if (batch) batch.matched.push(item);
    else batches.set(key, {
      matched: [item],
      overrides: override ? { [defaultChannel]: override } : {},
    });
  }

  const requests: ServerScheduleRequest[] = [];
  for (const batch of batches.values()) {
    requests.push(await buildServerScheduleRequest({ ...input, ...batch }));
  }
  return requests;
}

export async function buildServerScheduleRequest(input: ScheduleInput): Promise<ServerScheduleRequest> {
  const {
    session,
    runAt,
    title,
    eventId,
    sourceRefs,
    workKind,
    creator,
    creditText,
    work,
    overrides,
    matched,
  } = input;
  const primaryTarget = matched[0];
  const primaryChannel = primaryTarget?.account.defaultChannel ?? "x";
  const adapter = getComposerAdapter(primaryChannel);
  const minSegmentChars = matched.reduce<number>((min, item) => {
    const chAdapter = getComposerAdapter(item.account.defaultChannel);
    return chAdapter?.maxSegmentChars !== undefined ? Math.min(min, chAdapter.maxSegmentChars) : min;
  }, adapter?.maxSegmentChars ?? 280);

  const override = overrides[primaryChannel];
  const delivery = resolveDeliveryForChannel(primaryChannel, work, {
    ...(override ? { override } : {}),
    ...(adapter?.preferredAspect ? { preferredAspect: adapter.preferredAspect } : {}),
    maxSegmentChars: minSegmentChars,
    ...(adapter?.maxMediaPerSegment !== undefined ? { maxMediaPerSegment: adapter.maxMediaPerSegment } : {}),
  });

  const segments: ServerScheduleSegmentInput[] = [];
  if (delivery.kind === "carousel") {
    const media: ServerScheduleMediaInput[] = [];
    for (const slide of delivery.slides) {
      media.push(await resolveScheduleMediaItem(slide));
    }
    segments.push({
      text: delivery.caption,
      ...(media.length > 0 ? { media } : {}),
    });
  } else if (delivery.kind === "thread") {
    for (const seg of delivery.segments) {
      const media: ServerScheduleMediaInput[] = [];
      for (const m of seg.media) {
        media.push(await resolveScheduleMediaItem(m));
      }
      segments.push({
        text: seg.text,
        ...(media.length > 0 ? { media } : {}),
      });
    }
  } else if (delivery.kind === "article") {
    segments.push({ text: delivery.plainText.slice(0, minSegmentChars) });
  }

  const farcasterMatch = matched.find((m) => m.target.platform === "farcaster");
  const rawFcChannel =
    overrides.farcaster?.destinationSubtarget ?? farcasterMatch?.account.subtarget ?? "";
  const fcChannel = rawFcChannel.trim().replace(/^\/+/, "");

  return {
    cityHost: session.cityHost || "zuchiangmai.com",
    ...(session.cityDid ? { cityDid: session.cityDid } : {}),
    viewerDid: session.viewerDid || "did:zu:local",
    runAt: Math.round(runAt),
    ...(title?.trim() ? { title: title.trim() } : {}),
    ...(eventId ? { eventId } : {}),
    ...(sourceRefs && sourceRefs.length > 0 ? { fromRefs: sourceRefs } : {}),
    ...(workKind ? { workKind } : {}),
    ...(creator && creator.length > 0 ? { creator } : {}),
    ...(creditText?.trim() ? { creditText: creditText.trim().slice(0, 2000) } : {}),
    ...(fcChannel ? { channel: fcChannel } : {}),
    targets: matched.map((item) => item.target),
    segments,
  };
}
