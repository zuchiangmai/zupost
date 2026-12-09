export const CHANNEL_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

export type ChannelId = string;

export const V1_OVERSEAS_CHANNELS = [
  "x-article",
  "x",
  "substack",
  "substack-note",
  "medium",
  "linkedin",
  "linkedin-article",
  "threads",
  "bsky",
  "instagram",
  "reddit",
  "farcaster",
] as const;

export type OverseasChannelId = (typeof V1_OVERSEAS_CHANNELS)[number];

export const V2_RESERVED_CHANNELS = [
  "wechat-mp",
  "rednote",
  "youtube",
  "spotify-pod",
] as const;

export type AspectSlot = "1:1" | "4:5" | "16:9" | "9:16" | "2.35:1";

export type ChannelSyncMode = "synced" | "customized";

export type ExtensionSurface = "studio" | "side-panel" | "web-bridge";

export type MaterialPool = "archive" | "vault";

export type MaterialCategory = "photo" | "deck" | "quote" | "note" | "video" | "audio";

export interface CityIdentitySession {
  readonly cityHost: string;
  readonly viewerDid: string;
  readonly activeEntityId: string;
  readonly activeEntityKind: "city" | "delegated" | "personal";
  readonly activeEntityName: string;
  readonly expectedHandles: Readonly<Partial<Record<ChannelId, string>>>;
}

export interface CityMaterialItem {
  readonly id: string;
  readonly ref: string;
  readonly pool: MaterialPool;
  readonly category: MaterialCategory;
  readonly title: string;
  readonly eventId?: string;
  readonly eventTitle?: string;
  readonly collectionId?: string;
  readonly asset?: AssetRef;
  readonly deckSlideCount?: number;
  readonly quoteText?: string;
  readonly quoteSpeaker?: string;
  readonly quoteClock?: string;
  readonly excerpt?: string;
}

export interface LoroFrontierRef {
  readonly peer: string;
  readonly counter: number;
}

export interface ManuscriptSuggestion {
  readonly id: string;
  readonly authorDid: string;
  readonly kind: "replace-text" | "insert-figure";
  readonly anchorCursor: Uint8Array;
  readonly proposedText?: string;
  readonly proposedFigure?: ArticleFigure;
  readonly createdAt: number;
}

export type AssetSource =
  | { readonly kind: "inline"; readonly bytes: Uint8Array }
  | { readonly kind: "url"; readonly url: string }
  | { readonly kind: "stream"; readonly streamId: string };

export interface AssetRef {
  readonly cid: string;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
  readonly width?: number;
  readonly height?: number;
  readonly source: AssetSource;
  readonly aspectCrops?: Readonly<Partial<Record<AspectSlot, AssetSource>>>;
}

export interface ArticleFigure {
  readonly blockIndex: number;
  readonly asset: AssetRef;
  readonly caption?: string;
}

export interface ArticleWork {
  readonly kind: "article";
  readonly title: string;
  readonly lead?: string;
  readonly cover?: AssetRef;
  readonly cleanHtml: string;
  readonly plainText: string;
  readonly links: ReadonlyArray<{ readonly index: number; readonly label: string; readonly url: string }>;
  readonly figures: readonly ArticleFigure[];
}

export interface ShortSegment {
  readonly text: string;
  readonly media: readonly AssetRef[];
}

export interface ShortPostWork {
  readonly kind: "short";
  readonly title?: string;
  readonly segments: readonly ShortSegment[];
  readonly tags: readonly string[];
  readonly deckPdf?: AssetRef;
  readonly community?: string;
}

export interface VideoWork {
  readonly kind: "video";
  readonly title: string;
  readonly description: string;
  readonly video: AssetRef;
  readonly coverVertical?: AssetRef;
  readonly coverHorizontal?: AssetRef;
  readonly tags: readonly string[];
}

export interface AudioWork {
  readonly kind: "audio";
  readonly title: string;
  readonly showNotesHtml: string;
  readonly audio: AssetRef;
  readonly cover?: AssetRef;
}

