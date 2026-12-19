import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { Window } from "happy-dom";
import { waitForActiveHandle } from "../src/adapters/active-handle.ts";
import { probePageActiveHandleMainWorld } from "../src/adapters/overseas-injectors.ts";
import { switchXAccount } from "../src/adapters/x-account.ts";
import { runXAccountMenuMainWorld } from "../src/adapters/x-mainworld.ts";
import { evaluateInPage } from "./x-page-fixture.ts";

function page(t: TestContext, url = "https://x.com/home"): Window {
  const win = new Window({ url });
  t.after(() => win.happyDOM.close());
  return win;
}

interface Injection {
  readonly func: () => unknown;
  readonly args?: readonly unknown[];
}

function installTab(t: TestContext, win: Window, executeScript: (request: Injection) => Promise<unknown>, reload?: () => void): void {
  const original = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "chrome", original);
    else Reflect.deleteProperty(globalThis, "chrome");
  });
  const view = () => ({ id: 7, status: "complete", url: win.location.href });
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      scripting: { executeScript },
      tabs: {
        get: async () => view(),
        ...(reload ? { reload: async () => reload() } : {}),
        update: async (_id: number, props: { readonly url?: string }) => {
          if (props.url) win.happyDOM.setURL(props.url);
          return view();
        },
        onUpdated: { addListener() {}, removeListener() {} },
      },
    },
  });
}

function read(win: Window): unknown {
  return evaluateInPage(win, probePageActiveHandleMainWorld.toString(), []);
}

test("X detects a labeled profile, account button, or the article’s own byline", (t) => {
  const win = page(t, "https://x.com/compose/articles/edit/12");
  win.document.body.innerHTML = '<nav><a href="/trending">Trends</a><a aria-label="个人资料" href="/alice">个人资料</a></nav>';
  assert.equal(read(win), "alice");
  win.document.body.innerHTML = '<button aria-label="账号菜单"><img alt="@bob"></button>';
  assert.equal(read(win), "bob");
  win.document.body.innerHTML = '<button aria-label="账号菜单"><img data-testid="AccountSwitcherButton_Icon" alt="@bob"></button>';
  assert.equal(read(win), "bob");
  win.document.body.innerHTML = '<div data-article-part="byline"><a href="/CityHall">City Hall</a></div>';
  assert.equal(read(win), "CityHall");
  win.document.body.innerHTML = '<a data-article-part="byline" href="https://x.com/alice?foo=1">Alice</a>';
  assert.equal(read(win), "alice");
  win.document.body.innerHTML = '<a data-article-part="byline" href="https://example.com/bob">Alice</a><nav><a href="/trending">Trends</a></nav>';
  assert.equal(read(win), "");
});

test("X refuses conflicting visible profile, checked menu, switcher or byline identities", (t) => {
  const win = page(t, "https://x.com/compose/articles/edit/12");
  const sidebar = '<button data-testid="SideNav_AccountSwitcher_Button">@alice</button>';
  for (const conflicting of [
    '<nav><a aria-label="Profile" href="/bob"></a></nav>',
    '<div role="menu"><button role="menuitemradio" aria-checked="true">@bob</button></div>',
    '<div data-article-part="byline"><a href="/bob">Bob</a></div>',
  ]) {
    win.document.body.innerHTML = sidebar + conflicting;
    assert.equal(read(win), "");
    win.document.body.innerHTML = sidebar + '<div hidden>' + conflicting + '</div>';
    assert.equal(read(win), "alice");
  }
});

test("a delegated radio only confirms a new sheet addressed to the selected account", async (t) => {
  const win = page(t);
  win.document.body.innerHTML = [
    '<button data-testid="SideNav_AccountSwitcher_Button">@alice</button>',
    '<div data-testid="sheetDialog"><button>Switch account</button></div>',
    '<div role="menu"><div role="group" aria-labelledby="delegates"><span id="delegates">Delegated accounts</span>',
    '<div role="menuitemradio" aria-checked="false"><span data-testid="UserCell"><span dir="ltr">@cityhall</span></span></div>',
    '</div></div>',
  ].join("");
  const confirmed: string[] = [];
  win.document.querySelector('[role="menuitemradio"]')?.addEventListener("click", () => {
    win.document.body.insertAdjacentHTML("beforeend",
      '<div data-testid="sheetDialog"><button>Switch to @bob</button><button>Publish</button><button>切换账号</button></div>');
  });
  win.document.addEventListener("click", (event) => {
    if (event.target instanceof win.HTMLButtonElement) confirmed.push(event.target.textContent);
  });
  await evaluateInPage(win, runXAccountMenuMainWorld.toString(), [{ switchTo: "cityhall" }]);
  assert.deepEqual(confirmed, ["切换账号"]);
});

