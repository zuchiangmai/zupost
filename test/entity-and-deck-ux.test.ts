import assert from "node:assert/strict";
import test from "node:test";
import type {
  CityDraftSummary,
  CityEntityOption,
  CityMaterialItem,
  CityPostedNote,
} from "../src/contracts/composer.ts";
import { parseMaterial, parsePosted } from "../src/core/city-bridge-parser.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";
import {
  collectDeckSlideImageMap,
  resolveDeckSlideFileRef,
} from "../src/core/deck-article.ts";
import {
  acquireCachedDeckSlides,
  evictCachedDeckSlides,
} from "../src/core/deck-slides.ts";
import {
  filterLocalDraftsForEntity,
  filterPostedForEntity,
  filterRealCityDraftsForEntity,
} from "../src/core/entity-scope.ts";
import { isIllustratedDeckDraft } from "../src/core/format-engine.ts";

const ENTITIES: readonly CityEntityOption[] = [
  {
    id: "me:did:zu:alex",
    kind: "me",
    name: "Alex",
    expectedHandles: {
      x: "alex_personal",
    },
  },
  {
    id: "entity:longevity",
    kind: "city",
    name: "Longevity",
    expectedHandles: {
      x: "Zuzalulongevity",
      "x-article": "Zuzalulongevity",
    },
  },
  {
    id: "entity:zuchiangmai",
    kind: "city",
    name: "ZuChiangMai",
    expectedHandles: {
      x: "ZuChiangMai",
      "x-article": "ZuChiangMai",
      bsky: "zuchiangmai.bsky.social",
      substack: "zuchiangmai",
    },
  },
];

test("filterPostedForEntity isolates personal, Longevity, and ZuChiangMai published history", () => {
  const posted: readonly CityPostedNote[] = [
    {
      key: "p-personal-fb",
      at: 1000,
      title: "Hi",
      excerpt: "Hi",
      receipts: [{ platform: "fb", url: "https://facebook.com/post/1", owner: "me" }],
    },
    {
      key: "p-personal-hello",
      at: 2000,
      title: "Hello,World!",
      excerpt: "Hello,World!",
      receipts: [
        { platform: "x", url: "https://x.com/alex_personal/status/1", handle: "alex_personal" },
        { platform: "fb", url: "https://facebook.com/post/2" },
      ],
    },
    {
      key: "p-longevity",
      at: 3000,
      title: "Sleep Week Longevity Thread",
      excerpt: "Sleep Week",
      receipts: [
        {
          platform: "x-article",
          url: "https://x.com/Zuzalulongevity/article/99",
          owner: "city",
          handle: "@Zuzalulongevity",
        },
      ],
    },
    {
      key: "p-zcm",
      at: 4000,
      title: "ZuChiangMai Weekly Digest",
      excerpt: "Weekly digest",
      receipts: [
        {
          platform: "substack",
          url: "https://zuchiangmai.substack.com/p/week-1",
          owner: "city",
          handle: "zuchiangmai.substack.com",
        },
      ],
    },
  ];

  const zcmEntity = ENTITIES[2];
  const longevityEntity = ENTITIES[1];
  const meEntity = ENTITIES[0];

  const zcmPosted = filterPostedForEntity({
    posted,
    activeEntity: zcmEntity,
    allEntities: ENTITIES,
  });
  assert.deepEqual(
    zcmPosted.map((n) => n.key),
    ["p-zcm"],
  );

  const longevityPosted = filterPostedForEntity({
    posted,
    activeEntity: longevityEntity,
    allEntities: ENTITIES,
  });
  assert.deepEqual(
    longevityPosted.map((n) => n.key),
    ["p-longevity"],
  );

  const mePosted = filterPostedForEntity({
    posted,
    activeEntity: meEntity,
    allEntities: ENTITIES,
  });
  assert.deepEqual(
    mePosted.map((n) => n.key),
    ["p-personal-fb", "p-personal-hello"],
  );
});

test("filterRealCityDraftsForEntity excludes Archive pseudo-drafts and scopes real drafts per entity", () => {
  const materials: readonly CityMaterialItem[] = [
    {
      id: "arc:did~deck1",
      ref: "did~deck1",
      pool: "archive",
      kind: "deck",
      title: "Sleep & Cognitive Performance",
      deckPages: 20,
    },
    {
      id: "arc:did~note1",
      ref: "did~note1",
      pool: "archive",
      kind: "text",
      title: "Plain Archive Note",
    },
  ];

  const cityDrafts: readonly CityDraftSummary[] = [
    {
      id: "did~deck1",
      format: "article",
      title: "Sleep & Cognitive Performance",
      lead: "",
      plainText: "20 sections",
      mediaCount: 1,
      updatedAt: 100,
      deckSections: [{ slide: 1, timeMs: 0, text: "Section 1" }],
    },
    {
      id: "did~note1",
      format: "article",
      title: "Plain Archive Note",
      lead: "",
      plainText: "Archive note prose",
      mediaCount: 0,
      updatedAt: 110,
    },
    {
      id: "draft-real-zcm",
      entityId: "entity:zuchiangmai",
      format: "article",
      title: "Real City Draft",
      lead: "",
      plainText: "Work in progress",
      mediaCount: 0,
      updatedAt: 200,
    },
  ];

  const zcmDrafts = filterRealCityDraftsForEntity({
    drafts: cityDrafts,
    materials,
    activeEntity: ENTITIES[2],
    allEntities: ENTITIES,
  });
  assert.deepEqual(
    zcmDrafts.map((d) => d.id),
    ["draft-real-zcm"],
  );

  const localDrafts = [
    { id: "loc-1", entityId: "entity:zuchiangmai" },
    { id: "loc-2", entityId: "me:did:zu:alex" },
  ];
  assert.deepEqual(
    filterLocalDraftsForEntity({
      drafts: localDrafts,
      activeEntity: ENTITIES[2],
      allEntities: ENTITIES,
    }).map((d) => d.id),
    ["loc-1"],
  );
});

