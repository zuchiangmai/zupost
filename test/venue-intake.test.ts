import assert from "node:assert/strict";
import test from "node:test";
import type {
  AssetRef,
  ChannelId,
  CityBridgeBundle,
  CityIdentitySession,
} from "../src/contracts/composer.ts";
import type { StudioHandoffState } from "../src/contracts/messages.ts";
import {
  buildStudioUrl,
  mergeCityDraftLists,
  parseCityStatePayload,
  parseDraft,
  parseOpenStudioBridgeMessage,
  parseStudioHandoff,
  runOpenStudioHandoff,
  type StudioTabSummary,
} from "../src/core/city-bridge-parser.ts";
import {
  buildVenuePublishJob,
  deriveThreadFromDeckSections,
  groupVenueDraftPairs,
  hydrateVenueDraftPair,
  resolveDeliveryForChannel,
  resolveVenueDraftPair,
} from "../src/core/format-engine.ts";

const SAMPLE_SESSION: CityIdentitySession = {
  cityHost: "zuchiangmai.com",
  cityDid: "did:zu:city-zcm",
  viewerDid: "did:zu:alice",
  viewerName: "alice",
  activeEntityId: "city:zuchiangmai",
  activeEntityKind: "city",
  activeEntityName: "ZuChiangMai",
  autoCredit: true,
  expectedHandles: {
    substack: "zuchiangmai",
    "x-article": "@zuchiangmai",
    x: "@zuchiangmai",
    linkedin: "zuchiangmai",
  },
};

function makeVenuePhoto(cid: string, fromRef: string): AssetRef {
  return {
    cid,
    name: `${cid}.jpg`,
    mime: "image/jpeg",
    size: 48_000,
    width: 1600,
    height: 1200,
    origin: "archive",
    fromRef,
    credit: "alice",
    source: { kind: "url", url: `https://zuchiangmai.com/.well-known/zu-blob/${cid}` },
    aspectCrops: {
      "4:5": { kind: "url", url: `https://zuchiangmai.com/media/${cid}-4x5.jpg` },
      "16:9": { kind: "url", url: `https://zuchiangmai.com/media/${cid}-16x9.jpg` },
    },
  };
}

test("parseDraft backward-compatibly parses legacy city drafts and rich venue dual-drafts", () => {
  const legacy = parseDraft({
    id: "draft-legacy-01",
    format: "article",
    title: "Morning Notes",
    lead: "Quick summary.",
    plainText: "First paragraph.\n\nSecond paragraph.",
    mediaCount: 0,
    updatedAt: 1796800000000,
  });
  assert.ok(legacy);
  assert.equal(legacy.id, "draft-legacy-01");
  assert.equal(legacy.deckSections, undefined);
  assert.equal(legacy.assets, undefined);
  assert.equal(legacy.pairedDraftId, undefined);

  const venueDeck = parseDraft({
    id: "venue-deck-win1",
    format: "article",
    title: "Longevity Roundtable — Illustrated Deck",
    lead: "Timestamped room slides and speaker takeaways.",
    plainText: "",
    eventId: "ev-longevity-01",
    pairedDraftId: "venue-note-win1",
    fromRefs: ["arc:venue-take-win1", "arc:venue-deck-win1"],
    deckSections: [
      {
        slide: 1,
        timeMs: 15_000,
        text: "Annual fasting glucose misses early post-meal metabolic drift by years.",
        imageCid: "cid-slide-1",
        imageMime: "image/jpeg",
      },
      {
        slide: 2,
        timeMs: 145_000,
        text: "Pairing quarterly ApoB checks with 14-day glucose curves catches slope changes early.",
        imageCid: "cid-slide-2",
        imageMime: "image/png",
      },
      {
        slide: "invalid",
        text: 42,
      },
    ],
    assets: [
      makeVenuePhoto("cid-slide-1", "arc:photo-01"),
      {
        cid: "cid-slide-2",
        mime: "image/png",
        fromRef: "arc:photo-02",
      },
      {
        invalid: true,
      },
    ],
    updatedAt: 1796810000000,
  });

  assert.ok(venueDeck);
  assert.equal(venueDeck.pairedDraftId, "venue-note-win1");
  assert.equal(venueDeck.deckSections?.length, 2);
  assert.equal(venueDeck.deckSections?.[0]?.slide, 1);
  assert.equal(venueDeck.deckSections?.[0]?.timeMs, 15_000);
  assert.equal(venueDeck.deckSections?.[1]?.imageMime, "image/png");
  assert.equal(venueDeck.assets?.length, 2);
  assert.equal(venueDeck.assets?.[1]?.name, "cid-slide-2.png");
  assert.equal(venueDeck.mediaCount, 2);
  assert.ok(venueDeck.plainText.includes("Annual fasting glucose"));
});

