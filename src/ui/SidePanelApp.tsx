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

  const copyFallback = async (key: string, text: string): Promise<void> => {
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
    if (res.connected) {
      setSyncNotice(t("city.syncedNow", { count: res.bundle.materials.length }));
    } else {
      setSyncNotice(t("city.needTab"));
    }
  };

  return (
    <div className="zp-sidepanel-wrap">
      <div className="zp-kicker">
        <span className="zp-brand">
          <span className="zp-brand-mark" aria-hidden="true" />
          {t("app.name")}
        </span>
        <div className="zp-bar-group">
          <button type="button" className="zp-btn zp-btn-sm" aria-label={t("lang.aria")} onClick={toggleLocale}>
            {t("lang.toggle")}
          </button>
          <button
            type="button"
            className="zp-btn zp-btn-sm zp-btn-primary"
            onClick={() => void sendExtensionRequest({ type: "OPEN_STUDIO" })}
          >
            {t("sp.openStudio")}
          </button>
        </div>
      </div>

      {cityConnected ? (
        <div className="zp-sp-row">
          <div className="zp-kicker" style={{ marginBottom: syncNotice ? 6 : 0 }}>
            <span className="zp-badge zp-badge-ok">
              <span className="zp-dot zp-dot-ok" aria-hidden="true" />
              {citySession.activeEntityName} · {materialCount}
            </span>
            <button type="button" className="zp-btn zp-btn-sm" onClick={() => void handleRefreshCity()}>
              {t("city.sync")}
            </button>
          </div>
          {syncNotice ? <div className="zp-mat-quote">{syncNotice}</div> : null}
        </div>
      ) : (
        <div className="zp-sp-row">
          <div className="zp-kicker" style={{ marginBottom: 8 }}>
            <strong>zuchiangmai.com</strong>
            <span className="zp-badge zp-badge-clay">{t("city.disconnected")}</span>
          </div>
          {syncNotice ? <div className="zp-mat-quote">{syncNotice}</div> : null}
          <div className="zp-bar-group">
            <button type="button" className="zp-btn zp-btn-sm zp-btn-primary" onClick={() => void handleConnectCity()}>
              {t("city.connect")}
            </button>
            <button type="button" className="zp-btn zp-btn-sm" onClick={() => void handleRefreshCity()}>
              {t("city.sync")}
            </button>
          </div>
        </div>
      )}

      <div className="zp-sp-row">
        <div className="zp-kicker">
          <span>{t("sp.queue")}</span>
          {run ? (
            <span className="zp-badge zp-badge-ok">
              {t("sp.publishedCount", { done: run.receiptCount, total: run.job.targets.length })}
            </span>
          ) : (
            <span className="zp-badge zp-badge-soft">{t("sp.idle")}</span>
          )}
        </div>

        {run ? (
          <div>
            {run.job.targets.map((ch) => {
              const st = run.states[ch];
              const adapter = getComposerAdapter(ch);
              const label = adapter?.label ?? ch;
              return (
                <div key={ch} className="zp-sp-row">
                  <div className="zp-kicker">
                    <strong>{label}</strong>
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
                          : st?.state === "awaiting-canonical"
                            ? t("sp.stateWaiting", { channel: st.waitingOn })
                            : st?.state === "running"
                              ? t("sp.stateRunning", { done: st.uploaded, total: st.total })
                              : st?.state === "stopped"
                                ? t("sp.stateStopped")
                                : t("sp.stateQueued")}
                    </span>
                  </div>

                  {st?.state === "stopped" ? <div className="zp-mat-quote">{st.detail}</div> : null}

                  <div className="zp-bar-group">
                    {st?.state === "draft-ready" ? (
                      <button
                        type="button"
                        className="zp-btn zp-btn-sm zp-btn-primary"
                        onClick={() => void sendExtensionRequest({ type: "FOCUS_CHANNEL_TAB", channel: ch })}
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
                      <>
                        <button
                          type="button"
                          className="zp-btn zp-btn-sm"
                          onClick={() => void sendExtensionRequest({ type: "RETRY_CHANNEL", channel: ch })}
                        >
                          {t("sp.retry")}
                        </button>
                        <button
                          type="button"
                          className="zp-btn zp-btn-sm"
                          onClick={() =>
                            void copyFallback(
                              ch,
                              run.job.work.kind === "article"
                                ? `${run.job.work.title}\n\n${run.job.work.plainText}`
                                : "",
                            )
                          }
                        >
                          {copiedId === ch ? t("sp.copied") : t("sp.copy")}
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="zp-mat-quote">{t("sp.emptyQueue")}</div>
        )}
      </div>

      <div className="zp-sp-row">
        <div className="zp-kicker">
          <span>{t("sp.webClips")}</span>
          <span>{clips.length}</span>
        </div>
        {clips.length === 0 ? (
          <div className="zp-mat-quote">{t("sp.noClips")}</div>
        ) : (
          clips.slice(0, 5).map((clip) => (
            <div key={clip.id} className="zp-sp-row">
              <div className="zp-mat-quote">“{clip.text.slice(0, 140)}”</div>
              <div className="zp-bar-group">
                <button
                  type="button"
                  className="zp-btn zp-btn-sm zp-btn-primary"
                  onClick={() => void sendExtensionRequest({ type: "OPEN_STUDIO", clipText: clip.text })}
                >
                  {t("sp.sendToStudio")}
                </button>
                <button
                  type="button"
                  className="zp-btn zp-btn-sm"
                  onClick={() => void sendExtensionRequest({ type: "CLEAR_CLIP", id: clip.id }).then(() => void refresh())}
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
