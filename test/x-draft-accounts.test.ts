import assert from "node:assert/strict";
import test from "node:test";
import type { CitySchedulableAccount } from "../src/contracts/composer.ts";
import type { ConnectedChannelAccount } from "../src/core/channel-accounts.ts";
import { matchSchedulableTargets } from "../src/core/server-schedule.ts";
import { directArticleIds, articleAccounts, isPolDraftRow, resolveArticleAccount } from "../src/core/x-draft-accounts.ts";

const scope = "city/viewer";
const entity = "city:main";
const local = (handle: string, xDraftVia?: "browser" | "post"): ConnectedChannelAccount => ({
  id: "x::" + handle,
  entityId: entity,
  handle,
  familyId: "x",
  defaultChannel: "x-article",
  kind: "manual",
  displayName: handle,
  ...(xDraftVia ? { xDraftVia } : {}),
  addedAt: 1,
});
const accounts: CitySchedulableAccount[] = [
  { id: "12", platform: "x", owner: "city", name: "North", handle: "@North", entityIds: [entity] },
  { id: "13", platform: "x", owner: "me", name: "East", handle: "East", entityIds: ["me:viewer"] },
  {
    id: "14",
    platform: "x",
    owner: "delegated",
    holder: "did:zu:team",
    name: "West",
    handle: "West",
    entityIds: ["delegated:team"],
  },
];
test("extra Post rows require a fresh, scoped selection and do not alter the manual account list", () => {
  const manual = [local("north", "post"), local("east", "post")];
  const rows = articleAccounts(manual, accounts, scope, entity);
  assert.deepEqual(manual, [local("north", "post"), local("east", "post")]);
  assert.equal(rows.length, 3);
  const [north, east, west] = rows;
  assert.ok(north && east && west);
  assert.equal(north, manual[0]);
  assert.deepEqual(
    rows.map((a) => isPolDraftRow(a.id)),
    [false, true, true],
  );
  assert.equal(resolveArticleAccount(accounts, scope, entity, local("east", "post").id, "east"), undefined);
  assert.equal(resolveArticleAccount(accounts, scope, entity, north.id, "North")?.account, "12");
  assert.equal(resolveArticleAccount(accounts, scope, entity, east.id, "East")?.account, "13");
  assert.deepEqual(resolveArticleAccount(accounts, scope, entity, west.id, "West"), {
    platform: "x",
    owner: "delegated",
    holder: "did:zu:team",
    account: "14",
  });
  assert.equal(east.entityId, undefined);
  assert.equal(west.entityId, undefined);
  assert.deepEqual(matchSchedulableTargets(rows, accounts, entity), []);
  assert.deepEqual(articleAccounts(manual, accounts, undefined, entity), manual);
  assert.deepEqual(articleAccounts(manual, accounts, scope, "local-entity:group"), manual);
});
test("an explicit row cannot be reused after a change of viewer, account, entity or holder", () => {
  const west = articleAccounts([], accounts, scope, entity).find((a) => a.handle === "West");
  assert.ok(west);
  const resolve = (list: CitySchedulableAccount[], s = scope, e = entity, h = west.handle) =>
    resolveArticleAccount(list, s, e, west.id, h);
  assert.equal(resolve(accounts, "other/viewer"), undefined);
  assert.equal(resolve(accounts, scope, "city:other"), undefined);
  assert.equal(resolve(accounts, scope, entity, "North"), undefined);
  assert.equal(resolve([]), undefined);
  const target = accounts[2];
  assert.ok(target);
  for (const altered of [
    { ...target, id: "22" },
    { ...target, holder: "other" },
    { ...target, handle: "@@West" },
  ]) {
    assert.equal(resolve([altered]), undefined);
  }
  assert.equal(resolve([...accounts, target]), undefined);
  assert.deepEqual(articleAccounts([], [target, target], scope, entity), []);
  assert.deepEqual(articleAccounts([], [{ ...target, holder: "" }], scope, entity), []);
});

test("all local X accounts default to direct browser mode unless opted into Post", () => {
  const direct = { ...local("South"), kind: "delegated" as const };
  const defaultLocal = [local("North"), local("East"), direct];
  const defaultRows = articleAccounts(defaultLocal, accounts, scope, entity);
  assert.deepEqual(defaultRows.slice(0, 3), defaultLocal);
  assert.deepEqual([...directArticleIds(defaultRows, accounts)], ["x::North", "x::East", direct.id]);

  const optInRows = articleAccounts([local("North", "post"), direct], accounts, scope, entity);
  assert.deepEqual([...directArticleIds(optInRows, accounts)], [direct.id]);
  assert.deepEqual([...directArticleIds(optInRows, [...accounts, accounts[0]!])], [direct.id]);
  assert.deepEqual([...directArticleIds(optInRows, [])], [direct.id]);
  assert.equal(directArticleIds([{ ...direct, handle: "" }], []).size, 0);
  assert.equal(directArticleIds([direct, { ...direct, id: "other" }], []).size, 0);
});