test("ZUPOST_OPEN_STUDIO bridge parsing, handoff persistence, and inline draft merge preserve dual-draft pairs", () => {
  const inlineArticleRaw = {
    id: "venue-note-win2",
    format: "article",
    title: "Decentralized Archives Workshop",
    lead: "Room synthesis and key protocol notes.",
    plainText: "## Storage Quotas\n\nHot quota updates keep venue spooling uninterrupted.",
    eventId: "ev-archives-02",
    pairedDraftId: "venue-deck-win2",
    fromRefs: ["arc:venue-note-win2"],
    assets: [makeVenuePhoto("cid-arch-1", "arc:arch-photo-1")],
    updatedAt: 1796820000000,
  };

  const inlineDeckRaw = {
    id: "venue-deck-win2",
    format: "article",
    title: "Decentralized Archives Workshop — Deck",
    lead: "3 aligned slides.",
    plainText: "",
    eventId: "ev-archives-02",
    pairedDraftId: "venue-note-win2",
    fromRefs: ["arc:venue-deck-win2"],
    deckSections: [
      {
        slide: 1,
        timeMs: 12_000,
        text: "Append-only Opus reels stream in 5-minute parts.",
        imageCid: "cid-arch-1",
        imageMime: "image/jpeg",
      },
    ],
    updatedAt: 1796820001000,
  };

  const openMsg = parseOpenStudioBridgeMessage({
    channel: "zupost-city-bridge",
    direction: "from-city",
    type: "ZUPOST_OPEN_STUDIO",
    draft: inlineArticleRaw,
    drafts: [inlineArticleRaw, inlineDeckRaw],
  });

  assert.ok(openMsg);
  assert.equal(openMsg.eventId, "ev-archives-02");
  assert.equal(openMsg.draftId, "venue-note-win2");
  assert.equal(openMsg.draft?.pairedDraftId, "venue-deck-win2");
  assert.equal(openMsg.drafts?.length, 2);

  const studioUrl = buildStudioUrl("chrome-extension://zupost/studio.html", {
    ...(openMsg.eventId ? { eventId: openMsg.eventId } : {}),
    ...(openMsg.draftId ? { draftId: openMsg.draftId } : {}),
  });
  assert.equal(
    studioUrl,
    "chrome-extension://zupost/studio.html?event=ev-archives-02&draft=venue-note-win2",
  );

  const handoff = parseStudioHandoff({
    handoffId: "handoff-1",
    eventId: openMsg.eventId,
    draftId: openMsg.draftId,
    createdAt: 1796820002000,
  });
  assert.deepEqual(handoff, {
    handoffId: "handoff-1",
    eventId: "ev-archives-02",
    draftId: "venue-note-win2",
    createdAt: 1796820002000,
  });

  const cityState = parseCityStatePayload({
    session: SAMPLE_SESSION,
    materials: [],
    drafts: [
      {
        id: "local-city-other",
        format: "article",
        title: "Separate Note",
        lead: "",
        plainText: "Unrelated note.",
        updatedAt: 1796815000000,
      },
    ],
  });
  assert.ok(cityState);

  const merged = mergeCityDraftLists(openMsg.drafts ?? [], cityState.drafts);
  assert.equal(merged.length, 3);
  const pair = resolveVenueDraftPair(merged, handoff?.draftId, handoff?.eventId);
  assert.ok(pair);
  assert.equal(pair.articleDraft?.id, "venue-note-win2");
  assert.equal(pair.deckDraft?.id, "venue-deck-win2");
  assert.equal(pair.activeVariant, "article");
});

