import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import ts from "typescript";
import type { BrowserDiscoveredAccount } from "../src/contracts/messages.ts";
import {
  type ConnectedChannelAccount,
  createConnectedAccount,
  updateConnectedAccount,
  upsertConnectedAccount,
} from "../src/core/channel-accounts.ts";
import { formatMessage } from "../src/ui/i18n.ts";

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith(".tsx")) return nextLoad(url, context);
    const output = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
    });
    return { format: "module", shortCircuit: true, source: output.outputText };
  },
});

const alice = createConnectedAccount({ entityId: "city", familyId: "x", handle: "alice", kind: "delegated" });
const bob = createConnectedAccount({ entityId: "city", familyId: "x", handle: "bob" });
type Scan = (familyId: string, full: boolean) => Promise<readonly BrowserDiscoveredAccount[]>;

async function mount(t: TestContext, initial: readonly ConnectedChannelAccount[] = [], scan: Scan = async () => []) {
  const win = new Window({ url: "https://example.com/studio" });
  const runtime = {
    sendMessage(req: { familyId: string; openTabIfMissing: boolean }, respond: (value: object) => void) {
      void scan(req.familyId, req.openTabIfMissing).then((accounts) => respond({ ok: true, signedIn: accounts.length > 0, accounts }));
    },
  };
  Object.assign(globalThis, { window: win, document: win.document, chrome: { runtime }, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = await import("react-dom/client");
  const { ChannelsModal } = await import("../src/ui/ChannelsSettingsView.tsx");
  const root = createRoot(document.body);
  let current = initial;
  let closed = false;
  const render = () => root.render(createElement(ChannelsModal, {
    locale: "en",
    initialMode: initial.length ? "manage" : "add",
    initialFocusAccountId: initial[0]?.id ?? null,
    activeEntityId: "city",
    activeEntityName: "ZuChiangMai",
    accounts: current,
    sessions: {},
    t: (key, vars) => formatMessage("en", key, vars),
    onClose: () => { closed = true; },
    onAddAccount: (account) => { current = upsertConnectedAccount(current, account); render(); },
    onRemoveAccount: (id) => { current = current.filter((account) => account.id !== id); render(); },
    onUpdateAccount: (id, patch) => { current = updateConnectedAccount(current, id, patch); render(); },
    onRefreshSessions: () => {},
    onOpenExternalUrl: () => {},
  }));
  await act(async () => render());
  t.after(async () => {
    await act(async () => root.unmount());
    await win.happyDOM.close();
  });
  const click = async (selector: string, contains = "") => {
    const button = Array.from(document.querySelectorAll<HTMLElement>(selector)).find((el) => el.textContent?.includes(contains));
    assert.ok(button, selector + " " + contains);
    await act(async () => button.click());
  };
  const set = async (label: string, value: string) => {
    const wrapper = Array.from(document.querySelectorAll("label")).find((el) => el.textContent?.includes(label));
    const input = wrapper?.querySelector<HTMLInputElement | HTMLSelectElement>("input, select");
    assert.ok(input, label);
    const proto = input.tagName === "SELECT" ? win.HTMLSelectElement.prototype : win.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(input, value);
    await act(async () => input.dispatchEvent(new window.Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true })));
  };
  const manual = async (name: string) => {
    await click(".zp-connect-tile", name);
    if (!document.querySelector(".zp-manual-block input")) await click(".zp-manual-block button");
  };
  return {
    click, set, manual,
    add: () => click(".zp-manual-block button", "Add Account"),
    close: () => click(".zp-connect-close"),
    accounts: () => current,
    closed: () => closed,
  };
}

test("manual X rejects names alone, malformed handles and case-insensitive duplicates", async (t) => {
  const ui = await mount(t);
  await ui.manual("X");
  await ui.set("Display name", "ZuChiangMai");
  for (const value of ["", "@@", "alice bob", "alice.foo", "https://x.com/alice", "abcdefghijklmnop"]) {
    await ui.set("Expected handle", value);
    await ui.add();
    assert.equal(ui.accounts().length, 0, value);
  }
  await ui.set("Expected handle", " @Alice_1 ");
  await ui.add();
  assert.equal(ui.accounts()[0]?.handle, "Alice_1");
  await ui.click(".zp-manual-block button");
  await ui.set("Expected handle", "alice_1");
  await ui.add();
  assert.equal(ui.accounts()[0]?.displayName, "ZuChiangMai");
  assert.ok(document.querySelector('[role="alert"]'));
});

test("an invalid edit stays open, and closing a valid edit saves pending fields together", async (t) => {
  const ui = await mount(t, [alice, bob]);
  await ui.set("Display name", "ZuChiangMai");
  await ui.set("Expected handle", "@BOB");
  await ui.close();
  assert.equal(ui.closed(), false);
  assert.deepEqual(ui.accounts(), [alice, bob]);
  await ui.set("Expected handle", "@new_name");
  await ui.close();
  assert.equal(ui.closed(), true);
  assert.equal(ui.accounts()[0]?.displayName, "ZuChiangMai");
  assert.equal(ui.accounts()[0]?.handle, "new_name");
  assert.equal(ui.accounts()[0]?.kind, "manual");
});

