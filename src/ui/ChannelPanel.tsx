import type { ReactNode } from "react";
import { getComposerAdapter } from "../adapters/registry.ts";
import type {
  ChannelId,
  ChannelOverride,
  CityIdentitySession,
  PreflightIssue,
} from "../contracts/composer.ts";
import type { ActiveDeliveryRun, ChannelSessionInfo } from "../contracts/messages.ts";
import type { resolveDeliveryForChannel } from "../core/format-engine.ts";
import type { MessageKey } from "./i18n.ts";

type ChannelDelivery = ReturnType<typeof resolveDeliveryForChannel>;

export interface ChannelPanelProps {
  readonly longChannels: readonly ChannelId[];
  readonly shortChannels: readonly ChannelId[];
  readonly selectedChannels: readonly ChannelId[];
  readonly focusedChannel: ChannelId;
  readonly relayCanonical: boolean;
  readonly redditSub: string;
  readonly substackPub: string;
  readonly overrides: Readonly<Record<ChannelId, ChannelOverride>>;
  readonly sessions: readonly ChannelSessionInfo[];
  readonly citySession: CityIdentitySession;
  readonly focusedDelivery: ChannelDelivery | undefined;
  readonly focusedIssues: readonly PreflightIssue[];
  readonly activeRun: ActiveDeliveryRun | null;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onToggleChannel: (ch: ChannelId) => void;
  readonly onFocusChannel: (ch: ChannelId) => void;
  readonly onToggleRelay: () => void;
  readonly onChangeRedditSub: (sub: string) => void;
  readonly onChangeSubstackPub: (pub: string) => void;
  readonly onChangeChannelText: (ch: ChannelId, text: string) => void;
  readonly onResetChannel: (ch: ChannelId) => void;
  readonly onRecheckSessions: () => void;
  readonly onTestSingleChannel: (ch: ChannelId) => void;
  readonly onFocusDeliveryTab: (ch: ChannelId) => void;
  readonly onRetryDeliveryChannel: (ch: ChannelId) => void;
}

function defaultTextFromDelivery(delivery: ChannelDelivery | undefined): string {
  if (!delivery) return "";
  if (delivery.kind === "article") return delivery.plainText;
  if (delivery.kind === "carousel") return delivery.caption;
  if (delivery.kind === "thread") return delivery.segments.map((s) => s.text).join("\n\n---\n\n");
  return delivery.description;
}