test("venue dual-draft hydration transforms manuscript, deckSections, and curated assets across all long-form and short/carousel channels", () => {
  const photo1 = makeVenuePhoto("cid-v-1", "arc:photo-v1");
  const photo2 = makeVenuePhoto("cid-v-2", "arc:photo-v2");
  const photo3 = makeVenuePhoto("cid-v-3", "arc:photo-v3");
  const photo4 = makeVenuePhoto("cid-v-4", "arc:photo-v4");

  const longManuscript = parseDraft({
    id: "venue-note-win9",
    format: "article",
    title: "Biomarker Cohort Synthesis",
    lead: "Full synthesis of the two-hour afternoon clinical session.",
    plainText: [
      "# Biomarker Cohort Synthesis",
      "## Early Drift Detection",
      "Annual fasting panels miss post-meal metabolic drift by several years across healthy cohorts.",
      "> \"Two-week continuous curves expose recovery slope changes immediately.\" — bob",
      "## Actionable Protocols",
      "- Pair quarterly ApoB panels with post-meal curves\n- Anchor sleep onset within a 30-minute window",
      "Practitioners converged on lightweight quarterly baselines rather than invasive annual batteries.",
    ].join("\n\n"),
    eventId: "ev-biomarkers-09",
    pairedDraftId: "venue-deck-win9",
    fromRefs: ["arc:venue-take-win9", "arc:venue-note-win9"],
    assets: [photo1, photo2, photo4],
    updatedAt: 1796850000000,
  });

  const illustratedDeck = parseDraft({
    id: "venue-deck-win9",
    format: "article",
    title: "Biomarker Cohort Synthesis — Illustrated Deck",
    lead: "3 visual chapters aligned to the room recording.",
    plainText: "",
    eventId: "ev-biomarkers-09",
    pairedDraftId: "venue-note-win9",
    fromRefs: ["arc:venue-take-win9", "arc:venue-deck-win9"],
    deckSections: [
      {
        slide: 1,
        timeMs: 20_000,
        text: "Annual fasting panels miss post-meal metabolic drift by years across healthy residents.",
        imageCid: "cid-v-1",
        imageMime: "image/jpeg",
      },
      {
        slide: 2,
        timeMs: 210_000,
        text: "Pairing quarterly ApoB checks with two-week post-meal curves exposes slope shifts early. Continuous tracking also reveals how late meals flatten overnight recovery.",
        imageCid: "cid-v-2",
        imageMime: "image/jpeg",
      },
      {
        slide: 3,
        timeMs: 480_000,
        text: "Anchoring sleep onset within a 30-minute window doubled recovery velocity across the cohort.",
        imageCid: "cid-v-3",
        imageMime: "image/jpeg",
      },
    ],
    assets: [photo1, photo2, photo3],
    updatedAt: 1796850001000,
  });

  assert.ok(longManuscript);
  assert.ok(illustratedDeck);

  const pairs = groupVenueDraftPairs([illustratedDeck, longManuscript]);
  assert.equal(pairs.length, 1);

  const resolvedDeckFirst = resolveVenueDraftPair([illustratedDeck, longManuscript], "venue-deck-win9");
  assert.ok(resolvedDeckFirst);
  assert.equal(resolvedDeckFirst.activeVariant, "deck");
  assert.equal(resolvedDeckFirst.articleDraft?.id, "venue-note-win9");
  assert.equal(resolvedDeckFirst.deckDraft?.id, "venue-deck-win9");

  const hydrated = hydrateVenueDraftPair(resolvedDeckFirst);
  assert.equal(hydrated.draftId, "venue-deck-win9");
  assert.equal(hydrated.eventId, "ev-biomarkers-09");
  assert.equal(hydrated.curatedAssets.length, 4);
  assert.equal(hydrated.cover?.cid, "cid-v-1");
  assert.equal(hydrated.figures.length, 3);
  assert.ok(hydrated.cleanHtml.includes("<h2>Early Drift Detection</h2>"));
  assert.ok(hydrated.cleanHtml.includes("<blockquote><p>"));
  assert.ok(hydrated.cleanHtml.includes("<ul><li>"));
  assert.ok(hydrated.sourceRefs.includes("arc:venue-take-win9"));
  assert.ok(hydrated.sourceRefs.includes("arc:photo-v4"));

  const targets: readonly ChannelId[] = [
    "substack",
    "x-article",
    "medium",
    "linkedin-article",
    "x",
    "threads",
    "bsky",
    "instagram",
    "linkedin",
  ];

  const job = buildVenuePublishJob({
    hydrated,
    targets,
    session: SAMPLE_SESSION,
    surface: "studio",
    relayCanonical: true,
    substackPub: "zuchiangmai",
  });

  assert.equal(job.canonicalSourceChannel, "substack");
  assert.equal(job.eventId, "ev-biomarkers-09");
  assert.equal(job.overrides?.substack?.destinationSubtarget, "zuchiangmai");

  const canonicalUrl = "https://zuchiangmai.substack.com/p/biomarker-cohort-synthesis";

  for (const longCh of ["x-article", "substack", "medium", "linkedin-article"] as const) {
    const delivery = resolveDeliveryForChannel(longCh, job.work, {
      ...(job.overrides?.[longCh] ? { override: job.overrides[longCh] } : {}),
    });
    assert.equal(delivery.kind, "article");
    if (delivery.kind === "article") {
      assert.equal(delivery.title, "Biomarker Cohort Synthesis");
      assert.equal(delivery.cover?.cid, "cid-v-1");
      assert.equal(delivery.orderedFigures.length, 3);
      assert.ok(delivery.cleanHtml.includes("<h2>Early Drift Detection</h2>"));
    }

    const fromDeckView = resolveDeliveryForChannel(longCh, hydrated.deckShortWork, {});
    assert.equal(fromDeckView.kind, "article");
  }

  const xThread = resolveDeliveryForChannel("x", job.work, {
    ...(job.overrides?.x ? { override: job.overrides.x } : {}),
    canonicalUrl,
    maxSegmentChars: 280,
    maxMediaPerSegment: 4,
  });
  assert.equal(xThread.kind, "thread");
  if (xThread.kind === "thread") {
    assert.ok(xThread.segments.length >= 3);
    for (const seg of xThread.segments) {
      assert.ok(seg.text.length <= 280, `X segment exceeded 280 chars: ${seg.text.length}`);
    }
    const attachedCids = xThread.segments.flatMap((s) => s.media.map((m) => m.cid));
    assert.ok(attachedCids.includes("cid-v-1"));
    assert.ok(attachedCids.includes("cid-v-2"));
    assert.ok(attachedCids.includes("cid-v-3"));
    assert.ok(attachedCids.includes("cid-v-4"));
    assert.ok((xThread.segments.at(-1)?.text ?? "").includes(canonicalUrl));
  }

  const bskyThread = resolveDeliveryForChannel("bsky", job.work, {
    ...(job.overrides?.bsky ? { override: job.overrides.bsky } : {}),
    canonicalUrl,
    maxSegmentChars: 300,
    maxMediaPerSegment: 4,
  });
  assert.equal(bskyThread.kind, "thread");
  if (bskyThread.kind === "thread") {
    for (const seg of bskyThread.segments) {
      assert.ok(seg.text.length <= 300);
    }
    assert.ok((bskyThread.segments.at(-1)?.text ?? "").includes(canonicalUrl));
  }

  const threadsDelivery = resolveDeliveryForChannel("threads", job.work, {
    ...(job.overrides?.threads ? { override: job.overrides.threads } : {}),
    canonicalUrl,
    maxSegmentChars: 500,
    maxMediaPerSegment: 10,
  });
  assert.equal(threadsDelivery.kind, "thread");
  if (threadsDelivery.kind === "thread") {
    for (const seg of threadsDelivery.segments) {
      assert.ok(seg.text.length <= 500);
    }
    assert.ok((threadsDelivery.segments.at(-1)?.text ?? "").includes(canonicalUrl));
  }

  const igCarousel = resolveDeliveryForChannel("instagram", job.work, {
    ...(job.overrides?.instagram ? { override: job.overrides.instagram } : {}),
    canonicalUrl,
    preferredAspect: "4:5",
  });
  assert.equal(igCarousel.kind, "carousel");
  if (igCarousel.kind === "carousel") {
    assert.equal(igCarousel.preferredAspect, "4:5");
    assert.deepEqual(
      igCarousel.slides.map((s) => s.cid),
      ["cid-v-1", "cid-v-2", "cid-v-3", "cid-v-4"],
    );
    assert.ok(igCarousel.caption.includes("• Annual fasting panels"));
    assert.ok(igCarousel.caption.includes(canonicalUrl));
  }

  const linkedinPost = resolveDeliveryForChannel("linkedin", job.work, {
    ...(job.overrides?.linkedin ? { override: job.overrides.linkedin } : {}),
    canonicalUrl,
    preferredAspect: "16:9",
  });
  assert.equal(linkedinPost.kind, "carousel");
  if (linkedinPost.kind === "carousel") {
    assert.equal(linkedinPost.preferredAspect, "16:9");
    assert.equal(linkedinPost.slides.length, 4);
    assert.ok(linkedinPost.caption.includes(canonicalUrl));
  }

  const longSectionSlides = deriveThreadFromDeckSections({
    deckSections: [
      {
        slide: 1,
        timeMs: 0,
        text: "First sentence explains why continuous room capture removes friction for speakers. Second sentence shows how five-minute Opus parts upload safely even when venue Wi-Fi drops. Third sentence confirms that server alignment merges overtime sessions before drafting.",
        imageCid: "cid-v-1",
      },
    ],
    assets: [photo1],
    title: "Venue Capture Pipeline Architecture Notes",
    maxChars: 180,
  });
  assert.ok(longSectionSlides.length >= 2);
  for (const seg of longSectionSlides) {
    assert.ok(seg.text.length <= 180);
  }
});

