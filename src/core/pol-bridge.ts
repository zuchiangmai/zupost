import type {
  CityIdentitySession,
  CityMaterialItem,
  PublishJob,
} from "../contracts/composer.ts";
import type {
  ActiveDeliveryRun,
  ChannelSessionInfo,
  ClippedSnippet,
  ExtensionRequest,
  ExtensionResponse,
} from "../contracts/messages.ts";

export const DEFAULT_CITY_SESSION: CityIdentitySession = {
  cityHost: "zuchiangmai.com",
  cityDid: "did:web:zuchiangmai.com",
  viewerDid: "did:zu:alice",
  activeEntityId: "city:zuchiangmai",
  activeEntityKind: "city",
  activeEntityName: "ZuChiangMai",
  autoCredit: true,
  expectedHandles: {
    "x-article": "@zuchiangmai",
    x: "@zuchiangmai",
    substack: "zuchiangmai",
    linkedin: "zuchiangmai",
    bsky: "@zuchiangmai.bsky.social",
    threads: "@zuchiangmai",
    instagram: "@zuchiangmai",
  },
};

export const DEFAULT_CITY_MATERIALS: readonly CityMaterialItem[] = [
  {
    id: "mat-deck-01",
    ref: "arc:deck-01",
    pool: "archive",
    kind: "deck",
    title: "90-Day Glucose & ApoB Deck",
    eventId: "ev-longevity",
    eventTitle: "Longevity Roundtable",
    collectionId: "col-metabolic",
    collectionTitle: "Metabolic Health",
    usedInActiveDraft: true,
    deckPages: 12,
    excerpt: "Two-hour post-meal recovery slope separates insulin-sensitive subjects from early drift cohorts.",
  },
  {
    id: "mat-audio-01",
    ref: "arc:audio-01",
    pool: "archive",
    kind: "audio",
    title: "Roundtable Key Takeaways",
    eventId: "ev-longevity",
    eventTitle: "Longevity Roundtable",
    collectionId: "col-metabolic",
    collectionTitle: "Metabolic Health",
    inlineQuotes: [
      {
        speaker: "Dr. Lin",
        timeMs: 862000,
        timeLabel: "14:22",
        text: "Post-meal glucose slope catches metabolic drift years before fasting panels.",
        marked: true,
      },
      {
        speaker: "Dr. Patel",
        timeMs: 1485000,
        timeLabel: "24:45",
        text: "Pairing quarterly ApoB checks with two-week CGM curves makes prevention concrete.",
        marked: true,
      },
    ],
  },
  {
    id: "mat-photo-01",
    ref: "pod:photo-01",
    pool: "private",
    kind: "image",
    title: "Roundtable Speaker Panel",
    eventId: "ev-longevity",
    eventTitle: "Longevity Roundtable",
    excerpt: "High-resolution 16:9 and 4:5 cropped speaker panel photograph.",
  },
  {
    id: "mat-note-01",
    ref: "arc:note-01",
    pool: "archive",
    kind: "text",
    title: "Cohort Protocol Summary",
    eventId: "ev-longevity",
    eventTitle: "Longevity Roundtable",
    excerpt: "Standardized 14-day post-prandial meal logs combined with quarterly lipid apolipoprotein tracking.",
  },
  {
    id: "mat-video-01",
    ref: "arc:video-01",
    pool: "archive",
    kind: "video",
    title: "Roundtable 90-Second Clip",
    eventId: "ev-longevity",
    eventTitle: "Longevity Roundtable",
    excerpt: "Short clip ready for X/Threads/Bluesky; full 45-min talk uses v2 stream slot.",
  },
];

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

export async function fetchCityBridgeState(): Promise<{
  readonly session: CityIdentitySession;
  readonly materials: readonly CityMaterialItem[];
  readonly connected: boolean;
}> {
  const res = await sendExtensionRequest({ type: "GET_CACHED_CITY" });
  if (res.ok && "session" in res && res.session) {
    return {
      session: res.session,
      materials: res.materials,
      connected: true,
    };
  }
  return {
    session: DEFAULT_CITY_SESSION,
    materials: DEFAULT_CITY_MATERIALS,
    connected: false,
  };
}

export async function refreshCityBridgeState(): Promise<{
  readonly session: CityIdentitySession;
  readonly materials: readonly CityMaterialItem[];
  readonly connected: boolean;
  readonly runtimeAvailable: boolean;
}> {
  if (!hasChromeRuntime()) {
    return {
      session: DEFAULT_CITY_SESSION,
      materials: DEFAULT_CITY_MATERIALS,
      connected: false,
      runtimeAvailable: false,
    };
  }
  const res = await sendExtensionRequest({ type: "REFRESH_CITY_BRIDGE" });
  if (res.ok && "session" in res && res.session) {
    return {
      session: res.session,
      materials: res.materials,
      connected: true,
      runtimeAvailable: true,
    };
  }
  return {
    session: DEFAULT_CITY_SESSION,
    materials: DEFAULT_CITY_MATERIALS,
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

export function subscribeCityBridgeUpdates(
  onUpdate: (session: CityIdentitySession, materials: readonly CityMaterialItem[]) => void,
): () => void {
  if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) {
    return () => {};
  }
  const listener = (raw: unknown): void => {
    if (typeof raw !== "object" || raw === null) return;
    const msg: Record<string, unknown> = Object.fromEntries(Object.entries(raw));
    if (msg.type === "CITY_STATE_UPDATED" && msg.session && Array.isArray(msg.materials)) {
      onUpdate(msg.session as CityIdentitySession, msg.materials as readonly CityMaterialItem[]);
    }
  };
  chrome.runtime.onMessage.addListener(listener);
  return () => chrome.runtime.onMessage.removeListener(listener);
}

export async function probeChannelSessions(channels: readonly string[]): Promise<readonly ChannelSessionInfo[]> {
  const res = await sendExtensionRequest({ type: "PROBE_SESSIONS", channels });
  if (res.ok && "sessions" in res) return res.sessions;
  return channels.map((ch) => ({ channel: ch, signedIn: ch !== "reddit" }));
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
