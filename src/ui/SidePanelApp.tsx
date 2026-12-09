import { type ReactNode, useEffect, useState } from "react";
import { getComposerAdapter } from "../adapters/registry.ts";
import type { CityIdentitySession, CityMaterialItem } from "../contracts/composer.ts";
import type { ActiveDeliveryRun, ClippedSnippet } from "../contracts/messages.ts";
import {
  DEFAULT_CITY_SESSION,
  fetchCityBridgeState,
  fetchClippedSnippets,
  fetchDeliveryState,
  openCityLoginTab,
  refreshCityBridgeState,
  sendExtensionRequest,
  subscribeCityBridgeUpdates,
} from "../core/pol-bridge.ts";
import { getLocalizedSeedData, useLocale } from "./i18n.ts";

export function SidePanelApp(): ReactNode {
  const { locale, toggleLocale, t } = useLocale();
  const seed = getLocalizedSeedData(locale);

  const [run, setRun] = useState<ActiveDeliveryRun | null>(null);
  const [clips, setClips] = useState<readonly ClippedSnippet[]>([]);
  const [citySession, setCitySession] = useState<CityIdentitySession>(DEFAULT_CITY_SESSION);
  const [cityMaterials, setCityMaterials] = useState<readonly CityMaterialItem[]>([]);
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
    setCitySession(city.session);
    setCityConnected(city.connected);
    if (city.connected && city.materials.length > 0) {
      setCityMaterials(city.materials);
    }
  };

  useEffect(() => {
    void refresh();
    const unsub = subscribeCityBridgeUpdates((nextSession, nextMaterials) => {
      setCitySession(nextSession);
      setCityConnected(true);
      setCityMaterials(nextMaterials);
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

  const displayedMaterials = cityConnected && cityMaterials.length > 0 ? cityMaterials : seed.materials;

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
    setCitySession(res.session);
    setCityConnected(res.connected);
    if (res.connected) {
      setCityMaterials(res.materials);
      setSyncNotice(t("city.syncedNow", { host: res.session.cityHost, count: res.materials.length }));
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
          <button
            type="button"
            className="zp-btn"
            aria-label={t("lang.aria")}
            onClick={toggleLocale}
          >
            {t("lang.toggle")}
          </button>
          <button
            type="button"
            className="zp-btn zp-btn-primary"
            onClick={() => void sendExtensionRequest({ type: "OPEN_STUDIO" })}
          >
            {t("sp.openStudio")}
          </button>
        </div>
      </div>

      <div className="zp-sp-row">
        <div className="zp-kicker">
          <strong>
            {citySession.activeEntityName} · {citySession.cityHost}
          </strong>
          <span className={`zp-badge ${cityConnected ? "zp-badge-ok" : "zp-badge-clay"}`}>
            {cityConnected ? t("city.connected") : t("city.disconnected")}
          </span>
        </div>
        {syncNotice ? <div className="zp-mat-quote">{syncNotice}</div> : null}
        <div className="zp-bar-group">
          <button type="button" className="zp-btn zp-btn-primary" onClick={() => void handleConnectCity()}>
            {t("city.signIn")}
          </button>
          <button type="button" className="zp-btn" onClick={() => void handleRefreshCity()}>
            {t("city.sync")}
          </button>
        </div>
      </div>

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
                      className="zp-btn zp-btn-primary"
                      onClick={() => void sendExtensionRequest({ type: "FOCUS_CHANNEL_TAB", channel: ch })}
                    >
                      {t("sp.focusTab")}
                    </button>
                  ) : null}
                  {st?.state === "published" ? (
                    <a className="zp-btn" href={st.publishedUrl} target="_blank" rel="noopener noreferrer">
                      {t("sp.viewPost")}
                    </a>
                  ) : null}
                  {st?.state === "stopped" ? (
                    <>
                      <button
                        type="button"
                        className="zp-btn"
                        onClick={() => void sendExtensionRequest({ type: "RETRY_CHANNEL", channel: ch })}
                      >
                        {t("sp.retry")}
                      </button>
                      <button
                        type="button"
                        className="zp-btn"
                        onClick={() =>
                          void copyFallback(
                            ch,
                            run.job.work.kind === "article" ? `${run.job.work.title}\n\n${run.job.work.plainText}` : "",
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
        <div className="zp-sp-row">
          <div className="zp-mat-quote">{t("sp.emptyQueue")}</div>
          <button
            type="button"
            className="zp-btn"
            onClick={() => void sendExtensionRequest({ type: "OPEN_STUDIO" })}
          >
            {t("sp.newDraft")}
          </button>
        </div>
      )}

      <div className="zp-kicker" style={{ marginTop: 18 }}>
        <span>{t("sp.quickDrop")}</span>
        <span>{seed.eventTitle}</span>
      </div>

      {displayedMaterials.slice(0, 2).map((mat) => (
        <div key={mat.id} className="zp-sp-row">
          <div className="zp-mat-title">{mat.title}</div>
          <button
            type="button"
            className="zp-btn"
            onClick={() => void copyFallback(mat.id, mat.excerpt ?? mat.inlineQuotes?.[0]?.text ?? mat.title)}
          >
            {copiedId === mat.id ? t("sp.copied") : t("sp.copySnippet")}
          </button>
        </div>
      ))}

      {clips.length > 0 ? (
        <div style={{ marginTop: 18 }}>
          <div className="zp-kicker">
            <span>{t("sp.webClips")}</span>
            <span>{clips.length}</span>
          </div>
          {clips.slice(0, 3).map((clip) => (
            <div key={clip.id} className="zp-sp-row">
              <div className="zp-mat-quote">“{clip.text.slice(0, 140)}”</div>
              <button
                type="button"
                className="zp-btn"
                onClick={() => void sendExtensionRequest({ type: "CLEAR_CLIP", id: clip.id }).then(() => void refresh())}
              >
                {t("sp.remove")}
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
