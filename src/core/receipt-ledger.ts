import type {
  ChannelOverride,
  CityPostedNote,
  CityPostedReceipt,
  TargetEdition,
  UpsertReceiptRequest,
} from "../contracts/composer.ts";

import { cityScopeKey, sameCityScope, type CityScope } from "./city-scope.ts";

export interface StoredLocalReceipt extends UpsertReceiptRequest {
  readonly noteKey: string;
  readonly pending?: boolean;
}

interface ReceiptResult {
  readonly noteKey: string;
  readonly receiptCount: number;
}

export function visibleReceipts(
  entries: readonly StoredLocalReceipt[],
  session?: CityScope,
): readonly StoredLocalReceipt[] {
  return entries.filter((entry) => sameCityScope(entry, session) ||
    (!session?.viewerDid && !entry.cityDid && (!entry.viewerDid || entry.viewerDid === "did:zu:local")));
}

async function digest(input: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function receiptEdition(edition: TargetEdition, override?: ChannelOverride) {
  const { lang, revision, work, sourceRefs, creator, creditText } = edition;
  const content = JSON.stringify([
    work, sourceRefs, creator, creditText,
    override?.title, override?.lead, override?.bodyHtml, override?.segments, override?.tags,
    override?.excludedCids, override?.extraAssets, override?.deckPdf,
  ], (key, value) => key === "source" || key === "aspectCrops" ? undefined : value);
  return { lang, revision, contentDigest: await digest(content) };
}

async function stableNoteKey(req: UpsertReceiptRequest): Promise<string> {
  const { cityDid, viewerDid, draftId, edition } = req;
  if (!edition && req.noteKey) return req.noteKey;
  const identity = edition
    ? [cityDid, viewerDid, draftId, req.owner, req.entityId, edition.lang, edition.revision, edition.contentDigest]
    : [cityDid, viewerDid, draftId];
  return "zupost-" + await digest(JSON.stringify(identity));
}

export function createReceiptLedger(deps: {
  read(): Promise<readonly StoredLocalReceipt[]>;
  write(list: readonly StoredLocalReceipt[]): Promise<void>;
  deliver(entry: StoredLocalReceipt): Promise<ReceiptResult | null>;
}) {
  let queued = Promise.resolve();
  function serialize<T>(task: () => Promise<T>): Promise<T> {
    const next = queued.then(task);
    queued = next.then(() => {}, () => {});
    return next;
  }

  async function send(list: StoredLocalReceipt[], index: number): Promise<ReceiptResult | null> {
    const entry = list[index];
    if (!entry?.pending || !cityScopeKey(entry)) return null;
    const result = await deps.deliver(entry).catch(() => null);
    if (result?.noteKey !== entry.noteKey || !Number.isSafeInteger(result.receiptCount) || result.receiptCount < 1) return null;
    list[index] = { ...entry, pending: false };
    await deps.write(list);
    return result;
  }

  return {
    record(req: UpsertReceiptRequest): Promise<ReceiptResult> {
      return serialize(async () => {
        const noteKey = await stableNoteKey(req);
        const list = [...await deps.read()];
        const matches = (entry: StoredLocalReceipt) => entry.noteKey === noteKey &&
          entry.cityHost === req.cityHost && entry.cityDid === req.cityDid && entry.viewerDid === req.viewerDid;
        let index = list.findIndex((entry) => matches(entry) &&
          entry.channel === req.channel && entry.publishedUrl === req.publishedUrl);
        if (index < 0) {
          index = list.push({ ...req, noteKey, pending: Boolean(cityScopeKey(req)) }) - 1;
          await deps.write(list);
        }
        return await send(list, index) ?? { noteKey, receiptCount: list.filter(matches).length };
      });
    },
    retry(session: CityScope): Promise<readonly StoredLocalReceipt[]> {
      return serialize(async () => {
        const entries = [...await deps.read()];
        for (const [index, entry] of entries.entries()) {
          if (entry.pending && sameCityScope(session, entry)) await send(entries, index);
        }
        return visibleReceipts(entries, session);
      });
    },
  };
}

export function mergeLocalReceiptsIntoPosted(
  cityPosted: readonly CityPostedNote[],
  localReceipts: readonly StoredLocalReceipt[],
): readonly CityPostedNote[] {
  if (localReceipts.length === 0) return cityPosted;

  const byKey = new Map<string, CityPostedNote>();
  for (const item of cityPosted) {
    byKey.set(item.key, item);
  }

  for (const rec of localReceipts) {
    const key = rec.noteKey || `note-${rec.draftId}`;
    const existing = byKey.get(key);
    const receiptEntry: CityPostedReceipt = {
      platform: rec.channel,
      ...(rec.pending ? { pending: true } : {}),
      url: rec.publishedUrl,
      ...(rec.activeHandle ? { handle: rec.activeHandle } : {}),
      owner: rec.owner,
    };

    if (!existing) {
      byKey.set(key, {
        key,
        at: rec.publishedAt,
        title: rec.title || "Published Post",
        excerpt: rec.excerpt || "",
        ...(rec.workKind ? { workKind: rec.workKind } : {}),
        ...(rec.creator?.length ? { creator: rec.creator } : {}),
        ...(rec.creditText ? { creditText: rec.creditText } : {}),
        ...(rec.entityId ? { entityId: rec.entityId } : {}),
        ...(rec.eventId ? { eventId: rec.eventId } : {}),
        ...(rec.sourceRefs && rec.sourceRefs.length > 0 ? { fromRefs: rec.sourceRefs } : {}),
        receipts: [receiptEntry],
      });
      continue;
    }

    const hasReceipt = existing.receipts.some(
      (r) => r.platform === receiptEntry.platform && r.url === receiptEntry.url,
    );
    const mergedRefs = new Set<string>([
      ...(existing.fromRefs ?? []),
      ...(rec.sourceRefs ?? []),
    ]);

    byKey.set(key, {
      ...existing,
      at: Math.max(existing.at, rec.publishedAt),
      title: existing.title || rec.title || "Published Post",
      excerpt: existing.excerpt || rec.excerpt || "",
      ...(existing.workKind ?? rec.workKind ? { workKind: existing.workKind ?? rec.workKind } : {}),
      ...(existing.creator ?? rec.creator ? { creator: existing.creator ?? rec.creator } : {}),
      ...(existing.creditText ?? rec.creditText ? { creditText: existing.creditText ?? rec.creditText } : {}),
      ...(existing.entityId || rec.entityId ? { entityId: existing.entityId ?? rec.entityId } : {}),
      ...(mergedRefs.size > 0 ? { fromRefs: [...mergedRefs] } : {}),
      receipts: hasReceipt
        ? existing.receipts.map((r) => r.pending && !rec.pending &&
            r.platform === receiptEntry.platform && r.url === receiptEntry.url ? receiptEntry : r)
        : [...existing.receipts, receiptEntry],
    });
  }

  return [...byKey.values()].sort((a, b) => b.at - a.at);
}
