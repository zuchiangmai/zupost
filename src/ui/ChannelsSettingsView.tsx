import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { ChannelId } from "../contracts/composer.ts";
import type { BrowserDiscoveredAccount, ChannelSessionInfo } from "../contracts/messages.ts";
import {
  type ConnectedAccountKind,
  type ConnectedChannelAccount,
  createConnectedAccount,
  defaultChannelForFamily,
  summarizeConnectedAccount,
} from "../core/channel-accounts.ts";
import { requestChannelHostPermissions } from "../core/channel-permissions.ts";
import {
  FAMILY_LOGIN_URLS,
  X_HANDLE,
  FAMILY_SWITCH_URLS,
  formatSubstackDomainDisplay,
  normalizeChannelHandle,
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
    patch: Partial<Pick<ConnectedChannelAccount, "defaultChannel" | "displayName" | "handle" | "subtarget" | "kind" | "xDraftVia">>,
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


function discoveredFor(familyId: string, accounts: readonly BrowserDiscoveredAccount[]): readonly BrowserDiscoveredAccount[] {
  const matches = accounts.filter((item) => item.familyId === familyId);
  if (familyId !== "x") return matches;
  const byHandle = new Map<string, BrowserDiscoveredAccount>();
  for (const item of matches) {
    if (!X_HANDLE.test(item.handle.trim())) continue;
    const handle = normalizeChannelHandle("x", item.handle);
    const key = handle.toLowerCase();
    const previous = byHandle.get(key);
    const isActive = item.isActive || Boolean(previous?.isActive);
    const delegated = item.kind === "delegated" || previous?.kind === "delegated";
    byHandle.set(key, {
      ...item,
      handle,
      isActive,
      kind: delegated ? "delegated" : isActive ? "primary" : "multi",
    });
  }
  return Array.from(byHandle.values());
}

type AccountDraft = Pick<ConnectedChannelAccount, "displayName" | "defaultChannel" | "handle"> & {
  readonly subtarget: string;
  readonly xDraftVia: "browser" | "post";
};

function accountDraft(familyId: string, account?: ConnectedChannelAccount): AccountDraft {
  const target = account?.subtarget ?? "";
  return {
    defaultChannel: account?.defaultChannel ?? defaultChannelForFamily(familyId),
    displayName: account?.displayName ?? "",
    handle: account?.handle ?? "",
    subtarget: familyId === "substack"
      ? formatSubstackDomainDisplay(target) || target
      : familyId === "linkedin" ? target || "organization" : target,
    xDraftVia: account?.xDraftVia === "post" ? "post" : "browser",
  };
}

function sameAccount(
  existing: ConnectedChannelAccount,
  candidate: Pick<ConnectedChannelAccount, "familyId" | "handle" | "subtarget">,
): boolean {
  if (existing.familyId !== candidate.familyId) return false;
  const key = (value: string | undefined) => normalizeChannelHandle(existing.defaultChannel, value).toLowerCase();
  const target = (value: string | undefined) => key(value || (existing.familyId === "linkedin" ? "organization" : ""));
  if (existing.familyId === "substack") {
    return key(existing.subtarget || existing.handle) === key(candidate.subtarget || candidate.handle);
  }
  if (key(existing.handle) !== key(candidate.handle)) return false;
  return existing.familyId === "x" || target(existing.subtarget) === target(candidate.subtarget);
}

function validateDraft(
  familyId: string,
  draft: AccountDraft,
  accounts: readonly ConnectedChannelAccount[],
  locale: Locale,
  original?: ConnectedChannelAccount,
): AccountDraft | string {
  const zh = locale === "zh-Hans";
  const raw = draft.handle.trim();
  let handle = normalizeChannelHandle(draft.defaultChannel, raw);
  let subtarget = draft.subtarget.trim();
  if (familyId === "x" && !X_HANDLE.test(raw)) {
    return zh ? "请输入 X 用户名，限 1 至 15 个英文字母、数字或下划线。" : "Enter an X handle with 1 to 15 letters, numbers, or underscores.";
  }
  if (familyId === "substack") {
    subtarget = normalizeSubstackSubdomain(subtarget || handle);
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subtarget)) {
      return zh ? "请输入专栏域名，如 zuzalu.substack.com。" : "Enter a publication like zuzalu.substack.com.";
    }
    if (!handle || (original && original.handle === original.subtarget && raw === original.handle)) handle = subtarget;
  }
  if (familyId === "reddit") {
    if (!/^r\/[A-Za-z0-9_]{2,32}$/.test(subtarget)) {
      return zh ? "请输入版块，如 r/Zuzalu。" : "Enter a subreddit like r/Zuzalu.";
    }
    handle = handle.replace(/^u\//i, "");
  }
  if ((raw && (!handle || /^@@/.test(raw) || /[\s@/?#]/.test(handle))) ||
      (!handle && familyId !== "reddit" && !(original && !original.handle && familyId !== "x"))) {
    return zh ? "请输入账号用户名。" : "Enter an account handle.";
  }
  if (accounts.some((item) => item.id !== original?.id && sameAccount(item, { familyId, handle, subtarget }))) {
    return zh ? "已添加此账号。" : "This account is already added.";
  }
  const name = draft.displayName.trim();
  const autoName = original && (name === original.handle || name === "@" + original.handle);
  return { ...draft, handle, subtarget, displayName: autoName ? handle || subtarget : name || handle || subtarget };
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
  const latestScan = useRef(0);
  const [manualDrafts, setManualDrafts] = useState<Record<string, AccountDraft>>({});
  const [showManual, setShowManual] = useState(false);
  const [edit, setEdit] = useState<AccountDraft | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const editing = accounts.find((item) => item.id === expandedAccountId);
  const checkedEdit = edit && editing ? validateDraft(editing.familyId, edit, accounts, locale, editing) : null;

  const saveEdit = (): boolean => {
    if (!editing || !checkedEdit) return true;
    if (typeof checkedEdit === "string") return false;
    const changed = checkedEdit.handle.toLowerCase() !== editing.handle.toLowerCase();
    const kind = editing.familyId === "linkedin"
      ? checkedEdit.subtarget === "organization" ? "org" : "manual"
      : changed ? "manual" : editing.kind;
    onUpdateAccount(editing.id, { ...checkedEdit, kind });
    setEdit(null);
    return true;
  };

  const close = (): void => {
    if (!saveEdit()) return;
    if (Object.keys(manualDrafts).length) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key !== "Escape" || ev.isComposing) return;
      if (confirmDiscard) setConfirmDiscard(false);
      else close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const orderedModalFamilies: readonly PlatformFamily[] = FAMILY_MODAL_ORDER.map((id) =>
    PLATFORM_FAMILIES.find((f) => f.id === id),
  ).filter((f): f is PlatformFamily => Boolean(f));

  const setupFamily = setupFamilyId
    ? PLATFORM_FAMILIES.find((f) => f.id === setupFamilyId) ?? null
    : null;

  const scanBrowserForFamily = useCallback(
    async (family: PlatformFamily, openIfMissing: boolean): Promise<void> => {
      const current = ++latestScan.current;
      setScanning(true);
      setDiscovered([]);
      try {
        const channels = family.formats.map((f) => f.channel);
        const granted = await requestChannelHostPermissions(channels).catch(() => false);
        if (!granted || current !== latestScan.current) return;
        const res = await discoverPlatformAccounts(family.id, openIfMissing);
        if (current !== latestScan.current) return;
        const expanded = family.id === "x" && res.signedIn && !openIfMissing
          ? await discoverPlatformAccounts(family.id, true)
          : res;
        if (current !== latestScan.current) return;
        setDiscovered(discoveredFor(family.id, expanded.accounts.length ? expanded.accounts : res.accounts));
        onRefreshSessions();
      } catch {
        if (current === latestScan.current) setDiscovered([]);
      } finally {
        if (current === latestScan.current) setScanning(false);
      }
    },
    [onRefreshSessions],
  );

  const openFamilyConnect = (family: PlatformFamily): void => {
    setSetupFamilyId(family.id);
    setShowManual(Boolean(manualDrafts[family.id]));
    void scanBrowserForFamily(family, false);
  };

  const leaveSetup = (): void => {
    latestScan.current += 1;
    setSetupFamilyId(null);
  };

  const addAccount = (candidate: ConnectedChannelAccount): void => {
    if (accounts.some((existing) => sameAccount(existing, candidate))) return;
    let id = candidate.id;
    let suffix = 1;
    while (accounts.some((item) => item.id === id)) {
      id = candidate.id + "::" + suffix++;
    }
    onAddAccount({ ...candidate, id });
  };

  const manual = setupFamily ? manualDrafts[setupFamily.id] ?? accountDraft(setupFamily.id) : null;
  const checkedManual = setupFamily && manual ? validateDraft(setupFamily.id, manual, accounts, locale) : null;
  const handleAddManual = (): void => {
    if (!setupFamily || !checkedManual || typeof checkedManual === "string") return;
    addAccount(createConnectedAccount({
      ...checkedManual,
      entityId: activeEntityId,
      familyId: setupFamily.id,
      kind: setupFamily.id === "linkedin" && checkedManual.subtarget === "organization" ? "org" : "manual",
    }));
    const next = { ...manualDrafts };
    delete next[setupFamily.id];
    setManualDrafts(next);
    setShowManual(false);
  };

  const fields = (
    family: PlatformFamily,
    values: AccountDraft,
    update: (next: AccountDraft) => void,
    error: string | null,
  ): ReactNode => (
    <>
      <div className="zp-chset-controls">
        <label className="zp-chset-field">
          <span>{t("ch.fieldDisplayName")}</span>
          <input
            className="zp-chset-input compact"
            value={values.displayName}
            placeholder={t("ch.displayNamePlaceholder")}
            onChange={(ev) => update({ ...values, displayName: ev.target.value })}
          />
        </label>
        <label className="zp-chset-field">
          <span>{t("ch.fieldExpectedHandle")}</span>
          <input
            className="zp-chset-input compact"
            value={values.handle}
            placeholder={t("ch.expectedPlaceholder")}
            autoCapitalize="none"
            spellCheck={false}
            required={family.id === "x"}
            onChange={(ev) => update({ ...values, handle: ev.target.value })}
          />
        </label>
        {family.id === "substack" || family.id === "reddit" ? (
          <label className="zp-chset-field">
            <span>{t(family.id === "reddit" ? "ch.fieldRedditSub" : "ch.fieldSubstackDomain")}</span>
            <input
              className="zp-chset-input"
              value={values.subtarget}
              placeholder={t(family.id === "reddit" ? "ch.redditPlaceholder" : "ch.substackPlaceholder")}
              onChange={(ev) => update({ ...values, subtarget: ev.target.value })}
            />
          </label>
        ) : null}
        {family.id === "linkedin" ? (
          <label className="zp-chset-field">
            <span>{t("ch.fieldLinkedinActor")}</span>
            <select
              className="zp-chset-select"
              value={values.subtarget}
              onChange={(ev) => update({ ...values, subtarget: ev.target.value })}
            >
              <option value="organization">{t("ch.linkedinOrg")}</option>
              <option value="personal">{t("ch.linkedinPersonal")}</option>
            </select>
          </label>
        ) : null}
        {family.formats.length > 1 ? (
          <label className="zp-chset-field">
            <span>{t("ch.fieldDefaultFormat")}</span>
            <select
              className="zp-chset-select"
              value={values.defaultChannel}
              onChange={(ev) => update({ ...values, defaultChannel: ev.target.value })}
            >
              {family.formats.map((opt) => (
                <option key={opt.channel} value={opt.channel}>{formatOptionLabel(opt, locale)}</option>
              ))}
            </select>
          </label>
        ) : null}
        {family.id === "x" && values.defaultChannel === "x-article" ? (
          <label className="zp-chset-field">
            <span>{t("ch.fieldXDraftVia")}</span>
            <select
              className="zp-chset-select"
              value={values.xDraftVia}
              onChange={(ev) => update({ ...values, xDraftVia: ev.target.value === "post" ? "post" : "browser" })}
            >
              <option value="browser">{t("dist.xDirect")}</option>
              <option value="post">{t("dist.xApi")}</option>
            </select>
          </label>
        ) : null}
      </div>
      {error ? <div role="alert" className="zp-chset-hint">{error}</div> : null}
    </>
  );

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
    const kindText = family.id === "x" && account.kind === "primary"
      ? ""
      : accountKindLabel(account.kind, t);
    if (kindText && !parts.includes(kindText)) {
      parts.push(kindText);
    }
    return parts.join(" · ");
  };

  const summaries = accounts.map((acc) => summarizeConnectedAccount(acc, sessions));

  return (
    <div className="zp-modal-scrim" onClick={close}>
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
              onClick={leaveSetup}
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
                onClick={() => { if (saveEdit()) setViewMode("add"); }}
              >
                {t("ch.connectNewBtn")}
              </button>
            ) : null}
            <button
              type="button"
              className="zp-connect-close"
              aria-label="Close"
              onClick={close}
            >
              ✕
            </button>
          </div>
        </div>

        {confirmDiscard ? (
          <div role="alert" className="zp-connect-setup-foot">
            <span>{locale === "en" ? "Discard unsaved accounts?" : "放弃未保存的账号？"}</span>
            <button type="button" className="zp-link-btn" onClick={() => setConfirmDiscard(false)}>
              {locale === "en" ? "Keep Editing" : "继续编辑"}
            </button>
            <button type="button" className="zp-link-btn clay" onClick={onClose}>
              {locale === "en" ? "Discard" : "放弃"}
            </button>
          </div>
        ) : setupFamily ? (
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
                  const isBound = accounts.some((account) => sameAccount(account, item));
                  const { kind } = item;
                  return (
                    <div key={`${item.familyId}-${item.handle || item.displayName}`} className="zp-discover-row">
                      <ChannelBrandIcon familyOrChannel={setupFamily.id} size="sm" />
                      <div className="zp-discover-body">
                        <div className="zp-discover-name">
                          <span>{item.displayName}</span>
                          <span className={`zp-discover-kind ${kind}`}>{accountKindLabel(kind, t)}</span>
                          {item.isActive && kind !== "primary" && item.familyId === "x" ? (
                            <span className="zp-discover-kind primary">{t("ch.kindPrimary")}</span>
                          ) : null}
                        </div>
                        {item.handle ? (
                          <div className="zp-discover-handle">@{item.handle}</div>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        className={`zp-chset-action-btn ${isBound ? "" : "primary"}`}
                        disabled={isBound}
                        onClick={() => addAccount(createConnectedAccount({
                          ...item,
                          entityId: activeEntityId,
                          defaultChannel: defaultChannelForFamily(setupFamily.id),
                        }))}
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

              {showManual && manual ? (
                <div className="zp-chset-drawer" style={{ marginTop: 10 }}>
                  {fields(
                    setupFamily,
                    manual,
                    (next) => setManualDrafts({ ...manualDrafts, [setupFamily.id]: next }),
                    manualDrafts[setupFamily.id] && typeof checkedManual === "string" ? checkedManual : null,
                  )}
                  <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}>
                    <button
                      type="button"
                      className="zp-ghost on"
                      disabled={typeof checkedManual === "string"}
                      onClick={handleAddManual}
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
                    leaveSetup();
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
                        onClick={() => {
                          if (saveEdit()) setExpandedAccountId(isExpanded ? null : account.id);
                        }}
                      >
                        {isExpanded ? t("ch.doneConfigBtn") : t("ch.configureBtn")}
                      </button>
                    </div>
                  </div>

                  {isExpanded ? (
                    <div className="zp-chcard-expand">
                      <div className="zp-chset-drawer">
                        {fields(
                          family,
                          edit ?? accountDraft(family.id, account),
                          setEdit,
                          typeof checkedEdit === "string" ? checkedEdit : null,
                        )}
                        {edit ? (
                          <button type="button" className="zp-link-btn" onClick={() => setEdit(null)}>
                            {locale === "en" ? "Reset" : "重置"}
                          </button>
                        ) : null}

                        {family.id === "x" ? (
                          <div className="zp-chset-hint">{t("ch.xDelegateHint")}</div>
                        ) : null}
                      </div>

                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10 }}>
                        <button
                          type="button"
                          className="zp-link-btn"
                          onClick={() => void requestChannelHostPermissions(family.formats.map((format) => format.channel))
                            .then(() => onRefreshSessions())}
                        >
                          {t("ch.refreshBtn")}
                        </button>
                        <button
                          type="button"
                          className="zp-link-btn clay"
                          onClick={() => {
                            setEdit(null);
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
              onClick={() => { if (saveEdit()) setViewMode("add"); }}
            >
              <span>{t("ch.connectNewBtn")}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
