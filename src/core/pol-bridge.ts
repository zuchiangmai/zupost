import type {
  CityBridgeBundle,
  CityDraftSummary,
  CityEntityOption,
  CityEventOption,
  CityIdentitySession,
  CityMaterialItem,
  CityPostedNote,
  PublishJob,
} from "../contracts/composer.ts";
import type {
  ActiveDeliveryRun,
  ChannelSessionInfo,
  ClippedSnippet,
  ExtensionRequest,
  ExtensionResponse,
} from "../contracts/messages.ts";

export const EMPTY_CITY_SESSION: CityIdentitySession = {
  cityHost: "zuchiangmai.com",
  cityDid: "",
  viewerDid: "",
  activeEntityId: "local:me",
  activeEntityKind: "me",
  activeEntityName: "Local Draft",
  autoCredit: true,
  expectedHandles: {},
};

const thumbCache = new Map<string, string>();
const thumbInflight = new Map<string, Promise<string | null>>();

function hasChromeRuntime(): boolean {
  return typeof chrome !== "undefined" && Boolean(chrome.runtime?.sendMessage);
}

export async function sendExtensionRequest(req: ExtensionRequest): Promise<ExtensionResponse> {
  if (!hasChromeRuntime()) {
    return { ok: false, error: "Extension runtime unavailable in standalone preview." };
  }
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(req, (resp: ExtensionResponse | undefined) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message ?? "Runtime error." });
        return;
      }
      resolve(resp ?? { ok: false, error: "Empty response." });
    });
  });
}

function buildFallbackEntities(session: CityIdentitySession): readonly CityEntityOption[] {
  return [
    {
      id: session.activeEntityId,
      kind: session.activeEntityKind,
      name: session.activeEntityName,
      expectedHandles: session.expectedHandles,
    },
  ];
}

function deriveEventsFromMaterials(materials: readonly CityMaterialItem[]): readonly CityEventOption[] {
  const seen = new Map<string, CityEventOption>();
  for (const m of materials) {
    if (m.eventId && m.eventTitle && !seen.has(m.eventId)) {
      seen.set(m.eventId, { id: m.eventId, title: m.eventTitle, at: m.at ?? 0 });
    }
  }
  return [...seen.values()].sort((a, b) => b.at - a.at);
}

export async function fetchCityBridgeState(): Promise<{
  readonly bundle: CityBridgeBundle;
  readonly connected: boolean;
}> {
  const res = await sendExtensionRequest({ type: "GET_CACHED_CITY" });
  if (res.ok && "session" in res && res.session) {
    const entities = res.entities.length > 0 ? res.entities : buildFallbackEntities(res.session);
    const events = res.events.length > 0 ? res.events : deriveEventsFromMaterials(res.materials);
    return {
      bundle: {
        session: res.session,
        entities,
        events,
        drafts: res.drafts,
        posted: res.posted,
        materials: res.materials,
      },
      connected: true,
    };
  }
  return {
    bundle: {
      session: EMPTY_CITY_SESSION,
      entities: [],
      events: [],
      drafts: [],
      posted: [],
      materials: [],
    },
    connected: false,
  };
}

export async function refreshCityBridgeState(): Promise<{
  readonly bundle: CityBridgeBundle;
  readonly connected: boolean;
  readonly runtimeAvailable: boolean;
}> {
  if (!hasChromeRuntime()) {
    return {
      bundle: {
        session: EMPTY_CITY_SESSION,
        entities: [],
        events: [],
        drafts: [],
        posted: [],
        materials: [],
      },
      connected: false,
      runtimeAvailable: false,
    };
  }
  const res = await sendExtensionRequest({ type: "REFRESH_CITY_BRIDGE" });
  if (res.ok && "session" in res && res.session) {
    const entities = res.entities.length > 0 ? res.entities : buildFallbackEntities(res.session);
    const events = res.events.length > 0 ? res.events : deriveEventsFromMaterials(res.materials);
    return {
      bundle: {
        session: res.session,
        entities,
        events,
        drafts: res.drafts,
        posted: res.posted,
        materials: res.materials,
      },
      connected: true,
      runtimeAvailable: true,
    };
  }
  return {
    bundle: {
      session: EMPTY_CITY_SESSION,
      entities: [],
      events: [],
      drafts: [],
      posted: [],
      materials: [],
    },
    connected: false,
    runtimeAvailable: true,
  };
}

