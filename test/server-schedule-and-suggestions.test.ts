import assert from "node:assert/strict";
import test from "node:test";
import background from "../entrypoints/background.ts";
import type { CitySchedulableAccount, PublishWork } from "../src/contracts/composer.ts";
import type { ExtensionRequest, ExtensionResponse } from "../src/contracts/messages.ts";
import type { ConnectedChannelAccount } from "../src/core/channel-accounts.ts";
import {
  parseCityStatePayload,
  parseCreatorCredits,
  parseMaterial,
  parseStoredSuggestion,
  serializeWireCreators,
} from "../src/core/city-bridge-parser.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";
import { buildServerScheduleRequest, matchSchedulableTargets } from "../src/core/server-schedule.ts";

const SCHEDULABLE: readonly CitySchedulableAccount[] = [
  {
    platform: "x",
    id: "city-x",
    owner: "city",
    handle: "zuchiangmai",
    name: "ZuChiangMai",
    entityIds: ["entity:zcm"],
  },
  {
    platform: "farcaster",
    id: "city-fc",
    owner: "city",
    handle: "zuchiangmai",
    name: "ZuChiangMai",
    entityIds: ["entity:zcm"],
  },
  {
    platform: "ins",
    id: "city-ins",
    owner: "delegated",
    holder: "did:zu:curator",
    handle: "zuchiangmai_ig",
    name: "ZCM IG",
    entityIds: ["entity:zcm"],
  },
];

const SELECTED: readonly ConnectedChannelAccount[] = [
  {
    id: "acc-sub",
    entityId: "entity:zcm",
    familyId: "substack",
    handle: "zuchiangmai",
    displayName: "Substack",
    kind: "publication",
    defaultChannel: "substack",
    addedAt: 100,
  },
  {
    id: "acc-x",
    entityId: "entity:zcm",
    familyId: "x",
    handle: "zuchiangmai",
    displayName: "ZuChiangMai X",
    kind: "multi",
    defaultChannel: "x",
    addedAt: 100,
  },
  {
    id: "acc-fc",
    entityId: "entity:zcm",
    familyId: "farcaster",
    handle: "zuchiangmai",
    displayName: "ZuChiangMai FC",
    kind: "primary",
    defaultChannel: "farcaster",
    subtarget: "/zuzalu",
    addedAt: 100,
  },
  {
    id: "acc-ig",
    entityId: "entity:zcm",
    familyId: "instagram",
    handle: "zuchiangmai_ig",
    displayName: "ZCM IG",
    kind: "primary",
    defaultChannel: "instagram",
    addedAt: 100,
  },
];

test("matchSchedulableTargets pairs short-form bound accounts and excludes long-form and local-only brands", () => {
  const matched = matchSchedulableTargets(SELECTED, SCHEDULABLE, "entity:zcm");
  assert.deepEqual(
    matched.map((m) => m.target),
    [
      { platform: "x", account: "city-x", owner: "city" },
      { platform: "farcaster", account: "city-fc", owner: "city" },
      { platform: "ins", account: "city-ins", owner: "delegated", holder: "did:zu:curator" },
    ],
  );
  assert.deepEqual(matchSchedulableTargets(SELECTED, SCHEDULABLE, "local-entity:1"), []);
});

