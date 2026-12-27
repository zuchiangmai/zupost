import { type ReactNode, useEffect, useRef, useState } from "react";
import type { ChannelId, CityEntityOption } from "../contracts/composer.ts";
import type { BrowserDiscoveredAccount } from "../contracts/messages.ts";
import {
  type ConnectedChannelAccount,
  type XDraftVia,
  createConnectedAccount,
} from "../core/channel-accounts.ts";
import { requestChannelHostPermissions } from "../core/channel-permissions.ts";
import {
  X_HANDLE,
  normalizeChannelHandle,
  normalizeSubstackSubdomain,
} from "../core/channel-settings.ts";
import { platformToFamilyId } from "../core/entity-scope.ts";
import { discoverPlatformAccounts, sendExtensionRequest } from "../core/pol-bridge.ts";
import { ChannelBrandIcon } from "./ChannelBrandIcon.tsx";
import type { Locale, MessageKey } from "./i18n.ts";

const CHANNEL_OPTIONS: readonly { readonly channel: ChannelId; readonly familyId: string; readonly label: string }[] = [
  { channel: "x-article", familyId: "x", label: "X Article" },
  { channel: "x", familyId: "x", label: "X Post / Thread" },
  { channel: "x-long", familyId: "x", label: "X Long Post" },
  { channel: "substack", familyId: "substack", label: "Substack Post" },
  { channel: "substack-note", familyId: "substack", label: "Substack Note" },
  { channel: "linkedin", familyId: "linkedin", label: "LinkedIn Post" },
  { channel: "linkedin-article", familyId: "linkedin", label: "LinkedIn Article" },
  { channel: "medium", familyId: "medium", label: "Medium" },
  { channel: "bsky", familyId: "bsky", label: "Bluesky" },
  { channel: "threads", familyId: "threads", label: "Threads" },
  { channel: "instagram", familyId: "instagram", label: "Instagram" },
  { channel: "reddit", familyId: "reddit", label: "Reddit" },
  { channel: "farcaster", familyId: "farcaster", label: "Farcaster" },
];

export interface ChannelAddRequest {
  readonly channel: ChannelId;
  readonly token: string;
}

export interface SidePanelChannelsViewProps {
  readonly locale: Locale;
  readonly entities: readonly CityEntityOption[];
  readonly activeScope: string;
  readonly mergedAccounts: readonly ConnectedChannelAccount[];
  readonly browserAccounts: readonly ConnectedChannelAccount[];
  readonly channelRequest?: ChannelAddRequest;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onBack: () => void;
  readonly onSaveBrowserAccounts: (next: readonly ConnectedChannelAccount[]) => Promise<void>;
  readonly onNotice: (message: string) => void;
}

interface FormState {
  readonly editingId?: string;
  readonly channel: ChannelId;
  readonly handle: string;
  readonly displayName: string;
  readonly subtarget: string;
  readonly entityScope: string;
  readonly xDraftVia: XDraftVia;
}

function defaultForm(scope: string, channel: ChannelId = "x-article"): FormState {
  return {
    channel,
    handle: "",
    displayName: "",
    subtarget: "",
    entityScope: scope === "all" ? "" : scope,
    xDraftVia: "browser",
  };
}

function validateForm(form: FormState, locale: Locale): string | null {
  const zh = locale === "zh-Hans";
  const family = platformToFamilyId(form.channel);
  const rawHandle = form.handle.trim();
  if (family === "x" && !X_HANDLE.test(rawHandle)) {
    return zh ? "请输入 X 用户名（1–15 位字母、数字或下划线）。" : "Enter an X handle (1–15 letters, numbers, or underscores).";
  }
  if (family === "substack") {
    const sub = normalizeSubstackSubdomain(form.subtarget || rawHandle);
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(sub)) {
      return zh ? "请输入 Substack 专栏域名。" : "Enter a Substack subdomain.";
    }
  }
  if (family === "reddit" && !/^r\/[A-Za-z0-9_]{2,32}$/.test(form.subtarget.trim())) {
    return zh ? "请输入版块，如 r/Zuzalu。" : "Enter a subreddit such as r/Zuzalu.";
  }
  if (!rawHandle && family !== "reddit" && family !== "linkedin") {
    return zh ? "请输入账号用户名。" : "Enter an account handle.";
  }
  return null;
}

