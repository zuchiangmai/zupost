import { type ReactNode, useEffect, useMemo, useState } from "react";
import { getComposerAdapter } from "../adapters/registry.ts";
import { isPolDraftRow } from "../core/x-draft-accounts.ts";
import type {
  AssetRef,
  ChannelId,
  ChannelOverride,
  CityMaterialItem,
  CityDraftSummary,
  DeliveryTarget,
  PublishWork,
  TargetEdition,
} from "../contracts/composer.ts";
import type { ActiveDeliveryRun, ChannelSessionInfo, DeliveryTargetRef } from "../contracts/messages.ts";
import { currentTarget, familyOfChannel, isRunFinished, isTargetDone } from "../core/delivery-run.ts";
import { editionKey } from "../core/edition-picker.ts";
import { formatDeckLangLabel } from "../core/deck-article.ts";
import { previewDelivery } from "../core/preflight.ts";
import { editThreadSegments, resolveWorkCityKind, THREAD_SEPARATOR } from "../core/format-engine.ts";
import { buildTargetClipboardParts } from "../core/rich-clipboard.ts";
import {
  accountOverrideKey,
  coerceAccountForWorkKind,
  type ConnectedChannelAccount,
  summarizeConnectedAccount,
} from "../core/channel-accounts.ts";
import {
  FAMILY_LOGIN_URLS,
  FAMILY_SWITCH_URLS,
  formatSubstackDomainDisplay,
} from "../core/channel-settings.ts";
import {
  cleanMaterialTitle,
  PLATFORM_FAMILIES,
  type PlatformFamily,
  type PlatformFormatOption,
  resolveFamilyFormatsForWorkKind,
} from "../core/material-usage.ts";
import { draftEvidence } from "./panel-status.ts";
import { PublicationConfirmation } from "./PublicationConfirmation.tsx";
import { DraftRule } from "./DraftRule.tsx";
import { ChannelBrandIcon } from "./ChannelBrandIcon.tsx";
import { preflightText, progressText, stoppedText, targetName, waitText } from "./delivery-text.ts";
import type { Locale, MessageKey } from "./i18n.ts";
import { MaterialThumbChip } from "./PublishedDetailModal.tsx";

export interface AttachedMediaItem {
  readonly asset: AssetRef;
  readonly previewUrl?: string;
}

export interface DistributeStudioProps {
  readonly useXApi?: boolean;
  readonly directXIds?: ReadonlySet<string>;
  readonly onOpenPost?: () => void;
  readonly xDraftResults?: Readonly<Record<string, import("./useOfficialDrafts.ts").XRow>>;
  readonly locale: Locale;
  readonly draftTitle: string;
  readonly fillScope?: string | undefined;
  readonly sourceDraft?: CityDraftSummary | undefined;
  readonly draftLead: string;
  readonly draftHtml: string;
  readonly editions?: readonly TargetEdition[];
  readonly targetEditions?: ReadonlyMap<string, TargetEdition | null>;
  readonly onEditionChange?: (id: string, edition: TargetEdition) => void;
  readonly sourceUnavailable?: boolean;
  readonly shareFigures?: boolean;
  readonly canShareFigures?: boolean;
  readonly onShareFigures?: (checked: boolean) => void;
  readonly resolvePreview?: (asset: AssetRef) => Promise<string | null | undefined>;
  readonly work: PublishWork;
  readonly coverMedia: AttachedMediaItem | null;
  readonly extraMedia: readonly AttachedMediaItem[];
  readonly attachedMedia: readonly AttachedMediaItem[];
  readonly activeEntityName: string;
  readonly connectedAccounts: readonly ConnectedChannelAccount[];
  readonly selectedAccountIds: readonly string[];
  readonly sessions: Readonly<Record<ChannelId, ChannelSessionInfo>>;
  readonly overrides: Readonly<Record<string, ChannelOverride>>;
  readonly activeRun: ActiveDeliveryRun | null;
  readonly usedMaterials: readonly CityMaterialItem[];
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onBackToEditor: () => void;
  readonly onBackToHub: (tab?: "drafts" | "published" | "assets" | "channels") => void;
  readonly onToggleLocale?: () => void;
  readonly onOpenChannelsModal?: (mode?: "manage" | "add") => void;
  readonly onToggleAccount: (accountId: string) => void;
  readonly onChangeAccountFormat: (accountId: string, channel: ChannelId) => void;
  readonly onUpdateOverride: (key: string, next: ChannelOverride | undefined) => void;
  readonly onRecheckSessions: (channel?: ChannelId) => void;
  readonly prepareTogether: boolean;
  readonly preparing: boolean;
  readonly scheduleLabels: readonly string[];
  readonly scheduling?: boolean;
  readonly onScheduleOnServer?: (runAtMs: number) => void;
  readonly requireSelection?: boolean;
  readonly onStartDelivery: (accounts: readonly ConnectedChannelAccount[], resume?: boolean) => void;
  readonly onFocusTab: (ref: DeliveryTargetRef) => void;
  readonly onConfirmPublished: (runs: readonly ActiveDeliveryRun[]) => void;
  readonly onRetryTarget: (
    ref: DeliveryTargetRef,
    channel: ChannelId,
    options?: { readonly ignoreExpectedHandle?: boolean; readonly nextChannel?: ChannelId },
  ) => void;
  readonly onSkipTarget: (ref: DeliveryTargetRef) => void;
  readonly onOpenExternalUrl: (url: string) => void;
  readonly onResetRunView: () => void;
  readonly onCopyText: (text: string, toastMsg: string) => void;
  readonly onCopyRich: (html: string, plain: string, toastMsg: string) => void;
  readonly onInspectMaterial: (item: CityMaterialItem) => void;
  readonly onAddLocalPhoto: (key: string) => void;
}

function getFormatOption(family: PlatformFamily, selectedChannel: ChannelId | undefined): PlatformFormatOption {
  return family.formats.find((f) => f.channel === selectedChannel) ?? family.formats[0]!;
}

function formatLabel(fmt: PlatformFormatOption, locale: Locale): string {
  return locale === "zh-Hans" ? fmt.labelZh : fmt.labelEn;
}

function formatCompat(fmt: PlatformFormatOption, locale: Locale): string | undefined {
  return locale === "zh-Hans" ? fmt.compatZh : fmt.compatEn;
}

function estimateReadMinutes(text: string): number {
  const words = text.trim().length;
  return Math.max(1, Math.round(words / 360));
}

function editionAssets(edition: TargetEdition, override?: ChannelOverride): readonly AssetRef[] {
  const { cover, figures } = edition.work;
  const assets = [
    ...(cover ? [cover] : []),
    ...figures.flatMap((figure) => [figure.asset, ...(figure.gallery ?? [])]),
    ...(override?.extraAssets ?? []),
  ].filter((asset) => !override?.excludedCids?.includes(asset.cid));
  return [...new Map(assets.map((asset) => [asset.cid, asset])).values()];
}

