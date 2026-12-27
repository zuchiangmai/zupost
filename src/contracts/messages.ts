import type { XDraftReceipt, XDraftRequest } from "../core/x-draft-rpc.ts";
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
  CitySchedulableAccount,
  EditorialSuggestRequest,
  PublishJob,
  ServerScheduleRequest,
  ServerScheduleResult,
} from "./composer.ts";
import type { StoredSuggestion } from "../core/manuscript-loro.ts";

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
  readonly paused?: boolean;
  readonly job: PublishJob;
  readonly startedAt: number;
  readonly tabGroupId?: number;
  readonly canonicalUrl?: string;
  readonly states: Readonly<Record<string, ChannelRunState>>;
  readonly noteKey?: string;
  readonly receiptCount: number;
}

export interface DeliveryTargetRef {
  readonly runId: string;
  readonly targetId: string;
}

export interface StudioHandoffState {
  readonly panelOnly?: true;
  readonly articleLang?: string;
  readonly scope?: string;
  readonly handoffId: string;
  readonly eventId?: string;
  readonly draftId?: string;
  readonly draftIds?: readonly string[];
  readonly autoQueue?: boolean;
  readonly fromPath?: string;
  readonly openChannels?: boolean;
  readonly channel?: ChannelId;
  readonly clipText?: string;
  readonly newDraft?: boolean;
  readonly createdAt: number;
}

export interface ExtensionStateChannelWire {
  readonly id: string;
  readonly channel: ChannelId;
  readonly handle: string;
  readonly label: string;
  readonly entityScope: string;
  readonly subtarget?: string;
  readonly source: "browser" | "city";
}

export interface ExtensionStateTargetWire {
  readonly id: string;
  readonly channel: ChannelId;
  readonly handle?: string;
  readonly state: ChannelRunState["state"];
  readonly draftUrl?: string;
  readonly publishedUrl?: string;
  readonly error?: string;
}

export interface ExtensionStateRunWire {
  readonly runId: string;
  readonly draftId: string;
  readonly title: string;
  readonly noteKey?: string;
  readonly targets: readonly ExtensionStateTargetWire[];
}

