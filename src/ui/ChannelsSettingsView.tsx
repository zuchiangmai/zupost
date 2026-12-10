import { type ReactNode } from "react";
import type { ChannelId, CityEntityOption } from "../contracts/composer.ts";
import type { ChannelSessionInfo } from "../contracts/messages.ts";
import {
  type EntityChannelPreset,
  FAMILY_LOGIN_URLS,
  FAMILY_SWITCH_URLS,
  formatSubstackDomainDisplay,
  normalizeHandle,
  normalizeSubstackSubdomain,
  summarizeEntityChannels,
} from "../core/channel-settings.ts";
import type { PlatformFamily, PlatformFormatOption } from "../core/material-usage.ts";
import type { Locale, MessageKey } from "./i18n.ts";

export interface ChannelsSettingsViewProps {
  readonly locale: Locale;
  readonly entities: readonly CityEntityOption[];
  readonly activeEntityId: string;
  readonly activeEntityName: string;
  readonly preset: EntityChannelPreset;
  readonly mergedExpectedHandles: Readonly<Partial<Record<ChannelId, string>>>;
  readonly sessions: Readonly<Record<ChannelId, ChannelSessionInfo>>;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onSelectEntity: (entityId: string) => void;
  readonly onUpdatePreset: (next: EntityChannelPreset) => void;
  readonly onRefreshSessions: () => void;
  readonly onOpenExternalUrl: (url: string) => void;
}

const FAMILY_BADGE_GLYPH: Readonly<Record<string, string>> = {
  substack: "S",
  x: "𝕏",
  linkedin: "in",
  bsky: "B",
  instagram: "IG",
  reddit: "r/",
  medium: "M",
};

function formatOptionLabel(opt: PlatformFormatOption, locale: Locale): string {
  return locale === "zh-Hans" ? opt.labelZh : opt.labelEn;
}

export function familyMiniGlyph(familyId: string): string {
  return FAMILY_BADGE_GLYPH[familyId] ?? familyId.slice(0, 2).toUpperCase();
}

export function ChannelsSettingsView(props: ChannelsSettingsViewProps): ReactNode {
  const {
    locale,
    entities,
    activeEntityId,
    activeEntityName,
    preset,
    mergedExpectedHandles,
    sessions,
    t,
    onSelectEntity,
    onUpdatePreset,
    onRefreshSessions,
    onOpenExternalUrl,
  } = props;

  const summaries = summarizeEntityChannels(preset, mergedExpectedHandles, sessions);
  const enabledList = summaries.filter((item) => item.enabled);
  const moreList = summaries.filter((item) => !item.enabled);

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

  return (
    <div className="zp-hub-inner">
      <div className="zp-hub-head">
        <div>
          <h1 className="zp-hub-title">{t("ch.pageTitle")}</h1>
          <div className="zp-hub-sub">{t("ch.pageSub")}</div>
        </div>
        <button type="button" className="zp-ghost on" onClick={onRefreshSessions}>
          {t("ch.refreshBtn")}
        </button>
      </div>

      {entities.length > 0 ? (
        <div className="zp-chset-scopes" role="tablist" aria-label={t("city.identityAria")}>
          {entities.map((ent) => {
            const isOn = ent.id === activeEntityId;
            const suffix = ent.kind === "me" ? t("city.personalSuffix") : t("city.citySuffix");
            return (
              <button
                key={ent.id}
                type="button"
                role="tab"
                aria-selected={isOn}
                className={`zp-chset-scope-btn ${isOn ? "on" : ""}`}
                onClick={() => onSelectEntity(ent.id)}
              >
                {ent.name} ({suffix})
              </button>
            );
          })}
        </div>
      ) : (
        <div className="zp-chset-scopes">
          <span className="zp-chset-scope-btn on">{activeEntityName}</span>
        </div>
      )}

      <div className="zp-chset-sec-head">
        <span>{t("ch.enabledHead")}</span>
        <span>{t("ch.localPrivacyNote")}</span>
      </div>

      <div className="zp-chset-list">
        {enabledList.map((entry) => {
          const { family, channel, status, activeHandle, expectedHandle } = entry;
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
          const substackDisplay =
            preset.subtargets.substack !== undefined
              ? preset.subtargets.substack.includes(".")
                ? preset.subtargets.substack
                : formatSubstackDomainDisplay(preset.subtargets.substack)
              : "";

          return (
            <div key={family.id} className="zp-chset-row">
              <div className="zp-chset-glyph" aria-hidden="true">
                {familyMiniGlyph(family.id)}
              </div>

              <div className="zp-chset-body">
                <div className="zp-chset-title-line">
                  <span className="zp-chset-name">{family.name}</span>
                  <span className={`zp-chset-badge ${status}`}>{badgeText}</span>
                </div>

                <div className="zp-chset-controls">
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

                  {family.id === "linkedin" ? (
                    <label className="zp-chset-field">
                      <span>{t("ch.fieldLinkedinActor")}</span>
                      <select
                        className="zp-chset-select"
                        value={preset.subtargets.linkedin === "personal" ? "personal" : "organization"}
                        onChange={(ev) =>
                          setSubtarget(["linkedin", "linkedin-article"], ev.target.value)
                        }
                      >
                        <option value="organization">
                          {t("ch.linkedinOrg")} · {activeEntityName}
                        </option>
                        <option value="personal">{t("ch.linkedinPersonal")}</option>
                      </select>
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

                  {family.formats.length > 1 ? (
                    <label className="zp-chset-field">
                      <span>{t("ch.fieldDefaultFormat")}</span>
                      <select
                        className="zp-chset-select"
                        value={channel}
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

                  <label className="zp-chset-field">
                    <span>{t("ch.fieldExpectedHandle")}</span>
                    <input
                      type="text"
                      className="zp-chset-input compact"
                      value={expectedHandle ?? ""}
                      placeholder={t("ch.expectedPlaceholder")}
                      onChange={(ev) => setExpectedHandle(family, ev.target.value)}
                    />
                  </label>
                </div>

                {family.id === "x" ? (
                  <div className="zp-chset-hint">{t("ch.xDelegateHint")}</div>
                ) : null}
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
                ) : null}

                {enabledList.length > 1 ? (
                  <button
                    type="button"
                    className="zp-chset-action-btn"
                    onClick={() => toggleFamilyEnabled(family.id, false)}
                  >
                    {t("ch.disableBtn")}
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      {moreList.length > 0 ? (
        <>
          <div className="zp-chset-sec-head" style={{ marginTop: 28 }}>
            <span>{t("ch.moreHead")}</span>
          </div>
          <div className="zp-chset-more-grid">
            {moreList.map((entry) => {
              const firstFmt = entry.family.formats[0];
              return (
                <div key={entry.family.id} className="zp-chset-more-card">
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                    <span className="zp-chset-glyph sm" aria-hidden="true">
                      {familyMiniGlyph(entry.family.id)}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{entry.family.name}</div>
                      {firstFmt ? (
                        <div style={{ fontSize: 12, color: "var(--zp-ink-3)" }}>
                          {formatOptionLabel(firstFmt, locale)}
                        </div>
                      ) : null}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="zp-chset-action-btn"
                    onClick={() => toggleFamilyEnabled(entry.family.id, true)}
                  >
                    {t("ch.enableBtn")}
                  </button>
                </div>
              );
            })}
          </div>
        </>
      ) : null}
    </div>
  );
}
