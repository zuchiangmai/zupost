import type {
  AspectSlot,
  AssetRef,
  AssetSource,
  CityArticleBlock,
  CityArticleTextMark,
  CityBridgeBundle,
  CityAgentContribution,
  CityContributions,
  CityCreatorCredit,
  CityDeckSection,
  CityDraftSummary,
  CityDraftTarget,
  CityEchoMetrics,
  CityEchoPlatformMetric,
  CityEntityOption,
  CityEventOption,
  CityIdentitySession,
  CityInlineMarkType,
  CityManuscript,
  CityMaterialItem,
  CityPostedNote,
  CityPostedReceipt,
  CitySchedulableAccount,
  CitySchedulablePlatform,
  CityWorkKind,
  OverseasChannelId,
} from "../contracts/composer.ts";
import { V1_OVERSEAS_CHANNELS } from "../contracts/composer.ts";
import { sameCityScope } from "./city-scope.ts";
import type { StoredSuggestion } from "./manuscript-loro.ts";
import type { StudioHandoffState } from "../contracts/messages.ts";

const VALID_ASPECT_SLOTS: ReadonlySet<string> = new Set([
  "1:1",
  "4:5",
  "16:9",
  "1.91:1",
  "9:16",
  "2.35:1",
]);

function isAspectSlot(val: string): val is AspectSlot {
  return VALID_ASPECT_SLOTS.has(val);
}

export function isRecord(val: unknown): val is Readonly<Record<string, unknown>> {
  return typeof val === "object" && val !== null;
}

export function parseWorkKind(raw: unknown): CityWorkKind | undefined {
  if (
    raw === "replay" ||
    raw === "recap" ||
    raw === "article" ||
    raw === "transcript" ||
    raw === "text"
  ) {
    return raw;
  }
  return undefined;
}

function safeMarkHref(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || /[\s\u0000-\u001f]/.test(trimmed)) return undefined;
  if (/^(?:https?:\/\/|mailto:|\/(?!\/))/i.test(trimmed)) return trimmed;
  return undefined;
}

function normalizeInlineMarkType(raw: unknown): CityInlineMarkType | undefined {
  if (typeof raw !== "string") return undefined;
  const low = raw.trim().toLowerCase();
  if (low === "bold" || low === "strong" || low === "b") return "bold";
  if (low === "italic" || low === "em" || low === "i") return "italic";
  if (low === "code") return "code";
  if (low === "link" || low === "a") return "link";
  return undefined;
}

function splitsCodePoint(text: string, offset: number): boolean {
  return (text.codePointAt(offset - 1) ?? 0) > 0xffff;
}

export function parseArticleMark(raw: unknown, text: string): CityArticleTextMark | null {
  if (!isRecord(raw)) return null;
  const start: unknown = Array.isArray(raw) ? raw[0] : raw.start;
  const end: unknown = Array.isArray(raw) ? raw[1] : raw.end;
  if (
    typeof start !== "number" ||
    typeof end !== "number" ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end <= start ||
    end > text.length ||
    splitsCodePoint(text, start) ||
    splitsCodePoint(text, end)
  ) return null;

  const type = Array.isArray(raw)
    ? raw.length === 2 ? "bold" : normalizeInlineMarkType(raw[2])
    : normalizeInlineMarkType(raw.type ?? raw.kind ?? (raw.href !== undefined || raw.url !== undefined ? "link" : "bold"));
  if (!type) return null;
  if (type !== "link") return { start, end, type };
  const href = safeMarkHref(Array.isArray(raw)
    ? raw[3]
    : raw.href ?? raw.url ?? (isRecord(raw.attrs) ? raw.attrs.href : undefined));
  return href ? { start, end, type, href } : null;
}

