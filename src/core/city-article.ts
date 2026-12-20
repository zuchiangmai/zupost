import type {
  AssetRef,
  CityArticleMarkInput,
  CityArticleTextMark,
  CityCreatorCredit,
  CityDraftSummary,
  CityInlineMarkType,
  CityManuscript,
  CityWorkKind,
} from "../contracts/composer.ts";

import { parseArticleMark } from "./city-bridge-parser.ts";
import { cityScopeKey, type CityScope } from "./city-scope.ts";

export interface CityDraftSource {
  readonly draftId: string;
  readonly scope: string;
  readonly revision: number;
  readonly entityId?: string;
  readonly owner?: "me" | "city" | "delegated";
  readonly edition?: "manuscript" | "story";
  readonly lang?: string;
  readonly workKind?: CityWorkKind;
  readonly creator?: readonly CityCreatorCredit[];
  readonly creditText?: string;
  readonly structured: boolean;
}

export function hasStructuredCityArticle(draft: CityDraftSummary): boolean {
  return Boolean(
    draft.articleBlocks?.length ||
      (draft.deckManuscripts && Object.keys(draft.deckManuscripts).length > 0),
  );
}

export function cityDraftSource(draft: CityDraftSummary, session: CityScope): CityDraftSource | undefined {
  const scope = cityScopeKey(session);
  if (!scope) return undefined;
  const credits = (draft.lang ? draft.deckManuscripts?.[draft.lang] : undefined) ?? draft;
  return {
    draftId: draft.id,
    scope,
    revision: draft.updatedAt,
    ...(draft.entityId ? { entityId: draft.entityId } : {}),
    ...(draft.owner ? { owner: draft.owner } : {}),
    ...(draft.edition ? { edition: draft.edition } : {}),
    ...(draft.lang ? { lang: draft.lang } : {}),
    ...(draft.workKind ? { workKind: draft.workKind } : {}),
    ...(credits.creator?.length ? { creator: credits.creator } : {}),
    ...(credits.creditText ? { creditText: credits.creditText } : {}),
    structured: hasStructuredCityArticle(draft),
  };
}

export function canReopenCityEdit(
  source: CityDraftSource | undefined,
  draft: CityDraftSummary,
  session: CityScope,
  allowSiblingLanguage = false,
): boolean {
  if (!source || source.draftId !== draft.id) return false;
  const lang = source.lang;
  const edition = lang && draft.deckManuscripts?.[lang];
  if (edition) {
    const pool = edition.assets ?? draft.assets ?? [];
    const assets = new Set(pool.filter((a) => a.mime.startsWith("image/")).map((a) => a.cid));
    if (edition.blocks.some((b) => b.kind === "image" && !b.slide &&
      (!b.assetCids?.length || b.assetCids.some((cid) => !assets.has(cid))))) return false;
  }
  return Boolean(source.scope === cityScopeKey(session) &&
    source.structured === hasStructuredCityArticle(draft) &&
    source.owner === draft.owner && source.entityId === draft.entityId &&
    source.edition === draft.edition && ((allowSiblingLanguage && edition) ||
      lang === (draft.lang ?? (edition ? lang : undefined))) &&
    source.revision === draft.updatedAt);
}

export function persistableBodyHtml(body: string): string {
  return body.replace(/<img\b[^>]+>/gi, (image) =>
    /\sdata-cid=["'][^"']+["']/i.test(image)
      ? image.replace(/\s+src=["'](?:blob:|data:|https:\/\/zupost\.local\/media\/)[^"']*["']/i, "")
      : image);
}

export function previewBodyHtml(
  body: string,
  media: readonly { readonly asset: AssetRef; readonly previewUrl?: string }[],
): string {
  const urls = new Map(media.map(({ asset, previewUrl }) => [asset.cid, previewUrl]));
  return body.replace(/<img\b[^>]+>/gi, (image) => {
    const clean = image.replace(/\s+src=["']https:\/\/zupost\.local\/media\/[^"']*["']/i, "");
    const cid = /\sdata-cid=["']([^"']+)["']/i.exec(clean)?.[1];
    const preview = cid && urls.get(cid);
    if (!preview || preview.startsWith("https://zupost.local/") || /\ssrc=/i.test(clean)) return clean;
    return clean.replace(/^<img/i, () => '<img src="' + escaped(preview) + '"');
  });
}

