import type { Window } from "happy-dom";

export interface Session {
  active: string;
  restoreDelegate?: boolean;
  confirmed: number;
  cancelled: number;
}

export interface MenuOptions {
  readonly delegatedHeading?: string;
  readonly actAsLabel?: string;
  readonly switchLabel?: string;
  readonly personalHeading?: string;
}

function cell(handle: string, name: string, label: string | null, active: boolean): string {
  const avatar = `<div data-testid="UserAvatar-Container-${handle}"></div>`;
  const body = `${avatar}<span>${name}</span><div><span>@${handle}</span></div>`;
  if (active && label === null) return `<li role="listitem" data-testid="UserCell">${body}</li>`;
  const aria = label === null ? "" : ` aria-label="${label}"`;
  return `<button role="button" type="button" data-testid="UserCell"${aria}>${body}</button>`;
}

export function mountPage(win: Window, session: Session, url: string, options: MenuOptions = {}): void {
  const delegatedHeading = options.delegatedHeading ?? "委派账号";
  const personalHeading = options.personalHeading ?? "个人账号";
  const actAs = options.actAsLabel ?? "代表";
  const switchTo = options.switchLabel ?? "切换到";
  win.happyDOM.setURL(url);
  win.document.body.innerHTML = [
    `<a data-testid="AppTabBar_Profile_Link" href="/${session.active}"></a>`,
    '<button type="button" data-testid="SideNav_AccountSwitcher_Button">',
    `<div data-testid="UserAvatar-Container-${session.active}"></div></button>`,
    url.endsWith("/compose/post")
      ? '<div data-testid="tweetTextarea_0" contenteditable="true" role="textbox"></div>'
      : "",
    '<div id="layers"></div>',
  ].join("");

  const composer = win.document.querySelector('[data-testid="tweetTextarea_0"]');
  composer?.addEventListener("paste", (event) => {
    event.preventDefault();
    if (event instanceof win.ClipboardEvent) {
      composer.textContent = `${session.active}: filled ${event.clipboardData?.getData("text/plain") ?? ""}`;
    }
  });

  const layers = win.document.getElementById("layers");
  if (!layers) throw new Error("Missing layers.");
  const footer = `<div role="separator"></div><a role="menuitem" data-testid="AccountSwitcher_Logout_Button">登出 @alice</a>`;
  const spinner = '<div><div role="progressbar"></div></div>';
  const ownedByBob = session.active === "bob";
  const loginCell = ownedByBob ? cell("bob", "Bob", null, true) : cell("alice", "Alice", null, session.active === "alice");
  const personalCell = ownedByBob
    ? cell("alice", "Alice", `${switchTo} @alice`, false)
    : cell("bob", "Bob", `${switchTo} @bob`, false);
  const reload = (next: string): void => {
    setTimeout(() => {
      session.active = session.restoreDelegate && session.active === "bob" && next === "alice" ? "cityhall" : next;
      mountPage(win, session, "https://x.com/home", options);
    }, 30);
  };

  const wireRows = (): void => {
    for (const row of layers.querySelectorAll('button[data-testid="UserCell"]')) {
      row.addEventListener("click", () => {
        const handle = row.querySelector("[data-testid^='UserAvatar-Container-']")?.getAttribute("data-testid")?.slice(21);
        if (handle !== "cityhall") {
          reload(handle ?? "");
          return;
        }
        win.happyDOM.setURL("https://x.com/i/delegate/switch");
        setTimeout(() => {
          layers.innerHTML = [
            '<div role="dialog"><div role="group"><div data-testid="sheetDialog">',
            '<button type="button" data-testid="app-bar-close" aria-label="关闭"></button>',
            '<button type="button" id="confirm">切换账号</button>',
            '<button type="button" id="cancel">取消</button>',
            "</div></div></div>",
          ].join("");
          win.document.getElementById("confirm")?.addEventListener("click", () => {
            session.confirmed += 1;
            reload("cityhall");
          });
          win.document.getElementById("cancel")?.addEventListener("click", () => {
            session.cancelled += 1;
          });
        }, 30);
      });
    }
  };

  const renderLoaded = (): void => {
    if (ownedByBob) {
      layers.innerHTML = `<div data-testid="HoverCard"><div>${loginCell}${personalCell}${footer}</div></div>`;
      wireRows();
      return;
    }
    layers.innerHTML = [
      '<div data-testid="HoverCard"><div>',
      loginCell,
      `<div><div><span>${delegatedHeading}</span></div><svg></svg></div>`,
      cell("cityhall", "City Hall", actAs, session.active === "cityhall"),
      `<div id="personal"><div><span>${personalHeading}</span></div><svg></svg></div>`,
      '<div id="preview"><div data-testid="UserAvatar-Container-unknown"></div><div>1</div></div>',
      footer,
      "</div></div>",
    ].join("");
    win.document.getElementById("personal")?.addEventListener("click", () => {
      const preview = win.document.getElementById("preview");
      if (preview) preview.outerHTML = personalCell;
      wireRows();
    });
    wireRows();
  };

  win.document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]')?.addEventListener("click", () => {
    if (layers.innerHTML) {
      layers.innerHTML = "";
      return;
    }
    layers.innerHTML = `<div data-testid="HoverCard"><div>${spinner}${footer}</div></div>`;
    setTimeout(() => {
      if (!layers.innerHTML) return;
      layers.innerHTML = `<div data-testid="HoverCard"><div>${loginCell}<div></div>${personalCell}${spinner}${footer}</div></div>`;
      setTimeout(() => {
        if (layers.innerHTML) renderLoaded();
      }, 250);
    }, 120);
  });
}

export function evaluateInPage(win: Window, source: string, args: readonly unknown[]): unknown {
  const fn: unknown = win.Function(`return (${source});`)();
  if (typeof fn !== "function") throw new Error("Script did not evaluate in the page.");
  return fn(...args);
}
