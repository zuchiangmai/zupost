import type { CityDraftSummary, PublishWork, TargetEdition } from "../contracts/composer.ts";
import { TOP_BLOCK_REGEX } from "./article-figures.ts";
import type { ConnectedChannelAccount } from "./channel-accounts.ts";
import { normalizeChannelHandle } from "./channel-settings.ts";
import { cityArticleContent, resolveDraftManuscript } from "./city-article.ts";
import { hydrateVenueDraftPair } from "./format-engine.ts";

export function editionKey(edition: TargetEdition): string {
  return JSON.stringify([edition.draftId, edition.lang, edition.revision]);
}

export function editionChoices(
  base: CityDraftSummary | undefined, drafts: readonly CityDraftSummary[], current: PublishWork,
): readonly TargetEdition[] {
  if (!base || current.kind !== "article" || base.format !== "article") return [];
  if (!base.targetEditions && !base.editionIds && Object.keys(base.deckManuscripts ?? {}).length < 2) return [];
  const choices: TargetEdition[] = [];
  const add = (draft: CityDraftSummary, lang: string, edited = false): void => {
    const manuscript = draft.deckManuscripts?.[lang];
    if (!manuscript && !draft.articleBlocks?.length && draft.deckManuscripts) return;
    const source = manuscript ? { ...draft, lang } : draft;
    if (cityArticleContent(source, manuscript ? lang : undefined).missingMedia) return;
    const hydrated = hydrateVenueDraftPair({ primary: source, pairKey: source.id, activeVariant: "article" });
    const credits = manuscript ?? draft;
    const work = edited ? current : hydrated.articleWork;
    if (!edited && !work.cleanHtml.trim() && !work.figures.length) return;
    choices.push({
      draftId: source.id, lang, revision: source.updatedAt, work,
      sourceRefs: hydrated.sourceRefs,
      ...(hydrated.creator ? { creator: hydrated.creator } : {}),
      ...(hydrated.creditText ? { creditText: hydrated.creditText } : {}),
      ...(credits.contributor ? { contributor: credits.contributor } : {}),
      ...(credits.translator ? { translator: credits.translator } : {}),
      ...(credits.agent ? { agent: credits.agent } : {}),
    });
  };
  const primary = base.lang ?? (base.articleBlocks?.length ? undefined : resolveDraftManuscript(base)?.langKey) ?? "und";
  add(base, primary, true);
  if (!choices.length) return [];
  for (const lang of Object.keys(base.deckManuscripts ?? {})) {
    if (lang !== primary) add(base, lang);
  }
  for (const id of new Set(base.editionIds)) {
    if (id === base.id) continue;
    const matches = drafts.filter((d) => d.id === id);
    const other = matches[0];
    if (!other?.lang || matches.length !== 1 || other.owner !== base.owner || other.entityId !== base.entityId ||
      other.eventId !== base.eventId || other.format !== base.format || other.workKind !== base.workKind ||
      other.edition !== base.edition) continue;
    add(other, other.lang);
  }
  return choices;
}

export function assignedEdition(
  base: CityDraftSummary | undefined, choices: readonly TargetEdition[], account: ConnectedChannelAccount,
): TargetEdition | null | undefined {
  if (!base?.targetEditions?.length) return undefined;
  const identity = (handle?: string) => normalizeChannelHandle(account.defaultChannel, handle).toLowerCase();
  const handle = identity(account.familyId === "substack" ? account.subtarget || account.handle : account.handle);
  const matches = base.targetEditions.filter((t) => {
    if (t.platform !== account.familyId && t.platform !== account.defaultChannel) return false;
    if (t.handle ? !handle || handle !== identity(t.handle) : t.account !== account.id) return false;
    if (!account.id.startsWith("pol-x-draft:")) return true;
    return account.id.endsWith("," + JSON.stringify([t.owner, t.holder, t.account, handle]).slice(1));
  });
  const lock = matches[0];
  if (!lock || matches.length !== 1) return null;
  return choices.find((item) => item.draftId === lock.draftId && item.lang === lock.lang &&
    item.revision === lock.updatedAt) ?? null;
}

export function withSharedFigures(edition: TargetEdition, base: TargetEdition): TargetEdition | undefined {
  const topology = (html: string) => {
    if (html.replace(TOP_BLOCK_REGEX, "").trim()) return;
    return [...html.matchAll(TOP_BLOCK_REGEX)].map((m) => m[1] ?? "hr").join(",");
  };
  const blocks = topology(edition.work.cleanHtml);
  if (!blocks || blocks !== topology(base.work.cleanHtml)) return;
  const used = new Set(edition.work.figures.flatMap((f) => [f.asset, ...(f.gallery ?? [])]).map((a) => a.cid));
  if (edition.work.cover) used.add(edition.work.cover.cid);
  const figures = [...edition.work.figures];
  for (const source of base.work.figures) {
    if (source.caption || source.gallery?.length || used.has(source.asset.cid) ||
        edition.work.figures.some((f) => f.blockIndex === source.blockIndex)) continue;
    const { alt, ...asset } = source.asset;
    figures.push({ blockIndex: source.blockIndex, asset });
    used.add(asset.cid);
  }
  if (figures.length === edition.work.figures.length) return;
  figures.sort((a,b) => a.blockIndex - b.blockIndex);
  return { ...edition, work: { ...edition.work, figures } };
}
