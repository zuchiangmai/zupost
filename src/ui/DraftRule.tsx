import { useEffect, useState } from "react";
import type { ChannelId, CityDraftSummary, DeliveryTarget } from "../contracts/composer.ts";
import type { ChannelSessionInfo } from "../contracts/messages.ts";
import { matchesAccount, readFillRules, ruleKey, ruleKeys, type FillRule } from "../core/auto-fill.ts";
import type { ConnectedChannelAccount } from "../core/channel-accounts.ts";
import type { MessageKey } from "./i18n.ts";

export function DraftRule({
  scope,
  draft,
  accounts,
  sessions,
  t,
}: {
  scope: string;
  draft: CityDraftSummary | undefined;
  accounts: readonly ConnectedChannelAccount[];
  sessions: Readonly<Record<ChannelId, ChannelSessionInfo>>;
  t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
}) {
  const [current, setCurrent] = useState<Awaited<ReturnType<typeof readFillRules>>>([]);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) return;
    let alive = true;
    const refresh = () => {
      void readFillRules(scope)
        .then((data) => {
          if (alive) setCurrent(data);
        })
        .catch(() => {
          if (alive) setFailed(true);
        })
        .finally(() => {
          if (alive) setBusy(false);
        });
    };
    const changed = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (ruleKeys(scope).some((key) => key in changes)) refresh();
    };
    refresh();
    chrome.storage.onChanged?.addListener(changed);
    return () => {
      alive = false;
      chrome.storage.onChanged?.removeListener(changed);
    };
  }, [scope]);

  const proof = draft?.autoFill;
  const lang = draft?.lang;
  const available = accounts.flatMap((account): DeliveryTarget[] => {
    const channel = account.defaultChannel;
    if (!proof || !lang || account.kind === "delegated" || account.kind === "org" ||
      (account.entityId && account.entityId !== draft.entityId) ||
      current.some((entry) => entry.rule.target.channel === channel)) return [];
    const target = {
      id: account.id, channel, expectedHandle: account.handle,
      ...(account.subtarget ? { destinationSubtarget: account.subtarget } : {}),
    };
    return matchesAccount(target, sessions[channel]) ? [target] : [];
  });

  async function change(target: DeliveryTarget, activeKey?: string) {
    setBusy(true);
    setFailed(false);
    try {
      if (activeKey) {
        await chrome.storage.local.remove(activeKey);
      } else if (proof && lang && matchesAccount(target, sessions[target.channel])) {
        const rule: FillRule = {
          scope,
          target,
          lang,
          bot: proof.bot,
          source: proof.source,
          id: crypto.randomUUID(),
          after: Math.max(Date.now(), proof.received),
        };
        await chrome.storage.local.set({ [ruleKey(scope, target.channel)]: rule });
      }
      setCurrent(await readFillRules(scope));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const option = (target: DeliveryTarget, language?: string, activeKey?: string) => (
    <label key={activeKey ?? target.id} className="zp-edition-share">
      <input type="checkbox" disabled={busy} checked={Boolean(activeKey)} onChange={() => void change(target, activeKey)} />
      {t(activeKey ? "dist.autoActive" : "dist.autoEnable", {
        lang: language ?? "",
        handle: target.expectedHandle ?? "",
        channel: target.channel === "x-article" ? "X Article" : target.channel === "substack" ? "Substack" : "Medium",
      })}
    </label>
  );
  return (
    <>
      {current.map(({ key, rule }) => option(rule.target, rule.lang, key))}
      {available.map((target) => option(target, lang))}
      {failed ? <span role="alert">{t("dist.autoFailed")}</span> : null}
    </>
  );
}
