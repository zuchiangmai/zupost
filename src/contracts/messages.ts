import type {
  ChannelId,
  ChannelRunState,
  CityBridgeBundle,
  CityDraftSummary,
  CityEntityOption,
  CityEventOption,
  CityIdentitySession,
  CityMaterialItem,
  CityPostedNote,
  PublishJob,
} from "./composer.ts";

export interface BrowserDiscoveredAccount {
  readonly familyId: string;
  readonly handle: string;
  readonly displayName: string;
  readonly kind: "primary" | "delegated" | "multi" | "publication" | "org" | "manual";
  readonly isActive: boolean;
  readonly subtarget?: string;
}

export interface ChannelSessionInfo {
  readonly channel: ChannelId;
  readonly signedIn: boolean;
  readonly permissionGranted?: boolean;
  readonly activeHandle?: string;
}

export interface ActiveDeliveryRun {
  readonly job: PublishJob;
  readonly startedAt: number;
  readonly tabGroupId?: number;
  readonly canonicalUrl?: string;
  readonly states: Readonly<Record<ChannelId, ChannelRunState>>;
  readonly noteKey?: string;
  readonly receiptCount: number;
}

export interface ClippedSnippet {
  readonly id: string;
  readonly text: string;
  readonly sourceUrl: string;
  readonly sourceTitle: string;
  readonly capturedAt: number;
}

export interface StudioHandoffState {
  readonly handoffId: string;
  readonly eventId?: string;
  readonly draftId?: string;
  readonly clipText?: string;
  readonly createdAt: number;
}

export type ExtensionRequest =
  | { readonly type: "PING" }
  | { readonly type: "PROBE_SESSIONS"; readonly channels: readonly ChannelId[] }
  | {
      readonly type: "DISCOVER_PLATFORM_ACCOUNTS";
      readonly familyId: string;
      readonly openTabIfMissing?: boolean;
    }
  | { readonly type: "START_DELIVERY"; readonly job: PublishJob }
  | { readonly type: "RETRY_CHANNEL"; readonly channel: ChannelId; readonly ignoreExpectedHandle?: boolean }
  | { readonly type: "SKIP_CHANNEL"; readonly channel: ChannelId }
  | { readonly type: "FOCUS_CHANNEL_TAB"; readonly channel: ChannelId }
  | { readonly type: "CONFIRM_CHANNEL_PUBLISHED"; readonly channel: ChannelId; readonly publishedUrl?: string }
  | { readonly type: "OPEN_CHANNEL_URL"; readonly url: string }
  | { readonly type: "GET_DELIVERY_STATE" }
  | {
      readonly type: "OPEN_STUDIO";
      readonly eventId?: string;
      readonly draftId?: string;
      readonly draft?: CityDraftSummary;
      readonly drafts?: readonly CityDraftSummary[];
      readonly bundle?: CityBridgeBundle;
      readonly clipText?: string;
    }
  | { readonly type: "CONSUME_STUDIO_HANDOFF"; readonly handoffId?: string }
  | { readonly type: "GET_CLIPS" }
  | { readonly type: "CLEAR_CLIP"; readonly id: string }
  | {
      readonly type: "BRIDGE_SYNC_CITY";
      readonly session: CityIdentitySession;
      readonly entities?: readonly CityEntityOption[];
      readonly events?: readonly CityEventOption[];
      readonly drafts?: readonly CityDraftSummary[];
      readonly posted?: readonly CityPostedNote[];
      readonly materials: readonly CityMaterialItem[];
    }
  | { readonly type: "GET_CACHED_CITY" }
  | { readonly type: "OPEN_CITY_LOGIN"; readonly cityUrl?: string }
  | { readonly type: "REFRESH_CITY_BRIDGE" }
  | { readonly type: "READ_CITY_THUMB"; readonly cid: string; readonly mime?: string; readonly maxDim?: number }
  | { readonly type: "READ_CITY_BLOB"; readonly cid: string; readonly mime?: string };

export type ExtensionResponse =
  | { readonly ok: true; readonly version: string; readonly extensionId: string }
  | { readonly ok: true; readonly sessions: readonly ChannelSessionInfo[] }
  | {
      readonly ok: true;
      readonly signedIn: boolean;
      readonly accounts: readonly BrowserDiscoveredAccount[];
      readonly openedTab?: boolean;
    }
  | { readonly ok: true; readonly run: ActiveDeliveryRun | null }
  | { readonly ok: true; readonly clips: readonly ClippedSnippet[] }
  | {
      readonly ok: true;
      readonly session: CityIdentitySession | null;
      readonly entities: readonly CityEntityOption[];
      readonly events: readonly CityEventOption[];
      readonly drafts: readonly CityDraftSummary[];
      readonly posted: readonly CityPostedNote[];
      readonly materials: readonly CityMaterialItem[];
      readonly connected?: boolean;
      readonly handoff?: StudioHandoffState | null;
    }
  | { readonly ok: true; readonly handoff: StudioHandoffState | null }
  | { readonly ok: true; readonly openedTabId: number }
  | { readonly ok: true; readonly dataUrl: string }
  | { readonly ok: true; readonly bytesBase64?: string; readonly cachedInMediaStore?: boolean; readonly mime: string }
  | { readonly ok: false; readonly error: string };
