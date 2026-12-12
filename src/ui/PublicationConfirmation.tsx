import { useState, type ReactNode } from "react";
import { sendExtensionRequest } from "../core/pol-bridge.ts";
import type { ActiveDeliveryRun } from "../contracts/messages.ts";
import type { ChannelId } from "../contracts/composer.ts";
import type { MessageKey } from "./i18n.ts";

export function PublicationConfirmation(props: {
  readonly channel: ChannelId;
  readonly last: boolean;
  readonly onConfirmed: (run: ActiveDeliveryRun) => void;
  readonly compact?: boolean;
  readonly t: (key: MessageKey) => string;
}): ReactNode {
  const { channel, last, onConfirmed, compact, t } = props;
  const [link, setLink] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [invalid, setInvalid] = useState(false);

  async function confirm(): Promise<void> {
    setWaiting(true);
    const response = await sendExtensionRequest({
      type: "CONFIRM_CHANNEL_PUBLISHED",
      channel,
      ...(link ? { publishedUrl: link.trim() } : {}),
    });
    setWaiting(false);
    if (response.ok && "run" in response && response.run?.states[channel]?.state === "published") {
      onConfirmed(response.run);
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
