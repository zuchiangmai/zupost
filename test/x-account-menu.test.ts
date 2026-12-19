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

test("the checked X menu row supersedes stale navigation during a login change", async () => {
  const win = new Window({ url: "https://x.com/home" });
  win.document.body.innerHTML = [
    '<button data-testid="SideNav_AccountSwitcher_Button">@alice</button>',
    '<div role="menu"><div role="menuitemradio" aria-checked="false">@alice</div>',
    '<div role="menuitemradio" aria-checked="true">@bob</div></div>',
  ].join("");
  const menu = await runMenu(win, {});
  assert.deepEqual(Array.from(menu.accounts.filter(a => a.isActive), a => a.handle), ["bob"]);
  await win.happyDOM.close();
});

test("X only confirms an account switch, never an unrelated dialog", async () => {
  const win = new Window({ url: "https://x.com/home" });
  win.document.body.innerHTML = [
    '<button data-testid="SideNav_AccountSwitcher_Button">@alice</button>',
    '<div role="menu"><button data-testid="UserCell" aria-label="代表">@cityhall</button></div>',
    '<div data-testid="sheetDialog"><button data-testid="confirmationSheetConfirm">Delete</button></div>',
  ].join("");
  const clicked: string[] = [];
  win.document.querySelector("button[data-testid=UserCell]")?.addEventListener("click", () => {
    const sheet = win.document.createElement("div");
    sheet.setAttribute("data-testid", "sheetDialog");
    sheet.innerHTML = '<button aria-label="关闭"></button><button>切换账号</button><button>取消</button>';
    win.document.body.appendChild(sheet);
  });
  win.document.addEventListener("click", (event) => {
    const target = event.target;
    if (target instanceof win.HTMLElement && target.closest("[data-testid=sheetDialog]")) clicked.push(target.textContent);
  });
  const result = await runMenu(win, { switchTo: "@CityHall" });
  assert.equal(result.switching, true);
  assert.deepEqual(clicked, ["切换账号"]);
  await win.happyDOM.close();
});

test("the X switcher waits for a delegated row that arrives after the owner without a spinner", async () => {
  const win = new Window({ url: "https://x.com/home" });
  win.document.body.innerHTML = '<button data-testid="SideNav_AccountSwitcher_Button">@alice</button><div role="menu"><li data-testid="UserCell">@alice</li></div>';
  const list = win.document.querySelector('[role=menu]');
  let clicks = 0;
  const button = win.document.createElement("button");
  button.setAttribute("data-testid", "UserCell");
  button.setAttribute("aria-label", "代表");
  button.textContent = "@cityhall";
  button.addEventListener("click", () => {
    clicks += 1;
    const switcher = win.document.querySelector("button");
    if (switcher) switcher.textContent = "@cityhall";
  });
  setTimeout(() => list?.appendChild(button), 70);
  const result = await runMenu(win, { switchTo: "cityhall" });
  assert.equal(result.switching, true);
  assert.equal(clicks, 1);
  await win.happyDOM.close();
});

test("a personal login can be selected before X replaces it with a collapsed delegated list", async (t) => {
  const win = new Window({ url: "https://x.com/home" });
  t.after(() => win.happyDOM.close());
  const doc = win.document;
  doc.body.innerHTML = '<button data-testid="SideNav_AccountSwitcher_Button">@alice</button><div id="layers"></div>';
  const layers = doc.getElementById("layers");
  assert.ok(layers);
  let clicked = "";
  doc.querySelector("button")?.addEventListener("click", () => {
    if (layers.innerHTML) {
      layers.innerHTML = "";
      return;
    }
    layers.innerHTML = '<div data-testid="HoverCard"><div><li data-testid="UserCell">@alice</li>' +
      '<button data-testid="UserCell" aria-label="切换到 @bob">@bob</button><div role="progressbar"></div>' +
      '<a data-testid="AccountSwitcher_Logout_Button">登出 @alice</a></div></div>';
    layers.querySelector("button")?.addEventListener("click", () => { clicked = "bob"; });
    win.setTimeout(() => {
      if (clicked) return;
      layers.innerHTML = '<div data-testid="HoverCard"><li data-testid="UserCell">@alice</li>' +
        '<button data-testid="UserCell" aria-label="代表">@cityhall</button><div>个人账号</div>' +
        '<a data-testid="AccountSwitcher_Logout_Button">登出 @alice</a></div>';
    }, 40);
  });
  const result = await runMenu(win, { switchTo: "bob", earlyLogin: true });
  assert.equal(result.switching, true);
  assert.equal(clicked, "bob");
});