function escaped(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

const MARK_WRAP_ORDER: readonly CityInlineMarkType[] = ["code", "italic", "bold", "link"];

export function renderMarkedInlineHtml(
  text: string,
  marks?: readonly CityArticleMarkInput[],
): string {
  if (!text) return "";
  if (!marks || marks.length === 0) {
    return escaped(text).replaceAll("\n", "<br>");
  }
  const normalized: CityArticleTextMark[] = [];
  for (const rawMark of marks) {
    const parsed = parseArticleMark(rawMark, text.length);
    if (parsed) normalized.push(parsed);
  }
  if (normalized.length === 0) {
    return escaped(text).replaceAll("\n", "<br>");
  }

  const boundarySet = new Set<number>([0, text.length]);
  for (const m of normalized) {
    boundarySet.add(m.start);
    boundarySet.add(m.end);
  }
  const boundaries = [...boundarySet].sort((a, b) => a - b);
  const out: string[] = [];

  for (let idx = 0; idx < boundaries.length - 1; idx += 1) {
    const start = boundaries[idx];
    const end = boundaries[idx + 1];
    if (start === undefined || end === undefined || end <= start) continue;
    const slice = text.slice(start, end);
    const activeByType = new Map<CityInlineMarkType, CityArticleTextMark>();
    for (const m of normalized) {
      if (m.start <= start && m.end >= end && !activeByType.has(m.type)) {
        activeByType.set(m.type, m);
      }
    }
    const lines = slice.split("\n");
    for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
      if (lineIdx > 0) out.push("<br>");
      const piece = lines[lineIdx] ?? "";
      if (!piece) continue;
      let chunk = escaped(piece);
      for (const markType of MARK_WRAP_ORDER) {
        const hit = activeByType.get(markType);
        if (!hit) continue;
        if (markType === "code") {
          chunk = "<code>" + chunk + "</code>";
        } else if (markType === "italic") {
          chunk = "<em>" + chunk + "</em>";
        } else if (markType === "bold") {
          chunk = "<strong>" + chunk + "</strong>";
        } else if (markType === "link" && hit.href) {
          chunk = '<a href="' + escaped(hit.href) + '">' + chunk + "</a>";
        }
      }
      out.push(chunk);
    }
  }

  return out.join("");
}

export function resolveDraftManuscript(
  draft: CityDraftSummary,
  preferredLang?: string,
): { readonly langKey: string; readonly manuscript: CityManuscript } | undefined {
  const map = draft.deckManuscripts;
  if (!map) return undefined;
  const keys = Object.keys(map);
  if (keys.length === 0) return undefined;
  const requested = preferredLang ?? draft.lang;
  if (requested && (draft.targetEditions || draft.editionIds || draft.articleBlocks?.length || keys.length > 1)) {
    const hit = Object.hasOwn(map, requested) ? map[requested] : undefined;
    return hit ? { langKey: requested, manuscript: hit } : undefined;
  }

  const findKey = (wanted: string | undefined): string | undefined => {
    const clean = wanted?.trim();
    if (!clean) return undefined;
    if (map[clean]) return clean;
    const low = clean.toLowerCase();
    return keys.find((k) => {
      const kl = k.toLowerCase();
      return kl === low || (low.startsWith("zh") && kl.startsWith("zh")) || (low.startsWith("en") && kl.startsWith("en"));
    });
  };

  const chosen =
    findKey(preferredLang) ??
    findKey(draft.lang) ??
    (map.original ? "original" : keys[0]);
  if (!chosen) return undefined;
  const manuscript = map[chosen];
  return manuscript ? { langKey: chosen, manuscript } : undefined;
}