test("runOpenStudioHandoff persists inline venue drafts, records handoff state, and opens or focuses Studio tab", async () => {
  let cachedCity: (CityBridgeBundle & { readonly syncedAt: number }) | undefined;
  let storedHandoff: StudioHandoffState | null = null;
  const openTabs: StudioTabSummary[] = [];
  const updatedTabs: Array<{ readonly tabId: number; readonly url?: string; readonly active: boolean }> = [];
  const focusedWindows: number[] = [];
  let seq = 0;

  const firstDeck = parseDraft({
    id: "venue-deck-live-1",
    format: "article",
    title: "Evening Salon — Illustrated Deck",
    lead: "2 aligned slides.",
    plainText: "",
    eventId: "ev-salon-1",
    pairedDraftId: "venue-note-live-1",
    deckSections: [
      { slide: 1, timeMs: 5000, text: "Room audio seals automatically after 3 minutes of silence.", imageCid: "cid-s1" },
    ],
    assets: [makeVenuePhoto("cid-s1", "arc:s1")],
    updatedAt: 1796900000000,
  });
  assert.ok(firstDeck);

  const deps = {
    defaultSession: SAMPLE_SESSION,
    studioBaseUrl: "chrome-extension://zupost/studio.html",
    nextHandoffId: () => `handoff-test-${++seq}`,
    nowMs: () => 1796900005000,
    readCityCache: async () => cachedCity,
    writeCityCache: async (next: CityBridgeBundle & { readonly syncedAt: number }) => {
      cachedCity = next;
    },
    writeHandoff: async (h: StudioHandoffState) => {
      storedHandoff = h;
    },
    broadcastCityState: () => {},
    broadcastHandoff: () => {},
    queryStudioTabs: async () => openTabs,
    updateTab: async (tabId: number, props: { readonly url?: string; readonly active: boolean }) => {
      updatedTabs.push({ tabId, ...props });
    },
    focusWindow: async (windowId: number) => {
      focusedWindows.push(windowId);
    },
    createTab: async (url: string) => {
      openTabs.push({ id: 77, windowId: 12, url });
    },
  };

  const firstRun = await runOpenStudioHandoff(
    {
      type: "OPEN_STUDIO",
      eventId: "ev-salon-1",
      draftId: "venue-deck-live-1",
      articleLang: "en",
      draft: firstDeck,
    },
    deps,
  );

  assert.equal(firstRun.reusedTabId, undefined);
  assert.equal(firstRun.fullUrl, "chrome-extension://zupost/studio.html?event=ev-salon-1&draft=venue-deck-live-1&article=en");
  assert.equal(parseStudioHandoff(firstRun.handoff)?.articleLang, "en");
  assert.equal(openTabs.length, 1);
  assert.equal(cachedCity?.drafts.length, 1);
  assert.equal(cachedCity?.drafts[0]?.deckSections?.length, 1);
  assert.deepEqual(storedHandoff, {
    handoffId: "handoff-test-1",
    eventId: "ev-salon-1",
    draftId: "venue-deck-live-1",
    articleLang: "en",
    createdAt: 1796900005000,
  });

  const secondArticle = parseDraft({
    id: "venue-note-live-1",
    format: "article",
    title: "Evening Salon — Full Essay",
    lead: "Complete synthesis.",
    plainText: "## Findings\n\nFull transcript distilled into chapters.",
    eventId: "ev-salon-1",
    pairedDraftId: "venue-deck-live-1",
    updatedAt: 1796900010000,
  });
  assert.ok(secondArticle);

  const secondRun = await runOpenStudioHandoff(
    {
      type: "OPEN_STUDIO",
      draft: secondArticle,
    },
    deps,
  );

  assert.equal(secondRun.reusedTabId, 77);
  assert.equal(openTabs.length, 1);
  assert.equal(updatedTabs.length, 1);
  assert.equal(updatedTabs[0]?.url, "chrome-extension://zupost/studio.html?event=ev-salon-1&draft=venue-note-live-1");
  assert.deepEqual(focusedWindows, [12]);
  assert.equal(cachedCity?.drafts.length, 2);
});

