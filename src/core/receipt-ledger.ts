import type {
  CityPostedNote,
  CityPostedReceipt,
  UpsertReceiptRequest,
} from "../contracts/composer.ts";

export interface StoredLocalReceipt extends UpsertReceiptRequest {
  readonly noteKey: string;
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
      ...(existing.entityId || rec.entityId ? { entityId: existing.entityId ?? rec.entityId } : {}),
      ...(mergedRefs.size > 0 ? { fromRefs: [...mergedRefs] } : {}),
      receipts: hasReceipt ? existing.receipts : [...existing.receipts, receiptEntry],
    });
  }

  return [...byKey.values()].sort((a, b) => b.at - a.at);
}