function isValidHttpCreditUrl(raw: string): boolean {
  if (!/^https?:\/\/[^/?#\s@\\]+(?:[/?#][^\s\\]*)?$/i.test(raw)) return false;
  try {
    const parsed = new URL(raw);
    return Boolean(parsed.hostname) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export function parseCreatorCredit(raw: unknown): CityCreatorCredit | null {
  if (!isRecord(raw)) return null;
  const did = typeof raw.did === "string" && raw.did.trim() ? raw.did.trim().slice(0, 512) : undefined;
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 160) : undefined;
  const handle =
    typeof raw.handle === "string" && raw.handle.trim()
      ? raw.handle.trim().replace(/^@+/, "").slice(0, 160)
      : undefined;
  if (!did && !name && !handle) return null;
  const type = raw.type === "Person" || raw.type === "Organization" ? raw.type : undefined;
  const roleName =
    typeof raw.roleName === "string" && raw.roleName.trim() ? raw.roleName.trim().slice(0, 160) : undefined;
  const explicitRole =
    typeof raw.role === "string" && raw.role.trim() ? raw.role.trim().slice(0, 160) : undefined;
  const role = explicitRole ?? roleName;
  const url = typeof raw.url === "string" && raw.url.trim() ? raw.url.trim().slice(0, 2000) : undefined;
  return {
    ...(did ? { did } : {}),
    ...(name ? { name } : {}),
    ...(type ? { type } : {}),
    ...(role ? { role } : {}),
    ...(roleName ? { roleName } : {}),
    ...(url && isValidHttpCreditUrl(url) ? { url } : {}),
    ...(handle ? { handle } : {}),
  };
}

export interface CityCreditContext {
  readonly cityDid?: string;
  readonly cityName?: string;
  readonly cityNames?: readonly string[];
}

const DEFAULT_CITY_CREDIT_LABELS: ReadonlySet<string> = new Set([
  "zuchiangmai",
  "zuzaluchiangmai",
]);

function normalizeCityCreditLabel(raw: string): string {
  return raw.trim().toLowerCase().replace(/^@+/, "").replace(/[\s._-]+/g, "");
}

function resolveCityCreditLabels(cityCtx?: CityCreditContext): ReadonlySet<string> {
  const labels = new Set<string>(DEFAULT_CITY_CREDIT_LABELS);
  if (cityCtx?.cityName?.trim()) {
    const norm = normalizeCityCreditLabel(cityCtx.cityName);
    if (norm) labels.add(norm);
  }
  for (const name of cityCtx?.cityNames ?? []) {
    const norm = normalizeCityCreditLabel(name);
    if (norm) labels.add(norm);
  }
  return labels;
}

function isCityCreditLabel(raw: string | undefined, cityCtx?: CityCreditContext): boolean {
  if (!raw?.trim()) return false;
  const norm = normalizeCityCreditLabel(raw);
  if (!norm) return false;
  return resolveCityCreditLabels(cityCtx).has(norm);
}

function isCitySelfCredit(credit: CityCreatorCredit, cityCtx?: CityCreditContext): boolean {
  const cityDid = cityCtx?.cityDid?.trim();
  if (cityDid && credit.did && credit.did.trim() === cityDid) return true;
  const labels = resolveCityCreditLabels(cityCtx);
  if (credit.name && labels.has(normalizeCityCreditLabel(credit.name))) return true;
  if (credit.handle && labels.has(normalizeCityCreditLabel(credit.handle))) return true;
  return false;
}

export function cityCreditContextFromSession(
  session?: Pick<CityIdentitySession, "cityDid" | "cityHost" | "activeEntityKind" | "activeEntityName">,
  entities?: readonly CityEntityOption[],
): CityCreditContext | undefined {
  if (!session && (!entities || entities.length === 0)) return undefined;
  const cityDid = session?.cityDid?.trim() || undefined;
  const names: string[] = [];
  if (session?.activeEntityKind === "city" && session.activeEntityName.trim()) {
    names.push(session.activeEntityName.trim());
  }
  const cityEntities = (entities ?? []).filter((e) => e.kind === "city");
  for (const entity of cityEntities) {
    if (
      entity.name.trim() &&
      (entity.id.startsWith("city:") || (cityDid && entity.id === cityDid) || cityEntities.length === 1)
    ) {
      names.push(entity.name.trim());
    }
  }
  const uniqueNames = [...new Set(names)];
  if (!cityDid && uniqueNames.length === 0) return undefined;
  return {
    ...(cityDid ? { cityDid } : {}),
    ...(uniqueNames[0] ? { cityName: uniqueNames[0] } : {}),
    ...(uniqueNames.length > 0 ? { cityNames: uniqueNames } : {}),
  };
}

function parsePeople(raw: unknown, cityCtx?: CityCreditContext): CityCreatorCredit[] {
  const seen = new Set<string>();
  const creator: CityCreatorCredit[] = [];
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (creator.length >= 50) break;
      const parsed = parseCreatorCredit(entry);
      if (!parsed || isCitySelfCredit(parsed, cityCtx)) continue;
      const key = JSON.stringify([
        parsed.did ?? "",
        parsed.name ?? "",
        parsed.type ?? "",
        parsed.role ?? "",
        parsed.url ?? "",
        parsed.handle ?? "",
      ]);
      if (seen.has(key)) continue;
      seen.add(key);
      creator.push(parsed);
    }
  }
  return creator;
}

function parseAgent(raw: unknown, cityCtx?: CityCreditContext): CityAgentContribution | undefined {
  if (!isRecord(raw)) return;
  const field = (v: unknown, limit: number) => typeof v === "string" ? v.trim().slice(0, limit) : "";
  const name = field(raw.name, 160);
  const model = field(raw.model, 512);
  const roleName = field(raw.roleName, 160);
  const url = field(raw.url, 2000);
  if (!roleName || (!name && !model) || (url && !isValidHttpCreditUrl(url))) return;
  const rawPerson = parseCreatorCredit(raw.operator);
  if (raw.operator !== undefined && !rawPerson?.did && !rawPerson?.name) return;
  const person = rawPerson && !isCitySelfCredit(rawPerson, cityCtx) ? rawPerson : null;
  let partners: string[] | undefined;
  if (raw.with !== undefined) {
    if (
      !Array.isArray(raw.with) ||
      !raw.with.length ||
      raw.with.length > 150 ||
      raw.with.some((p) => typeof p !== "string" || !p.startsWith("did:") || p.length > 512) ||
      new Set(raw.with).size !== raw.with.length
    ) {
      return;
    }
    const cityDid = cityCtx?.cityDid?.trim();
    const filtered = raw.with.filter((p): p is string => typeof p === "string" && (!cityDid || p !== cityDid));
    if (filtered.length > 0) partners = filtered;
  }
  const { role, roleName: label, handle, ...operator } = person ?? {};
  return {
    roleName, ...(name ? { name } : {}), ...(model ? { model } : {}), ...(url ? { url } : {}),
    ...(person ? { operator } : {}), ...(partners ? { with: partners } : {}),
  };
}

export function parseCreatorCredits(
  raw: unknown,
  cityCtx?: CityCreditContext,
): CityContributions & {
  readonly creator?: readonly CityCreatorCredit[];
  readonly creditText?: string;
} {
  if (!isRecord(raw)) return {};
  const creator = parsePeople(raw.creator, cityCtx);
  const contributor = parsePeople(raw.contributor, cityCtx);
  const translator = parsePeople(raw.translator, cityCtx);
  const agents = new Map<string, CityAgentContribution>();
  if (Array.isArray(raw.agent)) {
    for (const item of raw.agent) {
      const parsed = parseAgent(item, cityCtx);
      if (parsed) agents.set(JSON.stringify(parsed), parsed);
      if (agents.size === 50) break;
    }
  }
  const rawCreditText =
    typeof raw.creditText === "string" && raw.creditText.trim()
      ? raw.creditText.trim().slice(0, 2000)
      : undefined;
  const creditText = rawCreditText && !isCityCreditLabel(rawCreditText, cityCtx) ? rawCreditText : undefined;
  return {
    ...(creator.length > 0 ? { creator } : {}),
    ...(contributor.length ? { contributor } : {}),
    ...(translator.length ? { translator } : {}),
    ...(agents.size ? { agent: [...agents.values()] } : {}),
    ...(creditText ? { creditText } : {}),
  };
}

export interface WireCreatorCredit {
  readonly did?: string;
  readonly name?: string;
  readonly type?: "Person" | "Organization";
  readonly url?: string;
  readonly roleName?: string;
}

export function serializeWireCreators(
  creator: readonly CityCreatorCredit[] | undefined,
  cityCtx?: CityCreditContext,
): readonly WireCreatorCredit[] | undefined {
  if (!creator || creator.length === 0) return undefined;
  const seen = new Set<string>();
  const out: WireCreatorCredit[] = [];
  for (const item of creator) {
    if (out.length >= 50) break;
    if (isCitySelfCredit(item, cityCtx)) continue;
    const did = item.did?.trim() ? item.did.trim().slice(0, 512) : undefined;
    const fallbackName = item.handle?.trim() ? item.handle.trim().replace(/^@+/, "") : undefined;
    const rawName = item.name?.trim() || fallbackName;
    const name = rawName ? rawName.slice(0, 160) : undefined;
    if (!did && !name) continue;
    const type = item.type === "Person" || item.type === "Organization" ? item.type : undefined;
    const rawUrl = item.url?.trim();
    const url = rawUrl && isValidHttpCreditUrl(rawUrl) ? rawUrl.slice(0, 2000) : undefined;
    const rawRole = (item.roleName?.trim() || item.role?.trim()) ?? "";
    const roleName = rawRole ? rawRole.slice(0, 160) : undefined;
    const key = JSON.stringify([did, name, type, url, roleName]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...(did ? { did } : {}),
      ...(name ? { name } : {}),
      ...(type ? { type } : {}),
      ...(url ? { url } : {}),
      ...(roleName ? { roleName } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

function defaultExtensionForMime(mime: string): string {
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  if (mime === "application/pdf") return "pdf";
  if (mime === "audio/ogg") return "ogg";
  if (mime === "video/mp4") return "mp4";
  return "jpg";
}

export function parseHandles(raw: unknown): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  if (!isRecord(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

export function parseSession(raw: unknown): CityIdentitySession | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.cityHost !== "string" ||
    typeof raw.viewerDid !== "string" ||
    typeof raw.activeEntityId !== "string" ||
    typeof raw.activeEntityName !== "string"
  ) {
    return null;
  }
  return {
    cityHost: raw.cityHost,
    cityDid: typeof raw.cityDid === "string" ? raw.cityDid : "",
    viewerDid: raw.viewerDid,
    ...(typeof raw.viewerName === "string" && raw.viewerName ? { viewerName: raw.viewerName } : {}),
    activeEntityId: raw.activeEntityId,
    activeEntityKind: raw.activeEntityKind === "city" ? "city" : raw.activeEntityKind === "delegated" ? "delegated" : "me",
    activeEntityName: raw.activeEntityName,
    autoCredit: typeof raw.autoCredit === "boolean" ? raw.autoCredit : true,
    ...(raw.xDraftApi === true ? { xDraftApi: true } : {}),
    ...(typeof raw.aiAvailable === "boolean" ? { aiAvailable: raw.aiAvailable } : {}),
    expectedHandles: parseHandles(raw.expectedHandles),
  };
}

const VALID_SCHEDULABLE_PLATFORMS: ReadonlySet<string> = new Set([
  "x",
  "ins",
  "fb",
  "threads",
  "bsky",
  "farcaster",
]);

function isSchedulablePlatform(val: string): val is CitySchedulablePlatform {
  return VALID_SCHEDULABLE_PLATFORMS.has(val);
}

export function parseSchedulableAccount(raw: unknown): CitySchedulableAccount | null {
  if (!isRecord(raw) || typeof raw.platform !== "string" || !isSchedulablePlatform(raw.platform)) {
    return null;
  }
  if (typeof raw.id !== "string" || !raw.id.trim()) return null;
  const owner = raw.owner === "city" ? "city" : raw.owner === "delegated" ? "delegated" : raw.owner === "me" ? "me" : null;
  if (!owner) return null;
  const entityIds = Array.isArray(raw.entityIds)
    ? raw.entityIds.filter((x): x is string => typeof x === "string" && x.length > 0)
    : [];
  return {
    platform: raw.platform,
    id: raw.id.trim(),
    owner,
    ...(typeof raw.holder === "string" && raw.holder.trim() ? { holder: raw.holder.trim() } : {}),
    ...(typeof raw.handle === "string" && raw.handle.trim() ? { handle: raw.handle.trim() } : {}),
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : raw.id.trim(),
    entityIds,
  };
}

function normalizeSuggestionAuthorLabel(raw: unknown): string {
  if (typeof raw !== "string") return "Suggested edit";
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "City Editor") return "Suggested edit";
  if (trimmed === "City Archive") return "Archive";
  return trimmed;
}

export function parseStoredSuggestion(raw: unknown): StoredSuggestion | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id.trim()) return null;
  const kind = raw.kind === "replace-text" ? "replace-text" : raw.kind === "insert-figure" ? "insert-figure" : null;
  if (!kind || typeof raw.summary !== "string" || !raw.summary.trim()) return null;
  return {
    id: raw.id.trim(),
    authorLabel: normalizeSuggestionAuthorLabel(raw.authorLabel),
    kind,
    summary: raw.summary.trim(),
    ...(typeof raw.targetText === "string" && raw.targetText ? { targetText: raw.targetText } : {}),
    ...(typeof raw.proposedText === "string" && raw.proposedText ? { proposedText: raw.proposedText } : {}),
    ...(typeof raw.figureLabel === "string" && raw.figureLabel ? { figureLabel: raw.figureLabel } : {}),
    ...(typeof raw.figureCid === "string" && raw.figureCid ? { figureCid: raw.figureCid } : {}),
    createdAt: typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
  };
}

export function parseEntity(raw: unknown): CityEntityOption | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || typeof raw.name !== "string") return null;
  return {
    id: raw.id,
    kind: raw.kind === "city" ? "city" : raw.kind === "delegated" ? "delegated" : "me",
    name: raw.name,
    expectedHandles: parseHandles(raw.expectedHandles),
  };
}

