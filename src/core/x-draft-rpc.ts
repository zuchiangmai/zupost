import type { CityIdentitySession, CitySchedulableAccount } from "../contracts/composer.ts";
import type { ExtensionRequest } from "../contracts/messages.ts";
import { X_HANDLE, normalizeHandle } from "./channel-settings.ts";
import { isRecord } from "./city-bridge-parser.ts";
import { cityScopeKey, sameCityScope } from "./city-scope.ts";
import { withDeadline } from "./scripting-deadline.ts";

export interface XDraftMedia {
  readonly cid: string;
  readonly mime: string;
  readonly bytesBase64?: string;
  readonly alt?: string;
}

export type XDraftBlock =
  | { readonly kind: "heading" | "paragraph" | "quote"; readonly text: string; readonly html?: string }
  | { readonly kind: "image"; readonly media: XDraftMedia; readonly caption?: string };

export interface XDraftRequest {
  readonly cityHost: string;
  readonly cityDid: string;
  readonly viewerDid: string;
  readonly sourceId: string;
  readonly target: {
    readonly platform: "x";
    readonly owner: "me" | "city" | "delegated";
    readonly account: string;
    readonly holder?: string;
  };
  readonly expectedHandle: string;
  readonly article: {
    readonly title: string;
    readonly lead?: string;
    readonly cover?: XDraftMedia;
    readonly blocks: readonly XDraftBlock[];
  };
}

export interface XDraftReceipt {
  readonly id: string;
  readonly url: string;
  readonly handle: string;
  readonly account: string;
}

export class XDraftNotSent extends Error {
  override readonly name = "XDraftNotSent";
}

export const DRAFT_WAIT_MS = 180_000;
export const UNCONFIRMED_DRAFT = "Check X Drafts before trying again. The save was not confirmed.";

type Route = Omit<XDraftRequest, "article">;

function isRoute(raw: unknown): raw is Route {
  if (!isRecord(raw) || !isRecord(raw.target)) return false;
  const { target } = raw;
  return (
    typeof raw.cityHost === "string" &&
    typeof raw.cityDid === "string" &&
    typeof raw.viewerDid === "string" &&
    typeof raw.sourceId === "string" &&
    !!raw.sourceId.trim() &&
    typeof raw.expectedHandle === "string" &&
    X_HANDLE.test(raw.expectedHandle) &&
    target.platform === "x" &&
    typeof target.account === "string" &&
    !!target.account.trim() &&
    (target.owner === "delegated"
      ? typeof target.holder === "string" && !!target.holder.trim()
      : (target.owner === "me" || target.owner === "city") && target.holder === undefined)
  );
}

const handle = (raw: string | undefined) => normalizeHandle(raw).toLowerCase();

export function matchesDraftRoute(
  current:
    | { readonly session: CityIdentitySession; readonly schedulableAccounts?: readonly CitySchedulableAccount[] }
    | undefined,
  route: unknown,
): route is Route {
  if (!current?.session.xDraftApi || !isRoute(route) || !sameCityScope(current.session, route)) return false;
  const accounts = current.schedulableAccounts?.filter(
    (account) =>
      account.platform === "x" &&
      account.id === route.target.account &&
      account.owner === route.target.owner &&
      account.holder === route.target.holder,
  );
  return accounts?.length === 1 && handle(accounts[0]?.handle) === handle(route.expectedHandle);
}

export function verifiedDraftReceipt(req: XDraftRequest, data: unknown): XDraftReceipt {
  if (
    !isRecord(data) ||
    typeof data.id !== "string" ||
    !/^[1-9]\d*$/.test(data.id) ||
    data.url !== `https://x.com/compose/articles/edit/${data.id}` ||
    typeof data.handle !== "string" ||
    !X_HANDLE.test(data.handle) ||
    handle(data.handle) !== handle(req.expectedHandle) ||
    data.account !== req.target.account
  ) {
    throw new Error(UNCONFIRMED_DRAFT);
  }
  return { id: data.id, url: data.url, handle: data.handle, account: data.account };
}

export async function saveCityXDraft(req: XDraftRequest): Promise<XDraftReceipt> {
  if (
    !isRoute(req) ||
    !cityScopeKey(req) ||
    !req.article.title.trim() ||
    !req.article.blocks.length ||
    typeof chrome === "undefined" ||
    !chrome.runtime?.id
  ) {
    throw new XDraftNotSent("Reconnect the selected X account and check the article.");
  }
  const message = { type: "SAVE_X_DRAFT", req, expires: Date.now() + 45_000 } satisfies ExtensionRequest;
  let response: unknown;
  try {
    response = await withDeadline(
      chrome.runtime.sendMessage(message),
      DRAFT_WAIT_MS + 30_000,
      new Error(UNCONFIRMED_DRAFT),
    );
  } catch {
    throw new Error(UNCONFIRMED_DRAFT);
  }
  if (!isRecord(response)) throw new Error(UNCONFIRMED_DRAFT);
  if (response.ok !== true) {
    const error = typeof response.error === "string" && response.error ? response.error : UNCONFIRMED_DRAFT;
    if (response.notSent === true) throw new XDraftNotSent(error);
    throw new Error(error);
  }
  return verifiedDraftReceipt(req, response.draft);
}
