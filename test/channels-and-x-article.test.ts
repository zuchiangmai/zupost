import assert from "node:assert/strict";
import test from "node:test";
import { getComposerAdapter } from "../src/adapters/registry.ts";
import type { ArticleWork, AssetRef } from "../src/contracts/composer.ts";
import { extractInlineFiguresFromHtml } from "../src/core/article-figures.ts";
import {
  createConnectedAccount,
  filterConnectedAccountsForEntity,
  loadConnectedAccounts,
  removeConnectedAccount,
  removeConnectedAccountsForEntity,
  summarizeConnectedAccount,
  upsertConnectedAccount,
} from "../src/core/channel-accounts.ts";
import {
  createLocalEntity,
  isLocalEntityId,
  mergeCityAndLocalEntities,
} from "../src/core/local-entities.ts";
import {
  applyPresetToChannelOverrides,
  buildDefaultEntityChannelPreset,
  mergeEntityExpectedHandles,
  normalizeSubstackSubdomain,
  resolveEntityChannelPreset,
  summarizeEntityChannels,
} from "../src/core/channel-settings.ts";
import { resolveDeliveryForChannel } from "../src/core/format-engine.ts";

function makeSlideAsset(page: number): AssetRef {
  const cid = `deck-slide-longevity-p${page}`;
  return {
    cid,
    name: `Longevity P${page}.jpg`,
    mime: "image/jpeg",
    size: 48_000,
    width: 1600,
    height: 900,
    origin: "local",
    fromRef: "archive:deck-longevity-90d",
    source: { kind: "url", url: `https://zupost.local/media/${cid}` },
  };
}

test("admin deck-to-article conversion extracts exact inline slide blockIndex positions and strips blob tags for X Articles", () => {
  const p1 = makeSlideAsset(1);
  const p2 = makeSlideAsset(2);
  const p3 = makeSlideAsset(3);
  const p4 = makeSlideAsset(4);

  const deckConvertedHtml = [
    "<h2>Why Fasting Glucose Lags</h2>",
    `<img src="blob:chrome-extension://abc/slide-2" alt="Slide 2" data-cid="${p2.cid}" data-slide="2" />`,
    "<p>Annual fasting metrics remain flat while post-meal curves diverge early.</p>",
    "<h2>Meal Sequencing Trial</h2>",
    `<figure data-article-image="true"><img src="blob:chrome-extension://abc/slide-3" alt="Slide 3" data-cid="${p3.cid}" /><figcaption>Two-hour slope comparison</figcaption></figure>`,
    "<p>Fiber and protein before starch improved two-hour recovery slopes across participants.</p>",
    "<h2>Quarterly ApoB Reference</h2>",
    `<img src="https://zupost.local/media/${p4.cid}" alt="Slide 4" data-cid="${p4.cid}" />`,
    "<p>Pairing ApoB with continuous glucose avoids blind spots.</p>",
    "<p></p>",
  ].join("");

  const extracted = extractInlineFiguresFromHtml({
    rawHtml: deckConvertedHtml,
    fallbackHtml: "",
    attachedMedia: [p1, p2, p3, p4],
    coverAsset: p1,
    cityHost: "zuchiangmai.com",
  });

  assert.equal(extracted.cleanHtml.includes("blob:"), false);
  assert.equal(extracted.cleanHtml.includes("zupost.local"), false);
  assert.equal(extracted.cleanHtml.includes("<img"), false);
  assert.equal(extracted.cleanHtml.includes("<figure"), false);
  assert.equal(extracted.blockCount, 6);

  assert.equal(extracted.figures.length, 3);
  assert.deepEqual(
    extracted.figures.map((f) => ({ cid: f.asset.cid, blockIndex: f.blockIndex, caption: f.caption })),
    [
      { cid: p2.cid, blockIndex: 0, caption: undefined },
      { cid: p3.cid, blockIndex: 2, caption: "Two-hour slope comparison" },
      { cid: p4.cid, blockIndex: 4, caption: undefined },
    ],
  );

  const work: ArticleWork = {
    kind: "article",
    title: "90-Day Glucose and ApoB Findings",
    lead: "ZuChiangMai longevity roundtable synthesis",
    cover: p1,
    cleanHtml: extracted.cleanHtml,
    plainText: "Why Fasting Glucose Lags\n\nAnnual fasting metrics remain flat.",
    links: [],
    figures: extracted.figures,
  };

  const delivery = resolveDeliveryForChannel("x-article", work, {});
  assert.equal(delivery.kind, "article");
  assert.equal(delivery.cover?.cid, p1.cid);
  assert.equal(delivery.cleanHtml.includes("<img"), false);
  assert.deepEqual(
    delivery.reverseFigures.map((f) => ({ cid: f.asset.cid, blockIndex: f.blockIndex })),
    [
      { cid: p4.cid, blockIndex: 4 },
      { cid: p3.cid, blockIndex: 2 },
      { cid: p2.cid, blockIndex: 0 },
    ],
  );

  const xArticleAdapter = getComposerAdapter("x-article");
  assert.ok(xArticleAdapter);
  assert.equal(
    xArticleAdapter.matchPublishedUrl?.("https://x.com/zuchiangmai/article/1901234567890"),
    "https://x.com/zuchiangmai/article/1901234567890",
  );
  assert.equal(
    xArticleAdapter.matchPublishedUrl?.("https://x.com/zuchiangmai/status/1901234567890"),
    "https://x.com/zuchiangmai/status/1901234567890",
  );
  assert.equal(
    xArticleAdapter.matchPublishedUrl?.("https://x.com/i/articles/1901234567890"),
    "https://x.com/i/articles/1901234567890",
  );
});

