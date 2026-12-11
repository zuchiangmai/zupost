import { type ReactNode, useEffect, useState } from "react";
import type { ChannelId } from "../contracts/composer.ts";
import type { ChannelSessionInfo } from "../contracts/messages.ts";
import { requestChannelHostPermissions } from "../core/channel-permissions.ts";
import {
  type EntityChannelPreset,
  FAMILY_LOGIN_URLS,
  FAMILY_SWITCH_URLS,
  formatSubstackDomainDisplay,
  normalizeHandle,
  normalizeSubstackSubdomain,
  summarizeEntityChannels,
} from "../core/channel-settings.ts";
import {
  PLATFORM_FAMILIES,
  type PlatformFamily,
  type PlatformFormatOption,
} from "../core/material-usage.ts";
import { ChannelBrandIcon } from "./ChannelBrandIcon.tsx";
import type { Locale, MessageKey } from "./i18n.ts";

export interface ChannelsModalProps {
  readonly locale: Locale;
  readonly initialMode: "manage" | "add";
  readonly initialFocusFamilyId?: string | null;
  readonly activeEntityName: string;
  readonly activeEntityKindSuffix: string;
  readonly preset: EntityChannelPreset;
  readonly mergedExpectedHandles: Readonly<Partial<Record<ChannelId, string>>>;
  readonly sessions: Readonly<Record<ChannelId, ChannelSessionInfo>>;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onClose: () => void;
  readonly onUpdatePreset: (next: EntityChannelPreset) => void;
  readonly onRefreshSessions: () => void;
  readonly onOpenExternalUrl: (url: string) => void;
}

const FAMILY_MODAL_ORDER: readonly string[] = [
  "x",
  "substack",
  "linkedin",
  "bsky",
  "threads",
  "instagram",
  "medium",
  "reddit",
];

function formatOptionLabel(opt: PlatformFormatOption, locale: Locale): string {
  return locale === "zh-Hans" ? opt.labelZh : opt.labelEn;
}

function familyDescKey(familyId: string): MessageKey {
  if (familyId === "substack") return "ch.desc.substack";
  if (familyId === "x") return "ch.desc.x";
  if (familyId === "linkedin") return "ch.desc.linkedin";
  if (familyId === "bsky") return "ch.desc.bsky";
  if (familyId === "threads") return "ch.desc.threads";
  if (familyId === "instagram") return "ch.desc.instagram";
  if (familyId === "medium") return "ch.desc.medium";
  return "ch.desc.reddit";
}