export function parseEvent(raw: unknown): CityEventOption | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || typeof raw.title !== "string") return null;
  return {
    id: raw.id,
    title: raw.title,
    at: typeof raw.at === "number" ? raw.at : 0,
    ...(typeof raw.place === "string" && raw.place ? { place: raw.place } : {}),
  };
}

function resolvePageAssetUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  if (
    trimmed.startsWith("data:") ||
    trimmed.startsWith("blob:") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://")
  ) {
    return trimmed;
  }
  if (typeof window !== "undefined" && window.location?.origin) {
    if (trimmed.startsWith("/")) return `${window.location.origin}${trimmed}`;
    try {
      return new URL(trimmed, window.location.origin).href;
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

function parseAssetSource(raw: unknown, fallbackCid: string): AssetSource {
  const fallbackUrl = resolvePageAssetUrl(`/.well-known/pol-social/media/${fallbackCid}.jpg`);
  if (isRecord(raw)) {
    if (raw.kind === "url" && typeof raw.url === "string" && raw.url.length > 0) {
      return { kind: "url", url: resolvePageAssetUrl(raw.url) || fallbackUrl };
    }
    if (raw.kind === "stream" && typeof raw.streamId === "string" && raw.streamId.length > 0) {
      return { kind: "stream", streamId: raw.streamId };
    }
    if (raw.kind === "inline" && raw.bytes instanceof Uint8Array) {
      return { kind: "inline", bytes: raw.bytes };
    }
  }
  return { kind: "url", url: fallbackUrl };
}

function parseAspectCrops(raw: unknown): Readonly<Partial<Record<AspectSlot, AssetSource>>> | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Partial<Record<AspectSlot, AssetSource>> = {};
  let count = 0;
  for (const [slot, val] of Object.entries(raw)) {
    if (!isAspectSlot(slot) || !isRecord(val)) continue;
    if (val.kind === "url" && typeof val.url === "string" && val.url.length > 0) {
      out[slot] = { kind: "url", url: val.url };
      count += 1;
    } else if (val.kind === "inline" && val.bytes instanceof Uint8Array) {
      out[slot] = { kind: "inline", bytes: val.bytes };
      count += 1;
    }
  }
  return count > 0 ? out : undefined;
}

export function parseAsset(raw: unknown): AssetRef | undefined {
  if (!isRecord(raw) || typeof raw.cid !== "string" || raw.cid.length === 0 || typeof raw.mime !== "string" || raw.mime.length === 0) {
    return undefined;
  }
  const name =
    typeof raw.name === "string" && raw.name.length > 0
      ? raw.name
      : `${raw.cid}.${defaultExtensionForMime(raw.mime)}`;
  const aspectCrops = parseAspectCrops(raw.aspectCrops);
  return {
    cid: raw.cid,
    ...(typeof raw.alt === "string" && raw.alt.trim() ? { alt: raw.alt } : {}),
    name,
    mime: raw.mime,
    size: typeof raw.size === "number" && Number.isFinite(raw.size) ? raw.size : 0,
    ...(typeof raw.width === "number" && Number.isFinite(raw.width) ? { width: raw.width } : {}),
    ...(typeof raw.height === "number" && Number.isFinite(raw.height) ? { height: raw.height } : {}),
    origin: raw.origin === "pod" ? "pod" : raw.origin === "local" ? "local" : "archive",
    ...(typeof raw.fromRef === "string" && raw.fromRef.length > 0 ? { fromRef: raw.fromRef } : {}),
    ...(typeof raw.credit === "string" && raw.credit.length > 0 ? { credit: raw.credit } : {}),
    source: parseAssetSource(raw.source, raw.cid),
    ...(aspectCrops ? { aspectCrops } : {}),
  };
}

export const parseAssetRef = parseAsset;

export function parseDeckSection(raw: unknown): CityDeckSection | null {
  if (!isRecord(raw) || typeof raw.slide !== "number" || !Number.isFinite(raw.slide)) {
    return null;
  }
  const paragraphs = Array.isArray(raw.paragraphs)
    ? raw.paragraphs.filter((p): p is string => typeof p === "string")
    : undefined;
  const hasText = typeof raw.text === "string";
  if (!hasText && (!paragraphs || paragraphs.length === 0)) {
    return null;
  }
  const text = hasText ? String(raw.text) : (paragraphs ?? []).join("\n\n");
  const timeMs =
    typeof raw.timeMs === "number" && Number.isFinite(raw.timeMs)
      ? raw.timeMs
      : typeof raw.t === "number" && Number.isFinite(raw.t)
        ? raw.t
        : 0;
  const tVal = typeof raw.t === "number" && Number.isFinite(raw.t) ? raw.t : timeMs;
  return {
    slide: raw.slide,
    t: tVal,
    timeMs,
    text,
    ...(paragraphs && paragraphs.length > 0 ? { paragraphs } : {}),
    ...(typeof raw.imageCid === "string" && raw.imageCid.length > 0 ? { imageCid: raw.imageCid } : {}),
    ...(typeof raw.imageMime === "string" && raw.imageMime.length > 0 ? { imageMime: raw.imageMime } : {}),
  };
}

function parseArticleBlock(raw: unknown, manuscript = false): CityArticleBlock | null {
  if (!isRecord(raw)) return null;
  const { kind, text, level, caption, cite, slide, timeLabel, width } = raw;
  const isNote = kind === "note";
  if (
    kind !== "paragraph" &&
    !isNote &&
    kind !== "heading" &&
    kind !== "image" &&
    kind !== "quote" &&
    kind !== "divider"
  ) {
    return null;
  }
  const normalizedKind: CityArticleBlock["kind"] = isNote ? "paragraph" : kind;
  const assetCids = Array.isArray(raw.assetCids)
    ? raw.assetCids.filter((cid): cid is string => typeof cid === "string" && cid.trim().length > 0)
    : [];
  if (manuscript && Array.isArray(raw.assetCids) && assetCids.length !== raw.assetCids.length) return null;
  const validSlide = typeof slide === "number" && Number.isSafeInteger(slide) && slide > 0 ? slide : undefined;
  if (normalizedKind === "image" && !assetCids.length && validSlide === undefined && !manuscript) return null;
  if (normalizedKind !== "image" && normalizedKind !== "divider" && typeof text !== "string") return null;
  const parsedMarks =
    typeof text === "string" && Array.isArray(raw.marks)
      ? raw.marks
          .map((m) => parseArticleMark(m, text))
          .filter((m): m is CityArticleTextMark => m !== null)
      : [];
  const marks: readonly CityArticleTextMark[] =
    isNote && typeof text === "string" && text.length > 0 && !parsedMarks.some((m) => m.type === "italic" && m.start === 0 && m.end === text.length)
      ? [{ start: 0, end: text.length, type: "italic" }, ...parsedMarks]
      : parsedMarks;
  return {
    kind: normalizedKind,
    ...(typeof raw.alt === "string" ? { alt: raw.alt } : {}),
    ...(typeof text === "string" ? { text } : {}),
    ...(marks.length > 0 ? { marks } : {}),
    ...(typeof level === "number" && Number.isInteger(level) && level > 0 && level <= 3 ? { level } : {}),
    ...(typeof caption === "string" ? { caption } : {}),
    ...(typeof cite === "string" ? { cite } : {}),
    ...(validSlide !== undefined ? { slide: validSlide } : {}),
    ...(typeof timeLabel === "string" ? { timeLabel } : {}),
    ...(width === "wide" || width === "column" ? { width } : {}),
    ...(assetCids.length > 0 ? { assetCids } : {}),
    ...(raw.cover === true ? { cover: true } : {}),
  };
}

function parseDraftTargets(raw: unknown): readonly CityDraftTarget[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) return [];
  const targets: CityDraftTarget[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.platform !== "string" || !item.platform.trim() ||
      typeof item.account !== "string" || !item.account.trim() ||
      (item.owner !== "me" && item.owner !== "city" && item.owner !== "delegated") ||
      (item.holder !== undefined && (typeof item.holder !== "string" || !item.holder.trim()))) return [];
    targets.push({
      platform: item.platform,
      account: item.account,
      owner: item.owner,
      ...(item.holder ? { holder: item.holder } : {}),
    });
  }
  return targets;
}

