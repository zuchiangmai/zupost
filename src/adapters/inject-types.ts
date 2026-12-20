import type { BrowserDiscoveredAccount } from "../contracts/messages.ts";
import type { SerializedFileTransfer } from "../core/asset-resolver.ts";

export interface InlineFigureTransfer {
  readonly blockIndex: number;
  readonly anchorToken?: string;
  readonly caption?: string;
  readonly file: SerializedFileTransfer;
}

export interface XArticleCheck {
  readonly mode: "partial" | "complete" | "readback";
  readonly expectedHandle: string;
  readonly draftUrl?: string;
  readonly title: string;
  readonly html: string;
  readonly legacyHtml?: string;
  readonly cover: boolean;
  readonly figures: readonly { readonly anchorToken: string; readonly caption?: string }[];
  readonly timeoutMs?: number;
}

export interface XCaptionPayload extends XArticleCheck {
  readonly mode: "partial";
  readonly captionIndex: number;
}

export interface XMissingFigure {
  readonly index: number;
  readonly offset: number;
  readonly anchorToken?: string;
}

export interface XArticleProgress {
  readonly missing: readonly XMissingFigure[];
  readonly captions: readonly number[];
  readonly needsCover: boolean;
  readonly lexical: boolean;
}

export interface ArticleInjectPayload {
  readonly original?: import("../contracts/composer.ts").OriginalArticle;
  readonly identifyOriginal?: true;
  readonly originalCheck?: XArticleCheck;
  readonly xDelegated?: true;
  readonly legacyHtml?: string;
  readonly resumeUrl?: string;
  readonly automatic?: true;
  readonly title: string;
  readonly expectedPublication?: string;
  readonly subtitle?: string;
  readonly lead?: string;
  readonly htmlContent: string;
  readonly anchoredHtml?: string;
  readonly plainText: string;
  readonly expectedHandle?: string;
  readonly destinationSubtarget?: string;
  readonly skipOpen?: boolean;
  readonly cover?: SerializedFileTransfer;
  readonly reverseFigures: readonly InlineFigureTransfer[];
  readonly inlineFigures?: readonly InlineFigureTransfer[];
}

export interface ThreadInjectPayload {
  readonly title?: string;
  readonly segments: ReadonlyArray<{
    readonly text: string;
    readonly files: readonly SerializedFileTransfer[];
  }>;
  readonly tags: readonly string[];
  readonly expectedHandle?: string;
  readonly deckPdf?: SerializedFileTransfer;
  readonly destinationSubtarget?: string;
}

export interface VideoInjectPayload {
  readonly title: string;
  readonly description: string;
  readonly video: SerializedFileTransfer;
  readonly cover?: SerializedFileTransfer;
  readonly tags: readonly string[];
}

export interface XMediaInjectPayload {
  readonly draftUrl?: string;
  readonly offset?: number;
  readonly markers?: readonly string[];
  readonly automatic?: true;
  readonly expectedHandle?: string;
  readonly file: SerializedFileTransfer;
  readonly role: "cover" | "inline";
  readonly blockIndex?: number;
  readonly anchorToken?: string;
  readonly caption?: string;
}

export interface InjectResult {
  readonly original?: import("../contracts/composer.ts").OriginalArticle;
  readonly originalTitle?: string;
  readonly ok: boolean;
  readonly draftUrl: string;
  readonly detail?: string;
  readonly code?: "not-signed-in" | "account-mismatch" | "dom-changed" | "save-pending";
  readonly article?: XArticleProgress;
  readonly activeHandle?: string;
  readonly reopenUrl?: string;
  readonly existingDraftUrl?: string;
}

export interface XAccountMenuRequest {
  readonly switchTo?: string;
  readonly earlyLogin?: boolean;
}

export interface XAccountMenuResult {
  readonly signedIn: boolean;
  readonly accounts: readonly BrowserDiscoveredAccount[];
  readonly switching: boolean;
  readonly previousHandle?: string;
  readonly needsHome?: boolean;
}
