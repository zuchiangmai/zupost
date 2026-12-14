import type { ArticleFigure, AssetRef, PublishWork } from "../contracts/composer.ts";
import { TOP_BLOCK_REGEX } from "./article-figures.ts";

export interface RichClipboardParts {
  readonly html: string;
  readonly plain: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function paragraphsToHtml(plain: string): string {
  return plain
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

function embeddableFigureHtml(asset: AssetRef, caption?: string): string {
  if (asset.source.kind !== "url") return "";
  const { url } = asset.source;
  if (!url || url.startsWith("blob:") || url.startsWith("https://zupost.local/")) return "";
  if (!url.startsWith("https://") && !url.startsWith("http://") && !url.startsWith("data:image/")) return "";
  const alt = escapeHtml(asset.alt || caption || asset.name);
  const capHtml = caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : "";
  return `<figure><img src="${escapeHtml(url)}" alt="${alt}" />${capHtml}</figure>`;
}

function interleaveFiguresForClipboard(cleanHtml: string, figures: readonly ArticleFigure[]): string {
  if (figures.length === 0) return cleanHtml;
  const blocks = cleanHtml.match(TOP_BLOCK_REGEX)?.filter((b) => !/^<(?:figure|img)\b/i.test(b)) ?? [];
  if (blocks.length === 0) return cleanHtml;
  const maxIdx = Math.max(0, blocks.length - 1);
  const before: string[] = [];
  const after = new Map<number, string[]>();
  for (const fig of figures) {
    const tag = embeddableFigureHtml(fig.asset, fig.caption);
    if (!tag) continue;
    if (fig.blockIndex < 0) {
      before.push(tag);
    } else {
      const idx = Math.min(maxIdx, fig.blockIndex);
      const list = after.get(idx) ?? [];
      list.push(tag);
      after.set(idx, list);
    }
  }
  if (before.length === 0 && after.size === 0) return cleanHtml;
  const out: string[] = [...before];
  for (let i = 0; i < blocks.length; i += 1) {
    const blk = blocks[i];
    if (blk) out.push(blk);
    const items = after.get(i);
    if (items) out.push(...items);
  }
  return out.join("");
}

export function buildRichClipboardParts(work: PublishWork): RichClipboardParts {
  if (work.kind === "article") {
    const leadHtml = work.lead ? `<p>${escapeHtml(work.lead)}</p>` : "";
    const bodyWithFigures = interleaveFiguresForClipboard(work.cleanHtml, work.figures);
    const html = `<h1>${escapeHtml(work.title)}</h1>${leadHtml}${bodyWithFigures}`;
    const plain = [work.title, work.lead, work.plainText].filter((part) => Boolean(part && part.trim())).join("\n\n");
    return { html, plain };
  }
  if (work.kind === "short") {
    const tags = work.tags.map((tag) => `#${tag.replace(/^#/, "")}`).join(" ");
    const plain = [work.title, ...work.segments.map((segment) => segment.text), tags]
      .filter((part) => Boolean(part && part.trim()))
      .join("\n\n");
    return { html: paragraphsToHtml(plain), plain };
  }
  if (work.kind === "video") {
    const plain = [work.title, work.description].filter((part) => part.trim().length > 0).join("\n\n");
    return { html: paragraphsToHtml(plain), plain };
  }
  const plain = work.title;
  const notes = work.showNotesHtml.trim();
  return {
    html: `<h1>${escapeHtml(work.title)}</h1>${notes}`,
    plain: notes ? `${work.title}\n\n${notes.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()}` : work.title,
  };
}

export async function writeRichClipboard(html: string, plain: string): Promise<boolean> {
  const richReady = typeof ClipboardItem !== "undefined" && Boolean(navigator.clipboard?.write);
  if (richReady) {
    const wroteRich = await navigator.clipboard
      .write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" }),
        }),
      ])
      .then(() => true)
      .catch(() => false);
    if (wroteRich) return true;
  }
  if (!navigator.clipboard?.writeText) return false;
  return navigator.clipboard.writeText(plain).then(() => true).catch(() => false);
}
