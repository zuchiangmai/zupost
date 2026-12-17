import type { AssetRef, CityDraftSummary } from "../contracts/composer.ts";

import { cityScopeKey, type CityScope } from "./city-scope.ts";

export interface CityDraftSource {
  readonly draftId: string;
  readonly scope: string;
  readonly revision: number;
  readonly entityId?: string;
  readonly owner?: "me" | "city" | "delegated";
  readonly edition?: "manuscript" | "story";
  readonly lang?: string;
  readonly structured: boolean;
}

export function cityDraftSource(draft: CityDraftSummary, session: CityScope): CityDraftSource | undefined {
  const scope = cityScopeKey(session);
  if (!scope) return undefined;
  return {
    draftId: draft.id,
    scope,
    revision: draft.updatedAt,
    ...(draft.entityId ? { entityId: draft.entityId } : {}),
    ...(draft.owner ? { owner: draft.owner } : {}),
    ...(draft.edition ? { edition: draft.edition } : {}),
    ...(draft.lang ? { lang: draft.lang } : {}),
    structured: Boolean(draft.articleBlocks?.length || draft.deckManuscripts),
  };
}

export function canReopenCityEdit(
  source: CityDraftSource | undefined,
  draft: CityDraftSummary,
  session: CityScope,
): boolean {
  if (!source || source.draftId !== draft.id) return false;
  const lang = source.lang;
  const edition = lang && draft.deckManuscripts?.[lang];
  if (edition) {
    const assets = new Set(edition.assets.filter((a) => a.mime.startsWith("image/")).map((a) => a.cid));
    if (edition.blocks.some((b) => b.kind === "image" && !b.slide &&
      (!b.assetCids?.length || b.assetCids.some((cid) => !assets.has(cid))))) return false;
  }
  return Boolean(source.scope === cityScopeKey(session) &&
    source.structured === Boolean(draft.articleBlocks?.length || draft.deckManuscripts) &&
    source.owner === draft.owner && source.entityId === draft.entityId &&
    source.edition === draft.edition && lang === (draft.lang ?? (edition ? lang : undefined)) &&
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

export function cityArticleContent(draft: CityDraftSummary) {
  const media = new Map<string, AssetRef>();
  const sources = new Set(draft.fromRefs ?? []);
  const available = new Map((draft.assets ?? []).map((a) => [a.cid, a]));
  const html: string[] = [];
  let cover: AssetRef | undefined;
  let missingMedia = false;
  for (const block of draft.articleBlocks ?? []) {
    const raw = block.text ?? "";
    let offset = 0;
    let marked = "";
    for (const [start, end] of block.marks ?? []) {
      marked += escaped(raw.slice(offset, start)) + "<strong>" + escaped(raw.slice(start, end)) + "</strong>";
      offset = end;
    }
    const text = (marked + escaped(raw.slice(offset))).replaceAll("\n", "<br>");
    const citation = [block.cite, block.timeLabel].filter(Boolean).join(" · ");
    switch (block.kind) {
      case "heading": {
        const level = block.level === 1 || block.level === 3 ? block.level : 2;
        html.push('<h' + level + '>' + text + '</h' + level + '>');
        break;
      }
      case "quote":
        html.push("<blockquote><p>" + text + (citation ? " — " + escaped(citation) : "") + "</p></blockquote>");
        break;
      case "paragraph":
        html.push("<p>" + text + (citation ? " — " + escaped(citation) : "") + "</p>");
        break;
      case "divider":
        html.push("<hr>");
        break;
      case "image":
        if (!block.assetCids?.length) missingMedia = true;
        for (const cid of block.assetCids ?? []) {
          const asset = available.get(cid);
          if (!asset) {
            missingMedia = true;
            continue;
          }
          if (!asset.mime.toLowerCase().startsWith("image/")) continue;
          media.set(cid, asset);
          if (asset.fromRef) sources.add(asset.fromRef);
          if (block.cover && !cover) {
            cover = asset;
            continue;
          }
          const caption = [block.caption, citation].filter(Boolean).join(" · ");
          const attrs = {
            "data-cid": cid,
            "data-caption": caption,
            "data-width": block.width,
            "data-slide": block.slide?.toString(),
            alt: asset.alt || caption || asset.name,
          };
          html.push("<img" + Object.entries(attrs).filter(([, val]) => val).map(
            ([key, val]) => " " + key + '="' + escaped(val ?? "") + '"',
          ).join("") + ">");
        }
        break;
    }
  }
  return {
    bodyHtml: html.join(""),
    missingMedia,
    assets: [...media.values()],
    sourceRefs: [...sources],
    ...(cover ? { cover } : {}),
  };
}
