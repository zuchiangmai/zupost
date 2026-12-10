import type { PublishWork } from "../contracts/composer.ts";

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

export function buildRichClipboardParts(work: PublishWork): RichClipboardParts {
  if (work.kind === "article") {
    const leadHtml = work.lead ? `<p>${escapeHtml(work.lead)}</p>` : "";
    const html = `<h1>${escapeHtml(work.title)}</h1>${leadHtml}${work.cleanHtml}`;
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