function useEditionMedia(
  edition: TargetEdition | undefined,
  override: ChannelOverride | undefined,
  { attachedMedia, extraMedia, coverMedia, resolvePreview }: DistributeStudioProps,
) {
  const assets = useMemo(() => edition ? editionAssets(edition, override) : [], [edition, override]);
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(new Map());
  const known = useMemo(() => new Map([...attachedMedia, ...extraMedia, ...(coverMedia ? [coverMedia] : [])]
    .map((media) => [media.asset.cid, media.previewUrl])), [attachedMedia, extraMedia, coverMedia]);
  useEffect(() => {
    if (!resolvePreview) return;
    let live = true;
    for (const asset of assets) {
      if (known.get(asset.cid)) continue;
      void resolvePreview(asset).then((url) => {
        if (live && url) setUrls((prev) => new Map(prev).set(asset.cid, url));
      }).catch(() => undefined);
    }
    return () => { live = false; };
  }, [assets, known, resolvePreview]);
  return useMemo(() => assets.map((asset): AttachedMediaItem => {
    const previewUrl = known.get(asset.cid) ?? urls.get(asset.cid);
    return previewUrl ? { asset, previewUrl } : { asset };
  }), [assets, known, urls]);
}

function articlePreview(
  delivery: Extract<ReturnType<typeof previewDelivery>["delivery"], { kind: "article" }>,
  media: readonly AttachedMediaItem[],
): string {
  const template = document.createElement("template");
  template.innerHTML = delivery.anchoredHtml;
  const placements = new Map(delivery.inlineFigures.map((item) => [item.anchorToken, item]));
  const urls = new Map(media.map(({ asset, previewUrl }) => [asset.cid, previewUrl]));
  for (const paragraph of template.content.querySelectorAll("p")) {
    const item = placements.get(paragraph.textContent ?? "");
    if (!item) continue;
    const figure = document.createElement("figure");
    const img = document.createElement("img");
    img.dataset.cid = item.asset.cid;
    img.alt = item.asset.alt ?? (item.caption || item.asset.name);
    const url = urls.get(item.asset.cid);
    if (url) img.src = url;
    figure.append(img);
    if (item.caption) {
      const caption = document.createElement("figcaption");
      caption.textContent = item.caption;
      figure.append(caption);
    }
    paragraph.replaceWith(figure);
  }
  return template.innerHTML;
}

