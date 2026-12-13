import { type ReactNode, useCallback, useEffect, useState } from "react";
import type { ChannelId } from "../contracts/composer.ts";
import type { BrowserDiscoveredAccount, ChannelSessionInfo } from "../contracts/messages.ts";
import {
  type ConnectedAccountKind,
  type ConnectedChannelAccount,
  createConnectedAccount,
  defaultChannelForFamily,
  makeConnectedAccountId,
  summarizeConnectedAccount,
} from "../core/channel-accounts.ts";
import { requestChannelHostPermissions } from "../core/channel-permissions.ts";
import {
  FAMILY_LOGIN_URLS,
  FAMILY_SWITCH_URLS,
  formatSubstackDomainDisplay,
  normalizeSubstackSubdomain,
} from "../core/channel-settings.ts";
import {
  PLATFORM_FAMILIES,
  type PlatformFamily,
  type PlatformFormatOption,
} from "../core/material-usage.ts";
import { discoverPlatformAccounts } from "../core/pol-bridge.ts";
import { ChannelBrandIcon } from "./ChannelBrandIcon.tsx";
import type { Locale, MessageKey } from "./i18n.ts";

export interface ChannelsModalProps {
  readonly locale: Locale;
  readonly initialMode: "manage" | "add";
  readonly initialFocusAccountId?: string | null;
  readonly activeEntityId: string;
  readonly activeEntityName: string;
  readonly accounts: readonly ConnectedChannelAccount[];
  readonly sessions: Readonly<Record<ChannelId, ChannelSessionInfo>>;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onClose: () => void;
  readonly onAddAccount: (account: ConnectedChannelAccount) => void;
  readonly onUpdateAccount: (
    accountId: string,
    patch: Partial<Pick<ConnectedChannelAccount, "defaultChannel" | "displayName" | "handle" | "subtarget" | "kind">>,
  ) => void;
  readonly onRemoveAccount: (accountId: string) => void;
  readonly onRefreshSessions: () => void;
  readonly onOpenExternalUrl: (url: string) => void;
}

const FAMILY_MODAL_ORDER: readonly string[] = [
  "x",
  "substack",
  "linkedin",
  "bsky",
  "farcaster",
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
  if (familyId === "farcaster") return "ch.desc.farcaster";
  if (familyId === "threads") return "ch.desc.threads";
  if (familyId === "instagram") return "ch.desc.instagram";
  if (familyId === "medium") return "ch.desc.medium";
  return "ch.desc.reddit";
}

function accountKindLabel(
  kind: ConnectedAccountKind,
  t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string,
): string {
  if (kind === "primary") return t("ch.kindPrimary");
  if (kind === "delegated") return t("ch.kindDelegated");
  if (kind === "multi") return t("ch.kindMulti");
  if (kind === "publication") return t("ch.kindPublication");
  if (kind === "org") return t("ch.kindOrg");
  return t("ch.kindManual");
}