test("buildServerScheduleRequest reuses remote Archive CIDs and encodes inline local media bytes", async () => {
  const demo = buildDemoCityBundle();
  const matched = matchSchedulableTargets(SELECTED, SCHEDULABLE, "entity:zcm");
  const work: PublishWork = {
    kind: "short",
    title: "Longevity Recap",
    tags: [],
    segments: [
      {
        text: "Post-meal slope recovery predicts metabolic drift years before fasting glucose.",
        media: [
          {
            cid: "bafkreiarchivephoto1",
            name: "roundtable.jpg",
            mime: "image/jpeg",
            size: 1024,
            origin: "archive",
            fromRef: "arc:p1",
            source: { kind: "url", url: "https://zuchiangmai.com/media/1.jpg" },
          },
          {
            cid: "quote-local-1",
            name: "quote.png",
            mime: "image/png",
            size: 4,
            origin: "local",
            fromRef: "arc:audio-1",
            source: { kind: "inline", bytes: new Uint8Array([137, 80, 78, 71]) },
          },
        ],
      },
    ],
  };

  const runAt = Date.now() + 3600_000;
  const req = await buildServerScheduleRequest({
    session: demo.session,
    runAt,
    title: "Longevity Recap",
    eventId: "ev-longevity",
    sourceRefs: ["arc:p1", "arc:audio-1"],
    work,
    overrides: {},
    matched,
  });

  assert.equal(req.cityHost, "zuchiangmai.com");
  assert.equal(req.channel, "zuzalu");
  assert.equal(req.targets.length, 3);
  assert.equal(req.segments.length, 1);
  const segMedia = req.segments[0]?.media ?? [];
  assert.equal(segMedia.length, 2);
  assert.equal(segMedia[0]?.cid, "bafkreiarchivephoto1");
  assert.equal(segMedia[0]?.bytesBase64, undefined);
  assert.equal(segMedia[1]?.cid, undefined);
  assert.equal(typeof segMedia[1]?.bytesBase64, "string");
  assert.ok((segMedia[1]?.bytesBase64?.length ?? 0) > 0);
});