test("parseMaterial preserves link and file distinct from Archive deck, and isIllustratedDeckDraft rejects bare short format", () => {
  const linkItem = parseMaterial({
    id: "arc:l1",
    ref: "did~l1",
    pool: "archive",
    kind: "link",
    title: "X link share",
  });
  const fileItem = parseMaterial({
    id: "arc:f1",
    ref: "did~f1",
    pool: "archive",
    kind: "file",
    title: "Standalone_Report.pdf",
  });
  const deckItem = parseMaterial({
    id: "arc:d1",
    ref: "did~d1",
    pool: "archive",
    kind: "deck",
    title: "Sleep & Cognitive Performance",
    deckPages: 20,
  });

  assert.equal(linkItem?.kind, "link");
  assert.equal(fileItem?.kind, "file");
  assert.equal(deckItem?.kind, "deck");

  assert.equal(
    isIllustratedDeckDraft({
      id: "short-1",
      format: "short",
      title: "Quick Tweet",
      lead: "",
      plainText: "Hello",
      mediaCount: 0,
      updatedAt: 1,
    }),
    false,
  );
});

test("collectDeckSlideImageMap ignores non-image PDF CIDs leaked onto deckSections[0]", () => {
  const deckItem: CityMaterialItem = {
    id: "arc:d-sleep",
    ref: "did~d-sleep",
    pool: "archive",
    kind: "deck",
    title: "Sleep & Cognitive Performance",
    deckPages: 20,
    thumbCid: "cid-cover-jpg",
    thumbMime: "image/jpeg",
  };
  const matchedDraft: CityDraftSummary = {
    id: "did~d-sleep",
    format: "article",
    title: "Sleep & Cognitive Performance",
    lead: "",
    plainText: "Body",
    mediaCount: 1,
    updatedAt: 10,
    assets: [
      {
        cid: "cid-raw-pdf",
        name: "slides.pdf",
        mime: "application/pdf",
        size: 15_000_000,
        origin: "archive",
        source: { kind: "url", url: "https://zuchiangmai.com/.well-known/pol-social/media/cid-raw-pdf.pdf" },
      },
    ],
    deckSections: [
      {
        slide: 1,
        timeMs: 0,
        text: "Intro",
        imageCid: "cid-raw-pdf",
        imageMime: "application/pdf",
      },
    ],
  };

  const docRef = resolveDeckSlideFileRef(deckItem, matchedDraft);
  assert.deepEqual(docRef, { cid: "cid-raw-pdf", mime: "application/pdf" });

  const slideMap = collectDeckSlideImageMap(deckItem, matchedDraft);
  assert.equal(slideMap.size, 1);
  assert.equal(slideMap.get(1)?.cid, "cid-cover-jpg");
});

test("acquireCachedDeckSlides deduplicates concurrent blob fetches for the same deck CID", async () => {
  evictCachedDeckSlides("cid-concurrent-test");
  let loadCount = 0;
  const loadBytes = async (): Promise<Uint8Array | undefined> => {
    loadCount += 1;
    await new Promise((r) => setTimeout(r, 15));
    return undefined;
  };

  const [r1, r2, r3] = await Promise.all([
    acquireCachedDeckSlides("cid-concurrent-test", "application/pdf", loadBytes),
    acquireCachedDeckSlides("cid-concurrent-test", "application/pdf", loadBytes),
    acquireCachedDeckSlides("cid-concurrent-test", "application/pdf", loadBytes),
  ]);

  assert.equal(r1, undefined);
  assert.equal(r2, undefined);
  assert.equal(r3, undefined);
  assert.equal(loadCount, 1);
});

test("parsePosted extracts Echo reach metrics and consensus, and demo bundle exposes real block drafts", () => {
  const parsed = parsePosted({
    key: "note-echo-1",
    at: 1733500000000,
    title: "Echo Weekly Note",
    excerpt: "Summary",
    receipts: [{ platform: "substack", url: "https://zuchiangmai.substack.com/p/w1" }],
    echo: {
      ownViews: 4820,
      ownEng: 192,
      replyCount: 14,
      liveSummary: {
        consensus: "Readers discussed post-meal CGM slope.",
      },
      platforms: [
        { platform: "substack", views: 4820, eng: 192, replies: 14 },
      ],
    },
  });

  assert.ok(parsed?.echo);
  assert.equal(parsed?.echo?.totalViews, 4820);
  assert.equal(parsed?.echo?.totalEng, 192);
  assert.equal(parsed?.echo?.replyCount, 14);
  assert.equal(parsed?.echo?.consensus, "Readers discussed post-meal CGM slope.");
  assert.equal(parsed?.echo?.platforms.length, 1);

  const bundle = buildDemoCityBundle();
  const zcm = bundle.entities.find((e) => e.id === "city:zuchiangmai");
  const realDrafts = filterRealCityDraftsForEntity({
    drafts: bundle.drafts,
    materials: bundle.materials,
    activeEntity: zcm,
    allEntities: bundle.entities,
  });
  assert.deepEqual(
    realDrafts.map((d) => d.id),
    ["event-story", "event-manuscript", "draft-longevity-essay", "draft-demoday-thread"],
  );
  assert.ok(bundle.posted[0]?.echo && bundle.posted[0].echo.totalViews > 0);
});