export function ChannelsModal(props: ChannelsModalProps): ReactNode {
  const {
    locale,
    initialMode,
    initialFocusAccountId,
    activeEntityId,
    activeEntityName,
    accounts,
    sessions,
    t,
    onClose,
    onAddAccount,
    onUpdateAccount,
    onRemoveAccount,
    onRefreshSessions,
    onOpenExternalUrl,
  } = props;

  const [viewMode, setViewMode] = useState<"manage" | "add">(
    initialMode === "manage" && accounts.length === 0 ? "add" : initialMode,
  );
  const [expandedAccountId, setExpandedAccountId] = useState<string | null>(initialFocusAccountId ?? null);
  const [setupFamilyId, setSetupFamilyId] = useState<string | null>(null);
  const [scanning, setScanning] = useState<boolean>(false);
  const [discovered, setDiscovered] = useState<readonly BrowserDiscoveredAccount[]>([]);
  const [scanSignedIn, setScanSignedIn] = useState<boolean>(false);
  const [showManual, setShowManual] = useState<boolean>(false);
  const [manualHandle, setManualHandle] = useState<string>("");
  const [manualName, setManualName] = useState<string>("");
  const [manualSubtarget, setManualSubtarget] = useState<string>("");
  const [manualFormat, setManualFormat] = useState<ChannelId>("");

  useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const orderedModalFamilies: readonly PlatformFamily[] = FAMILY_MODAL_ORDER.map((id) =>
    PLATFORM_FAMILIES.find((f) => f.id === id),
  ).filter((f): f is PlatformFamily => Boolean(f));

  const setupFamily = setupFamilyId
    ? PLATFORM_FAMILIES.find((f) => f.id === setupFamilyId) ?? null
    : null;

  const scanBrowserForFamily = useCallback(
    async (family: PlatformFamily, openIfMissing: boolean): Promise<void> => {
      setScanning(true);
      try {
        const channels = family.formats.map((f) => f.channel);
        await requestChannelHostPermissions(channels).catch(() => false);
        const res = await discoverPlatformAccounts(family.id, openIfMissing);
        setScanSignedIn(res.signedIn);
        setDiscovered(res.accounts);
        onRefreshSessions();
      } finally {
        setScanning(false);
      }
    },
    [onRefreshSessions],
  );

  const openFamilyConnect = (family: PlatformFamily): void => {
    setSetupFamilyId(family.id);
    setDiscovered([]);
    setScanSignedIn(false);
    setShowManual(false);
    setManualHandle("");
    setManualName("");
    setManualSubtarget(family.id === "linkedin" ? "organization" : "");
    setManualFormat(defaultChannelForFamily(family.id));
    void scanBrowserForFamily(family, false);
  };

  const handleBindDiscovered = (family: PlatformFamily, item: BrowserDiscoveredAccount): void => {
    const candidateId = makeConnectedAccountId(family.id, item.handle, item.subtarget, activeEntityId);
    const existing = accounts.find(
      (a) =>
        a.id === candidateId ||
        (a.familyId === family.id &&
          a.handle.toLowerCase() === item.handle.toLowerCase() &&
          (a.subtarget ?? "") === (item.subtarget ?? "")),
    );
    if (existing) {
      onRemoveAccount(existing.id);
      return;
    }
    const created = createConnectedAccount({
      entityId: activeEntityId,
      familyId: family.id,
      handle: item.handle,
      displayName: item.displayName,
      kind: item.kind,
      defaultChannel: defaultChannelForFamily(family.id),
      ...(item.subtarget ? { subtarget: item.subtarget } : {}),
    });
    onAddAccount(created);
  };

  const handleAddManual = (family: PlatformFamily): void => {
    const cleanSub =
      family.id === "substack"
        ? normalizeSubstackSubdomain(manualSubtarget || manualHandle) || manualSubtarget.trim()
        : manualSubtarget.trim();
    const created = createConnectedAccount({
      entityId: activeEntityId,
      familyId: family.id,
      handle: manualHandle.trim() || (family.id === "substack" ? cleanSub : ""),
      displayName: manualName.trim() || manualHandle.trim() || cleanSub || family.name,
      kind: "manual",
      defaultChannel: manualFormat || defaultChannelForFamily(family.id),
      ...(cleanSub ? { subtarget: cleanSub } : {}),
    });
    onAddAccount(created);
    setManualHandle("");
    setManualName("");
    setShowManual(false);
  };

  const buildRowSummaryText = (account: ConnectedChannelAccount, family: PlatformFamily): string => {
    const parts: string[] = [];
    const activeFmt =
      family.formats.find((f) => f.channel === account.defaultChannel) ?? family.formats[0];
    if (activeFmt) parts.push(formatOptionLabel(activeFmt, locale));
    if (family.id === "substack" && account.subtarget) {
      const disp = account.subtarget.includes(".")
        ? account.subtarget
        : formatSubstackDomainDisplay(account.subtarget);
      if (disp) parts.push(disp);
    } else if (family.id === "linkedin") {
      parts.push(account.subtarget === "personal" ? t("ch.linkedinPersonal") : t("ch.linkedinOrg"));
    } else if (family.id === "reddit" && account.subtarget) {
      parts.push(account.subtarget);
    } else if (family.id === "farcaster" && account.subtarget) {
      parts.push(`/${account.subtarget.replace(/^\/+/, "")}`);
    }
    if (account.handle) {
      parts.push(`@${account.handle}`);
    }
    const kindText = accountKindLabel(account.kind, t);
    if (kindText && !parts.includes(kindText)) {
      parts.push(kindText);
    }
    return parts.join(" · ");
  };

  const summaries = accounts.map((acc) => summarizeConnectedAccount(acc, sessions));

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
          ) : viewMode === "add" && accounts.length > 0 ? (
            <button
              type="button"
              className="zp-link-btn"
              style={{ justifySelf: "start" }}
              onClick={() => setViewMode("manage")}
            >
              ← {t("ch.pageTitle")} ({accounts.length})
            </button>
          ) : (
            <span className="zp-entity-pill" style={{ justifySelf: "start" }}>
              {activeEntityName}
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
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 16, fontWeight: 720 }}>{setupFamily.name}</div>
                <div style={{ fontSize: 12.5, color: "var(--zp-ink-3)", marginTop: 2 }}>
                  {t(familyDescKey(setupFamily.id))}
                </div>
              </div>
              <button
                type="button"
                className="zp-chset-action-btn"
                disabled={scanning}
                onClick={() => void scanBrowserForFamily(setupFamily, true)}
              >
                {t("ch.scanBrowserBtn")}
              </button>
            </div>

            {scanning ? (
              <div className="zp-discover-empty">
                <div style={{ fontSize: 13.5, color: "var(--zp-ink-2)" }}>
                  {t("ch.scanningBrowser", { name: setupFamily.name })}
                </div>
              </div>
            ) : discovered.length > 0 ? (
              <div className="zp-discover-list">
                <div className="zp-discover-head">{t("ch.browserFoundHead")}</div>
                {discovered.map((item) => {
                  const candidateId = makeConnectedAccountId(setupFamily.id, item.handle, item.subtarget, activeEntityId);
                  const isBound = accounts.some(
                    (a) =>
                      a.id === candidateId ||
                      (a.familyId === setupFamily.id &&
                        a.handle.toLowerCase() === item.handle.toLowerCase() &&
                        (a.subtarget ?? "") === (item.subtarget ?? "")),
                  );
                  return (
                    <div key={`${item.familyId}-${item.handle || item.displayName}`} className="zp-discover-row">
                      <ChannelBrandIcon familyOrChannel={setupFamily.id} size="sm" />
                      <div className="zp-discover-body">
                        <div className="zp-discover-name">
                          <span>{item.displayName}</span>
                          <span className={`zp-discover-kind ${item.kind}`}>
                            {accountKindLabel(item.kind, t)}
                          </span>
                        </div>
                        {item.handle ? (
                          <div className="zp-discover-handle">@{item.handle}</div>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        className={`zp-chset-action-btn ${isBound ? "" : "primary"}`}
                        onClick={() => handleBindDiscovered(setupFamily, item)}
                      >
                        {isBound ? `✓ ${t("ch.boundBtn")}` : t("ch.bindBtn")}
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="zp-discover-empty">
                <div style={{ fontSize: 14, fontWeight: 650, color: "var(--zp-ink)", marginBottom: 4 }}>
                  {t("ch.browserEmptyTitle", { name: setupFamily.name })}
                </div>
                <div style={{ fontSize: 13, color: "var(--zp-ink-3)", marginBottom: 14, lineHeight: 1.5 }}>
                  {t("ch.browserEmptyDesc", { name: setupFamily.name })}
                </div>
                <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="zp-cta"
                    onClick={() => {
                      const url = FAMILY_LOGIN_URLS[setupFamily.id] ?? "https://x.com";
                      onOpenExternalUrl(url);
                    }}
                  >
                    {t("ch.openLogin")}
                  </button>
                  <button
                    type="button"
                    className="zp-ghost on"
                    onClick={() => void scanBrowserForFamily(setupFamily, true)}
                  >
                    {t("ch.scanBrowserBtn")}
                  </button>
                </div>
                {scanSignedIn ? null : null}
              </div>
            )}

            <div className="zp-manual-block">
              <button
                type="button"
                className="zp-link-btn"
                style={{ padding: 0, minHeight: 28, fontSize: 12.5 }}
                onClick={() => setShowManual((v) => !v)}
              >
                {showManual ? "▾ " : "▸ "}
                {t("ch.manualToggle")}
              </button>

              {showManual ? (
                <div className="zp-chset-drawer" style={{ marginTop: 10 }}>
                  <div className="zp-chset-controls">
                    <label className="zp-chset-field">
                      <span>{t("ch.fieldDisplayName")}</span>
                      <input
                        type="text"
                        className="zp-chset-input"
                        value={manualName}
                        placeholder={t("ch.displayNamePlaceholder")}
                        onChange={(ev) => setManualName(ev.target.value)}
                      />
                    </label>
                    <label className="zp-chset-field">
                      <span>{t("ch.fieldExpectedHandle")}</span>
                      <input
                        type="text"
                        className="zp-chset-input"
                        value={manualHandle}
                        placeholder={t("ch.expectedPlaceholder")}
                        onChange={(ev) => setManualHandle(ev.target.value)}
                      />
                    </label>
                    {setupFamily.id === "substack" ? (
                      <label className="zp-chset-field">
                        <span>{t("ch.fieldSubstackDomain")}</span>
                        <input
                          type="text"
                          className="zp-chset-input"
                          value={manualSubtarget}
                          placeholder={t("ch.substackPlaceholder")}
                          onChange={(ev) => setManualSubtarget(ev.target.value)}
                        />
                      </label>
                    ) : null}
                    {setupFamily.id === "reddit" ? (
                      <label className="zp-chset-field">
                        <span>{t("ch.fieldRedditSub")}</span>
                        <input
                          type="text"
                          className="zp-chset-input"
                          value={manualSubtarget}
                          placeholder={t("ch.redditPlaceholder")}
                          onChange={(ev) => setManualSubtarget(ev.target.value)}
                        />
                      </label>
                    ) : null}
                    {setupFamily.formats.length > 1 ? (
                      <label className="zp-chset-field">
                        <span>{t("ch.fieldDefaultFormat")}</span>
                        <select
                          className="zp-chset-select"
                          value={manualFormat}
                          onChange={(ev) => setManualFormat(ev.target.value)}
                        >
                          {setupFamily.formats.map((opt) => (
                            <option key={opt.channel} value={opt.channel}>
                              {formatOptionLabel(opt, locale)}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                  </div>
                  <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}>
                    <button
                      type="button"
                      className="zp-ghost on"
                      onClick={() => handleAddManual(setupFamily)}
                    >
                      {t("ch.manualAddBtn")}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>

            {accounts.some((a) => a.familyId === setupFamily.id) ? (
              <div className="zp-connect-setup-foot">
                <button
                  type="button"
                  className="zp-cta"
                  onClick={() => {
                    setSetupFamilyId(null);
                    setViewMode("manage");
                  }}
                >
                  {t("ch.doneConfigBtn")}
                </button>
              </div>
            ) : null}
          </div>
        ) : viewMode === "add" ? (
          <div className="zp-connect-grid">
            {orderedModalFamilies.map((family) => {
              const linkedCount = accounts.filter((a) => a.familyId === family.id).length;
              return (
                <button
                  key={family.id}
                  type="button"
                  className={`zp-connect-tile ${linkedCount > 0 ? "added" : ""}`}
                  onClick={() => openFamilyConnect(family)}
                >
                  {linkedCount > 0 ? (
                    <span className="zp-connect-tile-tag">
                      {t("ch.connectedCountTag", { count: linkedCount })}
                    </span>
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
            {summaries.length === 0 ? (
              <div style={{ padding: "24px 12px 12px", textAlign: "center" }}>
                <div style={{ fontSize: 15, fontWeight: 680, color: "var(--zp-ink)", marginBottom: 6 }}>
                  {t("ch.emptyManageTitle")}
                </div>
                <div style={{ fontSize: 13, color: "var(--zp-ink-3)", lineHeight: 1.5 }}>
                  {t("ch.emptyManageDesc")}
                </div>
              </div>
            ) : null}

            {summaries.map((entry) => {
              const { account, status, activeHandle } = entry;
              const family = PLATFORM_FAMILIES.find((f) => f.id === account.familyId);
              if (!family) return null;
              const isExpanded = expandedAccountId === account.id;
              const badgeText =
                status === "offline"
                  ? t("ch.statusOffline")
                  : status === "auto-switch" && account.handle
                    ? t("ch.statusAutoSwitch", { handle: account.handle })
                    : status === "mismatch" && activeHandle && account.handle
                      ? t("ch.statusMismatch", { active: activeHandle, expected: account.handle })
                      : activeHandle
                        ? t("ch.statusSignedHandle", { handle: activeHandle })
                        : t("ch.statusSigned");

              const loginUrl = FAMILY_LOGIN_URLS[family.id] ?? "https://x.com";
              const switchUrl = FAMILY_SWITCH_URLS[family.id] ?? loginUrl;
              const summaryLine = buildRowSummaryText(account, family);

              return (
                <div key={account.id} className={`zp-chcard ${isExpanded ? "open" : ""}`}>
                  <div className="zp-chcard-top">
                    <ChannelBrandIcon familyOrChannel={family.id} size="md" />

                    <div className="zp-chset-body">
                      <div className="zp-chset-title-line">
                        <span className="zp-chset-name">{account.displayName}</span>
                        <span className={`zp-chset-badge ${status === "auto-switch" ? "ready" : status}`}>
                          {badgeText}
                        </span>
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
                        onClick={() => setExpandedAccountId((prev) => (prev === account.id ? null : account.id))}
                      >
                        {isExpanded ? t("ch.doneConfigBtn") : t("ch.configureBtn")}
                      </button>
                    </div>
                  </div>

                  {isExpanded ? (
                    <div className="zp-chcard-expand">
                      <div className="zp-chset-drawer">
                        <div className="zp-chset-controls">
                          {family.formats.length > 1 ? (
                            <label className="zp-chset-field">
                              <span>{t("ch.fieldDefaultFormat")}</span>
                              <select
                                className="zp-chset-select"
                                value={account.defaultChannel}
                                onChange={(ev) =>
                                  onUpdateAccount(account.id, { defaultChannel: ev.target.value })
                                }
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
                            <span>{t("ch.fieldDisplayName")}</span>
                            <input
                              type="text"
                              className="zp-chset-input compact"
                              defaultValue={account.displayName}
                              onBlur={(ev) =>
                                onUpdateAccount(account.id, { displayName: ev.target.value })
                              }
                            />
                          </label>

                          <label className="zp-chset-field">
                            <span>{t("ch.fieldExpectedHandle")}</span>
                            <input
                              type="text"
                              className="zp-chset-input compact"
                              defaultValue={account.handle}
                              placeholder={t("ch.expectedPlaceholder")}
                              onBlur={(ev) =>
                                onUpdateAccount(account.id, { handle: ev.target.value })
                              }
                            />
                          </label>

                          {family.id === "substack" ? (
                            <label className="zp-chset-field">
                              <span>{t("ch.fieldSubstackDomain")}</span>
                              <input
                                type="text"
                                className="zp-chset-input"
                                defaultValue={
                                  account.subtarget
                                    ? account.subtarget.includes(".")
                                      ? account.subtarget
                                      : formatSubstackDomainDisplay(account.subtarget)
                                    : ""
                                }
                                placeholder={t("ch.substackPlaceholder")}
                                onBlur={(ev) =>
                                  onUpdateAccount(account.id, {
                                    subtarget: normalizeSubstackSubdomain(ev.target.value) || ev.target.value,
                                  })
                                }
                              />
                            </label>
                          ) : null}

                          {family.id === "reddit" ? (
                            <label className="zp-chset-field">
                              <span>{t("ch.fieldRedditSub")}</span>
                              <input
                                type="text"
                                className="zp-chset-input"
                                defaultValue={account.subtarget ?? ""}
                                placeholder={t("ch.redditPlaceholder")}
                                onBlur={(ev) =>
                                  onUpdateAccount(account.id, { subtarget: ev.target.value })
                                }
                              />
                            </label>
                          ) : null}
                        </div>

                        {family.id === "x" ? (
                          <div className="zp-chset-hint">{t("ch.xDelegateHint")}</div>
                        ) : null}
                      </div>

                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10 }}>
                        <button type="button" className="zp-link-btn" onClick={onRefreshSessions}>
                          {t("ch.refreshBtn")}
                        </button>
                        <button
                          type="button"
                          className="zp-link-btn clay"
                          onClick={() => {
                            onRemoveAccount(account.id);
                            setExpandedAccountId(null);
                          }}
                        >
                          {t("ch.removeBtn")}
                        </button>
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
