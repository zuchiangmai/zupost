import { DRAFT_WAIT_MS, matchesDraftRoute, UNCONFIRMED_DRAFT } from "../src/core/x-draft-rpc.ts";
import { defineContentScript } from "wxt/utils/define-content-script";
import {
  cityCreditContextFromSession,
  isRecord,
  parseCityStatePayload,
  parseDraft,
  parseOpenStudioBridgeMessage,
} from "../src/core/city-bridge-parser.ts";

import { cityScopeKey, canAccessDelivery, sameCityScope } from "../src/core/city-scope.ts";
import type { CityBridgeBundle } from "../src/contracts/composer.ts";
import type { ActiveDeliveryRun, ExtensionStatePayloadWire } from "../src/contracts/messages.ts";

export { parseDraft };

declare global {
  var zupostBridgeCleanup: (() => void) | undefined;
}

const BRIDGE_CHANNEL = "zupost-city-bridge";

interface PendingRpc {
  readonly resolve: (value: Readonly<Record<string, unknown>>) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export default defineContentScript({
  matches: ["https://zuchiangmai.com/*", "https://*.zuzalu.ink/*", "https://polis.exe.xyz/*", "http://127.0.0.1/*"],
  runAt: "document_idle",
  main() {
    try {
      globalThis.zupostBridgeCleanup?.();
    } catch {}

    const pendingRpc = new Map<string, PendingRpc>();
    let current: CityBridgeBundle | undefined;
    let seq = 0;

    const runtimeAlive = (): boolean => {
      try {
        return Boolean(chrome.runtime?.id);
      } catch {
        return false;
      }
    };

    const owner = crypto.randomUUID();
    try {
      document.documentElement.dataset.zupostOwner = owner;
      document.documentElement.dataset.zupostExtension = chrome.runtime.getManifest().version;
      document.documentElement.dataset.zupostEditions = "1";
      document.documentElement.dataset.zupostWorkspace = "post";
    } catch {}

    const postExtensionState = (state: ExtensionStatePayloadWire): void => {
      window.postMessage(
        {
          channel: BRIDGE_CHANNEL,
          direction: "from-extension",
          type: "ZUPOST_EXTENSION_STATE",
          payload: state,
        },
        window.location.origin,
      );
    };

    const requestAndPostExtensionState = (): void => {
      if (!runtimeAlive()) {
        cleanup();
        return;
      }
      try {
        void Promise.resolve(chrome.runtime.sendMessage({ type: "GET_EXTENSION_STATE" }))
          .then((resp: unknown) => {
            if (isRecord(resp) && resp.ok === true && isRecord(resp.state)) {
              const rawState = resp.state;
              const channels = Array.isArray(rawState.channels) ? rawState.channels : [];
              const runs = Array.isArray(rawState.runs) ? rawState.runs : [];
              postExtensionState({
                version: typeof rawState.version === "string" ? rawState.version : chrome.runtime.getManifest().version,
                channels,
                runs,
              });
            }
          })
          .catch(() => {
            if (!runtimeAlive()) cleanup();
          });
      } catch {
        cleanup();
      }
    };

    const currentNonPostPath = (): string | undefined => {
      const path = window.location.pathname;
      if (/^\/post(?:\/|$)/.test(path)) return undefined;
      const combined = `${path}${window.location.search}`;
      return combined.startsWith("/") && !combined.startsWith("//") ? combined.slice(0, 500) : undefined;
    };

    const safeRespond = (
      sendResponse: (response?: unknown) => void,
      value: unknown,
    ): void => {
      try {
        sendResponse(value);
      } catch {}
    };

    const callCityRpc = (type: string, extra: Readonly<Record<string, unknown>>): Promise<Readonly<Record<string, unknown>>> =>
      new Promise((resolve) => {
        const reqId = type === "ZUPOST_SAVE_X_DRAFT" ? crypto.randomUUID() : `zupost-rpc-${Date.now()}-${++seq}`;
        const timeoutMs = type === "ZUPOST_SAVE_X_DRAFT"
          ? DRAFT_WAIT_MS
          : type === "ZUPOST_READ_BLOB" || type === "ZUPOST_SCHEDULE_DRAFT" || type === "ZUPOST_SUGGEST_EDITS"
            ? 45_000
            : 15_000;
        const timer = setTimeout(() => {
          pendingRpc.delete(reqId);
          resolve({ ok: false, error: type === "ZUPOST_SAVE_X_DRAFT" ? UNCONFIRMED_DRAFT : "City bridge timed out." });
        }, timeoutMs);
        pendingRpc.set(reqId, { resolve, timer });
        window.postMessage(
          {
            channel: BRIDGE_CHANNEL,
            direction: "from-extension",
            type,
            reqId,
            ...extra,
          },
          window.location.origin,
        );
      });

    const report = (reqId: string, target: string, status: "ready" | "failed"): void => {
      window.postMessage({ channel: BRIDGE_CHANNEL, direction: "from-extension", type: "ZUPOST_CHANNELS_RESULT",
        reqId, target, status }, window.location.origin);
    };

    const safeSend = (msg: Readonly<Record<string, unknown>>): void => {
      if (!runtimeAlive()) {
        cleanup();
        return;
      }
      try {
        const fail = (): void => {
          if (typeof msg.reqId === "string" && typeof msg.channel === "string") report(msg.reqId, msg.channel, "failed");
          if (!runtimeAlive()) cleanup();
        };
        void chrome.runtime.sendMessage(msg).then((res: unknown) => {
          if (isRecord(res) && res.ok === false) fail();
        }, fail);
      } catch {
        if (typeof msg.reqId === "string" && typeof msg.channel === "string") report(msg.reqId, msg.channel, "failed");
        cleanup();
      }
    };

    const onWindowMessage = (event: MessageEvent): void => {
      if (!runtimeAlive()) {
        cleanup();
        return;
      }
      if (event.source !== window || event.origin !== window.location.origin) return;
      if (!isRecord(event.data)) return;
      const msg = event.data;
      if (msg.channel !== BRIDGE_CHANNEL || msg.direction !== "from-city") return;

      if (msg.type === "ZUPOST_CITY_STATE") {
        const bundle = parseCityStatePayload(msg.payload);
        if (!bundle || bundle.session.cityHost !== window.location.host) {
          current = undefined;
          return;
        }
        current = bundle;

        safeSend({
          type: "BRIDGE_SYNC_CITY",
          session: bundle.session,
          entities: bundle.entities,
          events: bundle.events,
          drafts: bundle.drafts,
          posted: bundle.posted,
          materials: bundle.materials,
          ...(bundle.schedulableAccounts ? { schedulableAccounts: bundle.schedulableAccounts } : {}),
        });
        return;
      }

      if (msg.type === "ZUPOST_REQUEST_EXTENSION_STATE") {
        requestAndPostExtensionState();
        return;
      }

      if (
        msg.type === "ZUPOST_OPEN_STUDIO" ||
        msg.type === "ZUPOST_OPEN_SIDEPANEL" ||
        msg.type === "ZUPOST_QUEUE_BATCH"
      ) {
        const openType =
          msg.type === "ZUPOST_QUEUE_BATCH"
            ? "QUEUE_BATCH"
            : msg.type === "ZUPOST_OPEN_SIDEPANEL"
              ? "OPEN_SIDEPANEL"
              : "OPEN_STUDIO";
        const parsed = parseOpenStudioBridgeMessage(msg);
        if (!parsed) return;
        if (parsed.bundle && parsed.bundle.session.cityHost !== window.location.host) return;
        if (parsed.bundle) {
          const incoming = parsed.bundle;
          if (current && sameCityScope(current.session, incoming.session)) {
            const viewerName = incoming.session.viewerName || current.session.viewerName;
            const hydrated = new Map(current.drafts.filter((draft) => draft.deckArticles).map((draft) => [draft.id, draft]));
            current = {
              ...incoming,
              session: { ...incoming.session, ...(viewerName ? { viewerName } : {}) },
              events: [...new Map([...current.events, ...incoming.events].map((event) => [event.id, event])).values()],
              drafts: incoming.drafts.map((draft) => {
                const previous = hydrated.get(draft.id);
                return previous && previous.updatedAt === draft.updatedAt && !draft.deckArticles && draft.origin === "archive-deck"
                  ? previous : draft;
              }),
            };
          } else {
            current = incoming;
          }
        }
        if (
          (openType === "OPEN_STUDIO" || openType === "QUEUE_BATCH") &&
          (parsed.draft || parsed.drafts?.length || parsed.draftIds?.length || parsed.draftId || parsed.eventId) &&
          !cityScopeKey(current?.session)
        ) {
          return;
        }
        const approved = current?.drafts.find(item => !parsed.draft?.targetEditions && item.autoFill && item.id === parsed.draft?.id &&
          item.updatedAt === parsed.draft.updatedAt && item.title === parsed.draft.title &&
          item.lead === parsed.draft.lead && JSON.stringify(item.articleBlocks) === JSON.stringify(parsed.draft.articleBlocks));
        const fromPath = openType === "OPEN_SIDEPANEL" ? parsed.fromPath : (parsed.fromPath ?? currentNonPostPath());
        safeSend({
          type: openType,
          ...(openType === "OPEN_SIDEPANEL" && parsed.openChannels && parsed.channel &&
            typeof msg.reqId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(msg.reqId) ? { reqId: msg.reqId } : {}),
          ...(openType === "OPEN_SIDEPANEL" && parsed.openChannels && parsed.newDraft ? { newDraft: true } : {}),
          ...(fromPath ? { fromPath } : {}),
          ...(parsed.articleLang ? { articleLang: parsed.articleLang } : {}),
          ...(parsed.eventId ? { eventId: parsed.eventId } : {}),
          ...(parsed.draftId ? { draftId: parsed.draftId } : {}),
          ...(parsed.draftIds ? { draftIds: parsed.draftIds } : {}),
          ...(openType === "OPEN_SIDEPANEL" && parsed.openChannels ? { openChannels: true } : {}),
          ...(openType === "OPEN_SIDEPANEL" && parsed.channel ? { channel: parsed.channel } : {}),
          ...(openType === "QUEUE_BATCH" || parsed.autoQueue ? { autoQueue: true } : {}),
          ...(parsed.draft ? { draft: approved ?? parsed.draft } : {}),
          ...(parsed.drafts ? { drafts: parsed.drafts } : {}),
          ...(current ? { bundle: current } : {}),
          ...(parsed.clipText ? { clipText: parsed.clipText } : {}),
        });
        return;
      }

      if (msg.type === "ZUPOST_RPC_RESULT" && typeof msg.reqId === "string") {
        const hit = pendingRpc.get(msg.reqId);
        if (!hit) return;
        clearTimeout(hit.timer);
        pendingRpc.delete(msg.reqId);
        hit.resolve({
          ok: msg.ok === true,
          ...(msg.data !== undefined ? { data: msg.data } : {}),
          ...(typeof msg.error === "string" ? { error: msg.error } : {}),
        });
      }
    };

    const onRuntimeMessage = (
      rawMsg: unknown,
      _sender: chrome.runtime.MessageSender,
      sendResponse: (response?: unknown) => void,
    ): boolean => {
      if (!isRecord(rawMsg) || typeof rawMsg.type !== "string") return false;
      if (rawMsg.type === "ZUPOST_CHANNELS_RESULT" && typeof rawMsg.reqId === "string" &&
          typeof rawMsg.target === "string" && rawMsg.status === "ready") {
        report(rawMsg.reqId, rawMsg.target, rawMsg.status);
        safeRespond(sendResponse, { ok: true });
        return false;
      }
      if (rawMsg.type === "CITY_PUSH_DELIVERY_STATUS" && Array.isArray(rawMsg.runs)) {
        if (!current?.session || !cityScopeKey(current.session)) {
          safeRespond(sendResponse, { ok: false });
          return false;
        }
        const scoped = (rawMsg.runs as readonly ActiveDeliveryRun[]).filter((run) =>
          isRecord(run) && isRecord(run.job) && canAccessDelivery(run.job, current?.session),
        );
        window.postMessage(
          {
            channel: BRIDGE_CHANNEL,
            direction: "from-extension",
            type: "ZUPOST_DELIVERY_STATUS",
            payload: { runs: scoped },
          },
          window.location.origin,
        );
        safeRespond(sendResponse, { ok: true });
        return false;
      }
      if (rawMsg.type === "EXTENSION_STATE_UPDATED" && isRecord(rawMsg.state)) {
        const rawState = rawMsg.state;
        const channels = Array.isArray(rawState.channels) ? rawState.channels : [];
        const runs = Array.isArray(rawState.runs) ? rawState.runs : [];
        postExtensionState({
          version: typeof rawState.version === "string" ? rawState.version : chrome.runtime.getManifest().version,
          channels,
          runs,
        });
        safeRespond(sendResponse, { ok: true });
        return false;
      }
      if (rawMsg.type === "CITY_PULL_STATE") {
        window.postMessage(
          {
            channel: BRIDGE_CHANNEL,
            direction: "from-extension",
            type: "ZUPOST_REQUEST_CITY_STATE",
          },
          window.location.origin,
        );
        requestAndPostExtensionState();
        safeRespond(sendResponse, { ok: true });
        return false;
      }
      if (rawMsg.type === "CITY_RPC_CHECK_DRAFT" && isRecord(rawMsg.payload)) {
        const { cityHost, cityDid, viewerDid, draftId, revision } = rawMsg.payload;
        if (
          typeof cityDid !== "string" ||
          typeof viewerDid !== "string" ||
          cityHost !== window.location.host ||
          !sameCityScope(current?.session, { cityHost: window.location.host, cityDid, viewerDid })
        ) {
          safeRespond(sendResponse, { ok: false });
          return false;
        }
        const cityCtx = cityCreditContextFromSession(current?.session, current?.entities) ?? { cityDid };
        void callCityRpc("ZUPOST_CHECK_DRAFT", { cityDid, viewerDid, draftId, revision }).then((res) =>
          safeRespond(sendResponse, { ok: res.ok === true, data: res.ok ? parseDraft(res.data, cityCtx) : null }),
        );
        return true;
      }
      if (rawMsg.type === "CITY_RPC_READ_BLOB" && typeof rawMsg.cid === "string") {
        void callCityRpc("ZUPOST_READ_BLOB", {
          cid: rawMsg.cid,
          ...(typeof rawMsg.mime === "string" ? { mime: rawMsg.mime } : {}),
          ...(typeof rawMsg.maxDim === "number" ? { maxDim: rawMsg.maxDim } : {}),
        }).then((res) => safeRespond(sendResponse, res));
        return true;
      }
      if (rawMsg.type === "CITY_RPC_UPSERT_RECEIPT" && isRecord(rawMsg.payload)) {
        const { cityHost, cityDid, viewerDid } = rawMsg.payload;
        if (typeof cityDid !== "string" || typeof viewerDid !== "string" || cityHost !== window.location.host ||
            !sameCityScope(current?.session, { cityHost: window.location.host, cityDid, viewerDid })) {
          safeRespond(sendResponse, { ok: false, error: "Receipt belongs to a different city or user." });
          return false;
        }
        void callCityRpc("ZUPOST_UPSERT_RECEIPT", { payload: rawMsg.payload }).then((res) => safeRespond(sendResponse, res));
        return true;
      }
      if (rawMsg.type === "CITY_RPC_X_DRAFT_READY" || rawMsg.type === "CITY_RPC_SAVE_X_DRAFT") {
        const ready = _sender.id === chrome.runtime.id && window === window.top &&
          /^\/post(?:\/|$)/.test(window.location.pathname) &&
          matchesDraftRoute(current, rawMsg.payload) && rawMsg.payload.cityHost === window.location.host;
        if (rawMsg.type === "CITY_RPC_X_DRAFT_READY") {
          safeRespond(sendResponse, { ok: ready });
          return false;
        }
        if (!ready || typeof rawMsg.expires !== "number" || !Number.isFinite(rawMsg.expires) || Date.now() >= rawMsg.expires) {
          safeRespond(sendResponse, { ok: false, notSent: true });
          return false;
        }
        void callCityRpc("ZUPOST_SAVE_X_DRAFT", { payload: rawMsg.payload }).then(
          (res) => safeRespond(sendResponse, res),
          () => safeRespond(sendResponse, { ok: false, error: UNCONFIRMED_DRAFT }),
        );
        return true;
      }
      if (rawMsg.type === "CITY_RPC_SCHEDULE_DRAFT" && isRecord(rawMsg.payload)) {
        const { cityHost, cityDid, viewerDid } = rawMsg.payload;
        if (
          typeof viewerDid !== "string" ||
          cityHost !== window.location.host ||
          (typeof cityDid === "string" &&
            cityDid.length > 0 &&
            !sameCityScope(current?.session, { cityHost: window.location.host, cityDid, viewerDid }))
        ) {
          safeRespond(sendResponse, { ok: false, error: "Schedule request belongs to a different city or user." });
          return false;
        }
        void callCityRpc("ZUPOST_SCHEDULE_DRAFT", { payload: rawMsg.payload }).then((res) => safeRespond(sendResponse, res));
        return true;
      }
      if (rawMsg.type === "CITY_RPC_SUGGEST_EDITS" && isRecord(rawMsg.payload)) {
        const { cityHost, cityDid, viewerDid } = rawMsg.payload;
        if (
          typeof viewerDid !== "string" ||
          cityHost !== window.location.host ||
          (typeof cityDid === "string" &&
            cityDid.length > 0 &&
            !sameCityScope(current?.session, { cityHost: window.location.host, cityDid, viewerDid }))
        ) {
          safeRespond(sendResponse, { ok: false, error: "Editorial suggestions belong to a different city or user." });
          return false;
        }
        void callCityRpc("ZUPOST_SUGGEST_EDITS", { payload: rawMsg.payload }).then((res) => safeRespond(sendResponse, res));
        return true;
      }
      return false;
    };

    const cleanup = (): void => {
      const data = document.documentElement.dataset;
      if (data.zupostOwner === owner) {
        delete data.zupostOwner;
        delete data.zupostExtension;
        delete data.zupostEditions;
        delete data.zupostWorkspace;
      }
      window.removeEventListener("message", onWindowMessage);
      try {
        chrome.runtime.onMessage.removeListener(onRuntimeMessage);
      } catch {}
      for (const hit of pendingRpc.values()) {
        clearTimeout(hit.timer);
        hit.resolve({ ok: false, error: "City bridge closed." });
      }
      pendingRpc.clear();
    };

    globalThis.zupostBridgeCleanup = cleanup;
    window.addEventListener("message", onWindowMessage);
    try {
      chrome.runtime.onMessage.addListener(onRuntimeMessage);
    } catch {
      cleanup();
      return;
    }

    window.dispatchEvent(new CustomEvent("zupost:ready"));
    window.postMessage(
      {
        channel: BRIDGE_CHANNEL,
        direction: "from-extension",
        type: "ZUPOST_REQUEST_CITY_STATE",
      },
      window.location.origin,
    );
    requestAndPostExtensionState();
  },
});