export interface ExtensionStatePayloadWire {
  readonly version: string;
  readonly channels: readonly ExtensionStateChannelWire[];
  readonly runs: readonly ExtensionStateRunWire[];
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
  | {
      readonly type: "RETRY_TARGET";
      readonly ref: DeliveryTargetRef;
      readonly ignoreExpectedHandle?: boolean;
      readonly nextChannel?: ChannelId;
    }
  | { readonly type: "SKIP_TARGET"; readonly ref: DeliveryTargetRef }
  | { readonly type: "FOCUS_TARGET_TAB"; readonly ref: DeliveryTargetRef }
  | { readonly type: "INSPECT_TARGET_TAB"; readonly ref: DeliveryTargetRef }
  | { readonly type: "CONFIRM_TARGET_PUBLISHED"; readonly ref: DeliveryTargetRef; readonly publishedUrl?: string }
  | { readonly type: "PAUSE_DELIVERY"; readonly runId: string }
  | { readonly type: "END_DELIVERY"; readonly runId: string }
  | { readonly type: "OPEN_CHANNEL_URL"; readonly url: string }
  | { readonly type: "GET_DELIVERIES" }
  | { readonly type: "GET_EXTENSION_STATE" }
  | { readonly type: "CHANNELS_UPDATED" }
  | {
      readonly type: "REGISTER_CITY_CONTENT_SCRIPT";
      readonly cityHost: string;
      readonly protocol?: "https" | "http";
    }
  | {
      readonly type: "OPEN_WORKSPACE";
      readonly cityHost?: string;
      readonly protocol?: "https" | "http";
      readonly fromPath?: string;
      readonly articleLang?: string;
      readonly eventId?: string;
      readonly draftId?: string;
      readonly draftIds?: readonly string[];
      readonly autoQueue?: boolean;
      readonly openChannels?: boolean;
      readonly channel?: ChannelId;
      readonly draft?: CityDraftSummary;
      readonly drafts?: readonly CityDraftSummary[];
      readonly bundle?: CityBridgeBundle;
      readonly clipText?: string;
      readonly newDraft?: boolean;
    }
  | {
      readonly type: "QUEUE_BATCH";
      readonly fromPath?: string;
      readonly articleLang?: string;
      readonly eventId?: string;
      readonly draftId?: string;
      readonly draftIds?: readonly string[];
      readonly autoQueue?: boolean;
      readonly draft?: CityDraftSummary;
      readonly drafts?: readonly CityDraftSummary[];
      readonly bundle?: CityBridgeBundle;
      readonly clipText?: string;
    }
  | {
      readonly type: "OPEN_SIDEPANEL";
      readonly reqId?: string;
      readonly fromPath?: string;
      readonly articleLang?: string;
      readonly eventId?: string;
      readonly draftId?: string;
      readonly draftIds?: readonly string[];
      readonly autoQueue?: boolean;
      readonly openChannels?: boolean;
      readonly channel?: ChannelId;
      readonly draft?: CityDraftSummary;
      readonly drafts?: readonly CityDraftSummary[];
      readonly bundle?: CityBridgeBundle;
      readonly clipText?: string;
      readonly newDraft?: boolean;
    }
  | {
      readonly type: "OPEN_STUDIO";
      readonly fromPath?: string;
      readonly articleLang?: string;
      readonly eventId?: string;
      readonly draftId?: string;
      readonly draftIds?: readonly string[];
      readonly autoQueue?: boolean;
      readonly draft?: CityDraftSummary;
      readonly drafts?: readonly CityDraftSummary[];
      readonly bundle?: CityBridgeBundle;
      readonly clipText?: string;
      readonly newDraft?: boolean;
    }
  | { readonly type: "GET_CHANNEL_FORM"; readonly windowId: number }
  | { readonly type: "CHANNEL_FORM_READY"; readonly windowId: number; readonly handoffId: string; readonly channel: ChannelId }
  | { readonly type: "CONSUME_STUDIO_HANDOFF"; readonly handoffId?: string }
  | {
      readonly type: "BRIDGE_SYNC_CITY";
      readonly session: CityIdentitySession;
      readonly entities?: readonly CityEntityOption[];
      readonly events?: readonly CityEventOption[];
      readonly drafts?: readonly CityDraftSummary[];
      readonly posted?: readonly CityPostedNote[];
      readonly materials: readonly CityMaterialItem[];
      readonly schedulableAccounts?: readonly CitySchedulableAccount[];
    }
  | { readonly type: "GET_CACHED_CITY" }
  | { readonly type: "OPEN_CITY_LOGIN"; readonly cityUrl?: string }
  | { readonly type: "REFRESH_CITY_BRIDGE" }
  | { readonly type: "READ_CITY_THUMB"; readonly cid: string; readonly mime?: string; readonly maxDim?: number }
  | { readonly type: "READ_CITY_BLOB"; readonly cid: string; readonly mime?: string }
  | { readonly type: "SAVE_X_DRAFT"; readonly req: XDraftRequest; readonly expires: number }
  | { readonly type: "SCHEDULE_ON_CITY"; readonly req: ServerScheduleRequest }
  | { readonly type: "SUGGEST_CITY_EDITS"; readonly req: EditorialSuggestRequest };

export type ExtensionResponse =
  | { readonly ok: true; readonly version: string; readonly extensionId: string }
  | { readonly ok: true; readonly sessions: readonly ChannelSessionInfo[] }
  | {
      readonly ok: true;
      readonly signedIn: boolean;
      readonly accounts: readonly BrowserDiscoveredAccount[];
      readonly openedTab?: boolean;
    }
  | { readonly ok: true; readonly runs: readonly ActiveDeliveryRun[] }
  | { readonly ok: true; readonly state: ExtensionStatePayloadWire }
  | { readonly ok: true; readonly registered: boolean }
  | {
      readonly ok: true;
      readonly session: CityIdentitySession | null;
      readonly entities: readonly CityEntityOption[];
      readonly events: readonly CityEventOption[];
      readonly drafts: readonly CityDraftSummary[];
      readonly posted: readonly CityPostedNote[];
      readonly materials: readonly CityMaterialItem[];
      readonly schedulableAccounts?: readonly CitySchedulableAccount[];
      readonly connected?: boolean;
      readonly handoff?: StudioHandoffState | null;
    }
  | { readonly ok: true; readonly handoff: StudioHandoffState | null }
  | { readonly ok: true; readonly openedTabId: number }
  | { readonly ok: true; readonly dataUrl: string }
  | { readonly ok: true; readonly bytesBase64?: string; readonly cachedInMediaStore?: boolean; readonly mime: string }
  | { readonly ok: true; readonly draft: XDraftReceipt }
  | { readonly ok: true; readonly scheduled: ServerScheduleResult }
  | { readonly ok: true; readonly suggestions: readonly StoredSuggestion[] }
  | { readonly ok: false; readonly error: string; readonly notSent?: true };
