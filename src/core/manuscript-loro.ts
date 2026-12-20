import { LoroDoc, type Frontiers } from "loro-crdt";
import type {
  ChannelId,
  ChannelOverride,
  ChannelSyncMode,
  LoroFrontierRef,
} from "../contracts/composer.ts";

export interface StoredSuggestion {
  readonly id: string;
  readonly authorLabel: string;
  readonly kind: "replace-text" | "insert-figure";
  readonly summary: string;
  readonly targetText?: string;
  readonly proposedText?: string;
  readonly figureLabel?: string;
  readonly figureCid?: string;
  readonly createdAt: number;
}

export interface ManuscriptStateSnapshot {
  readonly title: string;
  readonly subtitle?: string;
  readonly lead: string;
  readonly eventId: string;
  readonly noteKey: string;
  readonly bodyMarkdown: string;
  readonly overrides: Readonly<Record<ChannelId, ChannelOverride>>;
  readonly suggestions: readonly StoredSuggestion[];
  readonly frontiers: readonly LoroFrontierRef[];
}

function serializeFrontiers(frontiers: Frontiers): readonly LoroFrontierRef[] {
  return frontiers.map((op) => ({
    peer: String(op.peer),
    counter: op.counter,
  }));
}

function parseJsonSafe<T>(raw: unknown): T | undefined {
  if (typeof raw !== "string" || !raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

export class ManuscriptLoroStore {
  readonly doc: LoroDoc;

  constructor(initialBytes?: Uint8Array) {
    this.doc = new LoroDoc();
    if (initialBytes && initialBytes.byteLength > 0) {
      this.doc.import(initialBytes);
    }
  }

  setMeta(patch: {
    readonly title?: string;
    readonly subtitle?: string;
    readonly lead?: string;
    readonly eventId?: string;
    readonly noteKey?: string;
  }): void {
    const meta = this.doc.getMap("meta");
    if (patch.title !== undefined) meta.set("title", patch.title);
    if (patch.subtitle !== undefined) meta.set("subtitle", patch.subtitle);
    if (patch.lead !== undefined) meta.set("lead", patch.lead);
    if (patch.eventId !== undefined) meta.set("eventId", patch.eventId);
    if (patch.noteKey !== undefined) meta.set("noteKey", patch.noteKey);
    this.doc.commit();
  }

  setBodyText(nextText: string): void {
    const body = this.doc.getText("body");
    const current = body.toString();
    if (current === nextText) return;
    if (current.length > 0) {
      body.delete(0, current.length);
    }
    if (nextText.length > 0) {
      body.insert(0, nextText);
    }
    this.doc.commit();
  }

  setChannelOverride(channel: ChannelId, patch: Omit<ChannelOverride, "mode" | "baseFrontiers">): void {
    const overrides = this.doc.getMap("overrides");
    const next: ChannelOverride = {
      ...patch,
      mode: "customized",
      baseFrontiers: this.getFrontiers(),
    };
    overrides.set(channel, JSON.stringify(next));
    this.doc.commit();
  }

  resetChannelOverride(channel: ChannelId): void {
    const overrides = this.doc.getMap("overrides");
    overrides.delete(channel);
    this.doc.commit();
  }

  getChannelSyncMode(channel: ChannelId): ChannelSyncMode {
    const overrides = this.doc.getMap("overrides");
    const parsed = parseJsonSafe<ChannelOverride>(overrides.get(channel));
    return parsed?.mode === "customized" ? "customized" : "synced";
  }

  proposeSuggestion(suggestion: StoredSuggestion): void {
    const list = this.doc.getList("suggestions");
    list.push(JSON.stringify(suggestion));
    this.doc.commit();
  }

  resolveSuggestion(id: string, accept: boolean): StoredSuggestion | undefined {
    const list = this.doc.getList("suggestions");
    const rawItems = list.toArray();
    for (let i = 0; i < rawItems.length; i += 1) {
      const parsed = parseJsonSafe<StoredSuggestion>(rawItems[i]);
      if (parsed && parsed.id === id) {
        list.delete(i, 1);
        if (accept && parsed.proposedText) {
          const body = this.doc.getText("body");
          const current = body.toString();
          if (parsed.targetText && current.includes(parsed.targetText)) {
            const idx = current.indexOf(parsed.targetText);
            body.delete(idx, parsed.targetText.length);
            body.insert(idx, parsed.proposedText);
          } else {
            const prefix = current.length > 0 ? "\n\n" : "";
            body.insert(current.length, `${prefix}${parsed.proposedText}`);
          }
        }
        this.doc.commit();
        return parsed;
      }
    }
    return undefined;
  }

  getFrontiers(): readonly LoroFrontierRef[] {
    return serializeFrontiers(this.doc.oplogFrontiers());
  }

  exportSnapshot(): Uint8Array {
    return this.doc.export({ mode: "snapshot" });
  }

  exportUpdate(): Uint8Array {
    return this.doc.export({ mode: "update" });
  }

  importUpdate(bytes: Uint8Array): void {
    if (bytes.byteLength === 0) return;
    this.doc.import(bytes);
  }

  fork(): ManuscriptLoroStore {
    return new ManuscriptLoroStore(this.exportSnapshot());
  }

  snapshot(): ManuscriptStateSnapshot {
    const meta = this.doc.getMap("meta");
    const body = this.doc.getText("body");
    const overridesMap = this.doc.getMap("overrides");
    const overridesObj: Record<ChannelId, ChannelOverride> = {};
    for (const [key, value] of overridesMap.entries()) {
      const parsed = parseJsonSafe<ChannelOverride>(value);
      if (parsed) overridesObj[key] = parsed;
    }
    const suggestionsList = this.doc.getList("suggestions");
    const suggestions: StoredSuggestion[] = [];
    for (const raw of suggestionsList.toArray()) {
      const parsed = parseJsonSafe<StoredSuggestion>(raw);
      if (parsed) suggestions.push(parsed);
    }
    const titleVal = meta.get("title");
    const subtitleVal = meta.get("subtitle");
    const leadVal = meta.get("lead");
    const eventVal = meta.get("eventId");
    const noteVal = meta.get("noteKey");
    return {
      title: typeof titleVal === "string" ? titleVal : "",
      ...(typeof subtitleVal === "string" && subtitleVal ? { subtitle: subtitleVal } : {}),
      lead: typeof leadVal === "string" ? leadVal : "",
      eventId: typeof eventVal === "string" ? eventVal : "",
      noteKey: typeof noteVal === "string" ? noteVal : "",
      bodyMarkdown: body.toString(),
      overrides: overridesObj,
      suggestions,
      frontiers: this.getFrontiers(),
    };
  }
}