export function ChannelsModal(props: ChannelsModalProps): ReactNode {
  const {
    locale,
    initialMode,
    initialFocusFamilyId,
    activeEntityName,
    activeEntityKindSuffix,
    preset,
    mergedExpectedHandles,
    sessions,
    t,
    onClose,
    onUpdatePreset,
    onRefreshSessions,
    onOpenExternalUrl,
  } = props;

  const [viewMode, setViewMode] = useState<"manage" | "add">(initialMode);
  const [expandedFamilyId, setExpandedFamilyId] = useState<string | null>(initialFocusFamilyId ?? null);
  const [setupFamilyId, setSetupFamilyId] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const summaries = summarizeEntityChannels(preset, mergedExpectedHandles, sessions);
  const enabledList = summaries.filter((item) => item.enabled);

  const orderedModalFamilies: readonly PlatformFamily[] = FAMILY_MODAL_ORDER.map((id) =>
    PLATFORM_FAMILIES.find((f) => f.id === id),
  ).filter((f): f is PlatformFamily => Boolean(f));

  const setupFamily = setupFamilyId
    ? PLATFORM_FAMILIES.find((f) => f.id === setupFamilyId) ?? null
    : null;

  const toggleFamilyEnabled = (familyId: string, enable: boolean): void => {
    const current = preset.enabledFamilies;
    if (enable) {
      if (current.includes(familyId)) return;
      onUpdatePreset({
        ...preset,
        enabledFamilies: [...current, familyId],
      });
      return;
    }
    if (current.length <= 1) return;
    onUpdatePreset({
      ...preset,
      enabledFamilies: current.filter((id) => id !== familyId),
    });
  };

  const setDefaultFormat = (familyId: string, channel: ChannelId): void => {
    onUpdatePreset({
      ...preset,
      defaultFormats: {
        ...preset.defaultFormats,
        [familyId]: channel,
      },
    });
  };

  const setSubtarget = (channels: readonly ChannelId[], rawValue: string): void => {
    const nextSubtargets: Record<ChannelId, string> = {};
    for (const [k, v] of Object.entries(preset.subtargets)) {
      if (typeof v === "string") nextSubtargets[k] = v;
    }
    for (const ch of channels) {
      if (rawValue.trim()) {
        nextSubtargets[ch] = rawValue.trim();
      } else {
        delete nextSubtargets[ch];
      }
    }
    onUpdatePreset({
      ...preset,
      subtargets: nextSubtargets,
    });
  };

  const setExpectedHandle = (family: PlatformFamily, rawValue: string): void => {
    const clean = normalizeHandle(rawValue);
    const nextHandles: Record<ChannelId, string> = {};
    for (const [k, v] of Object.entries(preset.customExpectedHandles)) {
      if (typeof v === "string" && v) nextHandles[k] = v;
    }
    for (const fmt of family.formats) {
      if (clean) {
        nextHandles[fmt.channel] = clean;
      } else {
        delete nextHandles[fmt.channel];
      }
    }
    onUpdatePreset({
      ...preset,
      customExpectedHandles: nextHandles,
    });
  };

  const handleConfirmAddFamily = async (family: PlatformFamily, openSignIn: boolean): Promise<void> => {
    toggleFamilyEnabled(family.id, true);
    const channels = family.formats.map((f) => f.channel);
    await requestChannelHostPermissions(channels).catch(() => false);
    onRefreshSessions();
    setSetupFamilyId(null);
    setViewMode("manage");
    setExpandedFamilyId(family.id);
    if (openSignIn) {
      const targetUrl = FAMILY_LOGIN_URLS[family.id] ?? "https://x.com";
      onOpenExternalUrl(targetUrl);
    }
  };

  const buildRowSummaryText = (family: PlatformFamily, activeChannel: ChannelId, expectedHandle?: string): string => {
    const parts: string[] = [];
    const activeFmt = family.formats.find((f) => f.channel === activeChannel) ?? family.formats[0];
    if (activeFmt) {
      parts.push(formatOptionLabel(activeFmt, locale));
    }
    if (family.id === "substack" && preset.subtargets.substack) {
      const disp = preset.subtargets.substack.includes(".")
        ? preset.subtargets.substack
        : formatSubstackDomainDisplay(preset.subtargets.substack);
      if (disp) parts.push(disp);
    }
    if (family.id === "linkedin") {
      parts.push(
        preset.subtargets.linkedin === "personal"
          ? t("ch.linkedinPersonal")
          : `${t("ch.linkedinOrg")} · ${activeEntityName}`,
      );
    }
    if (family.id === "reddit" && preset.subtargets.reddit) {
      parts.push(preset.subtargets.reddit);
    }
    if (expectedHandle) {
      parts.push(`@${expectedHandle}`);
    }
    return parts.join(" · ");
  };

  const renderFamilySettingsFields = (family: PlatformFamily, activeChannel: ChannelId, expectedHandle?: string): ReactNode => {
    const substackDisplay =
      preset.subtargets.substack !== undefined
        ? preset.subtargets.substack.includes(".")
          ? preset.subtargets.substack
          : formatSubstackDomainDisplay(preset.subtargets.substack)
        : "";

    return (
      <div className="zp-chset-drawer">
        {family.id === "linkedin" ? (
          <div className="zp-ch-actor-cards">
            <button
              type="button"
              className={`zp-ch-actor-card ${preset.subtargets.linkedin !== "personal" ? "on" : ""}`}
              onClick={() => setSubtarget(["linkedin", "linkedin-article"], "organization")}
            >
              <span className="zp-ch-actor-title">
                {t("ch.linkedinOrg")} · {activeEntityName}
              </span>
            </button>
            <button
              type="button"
              className={`zp-ch-actor-card ${preset.subtargets.linkedin === "personal" ? "on" : ""}`}
              onClick={() => setSubtarget(["linkedin", "linkedin-article"], "personal")}
            >
              <span className="zp-ch-actor-title">{t("ch.linkedinPersonal")}</span>
            </button>
          </div>
        ) : null}

        <div className="zp-chset-controls">
          {family.formats.length > 1 ? (
            <label className="zp-chset-field">
              <span>{t("ch.fieldDefaultFormat")}</span>
              <select
                className="zp-chset-select"
                value={activeChannel}
                onChange={(ev) => setDefaultFormat(family.id, ev.target.value)}
              >
                {family.formats.map((opt) => (
                  <option key={opt.channel} value={opt.channel}>
                    {formatOptionLabel(opt, locale)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          {family.id === "substack" ? (
            <label className="zp-chset-field">
              <span>{t("ch.fieldSubstackDomain")}</span>
              <input
                type="text"
                className="zp-chset-input"
                defaultValue={substackDisplay}
                placeholder={t("ch.substackPlaceholder")}
                onBlur={(ev) => {
                  const norm = normalizeSubstackSubdomain(ev.target.value);
                  setSubtarget(["substack", "substack-note"], norm || ev.target.value);
                }}
              />
            </label>
          ) : null}

          {family.id === "reddit" ? (
            <label className="zp-chset-field">
              <span>{t("ch.fieldRedditSub")}</span>
              <input
                type="text"
                className="zp-chset-input"
                value={preset.subtargets.reddit ?? ""}
                placeholder={t("ch.redditPlaceholder")}
                onChange={(ev) => setSubtarget(["reddit"], ev.target.value)}
              />
            </label>
          ) : null}

          <label className="zp-chset-field">
            <span>{t("ch.fieldExpectedHandle")}</span>
            <input
              type="text"
              className="zp-chset-input compact"
              defaultValue={expectedHandle ?? ""}
              placeholder={t("ch.expectedPlaceholder")}
              onBlur={(ev) => setExpectedHandle(family, ev.target.value)}
            />
          </label>
        </div>

        {family.id === "x" ? <div className="zp-chset-hint">{t("ch.xDelegateHint")}</div> : null}
      </div>
    );
  };

  return (
    <div className="zp-modal-scrim" onClick={onClose}>
      <div
        className="zp-connect-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t("ch.pageTitle")}
        onClick={(ev) => ev.stopPropagation()}
      >
        <div className="zp-connect-modal-head">
          {setupFamily ? (
            <button
              type="button"
              className="zp-link-btn"
              style={{ justifySelf: "start" }}
              onClick={() => setSetupFamilyId(null)}
            >
              {t("ch.modalBack")}
            </button>
          ) : viewMode === "add" && enabledList.length > 0 ? (
            <button
              type="button"
              className="zp-link-btn"
              style={{ justifySelf: "start" }}
              onClick={() => setViewMode("manage")}
            >
              ← {t("ch.pageTitle")} ({enabledList.length})
            </button>
          ) : (
            <span className="zp-entity-pill" style={{ justifySelf: "start" }}>
              {activeEntityName} · {activeEntityKindSuffix}
            </span>
          )}

          <h2 className="zp-connect-modal-title">
            {setupFamily
              ? setupFamily.name
              : viewMode === "add"
                ? t("ch.modalTitle")
                : t("ch.pageTitle")}
          </h2>

          <div style={{ justifySelf: "end", display: "flex", alignItems: "center", gap: 6 }}>
            {viewMode === "manage" && !setupFamily ? (
              <button
                type="button"
                className="zp-link-btn accent"
                style={{ minHeight: 36, padding: "0 8px" }}
                onClick={() => setViewMode("add")}
              >
                {t("ch.connectNewBtn")}
              </button>
            ) : null}
            <button
              type="button"
              className="zp-connect-close"
              aria-label="Close"
              onClick={onClose}
            >
              ✕
            </button>
          </div>
        </div>

        {setupFamily ? (
          <div className="zp-connect-setup">
            <div className="zp-connect-setup-hero">
              <ChannelBrandIcon familyOrChannel={setupFamily.id} size="lg" />
              <div>
                <div style={{ fontSize: 16, fontWeight: 720 }}>{setupFamily.name}</div>
                <div style={{ fontSize: 12.5, color: "var(--zp-ink-3)", marginTop: 2 }}>
                  {activeEntityName} · {activeEntityKindSuffix}
                </div>
              </div>
            </div>

            {renderFamilySettingsFields(
              setupFamily,
              preset.defaultFormats[setupFamily.id] ?? setupFamily.defaultChannel,
              mergedExpectedHandles[setupFamily.defaultChannel],
            )}

            <div className="zp-connect-setup-foot">
              {preset.enabledFamilies.includes(setupFamily.id) && enabledList.length > 1 ? (
                <button
                  type="button"
                  className="zp-link-btn clay"
                  style={{ marginRight: "auto" }}
                  onClick={() => {
                    toggleFamilyEnabled(setupFamily.id, false);
                    setSetupFamilyId(null);
                  }}
                >
                  {t("ch.removeBtn")}
                </button>
              ) : null}
              <button
                type="button"
                className="zp-ghost on"
                onClick={() => void handleConfirmAddFamily(setupFamily, false)}
              >
                {preset.enabledFamilies.includes(setupFamily.id) ? t("ch.doneConfigBtn") : t("ch.addNowBtn")}
              </button>
              <button
                type="button"
                className="zp-cta"
                onClick={() => void handleConfirmAddFamily(setupFamily, true)}
              >
                {t("ch.addAndSignInBtn")}
              </button>
            </div>
          </div>
        ) : viewMode === "add" ? (
          <div className="zp-connect-grid">
            {orderedModalFamilies.map((family) => {
              const isAdded = preset.enabledFamilies.includes(family.id);
              return (
                <button
                  key={family.id}
                  type="button"
                  className={`zp-connect-tile ${isAdded ? "added" : ""}`}
                  onClick={() => setSetupFamilyId(family.id)}
                >
                  {isAdded ? (
                    <span className="zp-connect-tile-tag">{t("ch.connectedTag")}</span>
                  ) : null}
                  <ChannelBrandIcon familyOrChannel={family.id} size="lg" />
                  <span className="zp-connect-tile-name">{family.name}</span>
                  <span className="zp-connect-tile-desc">{t(familyDescKey(family.id))}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="zp-chcard-stack">
            {enabledList.map((entry) => {
              const { family, channel, status, activeHandle, expectedHandle } = entry;
              const isExpanded = expandedFamilyId === family.id;
              const badgeText =
                status === "offline"
                  ? t("ch.statusOffline")
                  : status === "mismatch" && activeHandle && expectedHandle
                    ? t("ch.statusMismatch", { active: activeHandle, expected: expectedHandle })
                    : activeHandle
                      ? t("ch.statusSignedHandle", { handle: activeHandle })
                      : t("ch.statusSigned");

              const loginUrl = FAMILY_LOGIN_URLS[family.id] ?? "https://x.com";
              const switchUrl = FAMILY_SWITCH_URLS[family.id] ?? loginUrl;
              const summaryLine = buildRowSummaryText(family, channel, expectedHandle);

              return (
                <div key={family.id} className={`zp-chcard ${isExpanded ? "open" : ""}`}>
                  <div className="zp-chcard-top">
                    <ChannelBrandIcon familyOrChannel={family.id} size="md" />

                    <div className="zp-chset-body">
                      <div className="zp-chset-title-line">
                        <span className="zp-chset-name">{family.name}</span>
                        <span className={`zp-chset-badge ${status}`}>{badgeText}</span>
                      </div>
                      {summaryLine ? <div className="zp-chcard-summary">{summaryLine}</div> : null}
                    </div>

                    <div className="zp-chset-actions">
                      {status === "offline" ? (
                        <button
                          type="button"
                          className="zp-chset-action-btn primary"
                          onClick={() => onOpenExternalUrl(loginUrl)}
                        >
                          {t("ch.openLogin")}
                        </button>
                      ) : status === "mismatch" ? (
                        <button
                          type="button"
                          className="zp-chset-action-btn warn"
                          onClick={() => onOpenExternalUrl(switchUrl)}
                        >
                          {t("ch.switchAccount")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="zp-chset-action-btn"
                          onClick={() => onOpenExternalUrl(switchUrl)}
                        >
                          {t("ch.openHomeBtn")}
                        </button>
                      )}

                      <button
                        type="button"
                        className="zp-chset-action-btn"
                        onClick={() => setExpandedFamilyId((prev) => (prev === family.id ? null : family.id))}
                      >
                        {isExpanded ? t("ch.doneConfigBtn") : t("ch.configureBtn")}
                      </button>
                    </div>
                  </div>

                  {isExpanded ? (
                    <div className="zp-chcard-expand">
                      {renderFamilySettingsFields(family, channel, expectedHandle)}
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10 }}>
                        <button type="button" className="zp-link-btn" onClick={onRefreshSessions}>
                          {t("ch.refreshBtn")}
                        </button>
                        {enabledList.length > 1 ? (
                          <button
                            type="button"
                            className="zp-link-btn clay"
                            onClick={() => {
                              toggleFamilyEnabled(family.id, false);
                              setExpandedFamilyId(null);
                            }}
                          >
                            {t("ch.removeBtn")}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}

            <button
              type="button"
              className="zp-chcard-add-trigger"
              onClick={() => setViewMode("add")}
            >
              <span>{t("ch.connectNewBtn")}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