export function ChannelPanel(props: ChannelPanelProps): ReactNode {
  const {
    longChannels,
    shortChannels,
    selectedChannels,
    focusedChannel,
    relayCanonical,
    redditSub,
    substackPub,
    overrides,
    sessions,
    citySession,
    focusedDelivery,
    focusedIssues,
    activeRun,
    t,
    onToggleChannel,
    onFocusChannel,
    onToggleRelay,
    onChangeRedditSub,
    onChangeSubstackPub,
    onChangeChannelText,
    onResetChannel,
    onRecheckSessions,
    onTestSingleChannel,
    onFocusDeliveryTab,
    onRetryDeliveryChannel,
  } = props;

  const focusedAdapter = getComposerAdapter(focusedChannel);
  const focusedSession = sessions.find((s) => s.channel === focusedChannel);
  const focusedOverride = overrides[focusedChannel];
  const isCustomized = focusedOverride?.mode === "customized";
  const expectedHandle = citySession.expectedHandles[focusedChannel];
  const hasLongSelected = selectedChannels.some((ch) => longChannels.includes(ch));
  const hasShortSelected = selectedChannels.some((ch) => shortChannels.includes(ch));

  const editableValue =
    isCustomized && focusedOverride?.segments && focusedOverride.segments.length > 0
      ? focusedOverride.segments.map((s) => s.text).join("\n\n---\n\n")
      : isCustomized && focusedOverride?.bodyHtml
        ? focusedOverride.bodyHtml.replace(/<[^>]+>/g, "")
        : defaultTextFromDelivery(focusedDelivery);

  const renderChannelPill = (ch: ChannelId): ReactNode => {
    const adapter = getComposerAdapter(ch);
    if (!adapter) return null;
    const selected = selectedChannels.includes(ch);
    const focused = focusedChannel === ch;
    const sess = sessions.find((s) => s.channel === ch);
    const custom = overrides[ch]?.mode === "customized";
    const dotClass = sess?.signedIn ? "zp-dot zp-dot-ok" : "zp-dot zp-dot-off";
    return (
      <button
        key={ch}
        type="button"
        className={`zp-net-pill${selected ? " selected" : ""}${focused ? " focused" : ""}`}
        onClick={() => {
          onFocusChannel(ch);
          if (!selected) onToggleChannel(ch);
        }}
        onDoubleClick={() => onToggleChannel(ch)}
      >
        <span className={dotClass} aria-hidden="true" />
        <span>{adapter.label}</span>
        {custom ? <span className="zp-badge zp-badge-soft">✎</span> : null}
      </button>
    );
  };

  const formatIssue = (iss: PreflightIssue, label: string): string => {
    if (iss.code === "not-signed-in") return t("preflight.notSignedIn", { channel: label });
    if (iss.code === "missing-subtarget") return t("preflight.missingSubreddit");
    if (iss.code === "missing-visual") return t("preflight.missingVisual");
    if (iss.code === "account-mismatch") {
      return t("preflight.accountMismatch", { expected: expectedHandle ?? "" });
    }
    return iss.message;
  };

  return (
    <aside className="zp-channels">
      <div className="zp-kicker">
        <span>{t("studio.longChannels")}</span>
        <button type="button" className="zp-btn zp-btn-sm" onClick={onRecheckSessions}>
          {t("studio.recheckLogin")}
        </button>
      </div>
      <div className="zp-pill-wrap">{longChannels.map(renderChannelPill)}</div>

      <div className="zp-kicker">
        <span>{t("studio.shortChannels")}</span>
      </div>
      <div className="zp-pill-wrap">{shortChannels.map(renderChannelPill)}</div>

      {hasLongSelected && hasShortSelected ? (
        <div className="zp-kicker" style={{ marginBottom: 10 }}>
          <span>{t("studio.relayToggle")}</span>
          <button
            type="button"
            className={`zp-btn zp-btn-sm${relayCanonical ? " zp-btn-primary" : ""}`}
            onClick={onToggleRelay}
          >
            {relayCanonical ? t("studio.relayOn") : t("studio.relayOff")}
          </button>
        </div>
      ) : null}

      {focusedAdapter ? (
        <div className="zp-proof">
          <div className="zp-kicker">
            <div className="zp-bar-group">
              <strong>{focusedAdapter.label}</strong>
              <span className={`zp-badge ${focusedSession?.signedIn ? "zp-badge-ok" : "zp-badge-clay"}`}>
                {focusedSession?.signedIn ? t("studio.signedIn") : t("studio.notSignedIn")}
              </span>
            </div>
            <div className="zp-bar-group">
              <button
                type="button"
                className="zp-btn zp-btn-sm"
                onClick={() => onToggleChannel(focusedAdapter.channel)}
              >
                {selectedChannels.includes(focusedAdapter.channel) ? "✓" : "+"}
              </button>
              {!focusedSession?.signedIn ? (
                <a
                  className="zp-btn zp-btn-sm"
                  href={focusedAdapter.composeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("studio.openPlatformLogin")}
                </a>
              ) : null}
            </div>
          </div>

          {expectedHandle ? (
            <div className="zp-mat-quote">{t("studio.expectedHandle", { handle: expectedHandle })}</div>
          ) : null}

          {focusedAdapter.channel === "reddit" ? (
            <div style={{ marginBottom: 10 }}>
              <div className="zp-kicker" style={{ marginBottom: 4 }}>
                <label htmlFor="zp-reddit-sub">{t("studio.redditSub")}</label>
                <span>{t("studio.required")}</span>
              </div>
              <input
                id="zp-reddit-sub"
                className="zp-input"
                style={{ minHeight: 38 }}
                value={redditSub}
                onChange={(e) => onChangeRedditSub(e.target.value)}
              />
            </div>
          ) : null}

          {focusedAdapter.channel === "substack" ? (
            <div style={{ marginBottom: 10 }}>
              <div className="zp-kicker" style={{ marginBottom: 4 }}>
                <label htmlFor="zp-substack-pub">{t("studio.substackPub")}</label>
              </div>
              <input
                id="zp-substack-pub"
                className="zp-input"
                style={{ minHeight: 38 }}
                placeholder="zuchiangmai"
                value={substackPub}
                onChange={(e) => onChangeSubstackPub(e.target.value)}
              />
            </div>
          ) : null}

          {focusedIssues.length > 0 ? (
            <div style={{ marginBottom: 10 }}>
              {focusedIssues.map((iss) => (
                <div
                  key={`${iss.channel}-${iss.code}`}
                  className="zp-badge zp-badge-clay"
                  style={{ display: "block", whiteSpace: "normal", borderRadius: 8, marginBottom: 6 }}
                >
                  {formatIssue(iss, focusedAdapter.label)}
                </div>
              ))}
            </div>
          ) : null}

          <div className="zp-kicker" style={{ marginBottom: 6 }}>
            <span>{t("studio.channelEditLabel", { channel: focusedAdapter.label })}</span>
            <span className={`zp-badge ${isCustomized ? "zp-badge-soft" : "zp-badge-ok"}`}>
              {isCustomized ? t("studio.channelModeCustom") : t("studio.channelModeSynced")}
            </span>
          </div>

          <textarea
            aria-label={t("studio.channelEditLabel", { channel: focusedAdapter.label })}
            className="zp-textarea"
            value={editableValue}
            onChange={(e) => onChangeChannelText(focusedAdapter.channel, e.target.value)}
          />

          <div className="zp-bar-group" style={{ marginTop: 10, justifyContent: "space-between" }}>
            <button
              type="button"
              className="zp-btn zp-btn-sm"
              onClick={() => onResetChannel(focusedAdapter.channel)}
            >
              {t("studio.channelReset")}
            </button>
            <button
              type="button"
              className="zp-btn zp-btn-sm zp-btn-primary"
              onClick={() => onTestSingleChannel(focusedAdapter.channel)}
            >
              {t("studio.testOneChannel", { channel: focusedAdapter.label })}
            </button>
          </div>
        </div>
      ) : null}

      {activeRun ? (
        <div className="zp-proof" style={{ marginTop: 12 }}>
          <div className="zp-kicker">
            <strong>{t("sp.queue")}</strong>
            <span className="zp-badge zp-badge-ok">
              {t("sp.publishedCount", { done: activeRun.receiptCount, total: activeRun.job.targets.length })}
            </span>
          </div>
          {activeRun.job.targets.map((ch) => {
            const st = activeRun.states[ch];
            const ad = getComposerAdapter(ch);
            return (
              <div key={ch} className="zp-sp-row">
                <div className="zp-kicker" style={{ marginBottom: 4 }}>
                  <strong>{ad?.label ?? ch}</strong>
                  <span
                    className={`zp-badge ${
                      st?.state === "published"
                        ? "zp-badge-ok"
                        : st?.state === "stopped"
                          ? "zp-badge-clay"
                          : "zp-badge-soft"
                    }`}
                  >
                    {st?.state === "published"
                      ? t("sp.statePublished")
                      : st?.state === "draft-ready"
                        ? t("sp.stateDraftReady")
                        : st?.state === "stopped"
                          ? t("sp.stateStopped")
                          : t("sp.stateQueued")}
                  </span>
                </div>
                {st?.state === "draft-ready" ? (
                  <button
                    type="button"
                    className="zp-btn zp-btn-sm zp-btn-primary"
                    onClick={() => onFocusDeliveryTab(ch)}
                  >
                    {t("sp.focusTab")}
                  </button>
                ) : null}
                {st?.state === "published" ? (
                  <a className="zp-btn zp-btn-sm" href={st.publishedUrl} target="_blank" rel="noopener noreferrer">
                    {t("sp.viewPost")}
                  </a>
                ) : null}
                {st?.state === "stopped" ? (
                  <button
                    type="button"
                    className="zp-btn zp-btn-sm"
                    onClick={() => onRetryDeliveryChannel(ch)}
                  >
                    {t("sp.retry")}
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </aside>
  );
}
