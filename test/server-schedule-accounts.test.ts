import assert from "node:assert/strict";
import test from "node:test";
import type { CitySchedulableAccount, PublishWork } from "../src/contracts/composer.ts";
import type { ConnectedChannelAccount } from "../src/core/channel-accounts.ts";
import { buildDemoCityBundle } from "../src/core/demo-seed.ts";
import * as scheduling from "../src/core/server-schedule.ts";

const accounts: ConnectedChannelAccount[] = ["alice", "bob"].map((handle) => ({
  id: "acc-" + handle, entityId: "entity:zcm", familyId: "x", handle: "@" + handle.toUpperCase(),
  displayName: handle, kind: "multi", defaultChannel: "x", addedAt: 100,
}));
const city: CitySchedulableAccount[] = ["alice", "bob"].map((handle) => ({
  id: "city-" + handle, platform: "x", owner: "city", handle, name: handle, entityIds: ["entity:zcm"],
}));
const work: PublishWork = {
  kind: "short", tags: [], segments: [{ text: "Shared", media: [] }],
};
const input = {
  session: buildDemoCityBundle().session, runAt: 1000, work,
  matched: scheduling.matchSchedulableTargets(accounts, city, "entity:zcm"),
};

test("X scheduling matches normalized handles and skips a missing account in the same entity", () => {
  const matched = scheduling.matchSchedulableTargets(accounts.slice(1), city.slice(0, 1), "entity:zcm");
  assert.deepEqual(matched, []);
  assert.deepEqual(input.matched.map((m) => m.target.account), ["city-alice", "city-bob"]);
});

test("each scheduled X account gets only its own edit with legacy channel fallback", async () => {
  const requests = await scheduling.buildServerScheduleRequests({
    ...input,
    overrides: {
      "acc-bob": { mode: "customized", segments: [{ text: "Bob", media: [] }] },
      x: { mode: "customized", segments: [{ text: "Legacy", media: [] }] },
      farcaster: { mode: "customized", destinationSubtarget: "/unrelated" },
    },
  });
  assert.deepEqual(requests.map((r) => [r.targets.map((t) => t.account), r.segments, r.channel]), [
    [["city-alice"], [{ text: "Legacy" }], undefined],
    [["city-bob"], [{ text: "Bob" }], undefined],
  ]);
});

test("identical unedited X targets share one schedule and missing targets create none", async () => {
  const requests = await scheduling.buildServerScheduleRequests({ ...input, overrides: {} });
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0]?.targets, input.matched.map((m) => m.target));
  assert.deepEqual(requests[0]?.segments, [{ text: "Shared" }]);
  assert.deepEqual(await scheduling.buildServerScheduleRequests({ ...input, overrides: {}, matched: [] }), []);
});

test("a blank X identity cannot schedule on the first account of an entity", () => {
  const blank = accounts.map((item) => ({ ...item, handle: "" }));
  assert.deepEqual(scheduling.matchSchedulableTargets(blank, city, "entity:zcm"), []);
});

test("scheduling refuses unrelated entities and ambiguous delegated holders", () => {
  const first = city[0];
  assert.ok(first);
  const selected = accounts.slice(0, 1);
  assert.deepEqual(scheduling.matchSchedulableTargets(selected, [{ ...first, entityIds: ["elsewhere"] }], "entity:zcm"), []);
  const ambiguous = ["one", "two"].map((holder) => ({ ...first, owner: "delegated" as const, holder }));
  assert.deepEqual(scheduling.matchSchedulableTargets(selected, ambiguous, "entity:zcm"), []);
});