export type PublishWork = ArticleWork | ShortPostWork | VideoWork | AudioWork;

export type WorkKind = PublishWork["kind"];

export interface ChannelOverride {
  readonly mode: ChannelSyncMode;
  readonly baseFrontiers?: readonly LoroFrontierRef[];
  readonly workKind?: WorkKind;
  readonly title?: string;
  readonly lead?: string;
  readonly bodyHtml?: string;
  readonly segments?: readonly ShortSegment[];
  readonly tags?: readonly string[];
  readonly excludedCids?: readonly string[];
  readonly extraAssets?: readonly AssetRef[];
  readonly community?: string;
}

export type JobOrigin = "extension" | "web" | "agent";

export interface PublishJob {
  readonly jobId: string;
  readonly origin: JobOrigin;
  readonly surface?: ExtensionSurface;
  readonly cityHost: string;
  readonly authorDid: string;
  readonly entityId: string;
  readonly expectedHandles?: Readonly<Partial<Record<ChannelId, string>>>;
  readonly draftId: string;
  readonly eventId?: string;
  readonly sourceRefs?: readonly string[];
  readonly contentCid: string;
  readonly loroFrontiers?: readonly LoroFrontierRef[];
  readonly targets: readonly ChannelId[];
  readonly work: PublishWork;
  readonly overrides?: Readonly<Record<ChannelId, ChannelOverride>>;
  readonly signature?: string;
}

export interface PreflightIssue {
  readonly channel: ChannelId;
  readonly code: "account-mismatch" | "not-signed-in" | "length-limit" | "aspect-ratio" | "compliance-v2";
  readonly message: string;
  readonly assetCid?: string;
}

export interface PreflightHook {
  readonly id: string;
  readonly appliesTo: readonly ChannelId[];
  inspect(job: PublishJob, channel: ChannelId): readonly PreflightIssue[];
}

export type ChannelRunState =
  | { readonly state: "idle"; readonly signedIn: boolean; readonly activeHandle?: string; readonly handleMismatch?: boolean }
  | { readonly state: "running"; readonly uploaded: number; readonly total: number }
  | { readonly state: "draft-ready"; readonly draftUrl: string; readonly tabId: number }
  | { readonly state: "published"; readonly publishedUrl: string }
  | { readonly state: "stopped"; readonly code: "not-signed-in" | "rate-limited" | "dom-changed"; readonly detail: string };

export interface PublishedReceiptPayload {
  readonly cityHost: string;
  readonly draftId: string;
  readonly channel: ChannelId;
  readonly publishedUrl: string;
  readonly activeHandle?: string;
  readonly entityId: string;
  readonly eventId?: string;
  readonly sourceRefs?: readonly string[];
  readonly publishedAt: number;
}

export interface ComposerContext {
  readonly tabId: number;
  readonly job: PublishJob;
  readonly override: ChannelOverride | undefined;
  resolveAsset(ref: AssetRef, preferredAspect?: AspectSlot): Promise<File>;
  reportProgress(uploaded: number, total: number): void;
}

export interface ComposerAdapter {
  readonly channel: ChannelId;
  readonly label: string;
  readonly region: "overseas" | "domestic";
  readonly supportedKinds: readonly WorkKind[];
  readonly composeUrl: string;
  readonly loginCookie: { readonly url: string; readonly name: string };
  readonly maxTitleChars?: number;
  readonly maxSegmentChars?: number;
  readonly maxMediaPerSegment?: number;
  readonly preferredAspect?: AspectSlot;
  fillDraft(ctx: ComposerContext): Promise<{ readonly draftUrl: string }>;
  matchPublishedUrl?(url: string): string | undefined;
}

export function isValidChannelId(value: string): value is ChannelId {
  return CHANNEL_ID_PATTERN.test(value);
}

export function resolveChannelSyncMode(override: ChannelOverride | undefined): ChannelSyncMode {
  if (!override) return "synced";
  return override.mode;
}