export function DistributeStudio(props: DistributeStudioProps): ReactNode {
  const {
    locale,
    draftHtml,
    work: baseWork,
    editions = [],
    targetEditions,
    extraMedia,
    activeEntityName,
    connectedAccounts,
    selectedAccountIds,
    sessions,
    overrides,
    activeRun,
    usedMaterials,
    t,
    onBackToEditor,
    onBackToHub,
    onToggleLocale,
    onOpenChannelsModal,
    onToggleAccount,
    onChangeAccountFormat,
    onUpdateOverride,
    onRecheckSessions,
    preparing,
    prepareTogether,
    scheduleLabels,
    scheduling = false,
    onScheduleOnServer,
    onStartDelivery,
    onFocusTab,
    onConfirmPublished,
    onRetryTarget,
    onSkipTarget,
    onOpenExternalUrl,
    onResetRunView,
    onCopyText,
    onCopyRich,
    onInspectMaterial,
    onAddLocalPhoto,
  } = props;

  const [pickedTarget, setPickedTarget] = useState<DeliveryTargetRef>();
  const [focusAccountId, setFocusAccountId] = useState<string>("");
  const [showSchedulePicker, setShowSchedulePicker] = useState<boolean>(false);
  const [scheduleInput, setScheduleInput] = useState<string>(() => {
    const nextHour = new Date(Date.now() + 2 * 3600_000);
    nextHour.setMinutes(0, 0, 0);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${nextHour.getFullYear()}-${pad(nextHour.getMonth() + 1)}-${pad(nextHour.getDate())}T${pad(nextHour.getHours())}:${pad(nextHour.getMinutes())}`;
  });

  const effectiveWorkKind = resolveWorkCityKind(baseWork) ?? props.sourceDraft?.workKind;

  const accountEntries = useMemo(
    () =>
      connectedAccounts
        .map((rawAccount) => {
          const baseFamily = PLATFORM_FAMILIES.find((f) => f.id === rawAccount.familyId);
          if (!baseFamily) return null;
          const account = coerceAccountForWorkKind(rawAccount, effectiveWorkKind);
          const formats = resolveFamilyFormatsForWorkKind(baseFamily, effectiveWorkKind);
          const family: PlatformFamily = formats === baseFamily.formats ? baseFamily : { ...baseFamily, formats };
          return {
            account,
            family,
            summary: summarizeConnectedAccount(account, sessions),
          };
        })
        .filter((x): x is {
          readonly account: ConnectedChannelAccount;
          readonly family: PlatformFamily;
          readonly summary: ReturnType<typeof summarizeConnectedAccount>;
        } => Boolean(x)),
    [connectedAccounts, effectiveWorkKind, sessions],
  );

  const selectedAccounts = useMemo(
    () =>
      connectedAccounts
        .filter((acc) => selectedAccountIds.includes(acc.id))
        .map((acc) => coerceAccountForWorkKind(acc, effectiveWorkKind)),
    [connectedAccounts, effectiveWorkKind, selectedAccountIds],
  );

  const primarySelected = selectedAccounts.some(
    (acc) => acc.familyId === "substack" && acc.defaultChannel !== "substack-note",
  );

  const focusEntry =
    accountEntries.find((e) => e.account.id === focusAccountId) ??
    accountEntries.find((e) => selectedAccountIds.includes(e.account.id)) ?? accountEntries[0];
  const focusAccount = focusEntry?.account;
  const focusFamily = focusEntry?.family;
  const focusFormat =
    focusFamily && focusAccount
      ? getFormatOption(focusFamily, focusAccount.defaultChannel)
      : undefined;
  const focusChannel = focusFormat?.channel;
  const focusAdapter = focusChannel ? getComposerAdapter(focusChannel) : undefined;
  const focusViaPost = focusChannel === "x-article" && props.useXApi && !props.directXIds?.has(focusAccount?.id ?? "");
  const focusSession = focusChannel && !focusViaPost ? sessions[focusChannel] : undefined;
  const focusExpected = focusAccount?.handle ? `@${focusAccount.handle}` : undefined;
  const focusKey = focusAccount ? accountOverrideKey(focusAccount) : "";
  const lockedEdition = (account: ConnectedChannelAccount) => {
    const saved = account.defaultChannel === "x-article" && props.xDraftResults?.[account.id];
    return saved && (saved.state === "saving" || saved.state === "created" || saved.state === "unknown")
      ? saved.edition : undefined;
  };
  const focusLocked = focusAccount && lockedEdition(focusAccount);
  const focusEdition = focusAccount && (focusLocked ?? targetEditions?.get(focusAccount.id));
  const focusOverride = overrides[focusKey];
  const work = focusEdition?.work ?? baseWork;
  const draftTitle = focusEdition ? focusEdition.work.title : props.draftTitle;
  const draftLead = focusEdition ? focusEdition.work.lead : props.draftLead;
  const hasEditions = Boolean(targetEditions?.size || props.sourceUnavailable);
  const unbound = (account: ConnectedChannelAccount) =>
    Boolean(targetEditions?.has(account.id) && !account.handle.trim() && !account.subtarget?.trim());
  const missingEdition = selectedAccounts.some((acc) => targetEditions?.get(acc.id) === null);
  const missingAccount = selectedAccounts.some(unbound);
  const editionMedia = useEditionMedia(activeRun ? undefined : focusEdition ?? undefined, focusOverride, props);
  const attachedMedia = focusEdition ? editionMedia : props.attachedMedia;
  const draftCover = focusEdition
    ? editionMedia.find(({ asset }) => asset.cid === focusEdition.work.cover?.cid) ?? null : props.coverMedia;

  const isRunningView = Boolean(activeRun);
  const publishedCount = activeRun
    ? activeRun.job.targets.filter((target) => activeRun.states[target.id]?.state === "published").length
    : 0;
  const allPublished = Boolean(activeRun && isRunFinished(activeRun) && publishedCount > 0);
  const runTarget = activeRun ? currentTarget(activeRun, pickedTarget) : undefined;

  const preview = useMemo(
    () => !activeRun && focusAdapter ? previewDelivery(work, focusAdapter, focusOverride, effectiveWorkKind) : undefined,
    [activeRun, effectiveWorkKind, focusAdapter, focusOverride, work],
  );
  const resolvedPreview = preview?.delivery;
  const previewIssue = preview?.issues[0];

  const excludedSet = new Set(focusOverride?.excludedCids ?? []);
  const coverMedia = draftCover && !excludedSet.has(draftCover.asset.cid) ? draftCover : null;
  const extraCids = new Set(focusOverride?.extraAssets?.map((item) => item.cid));
  const media = focusEdition ? [...attachedMedia] : [...attachedMedia, ...extraMedia.filter((m) => extraCids.has(m.asset.cid))];
  if (coverMedia && !media.some((m) => m.asset.cid === coverMedia.asset.cid)) media.unshift(coverMedia);
  const visibleMedia = media.filter((m) => !excludedSet.has(m.asset.cid));
  const visibleHtml = useMemo(() => {
    if (focusEdition && resolvedPreview?.kind === "article") return articlePreview(resolvedPreview, editionMedia);
    if (!focusOverride?.excludedCids?.length) return draftHtml;
    const template = document.createElement("template");
    template.innerHTML = draftHtml;
    for (const image of template.content.querySelectorAll("img[data-cid]")) {
      if (!focusOverride.excludedCids.includes(image.getAttribute("data-cid") ?? "")) continue;
      const figure = image.closest("figure");
      if (figure && figure.querySelectorAll("img").length === 1) figure.remove();
      else image.remove();
    }
    return template.innerHTML;
  }, [draftHtml, editionMedia, focusEdition, focusOverride?.excludedCids, resolvedPreview]);

  const renderAccountRow = (entry: (typeof accountEntries)[number]): ReactNode => {
    const { account, family, summary } = entry;
    const fmt = getFormatOption(family, account.defaultChannel);
    const ch = fmt.channel;
    const checked = selectedAccountIds.includes(account.id);
    const direct = ch === "x-article" && props.directXIds?.has(account.id);
    const api = ch === "x-article" && props.useXApi && !direct;
    const saved = ch === "x-article" && !activeRun?.states[account.id] ? props.xDraftResults?.[account.id] : undefined;
    const sess = api ? undefined : sessions[ch];
    const needsAuth = sess?.permissionGranted === false;
    const signedIn = api || (sess ? sess.signedIn : false);
    const expected = account.handle;

    const runState = activeRun?.states[account.id];
    const target = activeRun?.job.targets.find((item) => item.id === account.id);
    const locked = target?.edition ?? lockedEdition(account);
    const edition = locked ?? (!activeRun ? targetEditions?.get(account.id) : undefined);
    const canChoose = !isRunningView && !locked && (editions.length > 1 || (edition === null && editions.length > 0));
    const override = target?.edition ? activeRun?.job.overrides?.[account.id] : overrides[accountOverrideKey(account)];
    const imageCount = edition ? editionAssets(edition, override).length : 0;
    const langLabel = edition ? formatDeckLangLabel(edition.lang, locale) : t("dist.pickEdition");
    const isDone = runState?.state === "published";
    const isSkipped = runState?.state === "skipped";
    const isCurrent = isRunningView && runTarget?.id === account.id;
    const isActive = isRunningView ? isCurrent : focusEntry?.account.id === account.id;

    const presetTargetLabel =
      family.id === "substack" && account.subtarget
        ? formatSubstackDomainDisplay(account.subtarget)
        : family.id === "linkedin"
          ? account.subtarget === "personal"
            ? t("ch.linkedinPersonal")
            : t("ch.linkedinOrg")
          : family.id === "reddit" && account.subtarget
            ? account.subtarget
            : family.id === "farcaster" && account.subtarget
              ? `/${account.subtarget.replace(/^\/+/, "")}`
              : "";

    let subText = needsAuth
      ? [presetTargetLabel, t("dist.authOnSend")].filter(Boolean).join(" · ")
      : summary.status === "auto-switch" && expected
        ? t("ch.statusAutoSwitch", { handle: expected })
        : summary.status === "mismatch" && expected
          ? t("dist.accountMismatch", { expected })
          : signedIn
            ? [
                presetTargetLabel ||
                  (expected
                    ? `@${expected}`
                    : sess?.activeHandle
                      ? `@${sess.activeHandle.replace(/^@/, "")}`
                      : ""),
                t("dist.signedIn"),
              ]
                .filter(Boolean)
                .join(" · ")
            : [expected ? `@${expected}` : "", t("dist.notSignedIn")].filter(Boolean).join(" · ");
    let statusCls = signedIn ? "" : "off";
    if (direct) subText = [subText, t("dist.xDirect")].filter(Boolean).join(" · ");
    if (api) subText = [expected && "@" + expected.replace(/^@/, ""), t("dist.xApi")].filter(Boolean).join(" · ");
    if (summary.status === "mismatch") {
      statusCls = "warn";
    }
    if (isRunningView) {
      if (isDone) {
        subText = t("dist.statusDone");
        statusCls = "";
      } else if (isSkipped) {
        subText = t("dist.statusSkippedRun");
        statusCls = "off";
      } else if (runState?.state === "draft-ready") {
        const evidence = target && draftEvidence(target, runState);
        subText = t(evidence ?? "dist.statusReady");
        statusCls = evidence === "sp.needsReview" ? "warn" : "";
      } else if (runState?.state === "running") {
        if (target) subText = progressText(target, runState, t);
        statusCls = "";
      } else if (runState?.state === "queued") {
        subText = waitText(runState.waitingOn, t);
        statusCls = "off";
      } else if (runState?.state === "stopped") {
        subText = t("dist.statusStopped");
        statusCls = "warn";
      } else {
        subText = t("dist.statusSkipped");
        statusCls = "off";
      }
    }

    return (
      <div
        key={account.id}
        className={`zp-ch-row ${isActive ? "active" : ""}`}
        onClick={() => {
          if (!activeRun) setFocusAccountId(account.id);
          else if (runState && !isDone && !isSkipped) {
            setPickedTarget({ runId: activeRun.job.jobId, targetId: account.id });
          }
        }}
      >
        {!isRunningView ? (
          <button
            type="button"
            className="zp-ch-check-hit"
            aria-label={account.displayName}
            aria-pressed={checked}
            disabled={preparing || Boolean(sess && !signedIn && !needsAuth && !checked)}
            onClick={(ev) => {
              ev.stopPropagation();
              onToggleAccount(account.id);
              setFocusAccountId(account.id);
            }}
          >
            <span className={`zp-ch-box ${checked ? "on" : ""} ${!signedIn && !needsAuth ? "disabled" : ""}`}>
              {checked ? "✓" : ""}
            </span>
          </button>
        ) : (
          <div style={{ width: 28, display: "grid", placeItems: "center", flex: "none" }}>
            <span className={`zp-ch-box ${isDone ? "done" : isCurrent ? "on" : ""}`}>
              {isDone ? "✓" : isCurrent ? "→" : ""}
            </span>
          </div>
        )}
        <div className="zp-ch-meta">
          <button type="button" className="zp-ch-top zp-edition-focus" aria-pressed={isActive}
            disabled={isRunningView && (!runState || isDone || isSkipped)}>
            <span className="zp-ch-name" style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
              <ChannelBrandIcon familyOrChannel={family.id} size="sm" />
              <span>{account.displayName}</span>
            </span>
            <span className="zp-ch-fmt">{formatLabel(fmt, locale)}</span>
          </button>
          <div className={`zp-ch-status ${saved ? saved.state === "created" ? "" : "warn" : statusCls}`} role="status">
            {saved ? "@" + saved.handle + " · " + t(({
              connect: "dist.xConnect", created: "dist.xCreated", unknown: "dist.xUnknown", saving: "dist.xSaving", failed: "dist.xFailed", review: "dist.xReview",
            } as const)[saved.state]) : subText}
          </div>
          {(edition !== undefined && !props.sourceUnavailable) || locked ? (
            <div className="zp-edition-line">
              {canChoose ? (
                <details className="zp-edition-picker" onBlur={(ev) => {
                  if (!ev.currentTarget.contains(ev.relatedTarget)) ev.currentTarget.open = false;
                }} onKeyDown={(ev) => {
                  if (ev.key === "Escape") {
                    ev.currentTarget.open = false;
                    ev.currentTarget.querySelector("summary")?.focus();
                  }
                }}>
                  <summary aria-label={t("dist.accountEdition", { account: account.displayName }) + " · " + langLabel}>
                    {langLabel}
                  </summary>
                  <div role="group" aria-label={t("dist.accountEdition", { account: account.displayName })}>
                    {editions.map((option) => {
                      const selected = Boolean(edition && editionKey(edition) === editionKey(option));
                      return (
                        <button type="button" key={editionKey(option)} aria-pressed={selected}
                          disabled={preparing} onClick={(event) => {
                            const details = event.currentTarget.closest("details");
                            if (details) {
                              details.open = false;
                              details.querySelector("summary")?.focus();
                            }
                            if (!selected) props.onEditionChange?.(account.id, option);
                          }}>
                          <span>{formatDeckLangLabel(option.lang, locale)}</span>
                          <span lang={option.lang} dir="auto">{option.work.title}</span>
                        </button>
                      );
                    })}
                  </div>
                </details>
              ) : <span>{langLabel}</span>}
              {edition && <span>{t("dist.photoCount", { count: imageCount })}</span>}
              {locked && <strong>{t("dist.editionLocked")}</strong>}
            </div>
          ) : null}
          {saved?.state === "connect" && props.onOpenPost ? (
            <button className="zp-link-btn accent" type="button" onClick={(ev) => {
              ev.stopPropagation();
              props.onOpenPost?.();
            }}>{t("dist.xOpenPost")}</button>
          ) : null}
          {saved?.detail ? <div className="zp-saved-hint" style={{overflowWrap:"anywhere"}}>{saved.detail}</div> : null}
          {saved?.url || saved?.state === "unknown" || saved?.state === "review" ? (
            <button className="zp-link-btn accent" type="button" onClick={(ev) => {
              ev.stopPropagation();
              onOpenExternalUrl(saved.url ?? "https://x.com/compose/articles");
            }}>{t("dist.xInspect")}</button>
          ) : null}
          {saved?.state === "unknown" && checked && !activeRun ? (
            <button className="zp-link-btn" type="button" disabled={preparing} onClick={(ev) => {
              ev.stopPropagation();
              onStartDelivery([account], true);
            }}>{t("dist.xResume")}</button>
          ) : null}
        </div>
      </div>
    );
  };

  const renderRightStage = (): ReactNode => {
    if (isRunningView && activeRun) {
      if (allPublished) {
        const pubLinks = activeRun.job.targets
          .map((target) => {
            const st = activeRun.states[target.id];
            return st?.state === "published" ? { target, url: st.publishedUrl } : null;
          })
          .filter((x): x is { readonly target: DeliveryTarget; readonly url: string } => Boolean(x));

        return (
          <div className="zp-dist-stage">
            <div className="zp-run-card">
              <div style={{ fontSize: 12.5, fontWeight: 680, color: "var(--zp-ok)", marginBottom: 8 }}>
                {t("dist.doneKicker")}
              </div>
              <h2 style={{ fontFamily: "var(--zp-serif)", fontSize: 24, fontWeight: 700, margin: "0 0 8px" }}>
                {t("dist.doneTitle", { count: pubLinks.length })}
              </h2>
              <p style={{ fontSize: 14.5, color: "var(--zp-ink-2)", margin: "0 0 18px" }}>
                {t("dist.doneDesc")}
              </p>

              <div className="zp-pub-links" style={{ marginBottom: 20 }}>
                {pubLinks.map((item) => (
                  <a
                    key={item.target.id}
                    className="zp-ext-tag"
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {targetName(item.target)} ↗
                  </a>
                ))}
              </div>

              {usedMaterials.length > 0 ? (
                <div className="zp-used-strip" style={{ marginBottom: 20 }}>
                  <div className="zp-used-head">
                    <span>{t("dist.doneAssetsHead", { count: usedMaterials.length })}</span>
                    <span>{t("hub.usedStripHint")}</span>
                  </div>
                  <div className="zp-used-thumbs">
                    {usedMaterials.map((item) => (
                      <MaterialThumbChip
                        key={item.id}
                        item={item}
                        fallbackTitle={t("studio.untitled")}
                        onClick={() => onInspectMaterial(item)}
                      />
                    ))}
                  </div>
                </div>
              ) : null}

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="zp-link-btn accent"
                  onClick={() => onBackToHub("assets")}
                >
                  {t("dist.goAssets")}
                </button>
                <button
                  type="button"
                  className="zp-cta"
                  onClick={() =>
                    onCopyText(
                      pubLinks.map((x) => x.url).join("\n"),
                      t("hub.linksCopied", { count: pubLinks.length }),
                    )
                  }
                >
                  {t("dist.copyAllLinks")}
                </button>
              </div>
            </div>
          </div>
        );
      }

      const current = runTarget ?? activeRun.job.targets[0];
      if (!current) return null;
      const curRef: DeliveryTargetRef = { runId: activeRun.job.jobId, targetId: current.id };
      const curIdx = activeRun.job.targets.indexOf(current) + 1;
      const curState = activeRun.states[current.id];
      const curName = targetName(current);
      const curFamily = familyOfChannel(current.channel);
      const waitsForLink = curState?.state === "queued" && curState.waitingOn?.reason === "link";
      const articles = activeRun.job.targets.filter((item) => item.channel === "x-article");
      const savedCount = articles.filter((item) => {
        const result = activeRun.states[item.id];
        return result?.state === "published" || (result?.state === "draft-ready" &&
          draftEvidence(item, result) === "dist.savedArticle");
      }).length;
      const isArticle = current.channel === "x-article";
      const ready = curState?.state === "draft-ready" ? curState : undefined;
      const needsReview = ready && draftEvidence(current, ready) === "sp.needsReview";

      return (
        <div className="zp-dist-stage">
          <div className="zp-run-card">
            <div style={{ fontSize: 12.5, fontWeight: 680, color: "var(--zp-accent)", marginBottom: 8 }}>
              {t("dist.runStepTag", { cur: curIdx, total: activeRun.job.targets.length, name: curName })}
            </div>
            {current.edition && (
              <div className="zp-edition-snapshot">
                <span>{formatDeckLangLabel(current.edition.lang, locale)} · {t("dist.editionLocked")}</span>
                <strong lang={current.edition.lang} dir="auto">{current.edition.work.title}</strong>
              </div>
            )}
            <h2 style={{ fontFamily: "var(--zp-serif)", fontSize: 24, fontWeight: 700, margin: "0 0 8px" }}>
              {curState?.state === "draft-ready"
                ? t(needsReview || (current.edition && !isArticle)
                  ? "dist.reviewDraft" : isArticle ? "dist.savedArticleTitle" : "dist.runReadyTitle", { name: curName })
                : curState?.state === "queued"
                  ? !waitsForLink
                    ? t("dist.runQueuedTitle", { name: curName })
                    : t("dist.runWaitTitle", {
                        source:
                          getComposerAdapter(activeRun.job.canonicalSourceChannel ?? "")?.label ?? "",
                      })
                  : curState?.state === "stopped"
                    ? t("dist.runStoppedTitle", { name: curName })
                    : t("dist.runFillingTitle", { name: curName })}
            </h2>
            <p style={{ fontSize: 14.5, color: "var(--zp-ink-2)", margin: "0 0 8px" }}>
              {curState?.state === "stopped"
                ? stoppedText(current, curState, t)
                : curState?.state === "running"
                  ? progressText(current, curState, t)
                  : curState?.state === "queued"
                    ? waitText(curState.waitingOn, t)
                    : needsReview || (current.edition && !isArticle)
                      ? ready?.inspection?.domAudit.warningText || t("dist.reviewReminder")
                    : isArticle
                      ? t("dist.savedArticleCount", { count: savedCount, total: articles.length })
                      : t("dist.runReadyDesc", { name: curName })}
            </p>
            {curState?.state === "stopped" && curState.code !== "save-pending" && curState.code !== "account-mismatch" ? (
              <p style={{ fontSize: 13, color: "var(--zp-ink-3)", margin: "0 0 20px" }}>{t("dist.pasteHint")}</p>
            ) : (
              <div style={{ height: 12 }} />
            )}

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              {curState?.state === "stopped" ? (
                <>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="zp-link-btn"
                      onClick={() => {
                        const parts = buildTargetClipboardParts(activeRun, current);
                        onCopyRich(parts.html, parts.plain, t("sp.copied"));
                      }}
                    >
                      {t("dist.copyFallback")}
                    </button>
                    <button type="button" className="zp-link-btn" onClick={() => onSkipTarget(curRef)}>
                      {t("dist.skipChannel")}
                    </button>
                  </div>
                  {!activeRun.job.automatic && <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    {curState.code === "account-mismatch" ? (
                      <>
                        {!isArticle && !current.edition && <button
                          type="button"
                          className="zp-ghost"
                          onClick={() => onRetryTarget(curRef, current.channel, { ignoreExpectedHandle: true })}
                        >
                          {t("dist.useCurrentAccount")}
                        </button>}
                        <button
                          type="button"
                          className="zp-ghost on"
                          onClick={() => onOpenExternalUrl(FAMILY_SWITCH_URLS[curFamily] ?? "https://x.com/home")}
                        >
                          {t("ch.switchAccount")}
                        </button>
                      </>
                    ) : curState.code === "not-signed-in" ? (
                      <button
                        type="button"
                        className="zp-ghost on"
                        onClick={() => onOpenExternalUrl(FAMILY_LOGIN_URLS[curFamily] ?? "https://x.com/i/flow/login")}
                      >
                        {t("ch.openLogin")}
                      </button>
                    ) : !current.edition && current.channel === "x-article" && effectiveWorkKind !== "recap" && /X Premium/i.test(curState.detail) ? (
                      <button
                        type="button"
                        className="zp-cta"
                        onClick={() => {
                          onChangeAccountFormat(current.id, "x");
                          onRetryTarget(curRef, "x", { nextChannel: "x" });
                        }}
                      >
                        {locale === "zh-Hans" ? "改用 X 串推填充" : "Use X Thread Instead"}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="zp-cta"
                      onClick={() => onRetryTarget(curRef, current.channel)}
                    >
                      {t("dist.retryChannel", { name: curName })}
                    </button>
                  </div>}
                </>
              ) : (
                <>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="zp-link-btn"
                      onClick={() => {
                        const parts = buildTargetClipboardParts(activeRun, current);
                        onCopyRich(parts.html, parts.plain, t("sp.copied"));
                      }}
                    >
                      {t("dist.copyFallback")}
                    </button>
                    <button type="button" className="zp-link-btn" onClick={onResetRunView}>
                      {t("dist.pauseBack")}
                    </button>
                    <button type="button" className="zp-link-btn" onClick={() => onSkipTarget(curRef)}>
                      {t("dist.skipChannel")}
                    </button>
                  </div>
                  {curState?.state === "draft-ready" ? (
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <button type="button" className="zp-ghost on" onClick={() => onFocusTab(curRef)}>
                        {t("dist.focusTab", { name: curName })}
                      </button>
                      <PublicationConfirmation
                        compact={Boolean(current.edition)}
                        key={activeRun.job.jobId + current.id}
                        targetRef={curRef}
                        t={t}
                        last={activeRun.job.targets.every((target) =>
                          target.id === current.id || isTargetDone(activeRun.states[target.id]))}
                        onConfirmed={onConfirmPublished}
                      />
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </div>
        </div>
      );
    }

    if (!focusLocked && (props.sourceUnavailable || focusEdition === null)) {
      return (
        <div className="zp-dist-stage">
          <div className="zp-run-card" role="alert">
            <p>{t(props.sourceUnavailable ? "dist.sourceUnavailable" : "dist.editionUnavailable")}</p>
            {props.sourceUnavailable && (
              <button type="button" className="zp-ghost on" onClick={() => onBackToHub("drafts")}>
                {t("studio.backHub")}
              </button>
            )}
          </div>
        </div>
      );
    }

    if (!focusAccount || !focusFamily || !focusFormat || !focusChannel || !resolvedPreview) {
      return (
        <div className="zp-dist-stage">
          <div className="zp-run-card">
            <h2 style={{ fontFamily: "var(--zp-serif)", fontSize: 22, fontWeight: 700, margin: "0 0 8px" }}>
              {t("dist.emptyChannelsTitle")}
            </h2>
            <p style={{ fontSize: 14.5, color: "var(--zp-ink-2)", margin: "0 0 18px", lineHeight: 1.6 }}>
              {t("dist.emptyChannelsDesc")}
            </p>
            <button
              type="button"
              className="zp-cta"
              onClick={() => {
                if (onOpenChannelsModal) onOpenChannelsModal("add");
                else onBackToHub("channels");
              }}
            >
              {t("ch.connectNewBtn")}
            </button>
          </div>
        </div>
      );
    }

    const mustSelect = props.requireSelection || isPolDraftRow(focusAccount.id);
    const focusSaved = focusChannel === "x-article" && !activeRun?.states[focusAccount.id]
      ? props.xDraftResults?.[focusAccount.id]
      : undefined;
    const canFill = !focusLocked && !unbound(focusAccount) && !(focusViaPost && props.xDraftResults?.[focusAccount.id]?.state === "connect") &&
      !preparing && !scheduling && !previewIssue && (!mustSelect || selectedAccountIds.includes(focusAccount.id));
    const fmtBar = (
      <div className="zp-fmt-row">
        {focusFamily.formats.length > 1 && !focusLocked && !isPolDraftRow(focusAccount.id) ? (
          <div className="zp-seg" role="group">
            {focusFamily.formats.map((opt) => (
              <button
                key={opt.channel}
                type="button"
                className={`zp-seg-btn ${focusFormat.channel === opt.channel ? "on" : ""}`}
                disabled={preparing}
                onClick={() => onChangeAccountFormat(focusAccount.id, opt.channel)}
              >
                {formatLabel(opt, locale)}
              </button>
            ))}
          </div>
        ) : (
          <span style={{ fontSize: 12.5, color: "var(--zp-ink-3)" }}>{formatLabel(focusFormat, locale)}</span>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          {!focusViaPost ? (
            <button type="button" className="zp-link-btn" onClick={() => onRecheckSessions(focusChannel)}>
              {t("dist.recheck")}
            </button>
          ) : null}
          {focusOverride && !focusLocked ? (
            <button type="button" className="zp-link-btn" onClick={() => onUpdateOverride(focusKey, undefined)}>
              {t("dist.resetDefault")}
            </button>
          ) : null}
        </div>
      </div>
    );

    const openLoginUrl = FAMILY_LOGIN_URLS[focusFamily.id] ?? focusAdapter?.composeUrl ?? "https://x.com";
    const loginBanner =
      focusSession && focusSession.permissionGranted !== false && !focusSession.signedIn ? (
        <div className="zp-pc-warn">
          <span>
            {focusFamily.name} · {t("dist.notSignedIn")}
          </span>
          <a className="zp-link-btn clay" href={openLoginUrl} target="_blank" rel="noopener noreferrer">
            {t("dist.openLogin")} ↗
          </a>
        </div>
      ) : null;

    if (focusFormat.isLongForm) {
      const compat = prepareTogether && focusChannel === "substack"
        ? t("dist.independentArticle")
        : formatCompat(focusFormat, locale);
      const readMin = estimateReadMinutes(
        work.kind === "article" ? work.plainText : work.kind === "short" ? work.segments.map((s) => s.text).join(" ") : "",
      );
      return (
        <div className="zp-dist-stage">
          <div style={{ marginBottom: 12 }}>
            <h2 style={{ fontSize: 17, fontWeight: 700, margin: 0 }}>
              {t("dist.previewTitle", { name: focusFamily.name, format: formatLabel(focusFormat, locale) })}
            </h2>
          </div>
          {fmtBar}
          {focusEdition && <div className="zp-edition-heading" role="status">
            {formatDeckLangLabel(focusEdition.lang, locale)} · {t("dist.photoCount", { count: visibleMedia.length })}
            {focusLocked && " · " + t("dist.editionLocked")}
          </div>}

          <div className="zp-preview-card">
            <div className="zp-pc-head">
              <div className="zp-pc-author">
                <span className="zp-av">
                  {(focusAccount.displayName || activeEntityName).slice(0, 2).toUpperCase() || "ZC"}
                </span>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 680 }}>
                    {focusAccount.displayName || activeEntityName}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--zp-ink-3)" }}>
                    {focusExpected ? `${focusExpected} · ` : ""}
                    {formatLabel(focusFormat, locale)}
                  </div>
                </div>
              </div>
              <span style={{ fontSize: 12, color: "var(--zp-ink-3)" }}>
                {t("studio.readMinutes", { min: readMin })}
              </span>
            </div>

            {coverMedia ? (
              <div className="zp-ap-cover">
                {coverMedia.previewUrl ? (
                  <img
                    className="zp-tile-img"
                    src={coverMedia.previewUrl}
                    alt={cleanMaterialTitle(coverMedia.asset.name, "") || t("studio.coverLabel")}
                    onError={(ev) => {
                      ev.currentTarget.style.display = "none";
                    }}
                  />
                ) : null}
                <span className="zp-tile-scrim minimal" aria-hidden="true" />
                <span
                  style={{
                    position: "relative",
                    zIndex: 2,
                    alignSelf: "flex-start",
                    padding: "3px 9px",
                    borderRadius: 999,
                    backgroundColor: "#16212e",
                    color: "#ffffff",
                    fontSize: 12,
                    fontWeight: 620,
                  }}
                >
                  {cleanMaterialTitle(coverMedia.asset.name, "") || t("studio.coverLabel")}
                </span>
              </div>
            ) : null}

            <div lang={focusEdition?.lang} dir="auto" className="zp-edition-preview">
              <h1 className="zp-ap-h1">{draftTitle || t("studio.untitled")}</h1>
              {work.kind === "article" && work.subtitle && <p className="zp-ap-subtitle">{work.subtitle}</p>}
              {draftLead ? <p className="zp-ap-lead">{draftLead}</p> : null}
              <div className="zp-ap-body" dangerouslySetInnerHTML={{ __html: visibleHtml }} />
            </div>

            {!focusLocked && <div className="zp-attach-row">
              {visibleMedia.map((m) => (
                <div key={m.asset.cid} style={{ position: "relative" }}>
                  <button type="button" className="zp-attach-thumb" onClick={() => onAddLocalPhoto(focusKey)}>
                    {m.previewUrl ? (
                      <img
                        className="zp-tile-img"
                        src={m.previewUrl}
                        alt={cleanMaterialTitle(m.asset.name, "") || t("hub.catPhotos")}
                        onError={(ev) => {
                          ev.currentTarget.style.display = "none";
                        }}
                      />
                    ) : null}
                    <span className="zp-tile-scrim minimal" aria-hidden="true" />
                    <span className="zp-tile-text">
                      {cleanMaterialTitle(m.asset.name, "") || t("hub.catPhotos")}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="zp-attach-rm"
                    aria-label="Remove"
                    onClick={() =>
                      onUpdateOverride(focusKey, {
                        mode: "customized",
                        ...focusOverride,
                        excludedCids: [...excludedSet, m.asset.cid],
                      })
                    }
                  >
                    ×
                  </button>
                </div>
              ))}
              <button type="button" className="zp-attach-add" onClick={() => onAddLocalPhoto(focusKey)}>
                {t("dist.addPhoto")}
              </button>
            </div>}

            {!focusEdition && focusChannel === "substack" ? (
              <input
                className="zp-subtarget-input"
                type="text"
                value={focusOverride?.destinationSubtarget ?? focusAccount?.subtarget ?? ""}
                placeholder={t("dist.substackPub")}
                onChange={(ev) =>
                  onUpdateOverride(focusKey, {
                    mode: "customized",
                    ...focusOverride,
                    destinationSubtarget: ev.target.value,
                  })
                }
              />
            ) : null}

            {compat ? <div className="zp-ap-compat">{compat}</div> : null}
            {loginBanner}

            <div className="zp-pc-foot">
              <span style={{ fontSize: 12.5, color: "var(--zp-ok)", fontWeight: 600 }}>
                ✓ {t("dist.photoCount", { count: visibleMedia.length })}
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="zp-link-btn accent"
                  disabled={!canFill}
                  onClick={() => onStartDelivery([focusAccount])}
                >
                  {t("dist.singleFill", { name: focusAccount.displayName })}
                </button>
                {focusSaved?.state === "unknown" && !activeRun ? (
                  <button
                    type="button"
                    className="zp-link-btn"
                    disabled={preparing}
                    onClick={() => onStartDelivery([focusAccount], true)}
                  >
                    {t("dist.xResume")}
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      );
    }

    const derivedText =
      resolvedPreview.kind === "carousel"
        ? resolvedPreview.caption
        : resolvedPreview.kind === "thread"
          ? resolvedPreview.segments.map((s) => s.text).join(THREAD_SEPARATOR)
          : "";
    const editableText = focusOverride?.segments?.map((s) => s.text).join(THREAD_SEPARATOR) ?? derivedText;
    const maxLength = resolvedPreview.kind === "thread"
      ? resolvedPreview.segments.reduce((max, segment) => Math.max(max, segment.text.length), 0)
      : editableText.length;
    const isLinkedInFeed = focusChannel === "linkedin";
    const isThread =
      (focusChannel === "x" || focusChannel === "farcaster" || focusChannel === "bsky" || focusChannel === "threads") &&
      resolvedPreview.kind === "thread" &&
      resolvedPreview.segments.length > 1;

    return (
      <div className="zp-dist-stage">
        <div style={{ marginBottom: 12 }}>
          <h2 style={{ fontSize: 17, fontWeight: 700, margin: 0 }}>
            {t("dist.previewTitle", { name: focusFamily.name, format: formatLabel(focusFormat, locale) })}
          </h2>
        </div>
        {fmtBar}

        <div className="zp-preview-card">
          <div className="zp-pc-head">
            <div className="zp-pc-author">
              <span className="zp-av">
                {(focusAccount.displayName || activeEntityName).slice(0, 2).toUpperCase() || "ZC"}
              </span>
              <div>
                <div style={{ fontSize: 14, fontWeight: 680 }}>
                  {focusAccount.displayName || activeEntityName}
                </div>
                <div style={{ fontSize: 12, color: "var(--zp-ink-3)" }}>
                  {focusExpected ?? formatLabel(focusFormat, locale)}
                </div>
              </div>
            </div>
            <span style={{ fontSize: 12, color: "var(--zp-ink-3)" }}>{t("dist.mobileView")}</span>
          </div>

          <textarea
            className="zp-pc-textarea"
            value={editableText}
            onChange={(ev) =>
              onUpdateOverride(focusKey, {
                mode: "customized",
                ...focusOverride,
                segments: resolvedPreview.kind === "thread" && focusChannel !== "x-long"
                  ? editThreadSegments(ev.target.value, focusOverride?.segments ?? resolvedPreview.segments)
                  : [{ text: ev.target.value, media: visibleMedia.map((m) => m.asset) }],
              })
            }
          />

          {isLinkedInFeed ? <div className="zp-fold-line">{t("dist.foldLine")}</div> : null}
          {isThread ? (
            <div className="zp-fold-line">
              {t("dist.threadSplit", {
                n: resolvedPreview.segments.length,
                chars: maxLength,
                max: focusAdapter?.maxSegmentChars ?? 280,
              })}
            </div>
          ) : null}

          <div className="zp-attach-row">
            {visibleMedia.map((m) => (
              <div key={m.asset.cid} style={{ position: "relative" }}>
                <button type="button" className="zp-attach-thumb" onClick={() => onAddLocalPhoto(focusKey)}>
                  {m.previewUrl ? (
                    <img
                      className="zp-tile-img"
                      src={m.previewUrl}
                      alt={cleanMaterialTitle(m.asset.name, "") || t("hub.catPhotos")}
                      onError={(ev) => {
                        ev.currentTarget.style.display = "none";
                      }}
                    />
                  ) : null}
                  <span className="zp-tile-scrim minimal" aria-hidden="true" />
                  <span className="zp-tile-text">
                    {cleanMaterialTitle(m.asset.name, "") || t("hub.catPhotos")}
                  </span>
                </button>
                <button
                  type="button"
                  className="zp-attach-rm"
                  aria-label="Remove"
                  onClick={() =>
                    onUpdateOverride(focusKey, {
                      mode: "customized",
                      ...focusOverride,
                      excludedCids: [...excludedSet, m.asset.cid],
                    })
                  }
                >
                  ×
                </button>
              </div>
            ))}
            <button type="button" className="zp-attach-add" onClick={() => onAddLocalPhoto(focusKey)}>
              {t("dist.addPhoto")}
            </button>
          </div>

          {!focusEdition && (focusChannel === "reddit" || focusChannel === "farcaster") ? (
            <input
              className="zp-subtarget-input"
              type="text"
              value={focusOverride?.destinationSubtarget ?? focusAccount?.subtarget ?? ""}
              placeholder={focusChannel === "reddit" ? t("dist.redditSub") : t("dist.farcasterChannel")}
              onChange={(ev) =>
                onUpdateOverride(focusKey, {
                  mode: "customized",
                  ...focusOverride,
                  destinationSubtarget: ev.target.value,
                })
              }
            />
          ) : null}

          {loginBanner}

          <div className="zp-pc-foot">
            <span style={{ fontSize: 12.5, color: "var(--zp-ok)", fontWeight: 600 }}>
              {previewIssue ? (
                <span role="alert" style={{ color: "var(--zp-clay)" }}>
                  {preflightText(previewIssue, focusFamily.name, t)}
                </span>
              ) : (
                <>✓ {maxLength} / {focusAdapter?.maxSegmentChars ?? 3000} · {t("dist.photoCount", { count: visibleMedia.length })}</>
              )}
            </span>
            <button
              type="button"
              className="zp-link-btn accent"
              disabled={!canFill}
              onClick={() => onStartDelivery([focusAccount])}
            >
              {t("dist.singleFill", { name: focusAccount.displayName })}
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div>
      <header className="zp-bar">
        <div className="zp-bar-side">
          <button type="button" className="zp-ghost" onClick={onBackToEditor}>
            {t("studio.backEdit")}
          </button>
          <span className="zp-bar-sep" aria-hidden="true" />
          <span style={{ fontSize: 13.5, fontWeight: 620 }}>
            {t("dist.headerTitle")} · {runTarget?.edition?.work.title || draftTitle || t("studio.untitled")}
          </span>
        </div>
        <div className="zp-bar-side">
          {onToggleLocale ? (
            <button
              type="button"
              className="zp-ghost"
              aria-label={t("lang.aria")}
              onClick={onToggleLocale}
            >
              {t("lang.toggle")}
            </button>
          ) : null}
          <button
            type="button"
            className="zp-ghost"
            onClick={() => {
              if (onOpenChannelsModal) onOpenChannelsModal("manage");
              else onBackToHub("channels");
            }}
          >
            {t("dist.openChannels")}
          </button>
          <button type="button" className="zp-ghost" onClick={() => onBackToHub("drafts")}>
            {t("studio.backHub")}
          </button>
        </div>
      </header>

      <div className="zp-dist-shell">
        <aside className="zp-dist-left">
          <div>
            {accountEntries.some((e) => e.family.group === "primary") ? (
              <>
                <div className="zp-dist-sec-head">
                  <span>{prepareTogether ? t("dist.articles") : primarySelected ? t("dist.step1Head") : t("dist.step1None")}</span>
                </div>
                {accountEntries.filter((e) => e.family.group === "primary").map(renderAccountRow)}
              </>
            ) : null}

            {accountEntries.some((e) => e.family.group === "social") ? (
              <>
                <div className="zp-dist-sec-head">
                  <span>{!prepareTogether && primarySelected ? t("dist.step2Head") : t("dist.step2Solo")}</span>
                </div>
                {accountEntries.filter((e) => e.family.group === "social").map(renderAccountRow)}
              </>
            ) : null}
            {!isRunningView && accountEntries.length === 0 ? (
              <div style={{ padding: "8px 4px 12px", fontSize: 13, color: "var(--zp-ink-3)", lineHeight: 1.5 }}>
                {t("dist.emptyChannelsTitle")}
              </div>
            ) : null}
            {!isRunningView && onOpenChannelsModal ? (
              <button
                type="button"
                className="zp-dist-add-ch"
                onClick={() => onOpenChannelsModal("add")}
              >
                {t("ch.connectNewBtn")}
              </button>
            ) : null}
          </div>

          <div className="zp-dist-cta-box">
            {props.fillScope && !isRunningView ? (
              <DraftRule
                key={props.fillScope}
                scope={props.fillScope}
                draft={props.sourceUnavailable ? undefined : props.sourceDraft}
                accounts={selectedAccounts.filter((account) => {
                  if (props.useXApi && account.defaultChannel === "x-article" && !props.directXIds?.has(account.id)) return false;
                  if (!hasEditions) return true;
                  const chosen = targetEditions?.get(account.id);
                  return chosen && chosen.draftId === props.sourceDraft?.id && chosen.lang === props.sourceDraft.lang &&
                    chosen.revision === props.sourceDraft.updatedAt;
                })}
                sessions={sessions}
                t={t}
              />
            ) : null}
            {!isRunningView && props.canShareFigures && (
              <label className="zp-edition-share">
                <input type="checkbox" checked={props.shareFigures} disabled={preparing}
                  onChange={(event) => props.onShareFigures?.(event.currentTarget.checked)} />
                {t("dist.shareFigures")}
              </label>
            )}
            {!isRunningView && (missingAccount || missingEdition) && !props.sourceUnavailable && (
              <span role="alert" className="zp-saved-hint">{t(missingAccount ? "dist.bindAccount" : "dist.pickEdition")}</span>
            )}
            {prepareTogether && !isRunningView ? (
              <span className="zp-saved-hint">{t("dist.reviewReminder")}</span>
            ) : null}
            {!isRunningView ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 8, width: "100%" }}>
                <button
                  type="button"
                  className="zp-cta"
                  style={{ width: "100%" }}
                  disabled={preparing || scheduling || props.sourceUnavailable || missingEdition || missingAccount || !selectedAccounts.length}
                  onClick={() => onStartDelivery(selectedAccounts)}
                >
                  {preparing ? t("dist.preparing") : props.useXApi && selectedAccounts.every(a => a.defaultChannel === "x-article")
                    ? t("dist.xCreate", { count: selectedAccounts.length }) : t("dist.fillQueue", { count: selectedAccounts.length })}
                </button>
                {!hasEditions && onScheduleOnServer && scheduleLabels.length > 0 ? (
                  showSchedulePicker ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <span className="zp-saved-hint" style={{ overflowWrap: "anywhere" }}>
                        {t("dist.scheduleAccounts", { accounts: scheduleLabels.join(" · ") })}
                      </span>
                      <input
                        type="datetime-local"
                        className="zp-subtarget-input"
                        style={{ margin: 0 }}
                        value={scheduleInput}
                        onChange={(ev) => setScheduleInput(ev.target.value)}
                      />
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          className="zp-ghost on"
                          style={{ flex: 1 }}
                          disabled={scheduling || preparing || !scheduleInput}
                          onClick={() => {
                            const ts = new Date(scheduleInput).getTime();
                            if (!Number.isFinite(ts)) return;
                            onScheduleOnServer(ts);
                          }}
                        >
                          {scheduling ? t("dist.scheduling") : t("dist.scheduleSubmit", { count: scheduleLabels.length })}
                        </button>
                        <button
                          type="button"
                          className="zp-ghost"
                          disabled={scheduling}
                          onClick={() => setShowSchedulePicker(false)}
                        >
                          {t("dist.scheduleCancel")}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="zp-ghost"
                      style={{ width: "100%" }}
                      onClick={() => setShowSchedulePicker(true)}
                    >
                      {t("dist.scheduleToggle")}
                    </button>
                  )
                ) : null}
              </div>
            ) : allPublished ? (
              <button
                type="button"
                className="zp-ghost"
                style={{ width: "100%" }}
                onClick={() => onBackToHub("published")}
              >
                {t("dist.viewPublished")}
              </button>
            ) : (
              <button type="button" className="zp-ghost" style={{ width: "100%" }} onClick={onResetRunView}>
                {t("dist.pauseBack")}
              </button>
            )}
          </div>
        </aside>

        <main className="zp-dist-right">{renderRightStage()}</main>
      </div>
    </div>
  );
}
