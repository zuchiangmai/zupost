import { type ReactNode, useMemo, useState } from "react";
import { getComposerAdapter } from "../adapters/registry.ts";
import type {
  AssetRef,
  ChannelId,
  ChannelOverride,
  CityMaterialItem,
  PublishWork,
} from "../contracts/composer.ts";
import type { ActiveDeliveryRun, ChannelSessionInfo } from "../contracts/messages.ts";
import { resolveDeliveryForChannel } from "../core/format-engine.ts";
import { buildRichClipboardParts } from "../core/rich-clipboard.ts";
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
} from "../core/material-usage.ts";
import { ChannelBrandIcon } from "./ChannelBrandIcon.tsx";
import type { Locale, MessageKey } from "./i18n.ts";
import { MaterialThumbChip } from "./PublishedDetailModal.tsx";

export interface AttachedMediaItem {
  readonly asset: AssetRef;
  readonly previewUrl?: string;
}

export interface DistributeStudioProps {
  readonly locale: Locale;
  readonly draftTitle: string;
  readonly draftLead: string;
  readonly draftHtml: string;
  readonly work: PublishWork;
  readonly coverMedia: AttachedMediaItem | null;
  readonly attachedMedia: readonly AttachedMediaItem[];
  readonly activeEntityName: string;
  readonly expectedHandles: Readonly<Partial<Record<ChannelId, string>>>;
  readonly sessions: Readonly<Record<ChannelId, ChannelSessionInfo>>;
  readonly selectedFamilies: readonly string[];
  readonly enabledFamilies: readonly string[];
  readonly presetSubtargets: Readonly<Partial<Record<ChannelId, string>>>;
  readonly familyFormats: Readonly<Record<string, ChannelId>>;
  readonly overrides: Readonly<Record<ChannelId, ChannelOverride>>;
  readonly activeRun: ActiveDeliveryRun | null;
  readonly usedMaterials: readonly CityMaterialItem[];
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onBackToEditor: () => void;
  readonly onBackToHub: (tab?: "drafts" | "published" | "assets" | "channels") => void;
  readonly onToggleLocale?: () => void;
  readonly onOpenChannelsModal?: (mode?: "manage" | "add") => void;
  readonly onToggleFamily: (familyId: string) => void;
  readonly onChangeFormat: (familyId: string, channel: ChannelId) => void;
  readonly onUpdateOverride: (channel: ChannelId, next: ChannelOverride | undefined) => void;
  readonly onRecheckSessions: (channel?: ChannelId) => void;
  readonly onStartDelivery: (channels: readonly ChannelId[]) => void;
  readonly onFocusTab: (channel: ChannelId) => void;
  readonly onConfirmPublished: (channel: ChannelId) => void;
  readonly onRetryChannel: (channel: ChannelId) => void;
  readonly onSkipChannel: (channel: ChannelId) => void;
  readonly onOpenExternalUrl: (url: string) => void;
  readonly onResetRunView: () => void;
  readonly onCopyText: (text: string, toastMsg: string) => void;
  readonly onCopyRich: (html: string, plain: string, toastMsg: string) => void;
  readonly onInspectMaterial: (item: CityMaterialItem) => void;
  readonly onAddLocalPhoto: () => void;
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

export function DistributeStudio(props: DistributeStudioProps): ReactNode {
  const {
    locale,
    draftTitle,
    draftLead,
    draftHtml,
    work,
    coverMedia,
    attachedMedia,
    activeEntityName,
    expectedHandles,
    sessions,
    selectedFamilies,
    enabledFamilies,
    presetSubtargets,
    familyFormats,
    overrides,
    activeRun,
    usedMaterials,
    t,
    onBackToEditor,
    onBackToHub,
    onToggleLocale,
    onOpenChannelsModal,
    onToggleFamily,
    onChangeFormat,
    onUpdateOverride,
    onRecheckSessions,
    onStartDelivery,
    onFocusTab,
    onConfirmPublished,
    onRetryChannel,
    onSkipChannel,
    onOpenExternalUrl,
    onResetRunView,
    onCopyText,
    onCopyRich,
    onInspectMaterial,
    onAddLocalPhoto,
  } = props;

  const [focusFamilyId, setFocusFamilyId] = useState<string>("x");

  const visibleFamilies = useMemo(() => {
    const filtered = PLATFORM_FAMILIES.filter((f) => enabledFamilies.includes(f.id));
    return filtered.length > 0 ? filtered : PLATFORM_FAMILIES.slice(0, 3);
  }, [enabledFamilies]);

  const selectedChannels = useMemo(() => {
    return visibleFamilies.filter((f) => selectedFamilies.includes(f.id)).map(
      (f) => getFormatOption(f, familyFormats[f.id]).channel,
    );
  }, [familyFormats, selectedFamilies, visibleFamilies]);

  const primarySelected = selectedFamilies.includes("substack") && familyFormats.substack !== "substack-note";

  const focusFamily = visibleFamilies.find((f) => f.id === focusFamilyId) ?? visibleFamilies[0]!;
  const focusFormat = getFormatOption(focusFamily, familyFormats[focusFamily.id]);
  const focusChannel = focusFormat.channel;
  const focusAdapter = getComposerAdapter(focusChannel);
  const focusSession = sessions[focusChannel];
  const focusExpected = expectedHandles[focusChannel];
  const focusOverride = overrides[focusChannel];

  const isRunningView = Boolean(activeRun);
  const allTargets = activeRun?.job.targets ?? [];
  const allPublished =
    isRunningView &&
    allTargets.length > 0 &&
    allTargets.every((ch) => {
      const st = activeRun?.states[ch]?.state;
      return st === "published" || st === "skipped";
    }) &&
    allTargets.some((ch) => activeRun?.states[ch]?.state === "published");

  const currentRunChannel = useMemo(() => {
    if (!activeRun) return undefined;
    const ready = activeRun.job.targets.find((ch) => activeRun.states[ch]?.state === "draft-ready");
    if (ready) return ready;
    const running = activeRun.job.targets.find((ch) => activeRun.states[ch]?.state === "running");
    if (running) return running;
    const stopped = activeRun.job.targets.find((ch) => activeRun.states[ch]?.state === "stopped");
    if (stopped) return stopped;
    return activeRun.job.targets.find((ch) => {
      const st = activeRun.states[ch]?.state;
      return st !== "published" && st !== "skipped";
    });
  }, [activeRun]);

  const resolvedPreview = useMemo(() => {
    return resolveDeliveryForChannel(focusChannel, work, {
      ...(focusOverride ? { override: focusOverride } : {}),
      ...(focusAdapter?.preferredAspect ? { preferredAspect: focusAdapter.preferredAspect } : {}),
      ...(focusAdapter?.maxSegmentChars !== undefined ? { maxSegmentChars: focusAdapter.maxSegmentChars } : {}),
      ...(focusAdapter?.maxMediaPerSegment !== undefined
        ? { maxMediaPerSegment: focusAdapter.maxMediaPerSegment }
        : {}),
    });
  }, [focusAdapter, focusChannel, focusOverride, work]);

  const excludedSet = new Set(focusOverride?.excludedCids ?? []);
  const visibleMedia = attachedMedia.filter((m) => !excludedSet.has(m.asset.cid));

  const renderChannelRow = (family: PlatformFamily): ReactNode => {
    const fmt = getFormatOption(family, familyFormats[family.id]);
    const ch = fmt.channel;
    const checked = selectedFamilies.includes(family.id);
    const sess = sessions[ch];
    const needsAuth = sess?.permissionGranted === false;
    const signedIn = sess ? sess.signedIn : false;
    const expected = expectedHandles[ch];
    const mismatch = Boolean(
      signedIn &&
        expected &&
        sess?.activeHandle &&
        sess.activeHandle.replace(/^@/, "").toLowerCase() !== expected.replace(/^@/, "").toLowerCase(),
    );

    const runState = activeRun?.states[ch];
    const isDone = runState?.state === "published";
    const isSkipped = runState?.state === "skipped";
    const isCurrent = isRunningView && currentRunChannel === ch;
    const isActive = isRunningView ? isCurrent : focusFamilyId === family.id;

    const presetTargetLabel =
      family.id === "substack" && presetSubtargets.substack
        ? formatSubstackDomainDisplay(presetSubtargets.substack)
        : family.id === "linkedin"
          ? presetSubtargets.linkedin === "personal"
            ? t("ch.linkedinPersonal")
            : `${t("ch.linkedinOrg")} · ${activeEntityName}`
          : family.id === "reddit" && presetSubtargets.reddit
            ? presetSubtargets.reddit
            : "";

    let subText = needsAuth
      ? [presetTargetLabel, t("dist.authOnSend")].filter(Boolean).join(" · ")
      : signedIn
        ? [
            presetTargetLabel ||
              (sess?.activeHandle
                ? `@${sess.activeHandle.replace(/^@/, "")}`
                : expected
                  ? `@${expected.replace(/^@/, "")}`
                  : ""),
            t("dist.signedIn"),
          ]
            .filter(Boolean)
            .join(" · ")
        : t("dist.notSignedIn");
    let statusCls = signedIn ? "" : "off";
    if (mismatch && expected) {
      subText = t("dist.accountMismatch", { expected });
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
        subText = t("dist.statusReady");
        statusCls = "";
      } else if (runState?.state === "running") {
        subText = t("dist.statusRunning", { done: runState.uploaded, total: runState.total });
        statusCls = "";
      } else if (runState?.state === "awaiting-canonical") {
        subText = t("dist.statusWaiting");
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
        key={family.id}
        className={`zp-ch-row ${isActive ? "active" : ""}`}
        onClick={() => setFocusFamilyId(family.id)}
      >
        {!isRunningView ? (
          <button
            type="button"
            className="zp-ch-check-hit"
            aria-label={family.name}
            onClick={(ev) => {
              ev.stopPropagation();
              onToggleFamily(family.id);
              setFocusFamilyId(family.id);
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
          <div className="zp-ch-top">
            <span className="zp-ch-name" style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
              <ChannelBrandIcon familyOrChannel={family.id} size="sm" />
              <span>{family.name}</span>
            </span>
            <span className="zp-ch-fmt">{formatLabel(fmt, locale)}</span>
          </div>
          <div className={`zp-ch-status ${statusCls}`}>{subText}</div>
        </div>
      </div>
    );
  };

  const renderRightStage = (): ReactNode => {
    if (isRunningView && activeRun) {
      if (allPublished) {
        const pubLinks = activeRun.job.targets
          .map((ch) => {
            const st = activeRun.states[ch];
            return st?.state === "published" ? { ch, url: st.publishedUrl } : null;
          })
          .filter((x): x is { readonly ch: ChannelId; readonly url: string } => Boolean(x));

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
                    key={item.ch}
                    className="zp-ext-tag"
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {getComposerAdapter(item.ch)?.label ?? item.ch} ↗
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

      const curCh = currentRunChannel ?? activeRun.job.targets[0]!;
      const curIdx = Math.max(0, activeRun.job.targets.indexOf(curCh)) + 1;
      const curAdapter = getComposerAdapter(curCh);
      const curState = activeRun.states[curCh];
      const curName = curAdapter?.label ?? curCh;

      return (
        <div className="zp-dist-stage">
          <div className="zp-run-card">
            <div style={{ fontSize: 12.5, fontWeight: 680, color: "var(--zp-accent)", marginBottom: 8 }}>
              {t("dist.runStepTag", { cur: curIdx, total: activeRun.job.targets.length, name: curName, format: curCh })}
            </div>
            <h2 style={{ fontFamily: "var(--zp-serif)", fontSize: 24, fontWeight: 700, margin: "0 0 8px" }}>
              {curState?.state === "draft-ready"
                ? t("dist.runReadyTitle", { name: curName })
                : curState?.state === "awaiting-canonical"
                  ? t("dist.runWaitTitle", { source: curState.waitingOn })
                  : curState?.state === "stopped"
                    ? t("dist.runStoppedTitle", { name: curName })
                    : t("dist.runFillingTitle", { name: curName })}
            </h2>
            <p style={{ fontSize: 14.5, color: "var(--zp-ink-2)", margin: "0 0 8px" }}>
              {curState?.state === "stopped"
                ? curState.detail
                : curState?.state === "running"
                  ? t("dist.runFillingDesc", { name: curName })
                  : t("dist.runReadyDesc", { name: curName })}
            </p>
            {curState?.state === "running" || curState?.state === "stopped" ? (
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
                        const parts = buildRichClipboardParts(work);
                        onCopyRich(parts.html, parts.plain, t("sp.copied"));
                      }}
                    >
                      {t("dist.copyFallback")}
                    </button>
                    <button type="button" className="zp-link-btn" onClick={() => onSkipChannel(curCh)}>
                      {t("dist.skipChannel")}
                    </button>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    {curState.code === "account-mismatch" ? (
                      <button
                        type="button"
                        className="zp-ghost on"
                        onClick={() => onOpenExternalUrl(FAMILY_SWITCH_URLS.x ?? "https://x.com/home")}
                      >
                        {t("ch.switchAccount")}
                      </button>
                    ) : curState.code === "not-signed-in" ? (
                      <button
                        type="button"
                        className="zp-ghost on"
                        onClick={() => onOpenExternalUrl(FAMILY_LOGIN_URLS.x ?? "https://x.com/i/flow/login")}
                      >
                        {t("ch.openLogin")}
                      </button>
                    ) : null}
                    <button type="button" className="zp-cta" onClick={() => onRetryChannel(curCh)}>
                      {t("dist.retryChannel", { name: curName })}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="zp-link-btn"
                      onClick={() => {
                        const parts = buildRichClipboardParts(work);
                        onCopyRich(parts.html, parts.plain, t("sp.copied"));
                      }}
                    >
                      {t("dist.copyFallback")}
                    </button>
                    <button type="button" className="zp-link-btn" onClick={onResetRunView}>
                      {t("dist.pauseBack")}
                    </button>
                    <button type="button" className="zp-link-btn" onClick={() => onSkipChannel(curCh)}>
                      {t("dist.skipChannel")}
                    </button>
                  </div>
                  {curState?.state === "draft-ready" ? (
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <button type="button" className="zp-ghost on" onClick={() => onFocusTab(curCh)}>
                        {t("dist.focusTab", { name: curName })}
                      </button>
                      <button type="button" className="zp-cta" onClick={() => onConfirmPublished(curCh)}>
                        {curIdx >= activeRun.job.targets.length
                          ? t("dist.confirmLast")
                          : t("dist.confirmPublished")}
                      </button>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </div>
        </div>
      );
    }

    const fmtBar = (
      <div className="zp-fmt-row">
        {focusFamily.formats.length > 1 ? (
          <div className="zp-seg" role="group">
            {focusFamily.formats.map((opt) => (
              <button
                key={opt.channel}
                type="button"
                className={`zp-seg-btn ${focusFormat.channel === opt.channel ? "on" : ""}`}
                onClick={() => onChangeFormat(focusFamily.id, opt.channel)}
              >
                {formatLabel(opt, locale)}
              </button>
            ))}
          </div>
        ) : (
          <span style={{ fontSize: 12.5, color: "var(--zp-ink-3)" }}>{formatLabel(focusFormat, locale)}</span>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button type="button" className="zp-link-btn" onClick={() => onRecheckSessions(focusChannel)}>
            {t("dist.recheck")}
          </button>
          {focusOverride ? (
            <button type="button" className="zp-link-btn" onClick={() => onUpdateOverride(focusChannel, undefined)}>
              {t("dist.resetDefault")}
            </button>
          ) : null}
        </div>
      </div>
    );

    const openLoginUrl = focusAdapter?.composeUrl ?? "https://x.com";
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
      const compat = formatCompat(focusFormat, locale);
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

          <div className="zp-preview-card">
            <div className="zp-pc-head">
              <div className="zp-pc-author">
                <span className="zp-av">{activeEntityName.slice(0, 2).toUpperCase() || "ZC"}</span>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 680 }}>{activeEntityName}</div>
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

            <h1 className="zp-ap-h1">{draftTitle || t("studio.untitled")}</h1>
            {draftLead ? <p className="zp-ap-lead">{draftLead}</p> : null}

            <div className="zp-ap-body" dangerouslySetInnerHTML={{ __html: draftHtml }} />

            {visibleMedia.length > 0 ? (
              <div className="zp-attach-row">
                {visibleMedia.map((m) => (
                  <div key={m.asset.cid} style={{ position: "relative" }}>
                    <button type="button" className="zp-attach-thumb" onClick={() => onAddLocalPhoto()}>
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
                        onUpdateOverride(focusChannel, {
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
                <button type="button" className="zp-attach-add" onClick={onAddLocalPhoto}>
                  {t("dist.addPhoto")}
                </button>
              </div>
            ) : null}

            {focusChannel === "substack" ? (
              <input
                className="zp-subtarget-input"
                type="text"
                value={focusOverride?.destinationSubtarget ?? ""}
                placeholder={t("dist.substackPub")}
                onChange={(ev) =>
                  onUpdateOverride(focusChannel, {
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
                ✓ {visibleMedia.length + (coverMedia ? 1 : 0)} {t("hub.catPhotos")}
              </span>
              <button
                type="button"
                className="zp-link-btn accent"
                onClick={() => onStartDelivery([focusChannel])}
              >
                {t("dist.singleFill", { name: focusFamily.name })}
              </button>
            </div>
          </div>
        </div>
      );
    }

    const derivedText =
      resolvedPreview.kind === "carousel"
        ? resolvedPreview.caption
        : resolvedPreview.kind === "thread"
          ? resolvedPreview.segments.map((s) => s.text).join("\n\n---\n\n")
          : "";
    const editableText = focusOverride?.segments?.[0]?.text ?? derivedText;
    const isLinkedInFeed = focusChannel === "linkedin";
    const isThread = focusChannel === "x" && resolvedPreview.kind === "thread" && resolvedPreview.segments.length > 1;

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
              <span className="zp-av">{activeEntityName.slice(0, 2).toUpperCase() || "ZC"}</span>
              <div>
                <div style={{ fontSize: 14, fontWeight: 680 }}>{activeEntityName}</div>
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
              onUpdateOverride(focusChannel, {
                mode: "customized",
                ...focusOverride,
                segments: [{ text: ev.target.value, media: visibleMedia.map((m) => m.asset) }],
              })
            }
          />

          {isLinkedInFeed ? <div className="zp-fold-line">{t("dist.foldLine")}</div> : null}
          {isThread ? (
            <div className="zp-fold-line">
              {t("dist.threadSplit", {
                n: resolvedPreview.segments.length,
                chars: resolvedPreview.segments[0]?.text.length ?? 0,
                max: focusAdapter?.maxSegmentChars ?? 280,
              })}
            </div>
          ) : null}

          <div className="zp-attach-row">
            {visibleMedia.map((m) => (
              <div key={m.asset.cid} style={{ position: "relative" }}>
                <button type="button" className="zp-attach-thumb" onClick={() => onAddLocalPhoto()}>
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
                    onUpdateOverride(focusChannel, {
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
            <button type="button" className="zp-attach-add" onClick={onAddLocalPhoto}>
              {t("dist.addPhoto")}
            </button>
          </div>

          {focusChannel === "reddit" ? (
            <input
              className="zp-subtarget-input"
              type="text"
              value={focusOverride?.destinationSubtarget ?? ""}
              placeholder={t("dist.redditSub")}
              onChange={(ev) =>
                onUpdateOverride(focusChannel, {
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
              ✓ {editableText.length} / {focusAdapter?.maxSegmentChars ?? 3000} · {visibleMedia.length}{" "}
              {t("hub.catPhotos")}
            </span>
            <button
              type="button"
              className="zp-link-btn accent"
              onClick={() => onStartDelivery([focusChannel])}
            >
              {t("dist.singleFill", { name: focusFamily.name })}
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
            {t("dist.headerTitle")} · {draftTitle || t("studio.untitled")}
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
            {visibleFamilies.some((f) => f.group === "primary") ? (
              <>
                <div className="zp-dist-sec-head">
                  <span>{primarySelected ? t("dist.step1Head") : t("dist.step1None")}</span>
                </div>
                {visibleFamilies.filter((f) => f.group === "primary").map(renderChannelRow)}
              </>
            ) : null}

            <div className="zp-dist-sec-head">
              <span>{primarySelected ? t("dist.step2Head") : t("dist.step2Solo")}</span>
            </div>
            {visibleFamilies.filter((f) => f.group === "social").map(renderChannelRow)}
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
            {!isRunningView ? (
              <button
                type="button"
                className="zp-cta"
                style={{ width: "100%" }}
                disabled={selectedChannels.length === 0}
                onClick={() => onStartDelivery(selectedChannels)}
              >
                {t("dist.fillQueue", { count: selectedChannels.length })}
              </button>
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
