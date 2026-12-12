import { mergeAttributes, Node } from "@tiptap/core";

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
          const img = element.querySelector("img[data-cid], img[src]");
          if (!img) return false;
          const attributes: Record<string, string> = {};
          for (const key of ["src", "alt", "title", "data-cid", "data-caption", "data-slide", "data-width"]) {
            const value = img.getAttribute(key);
            if (value !== null) attributes[key] = value;
          }
          return attributes;
        },
      },
      { tag: "img[data-cid]" },
      { tag: "img[src]" },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    const attributes = mergeAttributes({ class: "zp-inline-slide-img" }, HTMLAttributes);
    const caption = HTMLAttributes["data-caption"];
    return typeof caption === "string" && caption
      ? ["figure", { "data-zupost-image": "" }, ["img", attributes], ["figcaption", caption]]
      : ["img", attributes];
  },
});