export function parseManuscript(raw: unknown, cityCtx?: CityCreditContext): CityManuscript | null {
  if (!isRecord(raw)) return null;
  const rawBlocks = Array.isArray(raw.blocks)
    ? raw.blocks
    : Array.isArray(raw.articleBlocks)
      ? raw.articleBlocks
      : [];
  const blocks = rawBlocks
    .map((b) => parseArticleBlock(b, true))
    .filter((b): b is CityArticleBlock => b !== null);
  const title = typeof raw.title === "string" ? raw.title : "";
  const lead = typeof raw.lead === "string" ? raw.lead : "";
  if (blocks.length === 0 && !title.trim() && !lead.trim()) return null;
  const assets = Array.isArray(raw.assets)
    ? raw.assets.map(parseAssetRef).filter((a): a is AssetRef => a !== undefined)
    : undefined;
  const docAsset = parseAssetRef(raw.docAsset);
  const workKind = parseWorkKind(raw.workKind);
  const credits = parseCreatorCredits(raw, cityCtx);
  return {
    title,
    ...(typeof raw.subtitle === "string" ? { subtitle: raw.subtitle } : {}),
    lead,
    blocks,
    ...(assets !== undefined ? { assets } : {}),
    ...(workKind ? { workKind } : {}),
    ...credits,
  };
}

