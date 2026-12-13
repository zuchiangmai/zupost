import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { runXAccountMenuMainWorld } from "../src/adapters/x-mainworld.ts";
import type { XAccountMenuRequest, XAccountMenuResult } from "../src/adapters/inject-types.ts";
import { evaluateInPage, mountPage } from "./x-page-fixture.ts";

async function runMenu(win: Window, request: XAccountMenuRequest): Promise<XAccountMenuResult> {
  const pending = evaluateInPage(win, runXAccountMenuMainWorld.toString(), [request]);
  return (await pending) as XAccountMenuResult;
}

function summary(result: XAccountMenuResult): readonly object[] {
  return Array.from(result.accounts, (a) => ({
    handle: a.handle,
    name: a.displayName,
    kind: a.kind,
    isActive: a.isActive,
  }));
}

test("X account menu waits for late delegated accounts and opens the collapsed personal section", async () => {
  const win = new Window({ url: "https://x.com/home" });
  mountPage(win, { active: "alice", confirmed: 0, cancelled: 0 }, "https://x.com/home");
  const result = await runMenu(win, {});
  assert.equal(result.signedIn, true);
  assert.equal(result.switching, false);
  assert.deepEqual(summary(result), [
    { handle: "alice", name: "Alice", kind: "primary", isActive: true },
    { handle: "cityhall", name: "City Hall", kind: "delegated", isActive: false },
    { handle: "bob", name: "Bob", kind: "multi", isActive: false },
  ]);
  assert.equal(win.document.querySelector('[data-testid="HoverCard"]'), null);
  await win.happyDOM.abort();
});

test("X account menu classifies accounts in any language while acting as the delegated account", async () => {
  const win = new Window({ url: "https://x.com/home" });
  mountPage(win, { active: "cityhall", confirmed: 0, cancelled: 0 }, "https://x.com/home", {
    delegatedHeading: "Agir en tant que…",
    personalHeading: "Comptes personnels",
    actAsLabel: "Agir en tant que",
    switchLabel: "Passer à",
  });
  assert.deepEqual(summary(await runMenu(win, {})), [
    { handle: "alice", name: "Alice", kind: "primary", isActive: false },
    { handle: "cityhall", name: "City Hall", kind: "delegated", isActive: true },
    { handle: "bob", name: "Bob", kind: "multi", isActive: false },
  ]);
  await win.happyDOM.abort();
});
