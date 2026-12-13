import { useState, type ReactNode } from "react";
import { requestDeliveries } from "../core/pol-bridge.ts";
import type { ActiveDeliveryRun, DeliveryTargetRef } from "../contracts/messages.ts";
import type { MessageKey } from "./i18n.ts";

export function PublicationConfirmation(props: {
  readonly targetRef: DeliveryTargetRef;
  readonly last: boolean;
  readonly onConfirmed: (runs: readonly ActiveDeliveryRun[]) => void;
  readonly compact?: boolean;
  readonly t: (key: MessageKey) => string;
}): ReactNode {
  const { targetRef, last, onConfirmed, compact, t } = props;
  const [link, setLink] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [invalid, setInvalid] = useState(false);

  async function confirm(): Promise<void> {
    setWaiting(true);
    const runs = await requestDeliveries({
      type: "CONFIRM_TARGET_PUBLISHED",
      ref: targetRef,
      ...(link ? { publishedUrl: link.trim() } : {}),
    });
    setWaiting(false);
    const matchedRun = runs?.find((item) => item.job.jobId === targetRef.runId);
    if (runs && matchedRun?.states[targetRef.targetId]?.state === "published") {
      onConfirmed(runs);
      return;
    }
    if (link === null) setLink("");
    else setInvalid(true);
  }

  return (
    <div className="zp-confirm-link">
      {link !== null ? (
        <label>
          {invalid ? t("dist.checkLink") : t("dist.pasteLink")}
          <input
            className="zp-subtarget-input"
            type="url"
            value={link}
            placeholder="https://…"
            aria-invalid={invalid}
            onChange={(ev) => {
              setInvalid(false);
              setLink(ev.target.value);
            }}
          />
        </label>
      ) : null}
      <button
        type="button"
        className={compact ? "zp-ghost" : "zp-cta"}
        disabled={waiting || (link !== null && !link.trim())}
        onClick={() => void confirm()}
      >
        {link !== null ? t("dist.saveLink") : last ? t("dist.confirmLast") : t("dist.confirmPublished")}
      </button>
    </div>
  );
}