test("an active delegated X account keeps both labels and cannot be removed with Add", async (t) => {
  const ui = await mount(t, [alice], async () => [{ ...alice, isActive: true }]);
  await ui.click(".zp-chcard-add-trigger");
  await ui.click(".zp-connect-tile", "X");
  const row = document.querySelector(".zp-discover-row");
  assert.match(row?.textContent ?? "", /Delegated/);
  assert.match(row?.textContent ?? "", /Active/);
  await ui.click(".zp-discover-row button");
  assert.deepEqual(ui.accounts(), [alice]);
});

test("late X discovery cannot populate another platform, and Back preserves a manual draft", async (t) => {
  let complete: (items: readonly BrowserDiscoveredAccount[]) => void = () => {};
  const pending = new Promise<readonly BrowserDiscoveredAccount[]>((resolve) => { complete = resolve; });
  const ui = await mount(t, [], async (family) => family === "x" ? pending : []);
  await ui.manual("X");
  await ui.set("Expected handle", "alice");
  await ui.click(".zp-connect-modal-head .zp-link-btn");
  await ui.manual("Reddit");
  await act(async () => complete([{ ...alice, isActive: true }]));
  assert.equal(Boolean(document.querySelector(".zp-discover-row")), false);
  await ui.click(".zp-connect-modal-head .zp-link-btn");
  await ui.manual("X");
  await ui.add();
  assert.equal(ui.accounts()[0]?.handle, "alice");
});

for (const [platform, label, bad, good, expected] of [
  ["Reddit", "Default subreddit", "r/one/two", "r/Zuzalu", "r/Zuzalu"],
  ["Substack", "Publication", "https://example.org", "https://Zuzalu.substack.com/p/a", "zuzalu"],
] as const) {
  test(platform + " validates and normalizes the destination", async (t) => {
    const ui = await mount(t);
    await ui.manual(platform);
    await ui.set(label, bad);
    await ui.add();
    assert.deepEqual(ui.accounts(), []);
    await ui.set(label, good);
    await ui.add();
    assert.equal(ui.accounts()[0]?.subtarget, expected);
  });
}

test("LinkedIn lets the user choose a profile or an organization", async (t) => {
  const ui = await mount(t);
  await ui.manual("LinkedIn");
  await ui.set("Expected handle", "alice");
  await ui.set("Post as", "personal");
  await ui.add();
  assert.equal(ui.accounts()[0]?.subtarget, "personal");
  await ui.click(".zp-manual-block button");
  await ui.set("Expected handle", "zuzalu");
  await ui.set("Post as", "organization");
  await ui.add();
  assert.equal(ui.accounts()[1]?.subtarget, "organization");
  assert.equal(ui.accounts()[1]?.kind, "org");
});

test("adding an old X handle after an edit creates a separate account", async (t) => {
  const ui = await mount(t, [alice]);
  await ui.set("Expected handle", "new_name");
  await ui.click(".zp-chcard-add-trigger");
  await ui.manual("X");
  await ui.set("Expected handle", "alice");
  await ui.add();
  assert.deepEqual(ui.accounts().map((item) => item.handle), ["new_name", "alice"]);
  assert.notEqual(ui.accounts()[0]?.id, ui.accounts()[1]?.id);
});

test("closing a pending manual entry allows the user to keep editing", async (t) => {
  const ui = await mount(t);
  await ui.manual("X");
  await ui.set("Expected handle", "alice");
  await ui.close();
  assert.equal(ui.closed(), false);
  await ui.click('[role="alert"] button', "Keep Editing");
  await ui.add();
  assert.equal(ui.accounts()[0]?.handle, "alice");
  await ui.close();
  assert.equal(ui.closed(), true);
});

test("X discovery merges duplicate labels and ignores unusable handles", async (t) => {
  const ui = await mount(t, [], async () => [
    { ...alice, kind: "primary", isActive: true },
    { ...alice, handle: "@ALICE", kind: "delegated", isActive: false },
    { ...alice, handle: "", isActive: false },
    { ...alice, handle: "bad handle", isActive: false },
  ]);
  await ui.click(".zp-connect-tile", "X");
  assert.equal(document.querySelectorAll(".zp-discover-row").length, 1);
  assert.match(document.querySelector(".zp-discover-row")?.textContent ?? "", /Delegated/);
  assert.match(document.querySelector(".zp-discover-row")?.textContent ?? "", /Active/);
  await ui.click(".zp-discover-row button");
  assert.equal(ui.accounts()[0]?.kind, "delegated");
});

test("choosing X discovers delegated rows even when the open tab only identifies the owner", async (t) => {
  const modes: boolean[] = [];
  const ui = await mount(t, [], async (_family, full) => {
    modes.push(full);
    const owner = { ...bob, isActive: true };
    return full ? [owner, { ...alice, isActive: false }] : [owner];
  });
  await ui.click(".zp-connect-tile", "X");
  assert.deepEqual(modes, [false, true]);
  assert.equal(document.querySelectorAll(".zp-discover-row").length, 2);
  assert.match(document.body.textContent ?? "", /Delegated/);
});
