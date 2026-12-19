import assert from "node:assert/strict";
import test from "node:test";
import type { AssetRef } from "../src/contracts/composer.ts";
import { buildAnchoredArticleHtml, extractInlineFiguresFromHtml } from "../src/core/article-figures.ts";
import { resolveDeliveryForChannel } from "../src/core/format-engine.ts";

const photo: AssetRef = {
  cid: "photo", name: "photo.png", mime: "image/png", size: 0,
  source: { kind: "url", url: "https://example.com/photo.png" },
};
const link = '<a href="https://example.com/notes">Notes &amp; findings</a>';
const middle = "<p>Details</p><h5>Further reading</h5>";
const start = "Opening " + link;
const end = "<em>Closing</em> &lt;draft&gt;";
const mixed = start + "<div>First</div>" + middle + "<section>" + end + "</section>";
const clean = "<p>" + start + "</p><p>First</p>" + middle + "<p>" + end + "</p>";

test("a figure in a mixed article keeps leading links, interleaved text and the closing section", () => {
  for (const channel of ["x-article", "substack", "medium", "linkedin-article"]) {
    const delivery = resolveDeliveryForChannel(channel, {
      kind: "article", title: "Story", cleanHtml: mixed, plainText: "Story", links: [],
      figures: [{ blockIndex: 1, asset: photo }],
    }, {});
    assert.equal(delivery.kind, "article");
    assert.equal(delivery.anchoredHtml, clean.replace(middle, "<p>ZUPOSTIMG000</p>" + middle), channel);
  }
});

test("figure extraction and fallback use the same mixed blocks when placing a picture", () => {
  const rawHtml = mixed.replace(middle, '<img data-cid="photo">' + middle);
  const article = extractInlineFiguresFromHtml({ rawHtml, attachedMedia: [photo], fallbackHtml: "" });
  assert.equal(article.cleanHtml, clean);
  assert.equal(article.blockCount, 5);
  assert.equal(article.figures[0]?.blockIndex, 1);
  assert.equal(article.anchoredHtml, clean.replace(middle, "<p>ZUPOSTIMG000</p>" + middle));
  const fallback = extractInlineFiguresFromHtml({ rawHtml: '<img data-cid="photo">', attachedMedia: [photo], fallbackHtml: mixed });
  assert.equal(fallback.cleanHtml, clean);
});

test("inline-only prose keeps its markup and escaped text when adding images", () => {
  const article = buildAnchoredArticleHtml(end, [{ asset: photo, blockIndex: 0 }]);
  assert.equal(article.anchoredHtml, "<p>" + end + "</p><p>ZUPOSTIMG000</p>");
});

test("markers never replace original words in the article, captions or lead", () => {
  const original = [
    "<p>ZUPOSTIMG000</p>",
    "<p>Sample ZUPOSTIMG0012 code</p>",
    "<p>ZUPOST<strong>IMG002</strong></p>",
    "<p>ZUPOSTIMG00&#51;</p>",
    "<p>ZUPOSTIMG00&#x34;</p>",
  ].join("");
  const result = buildAnchoredArticleHtml(original, [
    { blockIndex: 0, asset: photo, caption: "ZUPOSTIMG005", gallery: [{ ...photo, cid: "other" }] },
  ], undefined, "ZUPOSTIMG006");
  const tokens = result.placements.map((item) => item.anchorToken);
  assert.deepEqual(tokens, ["ZUPOSTIMG007", "ZUPOSTIMG008"]);
  assert.equal(result.anchoredHtml.replace("<p>ZUPOSTIMG007</p><p>ZUPOSTIMG008</p>", ""), original);
});
