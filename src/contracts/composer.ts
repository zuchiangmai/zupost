export const CHANNEL_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

export type ChannelId = string;

export const V1_OVERSEAS_CHANNELS = [
  "x-article",
  "x",
  "x-long",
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

export type AspectSlot = "1:1" | "4:5" | "16:9" | "1.91:1" | "9:16" | "2.35:1";

export type ChannelSyncMode = "synced" | "customized";

export type ExtensionSurface = "studio" | "side-panel" | "web-bridge";

export type MaterialPool = "archive" | "private";

export type MaterialCategory = "image" | "deck" | "audio" | "video" | "text" | "link" | "file";

export type CityWorkKind = "replay" | "recap" | "article" | "transcript" | "text";

export type CityInlineMarkType = "bold" | "italic" | "code" | "link";

export interface CityArticleTextMark {
  readonly start: number;
  readonly end: number;
  readonly type: CityInlineMarkType;
  readonly href?: string;
}

export type CityArticleMarkInput =
  | readonly [number, number]
  | readonly [number, number, CityInlineMarkType]
  | readonly [number, number, "link", string]
  | CityArticleTextMark;

export interface CityCreatorCredit {
  readonly did?: string;
  readonly name?: string;
  readonly type?: "Person" | "Organization";
  readonly role?: string;
  readonly roleName?: string;
  readonly url?: string;
  readonly handle?: string;
}

export interface CityAgentContribution {
  readonly name?: string;
  readonly model?: string;
  readonly operator?: Pick<CityCreatorCredit, "did" | "name" | "type" | "url">;
  readonly url?: string;
  readonly roleName: string;
  readonly with?: readonly string[];
}

export interface CityContributions {
  readonly contributor?: readonly CityCreatorCredit[];
  readonly translator?: readonly CityCreatorCredit[];
  readonly agent?: readonly CityAgentContribution[];
}

export interface CityEntityOption {
  readonly id: string;
  readonly kind: "city" | "delegated" | "me";
  readonly name: string;
  readonly expectedHandles: Readonly<Partial<Record<ChannelId, string>>>;
}

export interface CityEventOption {
  readonly id: string;
  readonly title: string;
  readonly at: number;
  readonly place?: string;
}

export interface CityDeckSection {
  readonly slide: number;
  readonly t?: number;
  readonly timeMs: number;
  readonly text: string;
  readonly paragraphs?: readonly string[];
  readonly imageCid?: string;
  readonly imageMime?: string;
}

export type CityDeckSectionSummary = CityDeckSection;

export interface CityArticleBlock {
  readonly alt?: string;
  readonly kind: "heading" | "paragraph" | "quote" | "image" | "divider";
  readonly cover?: boolean;
  readonly text?: string;
  readonly marks?: readonly CityArticleMarkInput[];
  readonly level?: number;
  readonly caption?: string;
  readonly cite?: string;
  readonly slide?: number;
  readonly timeLabel?: string;
  readonly width?: "column" | "wide";
  readonly assetCids?: readonly string[];
}

export interface CityManuscript extends CityContributions {
  readonly title: string;
  readonly subtitle?: string;
  readonly lead: string;
  readonly blocks: readonly CityArticleBlock[];
  readonly assets?: readonly AssetRef[];
  readonly workKind?: CityWorkKind;
  readonly creator?: readonly CityCreatorCredit[];
  readonly creditText?: string;
}

export type CityDraftDetail = CityManuscript;

export interface CityDraftTarget {
  readonly platform: string;
  readonly owner: "me" | "city" | "delegated";
  readonly holder?: string;
  readonly account: string;
}

export interface CityDraftSummary extends CityContributions {
  readonly subtitle?: string;
  readonly editionIds?: readonly string[];
  readonly targetEditions?: readonly (CityDraftTarget & {
    readonly handle?: string;
    readonly draftId: string;
    readonly lang: string;
    readonly updatedAt: number;
  })[];
  readonly autoFill?: {
    readonly bot: string;
    readonly source: string;
    readonly revision: string;
    readonly received: number;
  };
  readonly segments?: readonly { readonly text: string; readonly assetCids: readonly string[] }[];
  readonly targets?: readonly CityDraftTarget[];
  readonly id: string;
  readonly format: "article" | "short";
  readonly workKind?: CityWorkKind;
  readonly creator?: readonly CityCreatorCredit[];
  readonly creditText?: string;
  readonly title: string;
  readonly lead: string;
  readonly plainText: string;
  readonly entityId?: string;
  readonly owner?: "me" | "city" | "delegated";
  readonly origin?: "draft" | "archive-deck";
  readonly eventId?: string;
  readonly fromRefs?: readonly string[];
  readonly deckSections?: readonly CityDeckSection[];
  readonly deckArticles?: Readonly<Record<string, readonly CityDeckSection[]>>;
  readonly deckManuscripts?: Readonly<Record<string, CityManuscript>>;
  readonly articleLangs?: readonly string[];
  readonly articleRefs?: Readonly<Record<string, string>>;
  readonly assetCids?: readonly string[];
  readonly assets?: readonly AssetRef[];
  readonly docAsset?: AssetRef;
  readonly edition?: "story" | "manuscript";
  readonly lang?: string;
  readonly articleBlocks?: readonly CityArticleBlock[];
  readonly pairedDraftId?: string;
  readonly mediaCount: number;
  readonly updatedAt: number;
}

export interface CityPostedReceipt {
  readonly pending?: boolean;
  readonly platform: ChannelId;
  readonly url: string;
  readonly handle?: string;
  readonly owner?: "me" | "city" | "delegated";
}

export interface CityEchoPlatformMetric {
  readonly platform: ChannelId;
  readonly url?: string;
  readonly handle?: string;
  readonly views: number;
  readonly eng: number;
  readonly replies: number;
}

export interface CityEchoMetrics {
  readonly totalViews: number;
  readonly totalEng: number;
  readonly replyCount: number;
  readonly consensus?: string;
  readonly platforms: readonly CityEchoPlatformMetric[];
}

export interface CityPostedNote {
  readonly key: string;
  readonly at: number;
  readonly title: string;
  readonly excerpt: string;
  readonly workKind?: CityWorkKind;
  readonly creator?: readonly CityCreatorCredit[];
  readonly creditText?: string;
  readonly entityId?: string;
  readonly eventId?: string;
  readonly fromRefs?: readonly string[];
  readonly receipts: readonly CityPostedReceipt[];
  readonly echo?: CityEchoMetrics;
}

export interface CityIdentitySession {
  readonly xDraftApi?: boolean;
  readonly cityHost: string;
  readonly cityDid: string;
  readonly viewerDid: string;
  readonly viewerName?: string;
  readonly activeEntityId: string;
  readonly activeEntityKind: "city" | "delegated" | "me";
  readonly activeEntityName: string;
  readonly autoCredit: boolean;
  readonly aiAvailable?: boolean;
  readonly expectedHandles: Readonly<Partial<Record<ChannelId, string>>>;
}

export type CitySchedulablePlatform = "x" | "ins" | "fb" | "threads" | "bsky" | "farcaster";

export interface CitySchedulableAccount {
  readonly platform: CitySchedulablePlatform;
  readonly id: string;
  readonly owner: "me" | "city" | "delegated";
  readonly holder?: string;
  readonly handle?: string;
  readonly name: string;
  readonly entityIds: readonly string[];
}

export interface ServerScheduleMediaInput {
  readonly cid?: string;
  readonly bytesBase64?: string;
  readonly mime: string;
  readonly alt?: string;
  readonly origin?: "archive" | "pod" | "local";
  readonly fromRef?: string;
}

export interface ServerScheduleSegmentInput {
  readonly text: string;
  readonly media?: readonly ServerScheduleMediaInput[];
}

export interface ServerScheduleTargetInput {
  readonly platform: CitySchedulablePlatform;
  readonly account: string;
  readonly owner: "me" | "city" | "delegated";
  readonly holder?: string;
}

export interface ServerScheduleRequest {
  readonly cityHost: string;
  readonly cityDid?: string;
  readonly viewerDid: string;
  readonly runAt: number;
  readonly title?: string;
  readonly eventId?: string;
  readonly fromRefs?: readonly string[];
  readonly workKind?: CityWorkKind;
  readonly creator?: readonly CityCreatorCredit[];
  readonly creditText?: string;
  readonly channel?: string;
  readonly targets: readonly ServerScheduleTargetInput[];
  readonly segments: readonly ServerScheduleSegmentInput[];
}

export interface ServerScheduleResult {
  readonly draftId: string;
  readonly runAt: number;
  readonly sentCount: number;
  readonly errors: readonly string[];
}

export interface EditorialSuggestRequest {
  readonly cityHost: string;
  readonly cityDid?: string;
  readonly viewerDid: string;
  readonly title?: string;
  readonly plainText: string;
  readonly eventId?: string;
  readonly usedCids?: readonly string[];
  readonly fromRefs?: readonly string[];
}

export interface CityBridgeBundle {
  readonly session: CityIdentitySession;
  readonly entities: readonly CityEntityOption[];
  readonly events: readonly CityEventOption[];
  readonly drafts: readonly CityDraftSummary[];
  readonly posted: readonly CityPostedNote[];
  readonly materials: readonly CityMaterialItem[];
  readonly schedulableAccounts?: readonly CitySchedulableAccount[];
}

export interface DeckChapterSummary {
  readonly index: number;
  readonly slide: number;
  readonly heading: string;
  readonly paragraphs: readonly string[];
}

export interface TapeQuoteItem {
  readonly speaker: string;
  readonly timeMs: number;
  readonly timeLabel?: string;
  readonly text: string;
  readonly marked?: boolean;
}

export interface CityMaterialItem {
  readonly id: string;
  readonly ref: string;
  readonly pool: MaterialPool;
  readonly kind: MaterialCategory;
  readonly workKind?: CityWorkKind;
  readonly creator?: readonly CityCreatorCredit[];
  readonly creditText?: string;
  readonly title: string;
  readonly eventId?: string;
  readonly eventTitle?: string;
  readonly collectionId?: string;
  readonly collectionTitle?: string;
  readonly usedInActiveDraft?: boolean;
  readonly at?: number;
  readonly authorName?: string;
  readonly thumbCid?: string;
  readonly thumbMime?: string;
  readonly asset?: AssetRef;
  readonly docAsset?: AssetRef;
  readonly deckPages?: number;
  readonly inlineQuotes?: readonly TapeQuoteItem[];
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
  readonly alt?: string;
  readonly cid: string;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
  readonly width?: number;
  readonly height?: number;
  readonly origin?: "archive" | "pod" | "local";
  readonly fromRef?: string;
  readonly credit?: string;
  readonly source: AssetSource;
  readonly aspectCrops?: Readonly<Partial<Record<AspectSlot, AssetSource>>>;
}

export interface ArticleFigure {
  readonly blockIndex: number;
  readonly asset: AssetRef;
  readonly gallery?: readonly AssetRef[];
  readonly caption?: string;
}

export interface ArticleWork {
  readonly kind: "article";
  readonly subtitle?: string;
  readonly workKind?: CityWorkKind;
  readonly title: string;
  readonly lead?: string;
  readonly cover?: AssetRef;
  readonly cleanHtml: string;
  readonly plainText: string;
  readonly links: ReadonlyArray<{ readonly index: number; readonly label: string; readonly url: string }>;
  readonly figures: readonly ArticleFigure[];
  readonly deckSections?: readonly CityDeckSection[];
  readonly shortSegments?: readonly ShortSegment[];
}

export interface ShortSegment {
  readonly text: string;
  readonly media: readonly AssetRef[];
  readonly fromRefs?: readonly string[];
}

export interface ShortPostWork {
  readonly kind: "short";
  readonly workKind?: CityWorkKind;
  readonly title?: string;
  readonly segments: readonly ShortSegment[];
  readonly tags: readonly string[];
  readonly deckPdf?: AssetRef;
  readonly destinationSubtarget?: string;
  readonly pairedArticle?: ArticleWork;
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
  readonly deckPdf?: AssetRef;
  readonly destinationSubtarget?: string;
  readonly appendCanonicalFrom?: ChannelId;
}

export type JobOrigin = "extension" | "web" | "agent";

export interface TargetEdition extends CityContributions {
  readonly draftId: string;
  readonly lang: string;
  readonly revision: number;
  readonly work: ArticleWork;
  readonly sourceRefs?: readonly string[];
  readonly creator?: readonly CityCreatorCredit[];
  readonly creditText?: string;
}

export interface OriginalArticle {
  readonly url: string;
  readonly signature: string;
}

export interface DeliveryTarget {
  readonly original?: OriginalArticle;
  readonly edition?: TargetEdition;
  readonly xDelegated?: true;
  readonly id: string;
  readonly channel: ChannelId;
  readonly expectedHandle?: string;
  readonly destinationSubtarget?: string;
}

export interface PublishJob extends CityContributions {
  readonly directXArticles?: true;
  readonly automatic?: { readonly rule: string; readonly tab: number };
  readonly sourceRevision?: number;
  readonly jobId: string;
  readonly origin: JobOrigin;
  readonly surface?: ExtensionSurface;
  readonly cityHost: string;
  readonly cityDid?: string;
  readonly owner?: "me" | "city" | "delegated";
  readonly authorDid: string;
  readonly entityId: string;
  readonly draftId: string;
  readonly noteKey?: string;
  readonly eventId?: string;
  readonly sourceRefs?: readonly string[];
  readonly workKind?: CityWorkKind;
  readonly creator?: readonly CityCreatorCredit[];
  readonly creditText?: string;
  readonly contentCid: string;
  readonly loroFrontiers?: readonly LoroFrontierRef[];
  readonly canonicalSourceChannel?: ChannelId;
  readonly targets: readonly DeliveryTarget[];
  readonly work: PublishWork;
  readonly overrides?: Readonly<Record<ChannelId, ChannelOverride>>;
  readonly signature?: string;
}

export interface PreflightIssue {
  readonly channel: ChannelId;
  readonly code:
    | "account-mismatch"
    | "not-signed-in"
    | "missing-account"
    | "media-limit"
    | "missing-subtarget"
    | "missing-visual"
    | "length-limit"
    | "aspect-ratio"
    | "unsupported-format"
    | "compliance-v2";
  readonly message: string;
  readonly assetCid?: string;
}

export interface PreflightHook {
  readonly id: string;
  readonly appliesTo: readonly ChannelId[];
  inspect(job: PublishJob, channel: ChannelId): readonly PreflightIssue[];
}

export type ChannelStopCode =
  | "not-signed-in"
  | "account-mismatch"
  | "rate-limited"
  | "save-pending"
  | "dom-changed"
  | "tab-closed";

export interface DeliveryWait {
  readonly reason: "link" | "account" | "other-draft" | "save-pending";
  readonly uploaded?: number;
  readonly total?: number;
  readonly channel: ChannelId;
  readonly handle?: string;
}

export interface DraftDomAudit {
  readonly titleText: string;
  readonly bodyChars: number;
  readonly imageCount: number;
  readonly hasRichBlocks: boolean;
  readonly warningText?: string;
}

export interface DraftInspectionSnapshot {
  readonly channel: ChannelId;
  readonly draftId: string;
  readonly draftUrl: string;
  readonly activeHandle?: string;
  readonly capturedAt: number;
  readonly screenshotDataUrl?: string;
  readonly domAudit: DraftDomAudit;
}

export type ChannelRunState =
  | { readonly state: "queued"; readonly waitingOn?: DeliveryWait; readonly draftUrl?: string; readonly tabId?: number }
  | { readonly state: "running"; readonly uploaded: number; readonly total: number; readonly tabId?: number; readonly draftUrl?: string }
  | {
      readonly state: "draft-ready";
      readonly draftUrl: string;
      readonly tabId?: number;
      readonly activeHandle?: string;
      readonly composerDigest?: string;
      readonly inspection?: DraftInspectionSnapshot;
    }
  | { readonly state: "published"; readonly publishedUrl: string; readonly noteKey?: string; readonly activeHandle?: string }
  | { readonly state: "skipped" }
  | {
      readonly state: "stopped";
      readonly code: ChannelStopCode;
      readonly draftUrl?: string;
      readonly detail: string;
      readonly tabId?: number;
      readonly activeHandle?: string;
      readonly inspection?: DraftInspectionSnapshot;
    };

export interface UpsertReceiptRequest {
  readonly edition?: {
    readonly lang: string;
    readonly revision: number;
    readonly contentDigest: string;
  };
  readonly cityDid?: string;
  readonly viewerDid?: string;
  readonly cityHost: string;
  readonly draftId: string;
  readonly noteKey?: string;
  readonly title?: string;
  readonly excerpt?: string;
  readonly channel: ChannelId;
  readonly publishedUrl: string;
  readonly activeHandle?: string;
  readonly entityId?: string;
  readonly owner: "me" | "city" | "delegated";
  readonly eventId?: string;
  readonly sourceRefs?: readonly string[];
  readonly workKind?: CityWorkKind;
  readonly creator?: readonly CityCreatorCredit[];
  readonly creditText?: string;
  readonly archiveDraftWhenComplete: boolean;
  readonly publishedAt: number;
}

export interface PolDataIdentityBridge {
  getIdentitySession(): Promise<CityIdentitySession | undefined>;
  listMaterials(filter: {
    readonly pool: MaterialPool;
    readonly category?: MaterialCategory;
    readonly eventId?: string;
    readonly collectionId?: string;
    readonly query?: string;
  }): Promise<readonly CityMaterialItem[]>;
  readBlobBytes(cid: string, origin: "archive" | "pod"): Promise<Uint8Array | undefined>;
  loadDeckChapters(itemId: string): Promise<readonly DeckChapterSummary[]>;
  loadTapeQuotes(itemId: string): Promise<readonly TapeQuoteItem[]>;
  syncManuscriptLoro(draftId: string, localUpdate: Uint8Array): Promise<Uint8Array>;
  upsertPublishedReceipt(req: UpsertReceiptRequest): Promise<{ readonly noteKey: string; readonly receiptCount: number }>;
}

export interface ComposerContext {
  readonly signal?: AbortSignal;
  readonly resumeArticleUrl?: string;
  readonly onArticleOpened?: (url: string) => void;
  readonly tabId: number;
  readonly job: PublishJob;
  readonly target: DeliveryTarget;
  readonly override: ChannelOverride | undefined;
  readonly canonicalUrl?: string;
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
  readonly requiresSubtarget?: "subreddit" | "publication" | "linkedin-actor";
  readonly requiresVisualMedia?: boolean;
  readonly maxTitleChars?: number;
  readonly maxSegmentChars?: number;
  readonly maxMediaPerSegment?: number;
  readonly preferredAspect?: AspectSlot;
  fillDraft(ctx: ComposerContext): Promise<{ readonly draftUrl: string; readonly activeHandle?: string }>;
  switchAccount?(tabId: number, handle: string, signal?: AbortSignal): Promise<boolean>;
  matchPublishedUrl?(url: string): string | undefined;
}

export function isValidChannelId(value: string): value is ChannelId {
  return CHANNEL_ID_PATTERN.test(value);
}

export function resolveChannelSyncMode(override: ChannelOverride | undefined): ChannelSyncMode {
  if (!override) return "synced";
  return override.mode;
}