test("entity channel presets isolate city delegated accounts from personal handles and normalize Substack domains", () => {
  assert.equal(normalizeSubstackSubdomain("https://zuchiangmai.substack.com/publish"), "zuchiangmai");
  assert.equal(normalizeSubstackSubdomain("zuchiangmai"), "zuchiangmai");

  const cityExpected = { x: "@zuchiangmai", substack: "zuchiangmai.substack.com" };
  const preset = buildDefaultEntityChannelPreset("entity:zuchiangmai", cityExpected);
  const mergedHandles = mergeEntityExpectedHandles(cityExpected, preset);

  assert.equal(mergedHandles.x, "zuchiangmai");
  assert.equal(mergedHandles["x-article"], "zuchiangmai");
  assert.equal(mergedHandles["x-long"], "zuchiangmai");
  assert.equal(preset.subtargets.substack, "zuchiangmai");
  assert.equal(preset.subtargets.linkedin, "organization");

  const summariesWhenAdminForgotDelegateSwitch = summarizeEntityChannels(preset, mergedHandles, {
    substack: { channel: "substack", signedIn: true, activeHandle: "zuchiangmai" },
    "x-article": { channel: "x-article", signedIn: true, activeHandle: "alice" },
    linkedin: { channel: "linkedin", signedIn: false },
  });

  const subSummary = summariesWhenAdminForgotDelegateSwitch.find((s) => s.family.id === "substack");
  const xSummary = summariesWhenAdminForgotDelegateSwitch.find((s) => s.family.id === "x");
  const liSummary = summariesWhenAdminForgotDelegateSwitch.find((s) => s.family.id === "linkedin");

  assert.equal(subSummary?.status, "ready");
  assert.equal(xSummary?.status, "mismatch");
  assert.equal(xSummary?.activeHandle, "alice");
  assert.equal(xSummary?.expectedHandle, "zuchiangmai");
  assert.equal(liSummary?.status, "offline");

  const summariesAfterDelegateSwitch = summarizeEntityChannels(preset, mergedHandles, {
    "x-article": { channel: "x-article", signedIn: true, activeHandle: "zuchiangmai" },
  });
  assert.equal(summariesAfterDelegateSwitch.find((s) => s.family.id === "x")?.status, "ready");

  const overrides = applyPresetToChannelOverrides(["substack", "x-article"], preset, {});
  assert.equal(overrides.substack?.destinationSubtarget, "zuchiangmai");
});