export function SidePanelChannelsView(props: SidePanelChannelsViewProps): ReactNode {
  const {
    locale,
    entities,
    activeScope,
    mergedAccounts,
    browserAccounts,
    channelRequest,
    t,
    onBack,
    onSaveBrowserAccounts,
    onNotice,
  } = props;

  const [formOpen, setFormOpen] = useState(Boolean(channelRequest) || mergedAccounts.length === 0);
  const [form, setForm] = useState<FormState>(() => defaultForm(activeScope, channelRequest?.channel));
  const [formError, setFormError] = useState("");
  const [scanning, setScanning] = useState(false);
  const [detected, setDetected] = useState<readonly BrowserDiscoveredAccount[]>([]);
  const appliedRequestToken = useRef(channelRequest?.token);

  useEffect(() => {
    if (!channelRequest || appliedRequestToken.current === channelRequest.token) return;
    appliedRequestToken.current = channelRequest.token;
    if (formOpen && form.editingId === undefined && form.channel === channelRequest.channel) return;
    setForm(defaultForm(activeScope, channelRequest.channel));
    setFormError("");
    setDetected([]);
    setFormOpen(true);
  }, [channelRequest, activeScope, formOpen, form.channel, form.editingId]);

  const confirmed = useRef<string | undefined>(undefined);
  const formatSelect = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (!channelRequest || !formOpen || form.editingId !== undefined || confirmed.current === channelRequest.token ||
        formatSelect.current?.value !== channelRequest.channel || typeof chrome === "undefined" || !chrome.windows?.getCurrent) return;
    confirmed.current = channelRequest.token;
    void chrome.windows.getCurrent().then(({ id }) => {
      if (id !== undefined && formatSelect.current?.value === channelRequest.channel &&
          appliedRequestToken.current === channelRequest.token) {
        void sendExtensionRequest({ type: "CHANNEL_FORM_READY", windowId: id,
          handoffId: channelRequest.token, channel: channelRequest.channel });
      }
    });
  }, [channelRequest, formOpen, form.channel, form.editingId]);

  const startAdd = (): void => {
    setForm(defaultForm(activeScope));
    setFormError("");
    setDetected([]);
    setFormOpen(true);
  };

  const startEdit = (acc: ConnectedChannelAccount): void => {
    setForm({
      editingId: acc.source === "browser" ? acc.id : "",
      channel: acc.defaultChannel,
      handle: acc.handle,
      displayName: acc.displayName,
      subtarget: acc.subtarget ?? "",
      entityScope: acc.entityId ?? "",
      xDraftVia: acc.xDraftVia === "post" ? "post" : "browser",
    });
    setFormError("");
    setDetected([]);
    setFormOpen(true);
  };

  const submitForm = async (): Promise<void> => {
    const err = validateForm(form, locale);
    if (err) {
      setFormError(err);
      return;
    }
    const familyId = platformToFamilyId(form.channel);
    const cleanHandle = normalizeChannelHandle(form.channel, form.handle);
    const cleanSub =
      familyId === "substack"
        ? normalizeSubstackSubdomain(form.subtarget || cleanHandle) || form.subtarget.trim()
        : form.subtarget.trim();
    const created = createConnectedAccount({
      ...(form.entityScope ? { entityId: form.entityScope } : {}),
      familyId,
      defaultChannel: form.channel,
      handle: cleanHandle,
      ...(form.displayName.trim() ? { displayName: form.displayName.trim() } : {}),
      ...(cleanSub ? { subtarget: cleanSub } : {}),
      ...(familyId === "x" && form.channel === "x-article" ? { xDraftVia: form.xDraftVia } : {}),
      kind: familyId === "linkedin" && cleanSub === "organization" ? "org" : "manual",
    });
    const next = form.editingId
      ? browserAccounts.map((acc) =>
          acc.id === form.editingId
            ? { ...created, id: acc.id, addedAt: acc.addedAt }
            : acc,
        )
      : [...browserAccounts.filter((acc) => acc.id !== created.id), created];
    await onSaveBrowserAccounts(next);
    setFormOpen(false);
    setFormError("");
    onNotice(t("sp.channelsSaved"));
  };

  const removeBrowserAccount = async (accountId: string): Promise<void> => {
    await onSaveBrowserAccounts(browserAccounts.filter((acc) => acc.id !== accountId));
    onNotice(t("sp.channelsSaved"));
  };

  const detectBrowser = async (): Promise<void> => {
    const familyId = platformToFamilyId(form.channel);
    setScanning(true);
    setDetected([]);
    try {
      const granted = await requestChannelHostPermissions([form.channel]);
      if (!granted) {
        onNotice(t("dist.permDeclined"));
        return;
      }
      const res = await discoverPlatformAccounts(familyId, true);
      setDetected(res.accounts);
    } finally {
      setScanning(false);
    }
  };

  const applyDetected = async (item: BrowserDiscoveredAccount): Promise<void> => {
    const created = createConnectedAccount({
      ...(form.entityScope ? { entityId: form.entityScope } : {}),
      familyId: item.familyId,
      defaultChannel: form.channel,
      handle: item.handle,
      displayName: item.displayName,
      kind: item.kind,
      ...(item.subtarget ? { subtarget: item.subtarget } : {}),
      ...(item.familyId === "x" && form.channel === "x-article" ? { xDraftVia: form.xDraftVia } : {}),
    });
    const next = [...browserAccounts.filter((acc) => acc.id !== created.id), created];
    await onSaveBrowserAccounts(next);
    setDetected([]);
    setFormOpen(false);
    onNotice(t("sp.channelsSaved"));
  };

  const selectedFamily = platformToFamilyId(form.channel);
  const needsSubtarget =
    selectedFamily === "substack" ||
    selectedFamily === "linkedin" ||
    selectedFamily === "reddit" ||
    selectedFamily === "farcaster";

  return (
    <section className="zp-sp-channels" aria-label={t("sp.channelsTitle")}>
      <div className="zp-sp-channels-head">
        <button type="button" className="zp-link-btn" onClick={onBack}>
          {t("sp.channelsBack")}
        </button>
        <strong>{t("sp.channelsTitle")}</strong>
        <button type="button" className="zp-ghost on" onClick={startAdd}>
          {t("sp.channelsAdd")}
        </button>
      </div>

      {formOpen ? (
        <div className="zp-sp-ch-form">
          <label className="zp-chset-field">
            <span>{t("sp.channelsFormat")}</span>
            <select
              className="zp-chset-select"
              ref={formatSelect}
              value={form.channel}
              onChange={(ev) => setForm({ ...form, channel: ev.target.value })}
            >
              {CHANNEL_OPTIONS.map((opt) => (
                <option key={opt.channel} value={opt.channel}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="zp-chset-field">
            <span>{t("ch.fieldExpectedHandle")}</span>
            <input
              className="zp-chset-input"
              value={form.handle}
              placeholder={selectedFamily === "substack" ? "zuchiangmai" : "@alice"}
              autoCapitalize="none"
              spellCheck={false}
              onChange={(ev) => setForm({ ...form, handle: ev.target.value })}
            />
          </label>

          <label className="zp-chset-field">
            <span>{t("ch.fieldDisplayName")}</span>
            <input
              className="zp-chset-input"
              value={form.displayName}
              placeholder={t("ch.displayNamePlaceholder")}
              onChange={(ev) => setForm({ ...form, displayName: ev.target.value })}
            />
          </label>

          <label className="zp-chset-field">
            <span>{t("sp.channelsEntity")}</span>
            <select
              className="zp-chset-select"
              value={form.entityScope}
              onChange={(ev) => setForm({ ...form, entityScope: ev.target.value })}
            >
              <option value="">{t("sp.scopeAll")}</option>
              {entities.map((ent) => (
                <option key={ent.id} value={ent.id}>
                  {ent.name}
                </option>
              ))}
            </select>
          </label>

          {needsSubtarget ? (
            <label className="zp-chset-field">
              <span>{t("sp.channelsSubtarget")}</span>
              <input
                className="zp-chset-input"
                value={form.subtarget}
                placeholder={t("sp.channelsSubtargetHint")}
                onChange={(ev) => setForm({ ...form, subtarget: ev.target.value })}
              />
            </label>
          ) : null}

          {selectedFamily === "x" && form.channel === "x-article" ? (
            <label className="zp-chset-field">
              <span>{t("ch.fieldXDraftVia")}</span>
              <select
                className="zp-chset-select"
                value={form.xDraftVia}
                onChange={(ev) =>
                  setForm({ ...form, xDraftVia: ev.target.value === "post" ? "post" : "browser" })
                }
              >
                <option value="browser">{t("dist.xDirect")}</option>
                <option value="post">{t("dist.xApi")}</option>
              </select>
            </label>
          ) : null}

          {formError ? <div role="alert" className="zp-sp-warning">{formError}</div> : null}

          <div className="zp-sp-actions">
            <button type="button" className="zp-cta" onClick={() => void submitForm()}>
              {t("sp.channelsSave")}
            </button>
            <button
              type="button"
              className="zp-ghost"
              disabled={scanning}
              onClick={() => void detectBrowser()}
            >
              {scanning ? t("sp.channelsScanning") : t("sp.channelsDetect")}
            </button>
            <button
              type="button"
              className="zp-link-btn"
              onClick={() => {
                setFormOpen(false);
                setFormError("");
              }}
            >
              {t("sp.channelsCancel")}
            </button>
          </div>

          {detected.length > 0 ? (
            <ul className="zp-sp-list">
              {detected.map((item) => (
                <li key={`${item.familyId}-${item.handle || item.displayName}`} className="zp-sp-task">
                  <div className="zp-sp-account">
                    <ChannelBrandIcon familyOrChannel={item.familyId} size="sm" />
                    <div className="zp-sp-identity">
                      <strong>{item.displayName}</strong>
                      {item.handle ? <span>@{item.handle}</span> : null}
                    </div>
                    <button
                      type="button"
                      className="zp-ghost on"
                      onClick={() => void applyDetected(item)}
                    >
                      {t("ch.bindBtn")}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <ul className="zp-sp-list">
        {mergedAccounts.map((acc) => {
          const isBrowser = acc.source !== "city";
          const entityLabel = acc.entityId
            ? entities.find((e) => e.id === acc.entityId)?.name ?? acc.entityId
            : t("sp.scopeAll");
          return (
            <li key={acc.id} className="zp-sp-task">
              <div className="zp-sp-account">
                <ChannelBrandIcon familyOrChannel={acc.defaultChannel} size="sm" />
                <div className="zp-sp-identity">
                  <strong>
                    {acc.displayName}
                    {acc.handle ? ` · @${acc.handle}` : ""}
                  </strong>
                  <span>
                    {acc.defaultChannel} · {entityLabel} ·{" "}
                    {t(isBrowser ? "sp.channelsSourceBrowser" : "sp.channelsSourceCity")}
                    {acc.subtarget ? ` · ${acc.subtarget}` : ""}
                  </span>
                </div>
                <button type="button" className="zp-link-btn accent" onClick={() => startEdit(acc)}>
                  {t("sp.channelsCustomize")}
                </button>
                {isBrowser ? (
                  <button
                    type="button"
                    className="zp-link-btn clay"
                    onClick={() => void removeBrowserAccount(acc.id)}
                  >
                    {t("ch.removeBtn")}
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