export function cityArticleContent(draft: CityDraftSummary, preferredLang?: string) {
  const media = new Map<string, AssetRef>();
  const sources = new Set(draft.fromRefs ?? []);
  const explicitLangHit =
    preferredLang && draft.deckManuscripts ? resolveDraftManuscript(draft, preferredLang) : undefined;
  const fallbackMsHit =
    !draft.articleBlocks?.length && draft.deckManuscripts
      ? resolveDraftManuscript(draft, preferredLang)
      : undefined;
  const activeMsHit = explicitLangHit ?? fallbackMsHit;
  const activeManuscript = activeMsHit?.manuscript;
  const lang = activeMsHit?.langKey ?? draft.lang;
  const ref = lang && draft.articleRefs?.[lang];
  if (ref) sources.add(ref);

  const available = new Map<string, AssetRef>();
  for (const a of draft.assets ?? []) available.set(a.cid, a);
  for (const a of activeManuscript?.assets ?? []) {
    available.set(a.cid, a);
  }

  const blocks = activeManuscript ? activeManuscript.blocks : (draft.articleBlocks ?? []);
  const explicitBlockAssetCids = new Set<string>();
  for (const b of blocks) {
    for (const cid of b.assetCids ?? []) {
      explicitBlockAssetCids.add(cid);
    }
  }
  const slideByPage = new Map<number, AssetRef>();
  const draftImageAssets = (draft.assets ?? []).filter(
    (a) =>
      a.mime.toLowerCase().startsWith("image/") &&
      !a.cid.startsWith("deck-slide-") &&
      !explicitBlockAssetCids.has(a.cid),
  );
  for (let idx = 0; idx < draftImageAssets.length; idx += 1) {
    const asset = draftImageAssets[idx];
    if (asset) slideByPage.set(idx + 1, asset);
  }
  const fallbackFromRef = draft.fromRefs?.[0];
  for (const sec of draft.deckSections ?? []) {
    if (!sec.imageCid || sec.slide < 1) continue;
    const secMime = sec.imageMime ?? "image/jpeg";
    if (!secMime.toLowerCase().startsWith("image/")) continue;
    const existing = available.get(sec.imageCid);
    const asset: AssetRef =
      existing ?? {
        cid: sec.imageCid,
        name: "slide-" + sec.slide + ".jpg",
        mime: secMime,
        size: 0,
        origin: "archive",
        ...(fallbackFromRef ? { fromRef: fallbackFromRef } : {}),
        source: { kind: "url", url: "/.well-known/pol-social/media/" + sec.imageCid + ".jpg" },
      };
    if (!available.has(asset.cid)) available.set(asset.cid, asset);
    slideByPage.set(sec.slide, asset);
  }

  const html: string[] = [];
  let cover: AssetRef | undefined;
  let missingMedia = false;
  for (const block of blocks) {
    const text = renderMarkedInlineHtml(block.text ?? "", block.marks);
    switch (block.kind) {
      case "heading": {
        const level = block.level === 1 || block.level === 3 ? block.level : 2;
        html.push("<h" + level + ">" + text + "</h" + level + ">");
        break;
      }
      case "quote": {
        const citation = (block.cite ?? "").trim();
        html.push("<blockquote><p>" + text + (citation ? " — " + escaped(citation) : "") + "</p></blockquote>");
        break;
      }
      case "paragraph":
        html.push("<p>" + text + "</p>");
        break;
      case "divider":
        html.push("<hr>");
        break;
      case "image": {
        const fallbackSlideAsset =
          !block.assetCids?.length && block.slide !== undefined ? slideByPage.get(block.slide) : undefined;
        const cids = block.assetCids?.length
          ? block.assetCids
          : fallbackSlideAsset
            ? [fallbackSlideAsset.cid]
            : [];
        if (cids.length === 0) {
          missingMedia = true;
        }
        let imageCount = 0;
        for (const cid of cids) {
          const original = available.get(cid);
          const asset = original && block.alt !== undefined ? { ...original, alt: block.alt } : original;
          if (!asset) {
            missingMedia = true;
            continue;
          }
          if (!asset.mime.toLowerCase().startsWith("image/")) continue;
          imageCount += 1;
          media.set(cid, asset);
          if (asset.fromRef) sources.add(asset.fromRef);
          if (block.cover && !cover) {
            cover = asset;
            continue;
          }
          const caption = (block.caption ?? "").trim();
          const attrs = {
            "data-cid": cid,
            "data-caption": caption,
            "data-width": block.width,
            "data-slide": block.slide?.toString(),
            alt: asset.alt ?? caption,
          };
          html.push(
            "<img" +
              Object.entries(attrs)
                .filter(([, val]) => val)
                .map(([key, val]) => " " + key + '="' + escaped(val ?? "") + '"')
                .join("") +
              ">",
          );
        }
        if (cids.length > 0 && imageCount === 0) {
          missingMedia = true;
        }
        break;
      }
    }
  }
  return {
    bodyHtml: html.join(""),
    missingMedia,
    assets: [...media.values()],
    sourceRefs: [...sources],
    ...(cover ? { cover } : {}),
    ...(activeManuscript ? {
      title: activeManuscript.title,
      lead: activeManuscript.lead,
      manuscript: activeManuscript,
    } : {}),
  };
}