test("parseCityStatePayload and background bridge route server schedule and editorial suggestions to matching city tab", async () => {
  const demo = buildDemoCityBundle();
  const parsed = parseCityStatePayload(demo);
  assert.ok(parsed);
  assert.equal(parsed.session.aiAvailable, true);
  assert.equal(parsed.schedulableAccounts?.length, 4);

  const parsedSug = parseStoredSuggestion({
    id: "sug-1",
    authorLabel: "Suggested edit",
    kind: "replace-text",
    summary: "Sharpen lead",
    targetText: "Before",
    proposedText: "After",
    createdAt: 123,
  });
  assert.equal(parsedSug?.id, "sug-1");
  assert.equal(parsedSug?.authorLabel, "Suggested edit");
  assert.equal(
    parseStoredSuggestion({ id: "sug-fallback", kind: "replace-text", summary: "Tighten" })?.authorLabel,
    "Suggested edit",
  );
  assert.equal(
    parseStoredSuggestion({ id: "sug-legacy-ed", authorLabel: "City Editor", kind: "replace-text", summary: "Tighten" })?.authorLabel,
    "Suggested edit",
  );
  assert.equal(
    parseStoredSuggestion({ id: "sug-legacy-arc", authorLabel: "City Archive", kind: "insert-figure", summary: "Add figure" })?.authorLabel,
    "Archive",
  );

  const storage: Record<string, unknown> = {};
  const sent: Array<{ tab: number; type: string }> = [];
  let listener: ((request: ExtensionRequest, sender: object, done: (response: ExtensionResponse) => void) => void) | undefined;
  const dispatch = (req: ExtensionRequest) =>
    new Promise<ExtensionResponse>((resolve) => {
      assert.ok(listener);
      listener(req, {}, resolve);
    });
  const noop = { addListener() {} };

  const api = {
    runtime: {
      onMessage: {
        addListener(cb: typeof listener) {
          listener = cb;
        },
      },
      onMessageExternal: noop,
      onInstalled: noop,
      async sendMessage() {},
      getManifest: () => ({}),
    },
    tabs: {
      onUpdated: noop,
      onRemoved: noop,
      query: async () => [
        { id: 10, url: "https://other.zuzalu.ink/post" },
        { id: 20, url: "https://zuchiangmai.com/post" },
      ],
      async sendMessage(tab: number, msg: { type: string }) {
        sent.push({ tab, type: msg.type });
        if (msg.type === "CITY_RPC_SCHEDULE_DRAFT") {
          return { ok: true, data: { draftId: "sched-99", runAt: 1900000000000, sentCount: 2, errors: [] } };
        }
        if (msg.type === "CITY_RPC_SUGGEST_EDITS") {
          return {
            ok: true,
            data: {
              suggestions: [
                {
                  id: "sug-fig-1",
                  authorLabel: "Archive",
                  kind: "insert-figure",
                  summary: "Add stage photo",
                  figureCid: "cid-p2",
                  figureLabel: "Whiteboard curve",
                  createdAt: 500,
                },
              ],
            },
          };
        }
        return { ok: false };
      },
    },
    storage: {
      local: {
        get: async () => structuredClone(storage),
        async set(update: Record<string, unknown>) {
          Object.assign(storage, structuredClone(update));
        },
      },
    },
  };

  const original = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  Object.defineProperty(globalThis, "chrome", { configurable: true, value: api });
  try {
    await background.main?.();
    const schedResp = await dispatch({
      type: "SCHEDULE_ON_CITY",
      req: {
        cityHost: "zuchiangmai.com",
        cityDid: "did:zu:zuchiangmai",
        viewerDid: "did:zu:alice",
        runAt: 1900000000000,
        targets: [{ platform: "x", account: "city-x", owner: "city" }],
        segments: [{ text: "Scheduled thread" }],
      },
    });
    assert.ok(schedResp.ok && "scheduled" in schedResp);
    assert.equal(schedResp.scheduled.draftId, "sched-99");
    assert.equal(schedResp.scheduled.sentCount, 2);

    const sugResp = await dispatch({
      type: "SUGGEST_CITY_EDITS",
      req: {
        cityHost: "zuchiangmai.com",
        cityDid: "did:zu:zuchiangmai",
        viewerDid: "did:zu:alice",
        plainText: "Sample article paragraph.",
        eventId: "ev-longevity",
      },
    });
    assert.ok(sugResp.ok && "suggestions" in sugResp);
    assert.equal(sugResp.suggestions.length, 1);
    assert.equal(sugResp.suggestions[0]?.authorLabel, "Archive");
    assert.equal(sugResp.suggestions[0]?.figureCid, "cid-p2");
    assert.deepEqual(sent, [
      { tab: 20, type: "CITY_RPC_SCHEDULE_DRAFT" },
      { tab: 20, type: "CITY_RPC_SUGGEST_EDITS" },
    ]);
  } finally {
    if (original) Object.defineProperty(globalThis, "chrome", original);
    else Reflect.deleteProperty(globalThis, "chrome");
  }
});

test("a different X handle must never inherit the entity's scheduled account", () => {
  const alice = SELECTED.find(item => item.familyId === "x");
  assert.ok(alice);
  assert.equal(matchSchedulableTargets([{ ...alice, handle: "alice" }], SCHEDULABLE, "entity:zcm").length, 0);
});

