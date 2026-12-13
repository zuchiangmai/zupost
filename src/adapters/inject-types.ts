import type { BrowserDiscoveredAccount } from "../contracts/messages.ts";
import type { SerializedFileTransfer } from "../core/asset-resolver.ts";

export interface ArticleInjectPayload {
  readonly title: string;
  readonly lead?: string;
  readonly htmlContent: string;
  readonly plainText: string;
  readonly expectedHandle?: string;
  readonly destinationSubtarget?: string;
  readonly skipOpen?: boolean;
  readonly cover?: SerializedFileTransfer;
  readonly reverseFigures: ReadonlyArray<{
    readonly blockIndex: number;
    readonly file: SerializedFileTransfer;
  }>;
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
  readonly file: SerializedFileTransfer;
  readonly role: "cover" | "inline";
  readonly blockIndex?: number;
}

export interface InjectResult {
  readonly ok: boolean;
  readonly draftUrl: string;
  readonly detail?: string;
  readonly code?: "not-signed-in" | "account-mismatch" | "dom-changed";
  readonly activeHandle?: string;
  readonly reopenUrl?: string;
}

export interface XAccountMenuRequest {
  readonly switchTo?: string;
}

export interface XAccountMenuResult {
  readonly signedIn: boolean;
  readonly accounts: readonly BrowserDiscoveredAccount[];
  readonly switching: boolean;
}
