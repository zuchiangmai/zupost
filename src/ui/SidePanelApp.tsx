import { type ReactNode, useEffect, useState } from "react";
import { getComposerAdapter } from "../adapters/registry.ts";
import type { ActiveDeliveryRun, ClippedSnippet } from "../contracts/messages.ts";
import {
  DEFAULT_CITY_MATERIALS,
  fetchClippedSnippets,
  fetchDeliveryState,
  sendExtensionRequest,
} from "../core/pol-bridge.ts";

export function SidePanelApp(): ReactNode {
  const [run, setRun] = useState<ActiveDeliveryRun | null>(null);
  const [clips, setClips] = useState<readonly ClippedSnippet[]>([]);
  const [copiedId, setCopiedId] = useState<string>("");

  const refresh = async (): Promise<void> => {
    const [nextRun, nextClips] = await Promise.all([fetchDeliveryState(), fetchClippedSnippets()]);
    setRun(nextRun);
    setClips(nextClips);
  };

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, 2000);
    return () => clearInterval(timer);
  }, []);

  const copyFallback = async (key: string, text: string): Promise<void> => {
    await navigator.clipboard.writeText(text);
    setCopiedId(key);
    setTimeout(() => setCopiedId(""), 1800);
  };

  return (
    <div className="zp-sidepanel-wrap">
      <div className="zp-kicker">
        <span className="zp-brand">
          <span className="zp-brand-mark" aria-hidden="true" />
          ZuPost
        </span>
        <button
          type="button"
          className="zp-btn zp-btn-primary"
          onClick={() => void sendExtensionRequest({ type: "OPEN_STUDIO" })}
        >
          Open Studio
        </button>
      </div>

      <div className="zp-kicker">
        <span>Delivery Queue</span>
        {run ? (
          <span className="zp-badge zp-badge-ok">
            {run.receiptCount} / {run.job.targets.length} Published
          </span>
        ) : (
          <span className="zp-badge zp-badge-soft">Idle</span>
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
                      ? "Published"
                      : st?.state === "draft-ready"
                        ? "Draft Ready"
                        : st?.state === "awaiting-canonical"
                          ? `Waiting on ${st.waitingOn}`
                          : st?.state === "running"
                            ? `Filling ${st.uploaded}/${st.total}`
                            : st?.state === "stopped"
                              ? "Stopped"
                              : "Queued"}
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
                      Focus Tab
                    </button>
                  ) : null}
                  {st?.state === "published" ? (
                    <a className="zp-btn" href={st.publishedUrl} target="_blank" rel="noopener noreferrer">
                      View Post
                    </a>
                  ) : null}
                  {st?.state === "stopped" ? (
                    <>
                      <button
                        type="button"
                        className="zp-btn"
                        onClick={() => void sendExtensionRequest({ type: "RETRY_CHANNEL", channel: ch })}
                      >
                        Retry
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
                        {copiedId === ch ? "Copied" : "Copy"}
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
          <div className="zp-mat-quote">No active deliveries yet.</div>
          <button
            type="button"
            className="zp-btn"
            onClick={() => void sendExtensionRequest({ type: "OPEN_STUDIO" })}
          >
            New Draft
          </button>
        </div>
      )}

      <div className="zp-kicker" style={{ marginTop: 18 }}>
        <span>Archive Quick Drop</span>
        <span>Longevity Roundtable</span>
      </div>

      {DEFAULT_CITY_MATERIALS.slice(0, 2).map((mat) => (
        <div key={mat.id} className="zp-sp-row">
          <div className="zp-mat-title">{mat.title}</div>
          <button
            type="button"
            className="zp-btn"
            onClick={() => void copyFallback(mat.id, mat.excerpt ?? mat.inlineQuotes?.[0]?.text ?? mat.title)}
          >
            {copiedId === mat.id ? "Copied" : "Copy Snippet"}
          </button>
        </div>
      ))}

      {clips.length > 0 ? (
        <div style={{ marginTop: 18 }}>
          <div className="zp-kicker">
            <span>Web Clips</span>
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
                Remove
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