test("runOpenStudioHandoff broadcasts newDraft intent without navigating reused Studio tab", async () => {
  const parsed = parseOpenStudioBridgeMessage({ type: "OPEN_STUDIO", newDraft: true });
  assert.equal(parsed?.newDraft, true);

  const writtenHandoffs: StudioHandoffState[] = [];
  const broadcastHandoffs: StudioHandoffState[] = [];
  const updatedTabs: Array<{ readonly tabId: number; readonly url?: string; readonly active: boolean }> = [];
  const createdTabs: string[] = [];
  const focusedWindows: number[] = [];

  const deps = {
    defaultSession: SAMPLE_SESSION,
    studioBaseUrl: "chrome-extension://zupost/studio.html",
    nextHandoffId: () => "handoff-new-1",
    nowMs: () => 1796900020000,
    readCityCache: async () => undefined,
    writeCityCache: async () => {},
    writeHandoff: async (h: StudioHandoffState) => {
      writtenHandoffs.push(h);
    },
    broadcastCityState: () => {},
    broadcastHandoff: (h: StudioHandoffState) => {
      broadcastHandoffs.push(h);
    },
    queryStudioTabs: async () => [{ id: 88, windowId: 15, url: "chrome-extension://zupost/studio.html" }],
    updateTab: async (tabId: number, props: { readonly url?: string; readonly active: boolean }) => {
      updatedTabs.push({ tabId, ...props });
    },
    focusWindow: async (windowId: number) => {
      focusedWindows.push(windowId);
    },
    createTab: async (url: string) => {
      createdTabs.push(url);
    },
  };

  const result = await runOpenStudioHandoff({ type: "OPEN_STUDIO", newDraft: true }, deps);
  assert.equal(result.reusedTabId, 88);
  assert.equal(writtenHandoffs.length, 1);
  assert.equal(writtenHandoffs[0]?.newDraft, true);
  assert.equal(broadcastHandoffs.length, 1);
  assert.equal(broadcastHandoffs[0]?.newDraft, true);
  assert.deepEqual(updatedTabs, [{ tabId: 88, active: true }]);
  assert.deepEqual(createdTabs, []);
  assert.deepEqual(focusedWindows, [15]);
});
