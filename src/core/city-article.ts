import type { AssetRef, CityDraftSummary } from "../contracts/composer.ts";

import { cityScopeKey, type CityScope } from "./city-scope.ts";

export interface CityDraftSource {
  readonly draftId: string;
  readonly scope: string;
  readonly revision: number;
  readonly owner?: "me" | "city" | "delegated";
  readonly edition?: "manuscript" | "story";
  readonly structured: boolean;
}

export function cityDraftSource(draft: CityDraftSummary, session: CityScope): CityDraftSource | undefined {
  const scope = cityScopeKey(session);
  if (!scope) return undefined;
  return {
    draftId: draft.id,
    scope,
    revision: draft.updatedAt,
    ...(draft.owner ? { owner: draft.owner } : {}),
    ...(draft.edition ? { edition: draft.edition } : {}),
    structured: Boolean(draft.articleBlocks?.length),
  };
}

export function canReopenCityEdit(
  source: CityDraftSource | undefined,
  draft: CityDraftSummary,
  session: CityScope,
): boolean {
  return Boolean(source && source.scope === cityScopeKey(session) && source.draftId === draft.id &&
    source.edition === draft.edition && source.revision === draft.updatedAt);
}

export function persistableBodyHtml(body: string): string {
  return body.replace(/<img\b[^>]+>/gi, (image) => {
    const cid = /\bdata-cid="([^"]+)"/i.exec(image)?.[1];
    return cid
      ? image.replace(/\bsrc="(?:blob:|data:)[^"]*"/i, 'src="https://zupost.local/media/' + encodeURIComponent(cid) + '"')
      : image;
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
  for (const block of draft.articleBlocks ?? []) {
    const text = escaped(block.text ?? "").replaceAll("\n", "<br>");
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
        for (const cid of block.assetCids ?? []) {
          const asset = available.get(cid);
          if (!asset || !asset.mime.toLowerCase().startsWith("image/")) continue;
          media.set(cid, asset);
          if (asset.fromRef) sources.add(asset.fromRef);
          const caption = [block.caption, citation].filter(Boolean).join(" · ");
          const attrs = {
            "data-cid": cid,
            "data-caption": caption,
            "data-width": block.width,
            "data-slide": block.slide?.toString(),
            alt: asset.alt || caption || asset.name,
            src: "https://zupost.local/media/" + encodeURIComponent(cid),
          };
          html.push("<img" + Object.entries(attrs).filter(([, val]) => val).map(
            ([key, val]) => " " + key + '="' + escaped(val ?? "") + '"',
          ).join("") + ">");
        }
        break;
    }
  }
  return { bodyHtml: html.join(""), assets: [...media.values()], sourceRefs: [...sources] };
}
