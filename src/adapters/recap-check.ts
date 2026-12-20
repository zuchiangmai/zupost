import type { InjectResult } from "./inject-types.ts";

export interface RecapCheck {
  readonly channel: "medium" | "substack";
  readonly title: string;
  readonly subtitle: string;
  readonly html: string;
  readonly anchors: readonly string[];
}

export async function verifyRecapMainWorld(check: RecapCheck): Promise<InjectResult> {
  const medium = check.channel === "medium";
  const titleSelector = "h3[data-testid='editorTitleParagraph']";
  const editor = document.querySelector(medium ? 'div[contenteditable="true"]' : '.ProseMirror[contenteditable="true"], div[contenteditable="true"]');
  const title = medium ? document.querySelector(titleSelector)?.textContent
    : document.querySelector<HTMLTextAreaElement>("textarea#post-title, textarea[placeholder*='Title']")?.value;
  const subtitle = medium ? "" : document.querySelector<HTMLTextAreaElement>(
    "textarea#post-subtitle, textarea[placeholder*='subtitle' i]",
  )?.value ?? "";
  const failed = (detail: string): InjectResult => ({ ok: false, code: "save-pending", draftUrl: location.href, detail });
  const clean = (text: string) => text.normalize("NFC").replace(/[\u200b\ufeff]/g, "").replace(/\s+/g, " ").trim();
  if (!editor || !check.title.trim() || !title || clean(title) !== clean(check.title) || clean(subtitle) !== clean(check.subtitle)) {
    return failed("The draft title or subtitle did not match.");
  }
  const expected = document.createElement("template");
  expected.innerHTML = check.html;
  for (let i = 0; i < 25 && editor.querySelector('img[src^="blob:"]'); i++) {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (!editor.isConnected) return failed("The draft editor is unavailable.");
  const content = editor.cloneNode(true);
  if (!(content instanceof HTMLElement)) return failed("The draft editor is unavailable.");
  if (medium) content.querySelector(titleSelector)?.remove();
  const images = Array.from(content.querySelectorAll("img"));
  if (images.length !== check.anchors.length || images.some((image) => !/^https?:/i.test(image.src))) {
    return failed("The draft images are missing or still uploading.");
  }
  if (check.anchors.some((token) => content.textContent?.includes(token))) return failed("Some image placeholders remain.");
  for (const [index, image] of images.entries()) image.replaceWith(check.anchors[index] ?? "");
  const text = (node: ParentNode) => {
    for (const el of node.querySelectorAll("br,p,h1,h2,h3,h4,h5,h6,li,blockquote,div,figure")) el.after(" ");
    return clean(node.textContent ?? "");
  };
  const wanted = text(expected.content);
  if (!wanted || text(content) !== wanted) return failed("The draft text or image placement did not match.");
  return { ok: true, draftUrl: location.href };
}
