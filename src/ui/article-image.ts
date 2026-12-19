import { mergeAttributes, Node } from "@tiptap/core";

function pickImageSrc(img: Element): string | null {
  const rawSrc = img.getAttribute("src")?.trim() ?? "";
  const dataSrc = (img.getAttribute("data-src") ?? img.getAttribute("data-original") ?? "").trim();
  if (dataSrc && (!rawSrc || rawSrc.startsWith("data:image/svg+xml"))) {
    return dataSrc;
  }
  return rawSrc || dataSrc || null;
}

function extractImageAttrs(img: Element, figCaption?: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  const resolvedSrc = pickImageSrc(img);
  if (resolvedSrc !== null) attributes.src = resolvedSrc;
  for (const key of ["alt", "title", "data-cid", "data-caption", "data-slide", "data-width"]) {
    const value = img.getAttribute(key);
    if (value !== null) attributes[key] = value;
  }
  if (!attributes["data-caption"] && figCaption) {
    attributes["data-caption"] = figCaption;
  }
  return attributes;
}

export const ArticleImageNode = Node.create({
  name: "image",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      src: { default: null },
      alt: { default: "" },
      title: { default: "" },
      "data-cid": { default: null },
      "data-slide": { default: null },
      "data-caption": { default: null },
      "data-width": { default: null },
    };
  },
  parseHTML() {
    return [
      {
        tag: "figure[data-zupost-image]",
        getAttrs: (element) => {
          const img = element.querySelector("img[data-cid], img[src], img[data-src]");
          if (!img) return false;
          const attributes: Record<string, string> = {};
          for (const key of ["src", "alt", "title", "data-cid", "data-caption", "data-slide", "data-width"]) {
            const value = img.getAttribute(key);
            if (value !== null) attributes[key] = value;
          }
          return attributes;
        },
      },
      {
        tag: "figure",
        getAttrs: (element) => {
          if (element.hasAttribute("data-zupost-image")) return false;
          const img = element.querySelector("img[data-cid], img[src], img[data-src], img[data-original]");
          if (!img) return false;
          const captionText = element.querySelector("figcaption")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
          return extractImageAttrs(img, captionText);
        },
      },
      { tag: "img[data-cid]" },
      {
        tag: "img[data-src]",
        getAttrs: (element) => extractImageAttrs(element),
      },
      {
        tag: "img[src]",
        getAttrs: (element) => extractImageAttrs(element),
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    const attributes = mergeAttributes({ class: "zp-inline-slide-img" }, HTMLAttributes);
    const rawCaption = HTMLAttributes["data-caption"];
    const caption = typeof rawCaption === "string" ? rawCaption.trim() : "";
    return caption
      ? ["figure", { "data-zupost-image": "" }, ["img", attributes], ["figcaption", caption]]
      : ["img", attributes];
  },
});
