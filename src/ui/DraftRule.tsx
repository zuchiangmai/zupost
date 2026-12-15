import { useEffect, useState } from "react";
import type { CityDraftSummary } from "../contracts/composer.ts";
import type { ChannelSessionInfo } from "../contracts/messages.ts";
import { matchesAccount, ruleKey, type FillRule } from "../core/auto-fill.ts";
import type { ConnectedChannelAccount } from "../core/channel-accounts.ts";
import type { MessageKey } from "./i18n.ts";

export function DraftRule({
  scope,
  draft,
  account,
  session,
  t,
}: {
  scope: string;
  draft: CityDraftSummary | undefined;
  account: ConnectedChannelAccount | undefined;
  session: ChannelSessionInfo | undefined;
  t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
}) {
  const [current, setCurrent] = useState<FillRule>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const key = ruleKey(scope);
  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) return;
    let alive = true;
    const refresh = () => {
      void chrome.storage.local
        .get<Record<string, FillRule>>(key)
        .then((data) => {
          if (alive) setCurrent(data[key]);
        })
        .catch(() => {
          if (alive) setFailed(true);
        })
        .finally(() => {
          if (alive) setBusy(false);
        });
    };
    const changed = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (key in changes) refresh();
    };
    refresh();
    chrome.storage.onChanged?.addListener(changed);
    return () => {
      alive = false;
      chrome.storage.onChanged?.removeListener(changed);
    };
  }, [key]);

  const target =
    account && !account.subtarget && account.kind !== "delegated" && account.kind !== "org"
      ? { id: account.id, channel: account.defaultChannel, expectedHandle: account.handle }
      : undefined;
  const proof = draft?.autoFill;
  const lang = draft?.lang;
  const eligible = proof && lang && target && matchesAccount(target, session);
  const active = current?.scope === scope ? current : undefined;
  if (!active && !eligible && !failed) return null;

  async function change() {
    setBusy(true);
    setFailed(false);
    try {
      if (active) {
        await chrome.storage.local.remove(key);
        setCurrent(undefined);
      } else if (eligible && target && proof && lang) {
        const rule: FillRule = {
          scope,
          target,
          lang,
          bot: proof.bot,
          source: proof.source,
          id: crypto.randomUUID(),
          after: Math.max(Date.now(), proof.received),
        };
        await chrome.storage.local.set({ [key]: rule });
        setCurrent(rule);
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const channel = active?.target.channel ?? target?.channel;
  const label = {
    lang: active?.lang ?? lang ?? "",
    handle: active?.target.expectedHandle ?? target?.expectedHandle ?? "",
    channel: channel === "x-article" ? "X" : "Medium",
  };
  return (
    <>
      <label style={{ fontSize: 13, overflowWrap: "anywhere", cursor: "pointer" }}>
        <input type="checkbox" disabled={busy} checked={Boolean(active)} onChange={() => void change()} />{" "}
        {t(active ? "dist.autoActive" : "dist.autoEnable", label)}
      </label>
      {failed ? <span role="alert">{t("dist.autoFailed")}</span> : null}
    </>
  );
}
