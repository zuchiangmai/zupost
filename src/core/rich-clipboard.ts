import { getComposerAdapter } from "../adapters/registry.ts";
import type { ArticleFigure, AssetRef, DeliveryTarget, PublishWork } from "../contracts/composer.ts";
import type { ActiveDeliveryRun } from "../contracts/messages.ts";
import { resolveDeliveryForChannel } from "./format-engine.ts";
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
    const subtitleHtml = work.subtitle ? `<p><em>${escapeHtml(work.subtitle)}</em></p>` : "";
    const leadHtml = work.lead ? `<p>${escapeHtml(work.lead)}</p>` : "";
    const bodyWithFigures = interleaveFiguresForClipboard(work.cleanHtml, work.figures);
    const html = `<h1>${escapeHtml(work.title)}</h1>${subtitleHtml}${leadHtml}${bodyWithFigures}`;
    const plain = [work.title, work.subtitle, work.lead, work.plainText].filter((part) => Boolean(part && part.trim())).join("\n\n");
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

function articleBodyText(html: string): string {
  return html
    .replace(/<br\b[^>]*>/gi, "\n")
    .replace(/<\/(?:p|h[1-6]|li|blockquote|div|pre)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function buildTargetClipboardParts(run: ActiveDeliveryRun, target: DeliveryTarget): RichClipboardParts {
  const { work, overrides } = run.job;
  if (work.kind === "audio") return buildRichClipboardParts(work);
  const override = overrides?.[target.id] ?? overrides?.[target.channel];
  const adapter = getComposerAdapter(target.channel);
  const delivery = resolveDeliveryForChannel(target.channel, work, {
    ...(run.job.creator ? { creator: run.job.creator } : {}),
    ...(run.job.workKind ? { workKind: run.job.workKind } : {}),
    ...(override ? { override } : {}),
    ...(run.canonicalUrl ? { canonicalUrl: run.canonicalUrl } : {}),
    ...(adapter?.preferredAspect ? { preferredAspect: adapter.preferredAspect } : {}),
    ...(adapter?.maxSegmentChars !== undefined ? { maxSegmentChars: adapter.maxSegmentChars } : {}),
    ...(adapter?.maxMediaPerSegment !== undefined ? { maxMediaPerSegment: adapter.maxMediaPerSegment } : {}),
  });

  if (delivery.kind === "article") {
    return buildRichClipboardParts({
      ...delivery, links: [], figures: delivery.inlineFigures,
      plainText: override?.bodyHtml !== undefined ? articleBodyText(delivery.cleanHtml) : delivery.plainText,
    });
  }
  if (delivery.kind === "video") return buildRichClipboardParts(work);
  const segments = delivery.kind === "carousel"
    ? [{ text: delivery.caption, media: delivery.slides }]
    : delivery.segments;
  const tags = delivery.tags.map((tag) => `#${tag.replace(/^#/, "")}`).join(" ");
  const title = target.channel === "reddit" || target.channel === "linkedin" ? delivery.title : undefined;
  const plain = title ? [title] : [];
  const html = title ? [paragraphsToHtml(title)] : [];
  for (const [index, segment] of segments.entries()) {
    const text = index === segments.length - 1 && tags ? `${segment.text} ${tags}`.trim() : segment.text;
    if (text) plain.push(text);
    html.push(paragraphsToHtml(text), ...segment.media.map((asset) => embeddableFigureHtml(asset)));
  }
  return { plain: plain.join("\n\n"), html: html.join("") };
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