export function parseDraft(raw: unknown, cityCtx?: CityCreditContext): CityDraftSummary | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || raw.id.length === 0) return null;
  const targets = parseDraftTargets(raw.targets);
  const ids = raw.editionIds;
  if (ids !== undefined && (!Array.isArray(ids) || !ids.includes(raw.id) || ids.length > 256 ||
    ids.some((id) => typeof id !== "string" || !id.trim()) || new Set(ids).size !== ids.length)) return null;
  const locks: NonNullable<CityDraftSummary["targetEditions"]>[number][] = [];
  if (raw.targetEditions !== undefined) {
    if (!ids || !Array.isArray(raw.targetEditions) || !raw.targetEditions.length || raw.targetEditions.length > 256) return null;
    const used = new Set<string>();
    for (const row of raw.targetEditions) {
      const target = parseDraftTargets([row])?.[0];
      if (!target || !isRecord(row) || typeof row.draftId !== "string" || !ids.includes(row.draftId) ||
        typeof row.lang !== "string" || !/^[a-zA-Z][a-zA-Z0-9-]{0,34}$/.test(row.lang) ||
        typeof row.updatedAt !== "number" || !Number.isSafeInteger(row.updatedAt) || row.updatedAt < 0 ||
        (row.handle !== undefined && (typeof row.handle !== "string" || !row.handle.trim()))) return null;
      const key = JSON.stringify(target);
      if (used.has(key) || (targets && !targets.some((t) => JSON.stringify(t) === key))) return null;
      used.add(key);
      locks.push({ ...target, draftId: row.draftId, lang: row.lang, updatedAt: row.updatedAt,
        ...(row.handle ? { handle: row.handle } : {}) });
    }
  }
  const segments: { text: string; assetCids: string[] }[] = [];
  if (raw.segments !== undefined) {
    if (!Array.isArray(raw.segments)) return null;
    for (const part of raw.segments) {
      if (!isRecord(part) || typeof part.text !== "string" || !Array.isArray(part.assetCids)) return null;
      const cids = part.assetCids.filter((cid): cid is string => typeof cid === "string" && Boolean(cid.trim()));
      if (cids.length !== part.assetCids.length) return null;
      segments.push({ text: part.text, assetCids: cids });
    }
  }
  const workKind = parseWorkKind(raw.workKind);
  const credits = parseCreatorCredits(raw, cityCtx);
  const fromRefs = Array.isArray(raw.fromRefs)
    ? raw.fromRefs.filter((x): x is string => typeof x === "string" && x.length > 0)
    : undefined;
  const assetCids = Array.isArray(raw.assetCids)
    ? raw.assetCids.filter((x): x is string => typeof x === "string" && x.length > 0)
    : undefined;
  const deckSections = Array.isArray(raw.deckSections)
    ? raw.deckSections.map(parseDeckSection).filter((s): s is CityDeckSection => s !== null)
    : undefined;
  let deckArticles: Record<string, readonly CityDeckSection[]> | undefined;
  if (isRecord(raw.deckArticles)) {
    const parsedMap: Record<string, readonly CityDeckSection[]> = {};
    for (const [langKey, val] of Object.entries(raw.deckArticles)) {
      if (!Array.isArray(val)) continue;
      const secs = val.map(parseDeckSection).filter((s): s is CityDeckSection => s !== null);
      if (secs.length > 0) {
        parsedMap[langKey.trim() || "original"] = secs;
      }
    }
    if (Object.keys(parsedMap).length > 0) {
      deckArticles = parsedMap;
    }
  }
  let deckManuscripts: Record<string, CityManuscript> | undefined;
  if (raw.deckManuscripts !== undefined) {
    if (!isRecord(raw.deckManuscripts) || Array.isArray(raw.deckManuscripts)) return null;
    const parsedMs: Record<string, CityManuscript> = {};
    for (const [langKey, val] of Object.entries(raw.deckManuscripts)) {
      const ms = parseManuscript(val, cityCtx);
      if (ms) {
        parsedMs[langKey.trim() || "original"] = ms;
      }
    }
    if (Object.keys(parsedMs).length > 0) {
      deckManuscripts = parsedMs;
    }
  }
  let articleRefs: Record<string, string> | undefined;
  if (isRecord(raw.articleRefs)) {
    const refsMap: Record<string, string> = {};
    for (const [langKey, val] of Object.entries(raw.articleRefs)) {
      if (typeof val === "string" && val.trim()) {
        refsMap[langKey.trim() || "original"] = val.trim();
      }
    }
    if (Object.keys(refsMap).length > 0) {
      articleRefs = refsMap;
    }
  }
  const inferredLangKeys = [
    ...new Set([...Object.keys(deckArticles ?? {}), ...Object.keys(deckManuscripts ?? {})]),
  ];
  const articleLangs = Array.isArray(raw.articleLangs)
    ? raw.articleLangs.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    : inferredLangKeys.length > 0
      ? inferredLangKeys
      : undefined;
  const assets = Array.isArray(raw.assets)
    ? raw.assets.map(parseAssetRef).filter((a): a is AssetRef => a !== undefined)
    : undefined;
  const docAsset = parseAssetRef(raw.docAsset);
  const pairedDraftId =
    typeof raw.pairedDraftId === "string" && raw.pairedDraftId.trim().length > 0
      ? raw.pairedDraftId.trim()
      : undefined;
  const lang =
    typeof raw.lang === "string" && raw.lang.trim().length > 0
      ? raw.lang.trim()
      : undefined;

  const uniqueMediaCids = new Set(segments.flatMap((part) => part.assetCids));
  if (assets) {
    for (const a of assets) uniqueMediaCids.add(a.cid);
  }
  if (assetCids) {
    for (const c of assetCids) uniqueMediaCids.add(c);
  }
  if (deckSections) {
    for (const s of deckSections) {
      if (s.imageCid) uniqueMediaCids.add(s.imageCid);
    }
  }
  if (deckManuscripts) {
    for (const ms of Object.values(deckManuscripts)) {
      for (const a of ms.assets ?? []) uniqueMediaCids.add(a.cid);
      for (const b of ms.blocks) {
        for (const cid of b.assetCids ?? []) uniqueMediaCids.add(cid);
      }
    }
  }

  const articleBlocks = Array.isArray(raw.articleBlocks)
    ? raw.articleBlocks.map((b) => parseArticleBlock(b)).filter((b): b is CityArticleBlock => b !== null)
    : [];
  if (ids && (typeof raw.updatedAt !== "number" || !Number.isSafeInteger(raw.updatedAt) || raw.updatedAt < 0 ||
    (Array.isArray(raw.articleBlocks) && raw.articleBlocks.length !== articleBlocks.length))) return null;
  const primaryManuscript = deckManuscripts
    ? (lang ? deckManuscripts[lang] : undefined) ?? deckManuscripts.original ?? Object.values(deckManuscripts)[0]
    : undefined;
  const rawPlain = typeof raw.plainText === "string" ? raw.plainText : "";
  const plainText = rawPlain ||
    segments.map((part) => part.text).join("\n\n") ||
    articleBlocks.map((b) => b.text?.trim()).filter(Boolean).join("\n\n") ||
    primaryManuscript?.blocks.map((b) => b.text?.trim()).filter(Boolean).join("\n\n") ||
    deckSections?.map((s) => s.text.trim()).filter(Boolean).join("\n\n") || "";

  return {
    id: raw.id,
    ...(typeof raw.subtitle === "string" ? { subtitle: raw.subtitle } : {}),
    ...(ids ? { editionIds: ids } : {}),
    ...(locks.length ? { targetEditions: locks } : {}),
    ...(isRecord(raw.autoFill) &&
    typeof raw.autoFill.bot === "string" &&
    raw.autoFill.bot &&
    typeof raw.autoFill.source === "string" &&
    raw.autoFill.source &&
    typeof raw.autoFill.revision === "string" &&
    /^[a-f0-9]{64}$/.test(raw.autoFill.revision) &&
    typeof raw.autoFill.received === "number" &&
    Number.isSafeInteger(raw.autoFill.received) &&
    Array.isArray(raw.articleBlocks) &&
    raw.articleBlocks.length === articleBlocks.length
      ? {
          autoFill: {
            bot: raw.autoFill.bot,
            source: raw.autoFill.source,
            revision: raw.autoFill.revision,
            received: raw.autoFill.received,
          },
        }
      : {}),
    format: raw.format === "article" ? "article" : "short",
    ...(workKind ? { workKind } : {}),
    ...credits,
    title: typeof raw.title === "string" ? raw.title : "",
    lead: typeof raw.lead === "string" ? raw.lead : "",
    plainText,
    ...(typeof raw.entityId === "string" && raw.entityId.length > 0 ? { entityId: raw.entityId } : {}),
    ...(raw.owner === "me" || raw.owner === "city" || raw.owner === "delegated" ? { owner: raw.owner } : {}),
    ...(raw.origin === "draft" || raw.origin === "archive-deck" ? { origin: raw.origin } : {}),
    ...(typeof raw.eventId === "string" && raw.eventId.length > 0 ? { eventId: raw.eventId } : {}),
    ...(fromRefs && fromRefs.length > 0 ? { fromRefs } : {}),
    ...(deckSections && deckSections.length > 0 ? { deckSections } : {}),
    ...(deckArticles ? { deckArticles } : {}),
    ...(deckManuscripts ? { deckManuscripts } : {}),
    ...(articleLangs && articleLangs.length > 0 ? { articleLangs } : {}),
    ...(articleRefs ? { articleRefs } : {}),
    ...(raw.segments !== undefined ? { segments } : {}),
    ...(targets ? { targets } : {}),
    ...(assetCids ? { assetCids } : {}),
    ...(assets ? { assets } : {}),
    ...(docAsset ? { docAsset } : {}),
    ...(raw.edition === "story" || raw.edition === "manuscript" ? { edition: raw.edition } : {}),
    ...(lang ? { lang } : {}),
    ...(articleBlocks.length ? { articleBlocks } : {}),
    ...(pairedDraftId ? { pairedDraftId } : {}),
    mediaCount: typeof raw.mediaCount === "number" && Number.isFinite(raw.mediaCount) ? raw.mediaCount : uniqueMediaCids.size,
    updatedAt: typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
  };
}

function parseEchoMetrics(raw: unknown): CityEchoMetrics | undefined {
  if (!isRecord(raw)) return undefined;
  const platforms: CityEchoPlatformMetric[] = Array.isArray(raw.platforms)
    ? raw.platforms
        .filter((p): p is Readonly<Record<string, unknown>> => isRecord(p) && typeof p.platform === "string")
        .map((p) => ({
          platform: String(p.platform),
          ...(typeof p.url === "string" && p.url ? { url: p.url } : {}),
          ...(typeof p.handle === "string" && p.handle ? { handle: p.handle } : {}),
          views: typeof p.views === "number" && Number.isFinite(p.views) ? p.views : 0,
          eng: typeof p.eng === "number" && Number.isFinite(p.eng) ? p.eng : 0,
          replies: typeof p.replies === "number" && Number.isFinite(p.replies) ? p.replies : 0,
        }))
    : [];
  const totalViews =
    typeof raw.totalViews === "number" && Number.isFinite(raw.totalViews)
      ? raw.totalViews
      : typeof raw.ownViews === "number" && Number.isFinite(raw.ownViews)
        ? raw.ownViews
        : platforms.reduce((acc, p) => acc + p.views, 0);
  const totalEng =
    typeof raw.totalEng === "number" && Number.isFinite(raw.totalEng)
      ? raw.totalEng
      : typeof raw.ownEng === "number" && Number.isFinite(raw.ownEng)
        ? raw.ownEng
        : platforms.reduce((acc, p) => acc + p.eng, 0);
  const replyCount =
    typeof raw.replyCount === "number" && Number.isFinite(raw.replyCount)
      ? raw.replyCount
      : platforms.reduce((acc, p) => acc + p.replies, 0);
  const consensus =
    typeof raw.consensus === "string" && raw.consensus.trim()
      ? raw.consensus.trim()
      : isRecord(raw.liveSummary) && typeof raw.liveSummary.consensus === "string" && raw.liveSummary.consensus.trim()
        ? raw.liveSummary.consensus.trim()
        : undefined;
  if (totalViews === 0 && totalEng === 0 && replyCount === 0 && platforms.length === 0 && !consensus) {
    return undefined;
  }
  return {
    totalViews,
    totalEng,
    replyCount,
    ...(consensus ? { consensus } : {}),
    platforms,
  };
}