export async function openCityLoginTab(cityUrl?: string): Promise<boolean> {
  if (!hasChromeRuntime()) {
    if (typeof window !== "undefined") {
      window.open(cityUrl ?? "https://zuchiangmai.com/post", "_blank", "noopener,noreferrer");
    }
    return false;
  }
  const res = await sendExtensionRequest({
    type: "OPEN_CITY_LOGIN",
    ...(cityUrl ? { cityUrl } : {}),
  });
  return res.ok;
}

export async function fetchCityThumbnail(cid: string, mime?: string, maxDim = 320): Promise<string | null> {
  if (!cid) return null;
  const cached = thumbCache.get(cid);
  if (cached) return cached;
  const pending = thumbInflight.get(cid);
  if (pending) return pending;

  const task = (async (): Promise<string | null> => {
    const res = await sendExtensionRequest({
      type: "READ_CITY_THUMB",
      cid,
      ...(mime ? { mime } : {}),
      maxDim,
    });
    if (res.ok && "dataUrl" in res && res.dataUrl) {
      thumbCache.set(cid, res.dataUrl);
      if (thumbCache.size > 160) {
        const firstKey = thumbCache.keys().next().value;
        if (firstKey) thumbCache.delete(firstKey);
      }
      return res.dataUrl;
    }
    return null;
  })();

  thumbInflight.set(cid, task);
  try {
    return await task;
  } finally {
    thumbInflight.delete(cid);
  }
}

export function subscribeCityBridgeUpdates(onUpdate: (bundle: CityBridgeBundle) => void): () => void {
  if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) {
    return () => {};
  }
  const listener = (raw: unknown): void => {
    if (typeof raw !== "object" || raw === null) return;
    const msg: Record<string, unknown> = Object.fromEntries(Object.entries(raw));
    if (msg.type === "CITY_STATE_UPDATED" && msg.session && Array.isArray(msg.materials)) {
      const session = msg.session as CityIdentitySession;
      const materials = msg.materials as readonly CityMaterialItem[];
      const rawEntities = Array.isArray(msg.entities) ? (msg.entities as readonly CityEntityOption[]) : [];
      const rawEvents = Array.isArray(msg.events) ? (msg.events as readonly CityEventOption[]) : [];
      const rawDrafts = Array.isArray(msg.drafts) ? (msg.drafts as readonly CityDraftSummary[]) : [];
      const rawPosted = Array.isArray(msg.posted) ? (msg.posted as readonly CityPostedNote[]) : [];
      onUpdate({
        session,
        entities: rawEntities.length > 0 ? rawEntities : buildFallbackEntities(session),
        events: rawEvents.length > 0 ? rawEvents : deriveEventsFromMaterials(materials),
        drafts: rawDrafts,
        posted: rawPosted,
        materials,
      });
    }
  };
  chrome.runtime.onMessage.addListener(listener);
  return () => chrome.runtime.onMessage.removeListener(listener);
}

export async function probeChannelSessions(channels: readonly string[]): Promise<readonly ChannelSessionInfo[]> {
  const res = await sendExtensionRequest({ type: "PROBE_SESSIONS", channels });
  if (res.ok && "sessions" in res) return res.sessions;
  return channels.map((ch) => ({ channel: ch, signedIn: ch === "x" || ch === "substack" || ch === "linkedin" }));
}

export async function startDeliveryJob(job: PublishJob): Promise<ActiveDeliveryRun | null> {
  const res = await sendExtensionRequest({ type: "START_DELIVERY", job });
  if (res.ok && "run" in res) return res.run;
  return null;
}

export async function fetchDeliveryState(): Promise<ActiveDeliveryRun | null> {
  const res = await sendExtensionRequest({ type: "GET_DELIVERY_STATE" });
  if (res.ok && "run" in res) return res.run;
  return null;
}

export async function fetchClippedSnippets(): Promise<readonly ClippedSnippet[]> {
  const res = await sendExtensionRequest({ type: "GET_CLIPS" });
  if (res.ok && "clips" in res) return res.clips;
  return [];
}