test("parseCreatorCredits and parseCityStatePayload strip city self-credits while keeping real people and third-party orgs", () => {
  const standalone = parseCreatorCredits({
    creator: [
      { did: "did:zu:zcm", name: "ZuChiangMai", role: "Author" },
      { name: "Zuzalu ChiangMai", type: "Organization", role: "Editor" },
      { did: "did:plc:alice", name: "Alice", role: "Speaker" },
      { name: "4Seas", type: "Organization", role: "Host" },
    ],
    contributor: [{ handle: "@ZuChiangMai", role: "Editor" }, { name: "Bob", role: "Editor" }],
    translator: [{ name: "Zuzalu Chiang Mai" }],
    creditText: "ZuChiangMai",
  });
  assert.deepEqual(
    standalone.creator?.map((c) => c.name),
    ["Alice", "4Seas"],
  );
  assert.deepEqual(
    standalone.contributor?.map((c) => c.name),
    ["Bob"],
  );
  assert.equal(standalone.translator, undefined);
  assert.equal(standalone.creditText, undefined);

  const customCity = parseCreatorCredits(
    {
      creator: [
        { did: "did:zu:zuberlin", name: "Community Desk", role: "Author" },
        { name: "ZuBerlin", type: "Organization", role: "Editor" },
        { did: "did:plc:alice", name: "Alice", role: "Author" },
      ],
      agent: [
        {
          roleName: "Drafting",
          model: "example/v1",
          operator: { did: "did:zu:zuberlin", name: "ZuBerlin", type: "Organization" },
          with: ["did:zu:zuberlin", "did:plc:alice"],
        },
      ],
      creditText: "ZuBerlin",
    },
    { cityDid: "did:zu:zuberlin", cityName: "ZuBerlin" },
  );
  assert.deepEqual(
    customCity.creator?.map((c) => c.name),
    ["Alice"],
  );
  assert.equal(customCity.agent?.[0]?.operator, undefined);
  assert.deepEqual(customCity.agent?.[0]?.with, ["did:plc:alice"]);
  assert.equal(customCity.creditText, undefined);

  const wire = serializeWireCreators(
    [
      { did: "did:zu:zuberlin", name: "ZuBerlin", type: "Organization" },
      { did: "did:plc:alice", name: "Alice", role: "Author" },
    ],
    { cityDid: "did:zu:zuberlin", cityName: "ZuBerlin" },
  );
  assert.deepEqual(wire, [{ did: "did:plc:alice", name: "Alice", roleName: "Author" }]);

  const bundle = parseCityStatePayload({
    session: {
      cityHost: "zuberlin.zuzalu.ink",
      cityDid: "did:zu:zuberlin",
      viewerDid: "did:plc:alice",
      activeEntityId: "me:alice",
      activeEntityKind: "me",
      activeEntityName: "Alice",
      autoCredit: true,
      expectedHandles: {},
    },
    entities: [
      { id: "city:zuberlin", kind: "city", name: "ZuBerlin", expectedHandles: {} },
      { id: "me:alice", kind: "me", name: "Alice", expectedHandles: {} },
    ],
    events: [],
    materials: [
      {
        id: "m1",
        ref: "arc:m1",
        pool: "archive",
        kind: "image",
        title: "Stage photo",
        authorName: "ZuBerlin",
        creator: [{ did: "did:zu:zuberlin", name: "ZuBerlin", type: "Organization" }],
      },
    ],
    drafts: [
      {
        id: "d1",
        format: "article",
        title: "Recap",
        lead: "",
        plainText: "Body",
        creator: [
          { did: "did:zu:zuberlin", name: "ZuBerlin", type: "Organization", role: "Editor" },
          { did: "did:plc:alice", name: "Alice", role: "Speaker" },
        ],
        creditText: "ZuChiangMai Sleep Week",
        updatedAt: 1000,
      },
    ],
    posted: [
      {
        key: "p1",
        at: 1000,
        title: "Published",
        excerpt: "",
        creator: [{ name: "ZuBerlin", type: "Organization" }],
        receipts: [],
      },
    ],
  });
  assert.ok(bundle);
  assert.equal(bundle.materials[0]?.authorName, undefined);
  assert.equal(bundle.materials[0]?.creator, undefined);
  assert.deepEqual(
    bundle.drafts[0]?.creator?.map((c) => c.name),
    ["Alice"],
  );
  assert.equal(bundle.drafts[0]?.creditText, "ZuChiangMai Sleep Week");
  assert.equal(bundle.posted[0]?.creator, undefined);

  const legacyMaterial = parseMaterial({
    id: "m-legacy",
    ref: "arc:m-legacy",
    pool: "archive",
    kind: "image",
    title: "Legacy photo",
    authorName: "ZuChiangMai",
  });
  assert.equal(legacyMaterial?.authorName, undefined);
});