export function parsePosted(raw: unknown, cityCtx?: CityCreditContext): CityPostedNote | null {
  if (!isRecord(raw) || typeof raw.key !== "string") return null;
  const receipts: CityPostedReceipt[] = Array.isArray(raw.receipts)
    ? raw.receipts
        .filter((r): r is Readonly<Record<string, unknown>> => isRecord(r) && typeof r.platform === "string" && typeof r.url === "string")
        .map((r) => ({
          platform: String(r.platform),
          url: String(r.url),
          ...(r.pending === true ? { pending: true } : {}),
          ...(typeof r.handle === "string" ? { handle: r.handle } : {}),
          ...(r.owner === "city" || r.owner === "me" || r.owner === "delegated" ? { owner: r.owner } : {}),
        }))
    : [];
  const fromRefs = Array.isArray(raw.fromRefs) ? raw.fromRefs.filter((x): x is string => typeof x === "string") : undefined;
  const echo = parseEchoMetrics(raw.echo ?? raw.echoMetrics);
  const workKind = parseWorkKind(raw.workKind);
  const credits = parseCreatorCredits(raw, cityCtx);
  return {
    key: raw.key,
    at: typeof raw.at === "number" ? raw.at : 0,
    title: typeof raw.title === "string" ? raw.title : "Published",
    excerpt: typeof raw.excerpt === "string" ? raw.excerpt : "",
    ...(workKind ? { workKind } : {}),
    ...credits,
    ...(typeof raw.entityId === "string" && raw.entityId.length > 0 ? { entityId: raw.entityId } : {}),
    ...(typeof raw.eventId === "string" ? { eventId: raw.eventId } : {}),
    ...(fromRefs && fromRefs.length > 0 ? { fromRefs } : {}),
    receipts,
    ...(echo ? { echo } : {}),
  };
}

export function parseMaterial(raw: unknown, cityCtx?: CityCreditContext): CityMaterialItem | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== "string" || typeof raw.ref !== "string" || typeof raw.title !== "string") {
    return null;
  }
  const pool = raw.pool === "private" ? "private" : "archive";
  const hasDeckPages = typeof raw.deckPages === "number" && raw.deckPages > 0;
  const kind =
    raw.kind === "deck" ||
    raw.kind === "audio" ||
    raw.kind === "image" ||
    raw.kind === "video" ||
    raw.kind === "text" ||
    raw.kind === "link" ||
    raw.kind === "file"
      ? raw.kind === "file" && hasDeckPages
        ? "deck"
        : raw.kind
      : hasDeckPages
        ? "deck"
        : "text";
  const inlineQuotes = Array.isArray(raw.inlineQuotes)
    ? raw.inlineQuotes
        .filter((q): q is Readonly<Record<string, unknown>> => isRecord(q) && typeof q.text === "string" && typeof q.speaker === "string")
        .map((q) => ({
          speaker: String(q.speaker),
          timeMs: typeof q.timeMs === "number" ? q.timeMs : 0,
          ...(typeof q.timeLabel === "string" ? { timeLabel: q.timeLabel } : {}),
          text: String(q.text),
          ...(typeof q.marked === "boolean" ? { marked: q.marked } : {}),
        }))
    : undefined;
  const fallbackCid = typeof raw.cid === "string" ? raw.cid : typeof raw.fileCid === "string" ? raw.fileCid : undefined;
  const fallbackMime =
    typeof raw.mime === "string" ? raw.mime : typeof raw.fileMime === "string" ? raw.fileMime : "image/jpeg";
  const asset =
    parseAsset(raw.asset) ??
    (fallbackCid
      ? {
          cid: fallbackCid,
          name: raw.title || "media.jpg",
          mime: fallbackMime,
          size: typeof raw.size === "number" ? raw.size : 0,
          origin: pool === "private" ? "pod" : "archive",
          fromRef: raw.ref,
          source: {
            kind: "url",
            url: resolvePageAssetUrl(`/.well-known/pol-social/media/${fallbackCid}.jpg`),
          },
        }
      : undefined);
  const docAsset = parseAsset(raw.docAsset);
  const inferredThumbCid =
    typeof raw.thumbCid === "string" && raw.thumbCid
      ? raw.thumbCid
      : asset && (asset.mime.startsWith("image/") || kind === "image")
        ? asset.cid
        : undefined;
  const inferredThumbMime =
    typeof raw.thumbMime === "string" && raw.thumbMime
      ? raw.thumbMime
      : asset && (asset.mime.startsWith("image/") || kind === "image")
        ? asset.mime
        : undefined;

  const workKind = parseWorkKind(raw.workKind);
  const credits = parseCreatorCredits(raw, cityCtx);
  const rawAuthorName = typeof raw.authorName === "string" && raw.authorName.trim() ? raw.authorName.trim() : undefined;
  const authorName = rawAuthorName && !isCityCreditLabel(rawAuthorName, cityCtx) ? rawAuthorName : undefined;

  return {
    id: raw.id,
    ref: raw.ref,
    pool,
    kind,
    ...(workKind ? { workKind } : {}),
    ...credits,
    title: raw.title,
    ...(typeof raw.at === "number" ? { at: raw.at } : {}),
    ...(authorName ? { authorName } : {}),
    ...(typeof raw.eventId === "string" ? { eventId: raw.eventId } : {}),
    ...(typeof raw.eventTitle === "string" ? { eventTitle: raw.eventTitle } : {}),
    ...(typeof raw.collectionId === "string" ? { collectionId: raw.collectionId } : {}),
    ...(typeof raw.collectionTitle === "string" ? { collectionTitle: raw.collectionTitle } : {}),
    ...(typeof raw.deckPages === "number" ? { deckPages: raw.deckPages } : {}),
    ...(typeof raw.excerpt === "string" ? { excerpt: raw.excerpt } : {}),
    ...(inferredThumbCid ? { thumbCid: inferredThumbCid } : {}),
    ...(inferredThumbMime ? { thumbMime: inferredThumbMime } : {}),
    ...(asset ? { asset } : {}),
    ...(docAsset ? { docAsset } : {}),
    ...(inlineQuotes && inlineQuotes.length > 0 ? { inlineQuotes } : {}),
  };
}

export function parseCityStatePayload(raw: unknown): CityBridgeBundle | null {
  if (!isRecord(raw)) return null;
  const session = parseSession(raw.session);
  if (!session) return null;
  const entities = (Array.isArray(raw.entities) ? raw.entities : [])
    .map(parseEntity)
    .filter((e): e is CityEntityOption => e !== null);
  const cityCtx = cityCreditContextFromSession(session, entities);
  const materials = (Array.isArray(raw.materials) ? raw.materials : [])
    .map((m) => parseMaterial(m, cityCtx))
    .filter((m): m is CityMaterialItem => m !== null);
  const events = (Array.isArray(raw.events) ? raw.events : [])
    .map(parseEvent)
    .filter((e): e is CityEventOption => e !== null);
  const drafts = (Array.isArray(raw.drafts) ? raw.drafts : [])
    .map((d) => parseDraft(d, cityCtx))
    .filter((d): d is CityDraftSummary => d !== null);
  const posted = (Array.isArray(raw.posted) ? raw.posted : [])
    .map((p) => parsePosted(p, cityCtx))
    .filter((p): p is CityPostedNote => p !== null);
  const schedulableAccounts = (Array.isArray(raw.schedulableAccounts) ? raw.schedulableAccounts : [])
    .map(parseSchedulableAccount)
    .filter((a): a is CitySchedulableAccount => a !== null);

  return {
    session,
    entities,
    events,
    drafts,
    posted,
    materials,
    ...(Array.isArray(raw.schedulableAccounts) ? { schedulableAccounts } : {}),
  };
}

const VALID_OPEN_CHANNELS: ReadonlySet<string> = new Set(V1_OVERSEAS_CHANNELS);

export function parseOpenChannel(raw: unknown): OverseasChannelId | undefined {
  if (typeof raw !== "string" || !VALID_OPEN_CHANNELS.has(raw)) return undefined;
  return V1_OVERSEAS_CHANNELS.find((ch) => ch === raw);
}