function xdsSession(t: TestContext, options: { transientOwner?: boolean; loseFirstResponse?: boolean; interruptedComposer?: boolean } = {}) {
  const win = page(t);
  const selected: string[] = [];
  let current = "bob";
  let lost = false;
  let settled = Promise.resolve();
  const render = (account: string): void => {
    current = account;
    const radio = (handle: string) =>
      '<div role="menuitemradio" aria-checked="' + (account === handle) + '"><span dir="ltr">@' + handle + '</span></div>';
    win.document.body.innerHTML = [
      '<nav><a aria-label="个人资料" href="/' + account + '"></a></nav>',
      '<button type="button" aria-haspopup="menu" aria-label="账号菜单"><img alt="@' + account + '"></button>',
    ].join("");
    win.document.querySelector("button")?.addEventListener("click", () => {
      const menu = win.document.querySelector('[role="menu"]');
      if (menu) return menu.remove();
      win.document.body.insertAdjacentHTML("beforeend", [
        '<div role="menu"><div role="group">',
        radio("alice"), radio("bob"), "</div>",
        account === "bob" ? "" : '<div role="group" aria-labelledby="delegates"><span id="delegates">委派账号</span>' + radio("cityhall") + '</div>',
        "</div>",
      ].join(""));
      for (const row of win.document.querySelectorAll('[role="menuitemradio"]')) {
        row.addEventListener("click", () => {
          const handle = row.textContent.slice(1);
          selected.push(handle);
          if (account !== "bob" || handle !== "alice") return render(handle);
          if (options.transientOwner) {
            render("alice");
            settled = sleep(40).then(() => render("cityhall"));
          } else {
            render("cityhall");
          }
        });
      }
    });
  };
  render(current);
  if (options.interruptedComposer) {
    win.happyDOM.setURL("https://x.com/compose/post");
    win.document.body.insertAdjacentHTML("beforeend", '<div role="dialog"></div>');
  }
  installTab(t, win, async ({ func, args }) => {
    if (options.interruptedComposer && !lost) {
      lost = true;
      throw new Error("The frame was removed.");
    }
    const before = selected.length;
    const result = await evaluateInPage(win, func.toString(), args ?? []);
    if (options.loseFirstResponse && !lost && selected.length > before) {
      lost = true;
      throw new Error("The frame was removed.");
    }
    return [{ result }];
  });
  return { selected, current: async () => { await settled; return current; } };
}

for (const transientOwner of [false, true]) {
  test("X reselects the personal account after restoring its delegate" + (transientOwner ? " after hydration" : ""), async (t) => {
    const session = xdsSession(t, { transientOwner });
    assert.equal(await switchXAccount(7, "@alice"), true);
    assert.equal(await session.current(), "alice");
    assert.deepEqual(session.selected, ["alice", "alice"]);
  });
}

for (const loseFirstResponse of [false, true]) {
  test("X reaches a delegate through its owner" + (loseFirstResponse ? " when reload interrupts the injection" : ""), async (t) => {
    const session = xdsSession(t, { loseFirstResponse });
    assert.equal(await switchXAccount(7, "@cityhall"), true);
    assert.equal(await session.current(), "cityhall");
    assert.deepEqual(session.selected, ["alice"]);
  });
}

test("X handles a composer that still needs home after its first script was interrupted", async (t) => {
  const session = xdsSession(t, { interruptedComposer: true });
  assert.equal(await switchXAccount(7, "@alice"), true);
  assert.equal(await session.current(), "alice");
});

test("a stalled X identity injection obeys the read deadline and cancellation", async (t) => {
  const win = page(t);
  installTab(t, win, () => new Promise(() => {}));
  const controller = new AbortController();
  const pending = waitForActiveHandle(7, () => true, 15000, controller.signal);
  controller.abort();
  const fallback = sleep(500).then(() => "stalled");
  await assert.rejects(Promise.race([pending, fallback]), { name: "AbortError" });
  assert.equal(await Promise.race([waitForActiveHandle(7, () => true, 30), fallback]), "");
});

test("a collapsed legacy login can be reached on a fresh home page without reloading an editor", async (t) => {
  const win = page(t);
  let reloads = 0;
  const render = () => {
    win.document.body.innerHTML = '<button data-testid="SideNav_AccountSwitcher_Button">@alice</button><div id="layers"></div>';
    const layers = win.document.getElementById("layers");
    assert.ok(layers);
    win.document.querySelector("button")?.addEventListener("click", () => {
      if (layers.innerHTML) {
        layers.innerHTML = "";
        return;
      }
      layers.innerHTML = '<div data-testid="HoverCard"><li data-testid="UserCell">@alice</li>' +
        (reloads ? '<button data-testid="UserCell" aria-label="切换到 @bob">@bob</button><div role="progressbar"></div>' :
          '<button data-testid="UserCell" aria-label="代表">@cityhall</button><div>个人账号</div>') +
        '<a data-testid="AccountSwitcher_Logout_Button">登出 @alice</a></div>';
      layers.querySelector('[aria-label="切换到 @bob"]')?.addEventListener("click", () => {
        win.document.body.innerHTML = '<button data-testid="SideNav_AccountSwitcher_Button">@bob</button>';
      });
    });
  };
  render();
  installTab(t, win, async ({ func, args }) => [{ result: await evaluateInPage(win, func.toString(), args ?? []) }], () => {
    assert.equal(win.location.pathname, "/home");
    reloads++;
    render();
  });
  assert.equal(await switchXAccount(7, "@bob"), true);
  assert.equal(reloads, 1);
});