test("fresh real-mode entities start with zero connected channels and preserve empty list after removal", () => {
  const freshPreset = buildDefaultEntityChannelPreset("entity:zuchiangmai");
  assert.deepEqual(freshPreset.enabledFamilies, []);

  const demoPreset = buildDefaultEntityChannelPreset("entity:zuchiangmai", undefined, { demoMode: true });
  assert.equal(demoPreset.enabledFamilies.includes("x"), true);
  assert.equal(demoPreset.enabledFamilies.includes("substack"), true);

  const resolvedEmpty = resolveEntityChannelPreset(
    {
      "entity:zuchiangmai": {
        ...freshPreset,
        enabledFamilies: [],
      },
    },
    "entity:zuchiangmai",
  );
  assert.deepEqual(resolvedEmpty.enabledFamilies, []);

  const unconfiguredHandles = mergeEntityExpectedHandles({}, freshPreset);
  assert.deepEqual(unconfiguredHandles, {});
});

test("decoupled extension accounts start empty, support multiple X accounts, and mark non-active X accounts auto-switch", () => {
  assert.deepEqual(loadConnectedAccounts(), []);

  const fourSeas = createConnectedAccount({
    familyId: "x",
    handle: "@4seasDeSoc",
    displayName: "4Seas",
    kind: "delegated",
  });
  const zcm = createConnectedAccount({
    familyId: "x",
    handle: "@ZuChiangMai",
    displayName: "ZuChiangMai",
    kind: "multi",
  });
  let list = upsertConnectedAccount([], fourSeas);
  list = upsertConnectedAccount(list, zcm);
  assert.equal(list.length, 2);

  const summary4Seas = summarizeConnectedAccount(fourSeas, {
    "x-article": { channel: "x-article", signedIn: true, activeHandle: "alice" },
  });
  assert.equal(summary4Seas.status, "auto-switch");

  const summaryActive = summarizeConnectedAccount(fourSeas, {
    "x-article": { channel: "x-article", signedIn: true, activeHandle: "4seasDeSoc" },
  });
  assert.equal(summaryActive.status, "ready");

  list = removeConnectedAccount(list, fourSeas.id);
  assert.deepEqual(
    list.map((a) => a.handle),
    ["ZuChiangMai"],
  );
});

test("plugin local entities isolate bound accounts per brand and clean up on removal", () => {
  const fourSeasEnt = createLocalEntity([], "4Seas");
  assert.equal(isLocalEntityId(fourSeasEnt.id), true);
  assert.equal(fourSeasEnt.id, "local-entity:4seas");

  const dup = createLocalEntity([fourSeasEnt], "4Seas");
  assert.equal(dup.id, "local-entity:4seas-2");

  const merged = mergeCityAndLocalEntities(
    [{ id: "entity:zuchiangmai", kind: "city", name: "ZuChiangMai", expectedHandles: {} }],
    [fourSeasEnt],
  );
  assert.equal(merged.length, 2);

  const acc4Seas = createConnectedAccount({
    entityId: fourSeasEnt.id,
    familyId: "x",
    handle: "@4seasDeSoc",
    displayName: "4Seas",
    kind: "delegated",
  });
  const accZcm = createConnectedAccount({
    entityId: "entity:zuchiangmai",
    familyId: "x",
    handle: "@ZuChiangMai",
    displayName: "ZuChiangMai",
    kind: "multi",
  });
  const all = [acc4Seas, accZcm];

  assert.deepEqual(
    filterConnectedAccountsForEntity(all, fourSeasEnt.id).map((a) => a.handle),
    ["4seasDeSoc"],
  );
  assert.deepEqual(
    filterConnectedAccountsForEntity(all, "entity:zuchiangmai").map((a) => a.handle),
    ["ZuChiangMai"],
  );
  assert.deepEqual(
    removeConnectedAccountsForEntity(all, fourSeasEnt.id).map((a) => a.handle),
    ["ZuChiangMai"],
  );
});
