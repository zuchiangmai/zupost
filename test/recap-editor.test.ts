import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { generateHTML, generateJSON } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { ArticleImageNode } from "../src/ui/article-image.ts";
import { cityArticleContent, persistableBodyHtml, previewBodyHtml } from "../src/core/city-article.ts";
import { extractInlineFiguresFromHtml } from "../src/core/article-figures.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";

test("opening an illustrated story in Tiptap and reopening the edit preserves both photos and captions once", () => {
  const win = new Window({ settings: { disableJavaScriptEvaluation: true, disableIframePageLoading: true } });
  const globals = { window: win, document: win.document, DOMParser: win.DOMParser, Node: win.Node };
  const descriptors = Object.getOwnPropertyDescriptors(globalThis);
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { value, configurable: true });
  }
  try {
    const extensions = [StarterKit, ArticleImageNode];
    const draft = buildDemoCityBundle().drafts.find((item) => item.id === "event-story");
    assert.ok(draft);
    const content = cityArticleContent(draft);
    const initial = generateHTML(generateJSON(content.bodyHtml, extensions), extensions);
    const editor = win.document.createElement("article");
    win.document.body.appendChild(editor);
    const renderPending = (html: string) => {
      assert.doesNotMatch(html, /zupost\.local/);
      editor.innerHTML = html;
      const images = Array.from(editor.querySelectorAll("img"));
      assert.deepEqual(images.map((img) => img.getAttribute("data-cid")), ["cid-p5", "cid-p6"]);
      assert.equal(images.some((img) => img.hasAttribute("src")), false);
    };
    renderPending(initial);
    const live = initial.replaceAll("<img ", '<img src="blob:preview" ');
    const edit = persistableBodyHtml(live.replace("断网之后", "Edited"));
    const legacy = edit.replaceAll("<img ", '<img src="https://zupost.local/media/preview" ');
    renderPending(previewBodyHtml(legacy, []));
    editor.innerHTML = previewBodyHtml(legacy, content.assets.map((asset) => ({ asset, previewUrl: "blob:" + asset.cid })));
    assert.deepEqual(Array.from(editor.querySelectorAll("img"), (img) => img.getAttribute("src")), ["blob:cid-p5", "blob:cid-p6"]);
    const restored = generateHTML(generateJSON(edit, extensions), extensions);
    renderPending(restored);
    assert.equal(restored, edit);
    assert.equal(restored.match(/<figcaption>/g)?.length, 2);
    assert.equal(restored.match(/<img /g)?.length, 2);
    assert.match(restored, /Edited/);
    const delivery = extractInlineFiguresFromHtml({ rawHtml: restored, fallbackHtml: "", attachedMedia: content.assets });
    assert.deepEqual(delivery.figures.map((f) => [f.asset.cid, f.caption, f.blockIndex]),
      [["cid-p5", "开场演示", 1], ["cid-p6", "七组参与者", 2]]);
    assert.doesNotMatch(delivery.cleanHtml, /<img|<figure|zupost.local/);
  } finally {
    for (const key of Object.keys(globals)) {
      const descriptor = descriptors[key];
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    void win.happyDOM.close();
  }
});