export interface ParsedOpenStudioPayload {
  readonly articleLang?: string;
  readonly eventId?: string;
  readonly draftId?: string;
  readonly draftIds?: readonly string[];
  readonly autoQueue?: boolean;
  readonly fromPath?: string;
  readonly openChannels?: boolean;
  readonly channel?: OverseasChannelId;
  readonly draft?: CityDraftSummary;
  readonly drafts?: readonly CityDraftSummary[];
  readonly bundle?: CityBridgeBundle;
  readonly clipText?: string;
  readonly newDraft?: boolean;
}

function parseSafeFromPath(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return undefined;
  if (/^\/post(?:\/|\?|$)/.test(trimmed)) return undefined;
  return trimmed.slice(0, 500);
}

export function parseOpenStudioBridgeMessage(raw: unknown): ParsedOpenStudioPayload | null {
  if (!isRecord(raw)) return null;
  const nested = isRecord(raw.payload) ? raw.payload : undefined;

  const bundle =
    parseCityStatePayload(raw.bundle) ??
    (nested ? parseCityStatePayload(nested.bundle) : null) ??
    undefined;
  const cityCtx = bundle ? cityCreditContextFromSession(bundle.session, bundle.entities) : undefined;

  const draft = parseDraft(raw.draft, cityCtx) ?? (nested ? parseDraft(nested.draft, cityCtx) : null) ?? undefined;
  const rawDrafts = Array.isArray(raw.drafts)
    ? raw.drafts
    : nested && Array.isArray(nested.drafts)
      ? nested.drafts
      : undefined;
  const parsedDrafts = rawDrafts
    ? rawDrafts.map((item) => parseDraft(item, cityCtx)).filter((d): d is CityDraftSummary => d !== null)
    : undefined;
  const drafts = parsedDrafts && parsedDrafts.length > 0 ? parsedDrafts : undefined;
  if (draft?.targetEditions) {
    const peers = drafts ?? [draft];
    if (rawDrafts && peers.length !== rawDrafts.length) return null;
    const candidates = new Map(peers.map((item) => [item.id, item]));
    if (candidates.size !== peers.length) return null;
    for (const lock of draft.targetEditions) {
      const source = lock.draftId === draft.id ? draft : candidates.get(lock.draftId);
      if (!source || source.updatedAt !== lock.updatedAt || source.owner !== draft.owner ||
        source.entityId !== draft.entityId || source.eventId !== draft.eventId ||
        ((source.lang ?? "und") !== lock.lang && !source.deckManuscripts?.[lock.lang])) return null;
    }
  }

  const rawDraftIds = Array.isArray(raw.draftIds)
    ? raw.draftIds
    : nested && Array.isArray(nested.draftIds)
      ? nested.draftIds
      : undefined;
  const parsedDraftIds = rawDraftIds
    ? [...new Set(rawDraftIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0).map((id) => id.trim()))]
    : [];
  const inferredDraftIds =
    parsedDraftIds.length > 0
      ? parsedDraftIds
      : drafts && drafts.length > 1
        ? drafts.map((d) => d.id)
        : [];
  const draftIds = inferredDraftIds.length > 0 ? inferredDraftIds : undefined;
  const autoQueue = raw.autoQueue === true || nested?.autoQueue === true;
  const openChannels = raw.openChannels === true || nested?.openChannels === true;
  const channel = parseOpenChannel(raw.channel) ?? parseOpenChannel(nested?.channel);
  const fromPath = parseSafeFromPath(raw.fromPath) ?? parseSafeFromPath(nested?.fromPath);

  const explicitEventId =
    typeof raw.eventId === "string" && raw.eventId.length > 0
      ? raw.eventId
      : nested && typeof nested.eventId === "string" && nested.eventId.length > 0
        ? nested.eventId
        : undefined;

  const explicitDraftId =
    typeof raw.draftId === "string" && raw.draftId.length > 0
      ? raw.draftId
      : nested && typeof nested.draftId === "string" && nested.draftId.length > 0
        ? nested.draftId
        : undefined;

  const clipText =
    typeof raw.clipText === "string" && raw.clipText.length > 0
      ? raw.clipText
      : nested && typeof nested.clipText === "string" && nested.clipText.length > 0
        ? nested.clipText
        : undefined;

  const newDraft = raw.newDraft === true || nested?.newDraft === true;
  const single = drafts?.length === 1 ? drafts[0] : undefined;
  const eventId = explicitEventId ?? draft?.eventId ?? single?.eventId;
  if ((raw.draft !== undefined || nested?.draft !== undefined) && !draft) return null;
  if (explicitDraftId && draft && draft.id !== explicitDraftId && "city:" + draft.id !== explicitDraftId) return null;
  const draftId = explicitDraftId ?? draft?.id ?? single?.id ?? (parsedDraftIds.length > 0 ? parsedDraftIds[0] : undefined);
  const articleLang = raw.articleLang ?? nested?.articleLang;
  if (articleLang !== undefined && (!draftId || typeof articleLang !== "string" ||
    !/^[a-zA-Z][a-zA-Z0-9-]{0,34}$/.test(articleLang))) return null;

  return {
    ...(eventId ? { eventId } : {}),
    ...(draftId ? { draftId } : {}),
    ...(draftIds ? { draftIds } : {}),
    ...(autoQueue ? { autoQueue: true } : {}),
    ...(fromPath ? { fromPath } : {}),
    ...(openChannels ? { openChannels: true } : {}),
    ...(channel ? { channel } : {}),
    ...(articleLang ? { articleLang } : {}),
    ...(draft ? { draft } : {}),
    ...(drafts ? { drafts } : {}),
    ...(bundle ? { bundle } : {}),
    ...(clipText ? { clipText } : {}),
    ...(newDraft ? { newDraft: true } : {}),
  };
}

