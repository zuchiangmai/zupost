import { type ReactNode, useEffect, useState } from "react";
import { getComposerAdapter } from "../adapters/registry.ts";
import type { CityIdentitySession } from "../contracts/composer.ts";
import type { ActiveDeliveryRun, ClippedSnippet } from "../contracts/messages.ts";
import {
  EMPTY_CITY_SESSION,
  fetchCityBridgeState,
  fetchClippedSnippets,
  fetchDeliveryState,
  openCityLoginTab,
  refreshCityBridgeState,
  sendExtensionRequest,
  subscribeCityBridgeUpdates,
} from "../core/pol-bridge.ts";
import { useLocale } from "./i18n.ts";

export function SidePanelApp(): ReactNode {
  const { toggleLocale, t } = useLocale();

  const [run, setRun] = useState<ActiveDeliveryRun | null>(null);
  const [clips, setClips] = useState<readonly ClippedSnippet[]>([]);
  const [citySession, setCitySession] = useState<CityIdentitySession>(EMPTY_CITY_SESSION);
  const [materialCount, setMaterialCount] = useState<number>(0);
  const [cityConnected, setCityConnected] = useState(false);
  const [copiedId, setCopiedId] = useState<string>("");
  const [syncNotice, setSyncNotice] = useState<string>("");

  const refresh = async (): Promise<void> => {
    const [nextRun, nextClips, city] = await Promise.all([
      fetchDeliveryState(),
      fetchClippedSnippets(),
      fetchCityBridgeState(),
    ]);
    setRun(nextRun);
    setClips(nextClips);
    setCitySession(city.bundle.session);
    setMaterialCount(city.bundle.materials.length);
    setCityConnected(city.connected);
  };

  useEffect(() => {
    void refresh();
    const unsub = subscribeCityBridgeUpdates((bundle) => {
      setCitySession(bundle.session);
      setMaterialCount(bundle.materials.length);
      setCityConnected(true);
      setSyncNotice("");
    });
    const timer = setInterval(() => {
      void refresh();
    }, 2500);
    return () => {
      unsub();
      clearInterval(timer);
    };
  }, []);

  const copyText = async (key: string, text: string): Promise<void> => {
    await navigator.clipboard.writeText(text);
    setCopiedId(key);
    setTimeout(() => setCopiedId(""), 1800);
  };

  const handleConnectCity = async (): Promise<void> => {
    const ok = await openCityLoginTab();
    setSyncNotice(ok ? t("city.openedLogin") : t("city.standaloneHint"));
  };

  const handleRefreshCity = async (): Promise<void> => {
    setSyncNotice(t("city.syncing"));
    const res = await refreshCityBridgeState();
    if (!res.runtimeAvailable) {
      setSyncNotice(t("city.standaloneHint"));
      return;
    }
    setCitySession(res.bundle.session);
    setMaterialCount(res.bundle.materials.length);
    setCityConnected(res.connected);
    setSyncNotice(
      res.connected
        ? t("city.syncedNow", { count: res.bundle.materials.length })
        : t("city.needTab"),
    );
  };

  const targets = run?.job.targets ?? [];
  const publishedChannels = targets.filter((ch) => run?.states[ch]?.state === "published");
  const stoppedChannels = targets.filter((ch) => run?.states[ch]?.state === "stopped");
  const nextChannel =
    targets.find((ch) => run?.states[ch]?.state === "draft-ready") ??
    targets.find((ch) => run?.states[ch]?.state === "running") ??
    targets.find((ch) => run?.states[ch]?.state === "awaiting-canonical");
  const allDone = Boolean(run && targets.length > 0 && publishedChannels.length === targets.length);
  const publishedUrls = publishedChannels
    .map((ch) => {
      const st = run?.states[ch];
      return st?.state === "published" ? st.publishedUrl : "";
    })
    .filter(Boolean);

  return (
    <div className="zp-sp-wrap">
      <div className="zp-sp-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700 }}>
          <span className="zp-av">
            {(citySession.activeEntityName || "ZC").slice(0, 2).toUpperCase()}
          </span>
          <span>{t("app.name")}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button
            type="button"
            className="zp-link-btn"
            aria-label={t("lang.aria")}
            onClick={toggleLocale}
          >
            {t("lang.toggle")}
          </button>
          <button
            type="button"
            className="zp-ghost on"
            onClick={() => void sendExtensionRequest({ type: "OPEN_STUDIO" })}
          >
            {t("sp.openStudio")}
          </button>
        </div>
      </div>

      {!cityConnected ? (
        <div className="zp-sp-focus-card" style={{ marginTop: 8 }}>
          <div style={{ fontSize: 14, fontWeight: 680, marginBottom: 6 }}>zuchiangmai.com</div>
          <div style={{ fontSize: 13, color: "var(--zp-ink-2)", marginBottom: 14 }}>
            {syncNotice || t("hub.emptyAssetsDisconnected")}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="zp-cta" style={{ flex: 1 }} onClick={() => void handleConnectCity()}>
              {t("city.connect")}
            </button>
            <button type="button" className="zp-ghost" onClick={() => void handleRefreshCity()}>
              {t("city.sync")}
            </button>
          </div>
        </div>
      ) : (
        <div className="zp-sp-done-row">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
            <span className="zp-live-dot" aria-hidden="true" />
            {citySession.activeEntityName} · {materialCount}
          </span>
          <button
            type="button"
            className="zp-link-btn"
            style={{ minHeight: 32, padding: "0 4px" }}
            onClick={() => void handleRefreshCity()}
          >
            {t("city.sync")}
          </button>
        </div>
      )}

      {run ? (
        <div>
          {publishedChannels.map((ch) => {
            const st = run.states[ch];
            const label = getComposerAdapter(ch)?.label ?? ch;
            return (
              <div key={ch} className="zp-sp-done-row">
                <span style={{ color: "var(--zp-ok)", fontWeight: 620 }}>
                  {t("sp.doneLine", { name: label })}
                </span>
                {st?.state === "published" ? (
                  <a
                    href={st.publishedUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ fontSize: 12.5, color: "var(--zp-ink-3)" }}
                  >
                    {t("sp.syncedMeta")}
                  </a>
                ) : null}
              </div>
            );
          })}

          {allDone ? (
            <div className="zp-sp-focus-card">
              <div style={{ fontSize: 12, fontWeight: 650, color: "var(--zp-ok)", marginBottom: 6 }}>
                {t("dist.doneKicker")}
              </div>
              <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 14 }}>{t("sp.allDoneTitle")}</div>
              <button
                type="button"
                className="zp-cta"
                style={{ width: "100%" }}
                onClick={() => void copyText("all", publishedUrls.join("\n"))}
              >
                {copiedId === "all" ? t("sp.copied") : t("dist.copyAllLinks")}
              </button>
            </div>
          ) : nextChannel ? (
            <div className="zp-sp-focus-card">
              <div style={{ fontSize: 12, fontWeight: 650, color: "var(--zp-accent)", marginBottom: 6 }}>
                {t("sp.nextLabel", { cur: publishedChannels.length + 1, total: targets.length })}
              </div>
              <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>
                {t("sp.nextTitle", { name: getComposerAdapter(nextChannel)?.label ?? nextChannel })}
              </div>
              <div style={{ fontSize: 13.5, color: "var(--zp-ink-2)", marginBottom: 16 }}>
                {t("sp.nextDesc")}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <button
                  type="button"
                  className="zp-cta"
                  style={{ width: "100%" }}
                  onClick={() => void sendExtensionRequest({ type: "FOCUS_CHANNEL_TAB", channel: nextChannel })}
                >
                  {t("sp.openTab", { name: getComposerAdapter(nextChannel)?.label ?? nextChannel })}
                </button>
                {run.states[nextChannel]?.state === "draft-ready" ? (
                  <button
                    type="button"
                    className="zp-ghost"
                    style={{ width: "100%" }}
                    onClick={() =>
                      void sendExtensionRequest({ type: "CONFIRM_CHANNEL_PUBLISHED", channel: nextChannel }).then(
                        () => void refresh(),
                      )
                    }
                  >
                    {publishedChannels.length + 1 >= targets.length
                      ? t("dist.confirmLast")
                      : t("dist.confirmPublished")}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {stoppedChannels.map((ch) => {
            const label = getComposerAdapter(ch)?.label ?? ch;
            return (
              <div key={ch} className="zp-sp-muted-row">
                <span>{label}</span>
                <button
                  type="button"
                  className="zp-link-btn"
                  onClick={() => void sendExtensionRequest({ type: "RETRY_CHANNEL", channel: ch })}
                >
                  {t("sp.retry")}
                </button>
              </div>
            );
          })}

          {publishedUrls.length > 0 && !allDone ? (
            <div className="zp-sp-muted-row">
              <span>{publishedUrls.length} links</span>
              <button
                type="button"
                className="zp-link-btn accent"
                onClick={() => void copyText("part", publishedUrls.join("\n"))}
              >
                {copiedId === "part" ? t("sp.copied") : t("sp.copyAll")}
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <div style={{ padding: "18px 0", fontSize: 13.5, color: "var(--zp-ink-2)" }}>
          {t("sp.emptyQueue")}
        </div>
      )}

      <div style={{ marginTop: 18 }}>
        <div className="zp-sp-muted-row" style={{ fontWeight: 620, color: "var(--zp-ink)" }}>
          <span>{t("sp.webClips")}</span>
          <span>{clips.length}</span>
        </div>
        {clips.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "var(--zp-ink-3)", paddingTop: 6 }}>{t("sp.noClips")}</div>
        ) : (
          clips.slice(0, 5).map((clip) => (
            <div key={clip.id} className="zp-sp-muted-row" style={{ flexDirection: "column", alignItems: "stretch" }}>
              <div style={{ fontSize: 13, color: "var(--zp-ink-2)" }}>“{clip.text.slice(0, 120)}”</div>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  type="button"
                  className="zp-link-btn accent"
                  onClick={() => void sendExtensionRequest({ type: "OPEN_STUDIO", clipText: clip.text })}
                >
                  {t("sp.sendToStudio")}
                </button>
                <button
                  type="button"
                  className="zp-link-btn"
                  onClick={() =>
                    void sendExtensionRequest({ type: "CLEAR_CLIP", id: clip.id }).then(() => void refresh())
                  }
                >
                  {t("sp.remove")}
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