export function mergeCityDraftLists(
  existing: readonly CityDraftSummary[],
  incoming: readonly CityDraftSummary[],
  cityCtx?: CityCreditContext,
): readonly CityDraftSummary[] {
  if (incoming.length === 0) return existing;
  const byId = new Map<string, CityDraftSummary>();
  for (const d of existing) {
    byId.set(d.id, d);
  }
  for (const raw of incoming) {
    const parsed = parseDraft(raw, cityCtx);
    if (!parsed) continue;
    const prev = byId.get(parsed.id);
    if (prev && prev.updatedAt > parsed.updatedAt) continue;
    if (prev?.targetEditions && !parsed.targetEditions && prev.updatedAt === parsed.updatedAt &&
        (parsed.owner === undefined || prev.owner === parsed.owner) &&
        (parsed.entityId === undefined || prev.entityId === parsed.entityId) &&
        prev.lang === parsed.lang && prev.eventId === parsed.eventId && prev.format === parsed.format) {
      byId.set(parsed.id, { ...parsed, ...(prev.owner ? {owner:prev.owner} : {}),
        ...(prev.entityId ? {entityId:prev.entityId} : {}),
        targetEditions: prev.targetEditions, editionIds: parsed.editionIds ?? prev.editionIds ?? [parsed.id] });
      continue;
    }
    byId.set(parsed.id, parsed);
  }
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function parseStudioHandoff(raw: unknown): StudioHandoffState | null {
  if (!isRecord(raw) || typeof raw.handoffId !== "string" || raw.handoffId.length === 0) {
    return null;
  }
  const draftIds = Array.isArray(raw.draftIds)
    ? raw.draftIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
    : [];
  const fromPath = parseSafeFromPath(raw.fromPath);
  const channel = parseOpenChannel(raw.channel);
  return {
    handoffId: raw.handoffId,
    ...(raw.panelOnly === true ? { panelOnly: true } : {}),
    ...(typeof raw.articleLang === "string" && raw.articleLang ? { articleLang: raw.articleLang } : {}),
    ...(typeof raw.scope === "string" && raw.scope ? { scope: raw.scope } : {}),
    ...(typeof raw.eventId === "string" && raw.eventId.length > 0 ? { eventId: raw.eventId } : {}),
    ...(typeof raw.draftId === "string" && raw.draftId.length > 0 ? { draftId: raw.draftId } : {}),
    ...(draftIds.length > 0 ? { draftIds } : {}),
    ...(raw.autoQueue === true ? { autoQueue: true } : {}),
    ...(fromPath ? { fromPath } : {}),
    ...(raw.openChannels === true ? { openChannels: true } : {}),
    ...(channel ? { channel } : {}),
    ...(typeof raw.clipText === "string" && raw.clipText.length > 0 ? { clipText: raw.clipText } : {}),
    ...(raw.newDraft === true ? { newDraft: true } : {}),
    createdAt: typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
  };
}

export function buildStudioUrl(
  baseUrl: string,
  opts: {
    readonly fromPath?: string;
    readonly articleLang?: string;
    readonly eventId?: string;
    readonly draftId?: string;
    readonly clipText?: string;
  },
): string {
  const params = new URLSearchParams();
  if (opts.fromPath) params.set("from", opts.fromPath);
  if (opts.eventId) params.set("event", opts.eventId);
  if (opts.draftId) params.set("draft", opts.draftId);
  if (opts.draftId && opts.articleLang) params.set("article", opts.articleLang);
  if (opts.clipText) params.set("clip", opts.clipText.slice(0, 600));
  const query = params.toString();
  return `${baseUrl}${query ? `?${query}` : ""}`;
}

export interface StudioTabSummary {
  readonly id?: number | undefined;
  readonly windowId?: number | undefined;
  readonly url?: string | undefined;
}

export interface OpenStudioCoordinatorDeps {
  readonly openStudioTab?: boolean;
  readonly defaultSession: CityIdentitySession;
  readonly studioBaseUrl: string;
  readonly nextHandoffId: () => string;
  readonly nowMs: () => number;
  readonly readCityCache: () => Promise<CityBridgeBundle | undefined>;
  readonly writeCityCache: (next: CityBridgeBundle & { readonly syncedAt: number }) => Promise<void>;
  readonly writeHandoff: (handoff: StudioHandoffState) => Promise<void>;
  readonly broadcastCityState: (next: CityBridgeBundle & { readonly syncedAt: number }) => void;
  readonly broadcastHandoff: (handoff: StudioHandoffState) => void;
  readonly queryStudioTabs: (pattern: string) => Promise<readonly StudioTabSummary[]>;
  readonly updateTab: (tabId: number, props: { readonly url?: string; readonly active: boolean }) => Promise<void>;
  readonly focusWindow: (windowId: number) => Promise<void>;
  readonly createTab: (url: string) => Promise<void>;
}

export async function runOpenStudioHandoff(
  rawReq: unknown,
  deps: OpenStudioCoordinatorDeps,
): Promise<{
  readonly fullUrl: string;
  readonly handoff: StudioHandoffState | null;
  readonly reusedTabId?: number;
}> {
  const parsed = parseOpenStudioBridgeMessage(rawReq);
  if (!parsed) throw new Error("The draft could not be verified. Reopen it from Post.");
  const incomingDrafts: CityDraftSummary[] = [
    ...(parsed.bundle?.drafts ?? []),
    ...(parsed.drafts ?? []),
    ...(parsed.draft ? [parsed.draft] : []),
  ];

  if (parsed.bundle || incomingDrafts.length > 0) {
    const cached = await deps.readCityCache();
    const prevCity = !parsed.bundle || sameCityScope(cached?.session, parsed.bundle.session) ? cached : undefined;
    const nextSession = parsed.bundle?.session ?? prevCity?.session ?? deps.defaultSession;
    const nextEntities = parsed.bundle?.entities ?? prevCity?.entities ?? [];
    const cityCtx = cityCreditContextFromSession(nextSession, nextEntities);
    const mergedDrafts = mergeCityDraftLists(prevCity?.drafts ?? [], incomingDrafts, cityCtx);
    if (parsed.draft?.targetEditions) {
      const saved = new Map(mergedDrafts.map((item) => [item.id, item.updatedAt]));
      if (saved.get(parsed.draft.id) !== parsed.draft.updatedAt ||
          parsed.draft.targetEditions.some((lock) => saved.get(lock.draftId) !== lock.updatedAt))
        throw new Error("This draft changed. Review it in Post.");
    }
    const nextSchedulable = parsed.bundle?.schedulableAccounts ?? prevCity?.schedulableAccounts;
    const nextCity = {
      session: nextSession,
      entities: nextEntities,
      events: parsed.bundle?.events ?? prevCity?.events ?? [],
      drafts: mergedDrafts,
      posted: parsed.bundle?.posted ?? prevCity?.posted ?? [],
      materials: parsed.bundle?.materials ?? prevCity?.materials ?? [],
      ...(nextSchedulable ? { schedulableAccounts: nextSchedulable } : {}),
      syncedAt: deps.nowMs(),
    };
    await deps.writeCityCache(nextCity);
    deps.broadcastCityState(nextCity);
  }

  const hasTarget = Boolean(parsed.eventId || parsed.draftId || parsed.draftIds?.length || parsed.clipText);
  const openChannels = parsed.openChannels === true;
  const channel = parsed.channel;
  const wantsHandoff = hasTarget || parsed.newDraft === true || parsed.autoQueue === true || openChannels || Boolean(channel);
  let handoff: StudioHandoffState | null = null;
  if (wantsHandoff) {
    handoff = {
      handoffId: deps.nextHandoffId(),
      ...(deps.openStudioTab === false && parsed.draft?.targetEditions ? { panelOnly: true } : {}),
      ...(parsed.articleLang ? { articleLang: parsed.articleLang } : {}),
      ...(parsed.eventId ? { eventId: parsed.eventId } : {}),
      ...(parsed.draftId ? { draftId: parsed.draftId } : {}),
      ...(parsed.draftIds ? { draftIds: parsed.draftIds } : {}),
      ...(parsed.autoQueue ? { autoQueue: true } : {}),
      ...(parsed.fromPath ? { fromPath: parsed.fromPath } : {}),
      ...(openChannels ? { openChannels: true } : {}),
      ...(channel ? { channel } : {}),
      ...(parsed.clipText ? { clipText: parsed.clipText.slice(0, 600) } : {}),
      ...(parsed.newDraft ? { newDraft: true } : {}),
      createdAt: deps.nowMs(),
    };
    await deps.writeHandoff(handoff);
    deps.broadcastHandoff(handoff);
  }

  const baseClean = deps.studioBaseUrl.replace(/\/+$/, "");
  const isPostWorkspace = /^https?:\/\//.test(baseClean) && /\/post$/.test(baseClean);
  const fullUrl = isPostWorkspace
    ? buildStudioUrl(baseClean, {
        ...(parsed.fromPath ? { fromPath: parsed.fromPath } : {}),
      })
    : buildStudioUrl(deps.studioBaseUrl, {
        ...(parsed.articleLang ? { articleLang: parsed.articleLang } : {}),
        ...(parsed.eventId ? { eventId: parsed.eventId } : {}),
        ...(parsed.draftId ? { draftId: parsed.draftId } : {}),
        ...(parsed.clipText ? { clipText: parsed.clipText } : {}),
      });

  if (deps.openStudioTab === false) {
    return { fullUrl, handoff };
  }

  const existingTabs = await deps.queryStudioTabs(`${baseClean}*`);
  const hit = existingTabs.find((t) => t.id !== undefined);
  if (hit && hit.id !== undefined) {
    const shouldNav = isPostWorkspace ? Boolean(parsed.fromPath && hit.url !== fullUrl) : Boolean(hasTarget && hit.url !== fullUrl);
    await deps.updateTab(hit.id, {
      ...(shouldNav ? { url: fullUrl } : {}),
      active: true,
    });
    if (hit.windowId !== undefined) {
      await deps.focusWindow(hit.windowId);
    }
    return { fullUrl, handoff, reusedTabId: hit.id };
  }

  await deps.createTab(fullUrl);
  return { fullUrl, handoff };
}
