import type { BrowserDiscoveredAccount } from "../contracts/messages.ts";
import type {
  ArticleInjectPayload,
  InjectResult,
  ThreadInjectPayload,
  XAccountMenuRequest,
  XAccountMenuResult,
  XMediaInjectPayload,
} from "./inject-types.ts";

export async function runXAccountMenuMainWorld(request: XAccountMenuRequest): Promise<XAccountMenuResult> {
  const MENU_SETTLE_MS = 10000;
  const SECTION_EXPAND_MS = 1500;
  const CONFIRM_SHEET_MS = 6000;
  const AVATAR_PREFIX = "UserAvatar-Container-";
  const CELL = '[data-testid="UserCell"], [role="menuitemradio"]';
  const RESERVED_SEGMENTS = new Set([
    "",
    "profile",
    "home",
    "explore",
    "notifications",
    "messages",
    "i",
    "compose",
    "settings",
    "login",
    "logout",
    "search",
    "jobs",
    "lists",
    "bookmarks",
    "communities",
    "premium",
    "grok",
    "account",
  ]);

  function waitFor<T>(read: () => T | null, timeoutMs: number): Promise<T | null> {
    const ready = read();
    if (ready !== null) return Promise.resolve(ready);
    return new Promise((resolve) => {
      const finish = (value: T | null): void => {
        observer.disconnect();
        clearTimeout(timer);
        resolve(value);
      };
      const observer = new MutationObserver(() => {
        const value = read();
        if (value !== null) finish(value);
      });
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
      const timer = setTimeout(() => finish(read()), timeoutMs);
    });
  }

  function handleOf(el: Element): string {
    for (const avatar of el.querySelectorAll(`[data-testid^="${AVATAR_PREFIX}"]`)) {
      const candidate = avatar.getAttribute("data-testid")?.slice(AVATAR_PREFIX.length) ?? "";
      if (/^[A-Za-z0-9_]{1,15}$/.test(candidate) && candidate.toLowerCase() !== "unknown") return candidate;
    }
    for (const node of el.querySelectorAll('[dir="ltr"]')) {
      const exact = /^@([A-Za-z0-9_]{1,15})$/.exec((node.textContent ?? "").trim());
      if (exact?.[1]) return exact[1];
    }
    for (const img of el.querySelectorAll("img[alt]")) {
      const exact = /^@([A-Za-z0-9_]{1,15})$/.exec((img.getAttribute("alt") ?? "").trim());
      if (exact?.[1]) return exact[1];
    }
    const labelMatch = /@([A-Za-z0-9_]{1,15})(?![A-Za-z0-9_])/.exec(el.getAttribute("aria-label") ?? "");
    if (labelMatch?.[1]) return labelMatch[1];
    const textMatch = /@([A-Za-z0-9_]{1,15})(?![A-Za-z0-9_])/.exec(el.textContent ?? "");
    return textMatch?.[1] ?? "";
  }

  function findAccountSwitcher(): Element | null {
    const candidates = Array.from(document.querySelectorAll(
      '[data-testid="SideNav_AccountSwitcher_Button"], [data-testid="DashButton_ProfileIcon_Link"], ' +
      'button[aria-haspopup="menu"], button[aria-label]',
    )).filter((el) => !el.closest('[hidden], [aria-hidden="true"], [inert], [role="menu"]'));
    const named = candidates.find((el) =>
      el.matches('[data-testid="SideNav_AccountSwitcher_Button"], [data-testid="DashButton_ProfileIcon_Link"]') ||
      /^(?:accounts? menu|账号菜单|帳戶選單|アカウントメニュー)$/i.test(el.getAttribute("aria-label") ?? ""),
    );
    return named ?? candidates.find((el) =>
      !el.closest('main, aside, article, [role="dialog"]') &&
      el.getAttribute("aria-haspopup") === "menu" &&
      (el.querySelector('img[alt^="@"]') || /@[A-Za-z0-9_]+/.test(el.textContent ?? "")),
    ) ?? null;
  }

  function activeHandle(): string {
    const switcher = findAccountSwitcher();
    let active = switcher ? handleOf(switcher) : "";
    for (const link of document.querySelectorAll('a[data-testid="AppTabBar_Profile_Link"], nav a[href]')) {
      if (!(link instanceof HTMLAnchorElement) || link.origin !== location.origin ||
        link.closest('[hidden], [aria-hidden="true"], [inert], main, aside, article, [role="dialog"]')) continue;
      if (!link.matches('[data-testid="AppTabBar_Profile_Link"]') &&
        !/^(?:profile|个人资料|個人資料|プロフィール|profil|perfil)$/i.test((link.getAttribute("aria-label") || link.textContent || "").trim())) continue;
      const handle = /^\/([A-Za-z0-9_]{1,15})\/?$/.exec(link.pathname)?.[1];
      if (!handle || RESERVED_SEGMENTS.has(handle.toLowerCase())) continue;
      if (active && active.toLowerCase() !== handle.toLowerCase()) return "";
      active = handle;
    }
    return active;
  }

  function rows(list: HTMLElement): Element[] {
    return Array.from(list.querySelectorAll(CELL)).filter((cell) =>
      !cell.closest('[hidden], [aria-hidden="true"], [inert]') &&
      (cell.matches('[role="menuitemradio"]') || (!cell.closest('[role="menuitemradio"]') && !cell.querySelector('[role="menuitemradio"]'))),
    );
  }

  function menuList(): HTMLElement | null {
    for (const menu of document.querySelectorAll('[role="menu"]')) {
      if (!(menu instanceof HTMLElement) || menu.closest('main, article, [hidden], [aria-hidden="true"], [inert]')) continue;
      if (
        menu.querySelector('a[href="/logout"], a[href="/account/switch"]') ||
        rows(menu).some((cell) => handleOf(cell))
      ) {
        return menu;
      }
    }
    const logout = document.querySelector('[data-testid="AccountSwitcher_Logout_Button"]');
    if (logout instanceof HTMLElement) {
      let cur: HTMLElement | null = logout.parentElement;
      while (cur && cur !== document.body) {
        if (cur.querySelector(CELL) || cur.querySelector('[role="progressbar"]')) {
          return cur;
        }
        if (cur.matches('[data-testid="HoverCard"], [role="menu"], [role="dialog"]')) {
          return cur;
        }
        cur = cur.parentElement;
      }
      if (logout.parentElement) return logout.parentElement;
    }
    const candidates = document.querySelectorAll(
      '#layers [data-testid="HoverCard"], #layers [role="menu"], #layers [data-testid="Dropdown"], [data-testid="HoverCard"]',
    );
    for (const box of candidates) {
      if (!(box instanceof HTMLElement) || box.closest("main")) continue;
      if (box.querySelector(CELL) || box.querySelector('[role="progressbar"]')) {
        const innerMenu = box.querySelector('[role="menu"]');
        return innerMenu instanceof HTMLElement && (innerMenu.querySelector(CELL) || innerMenu.querySelector('[role="progressbar"]'))
          ? innerMenu
          : box;
      }
    }
    return null;
  }

  function settledList(): HTMLElement | null {
    const list = menuList();
    return list?.querySelector(CELL) && !list.querySelector('[role="progressbar"]') ? list : null;
  }

  function collapsedHeaders(list: HTMLElement): readonly HTMLElement[] {
    const headers: HTMLElement[] = [];
    const seen = new Set<HTMLElement>();
    for (const el of list.querySelectorAll('[aria-expanded="false"]')) {
      if (
        el instanceof HTMLElement &&
        !el.matches(CELL) &&
        el.getAttribute("aria-haspopup") !== "dialog" &&
        !seen.has(el)
      ) {
        seen.add(el);
        headers.push(el);
      }
    }
    for (const child of list.children) {
      if (!(child instanceof HTMLElement) || seen.has(child) || child.matches(`[role], ${CELL}`)) continue;
      const hasChevron = Array.from(child.children).some((part) => part.tagName.toLowerCase() === "svg");
      if (hasChevron && !child.nextElementSibling?.matches(CELL)) {
        seen.add(child);
        headers.push(child);
      }
    }
    return headers;
  }

  function kindOf(cell: Element, handle: string): "primary" | "delegated" | "multi" {
    const label = cell.getAttribute("aria-label") ?? "";
    if (/(?:act\s+as|agir\s+en\s+tant\s+que|delegate|代表|委派)/i.test(label)) return "delegated";
    if (cell.matches('[role="menuitemradio"]')) {
      const group = cell.closest('[role="group"]');
      const headingId = group?.getAttribute("aria-labelledby");
      const heading = (headingId ? document.getElementById(headingId)?.textContent : group?.getAttribute("aria-label")) ?? "";
      if (headingId ? !/(?:personal|个人|個人|personnels?)/i.test(heading) : /(?:delegate|代表|委派)/i.test(heading)) return "delegated";
      return cell.getAttribute("aria-checked") === "true" ? "primary" : "multi";
    }
    if (!label) return "primary";
    return label.toLowerCase().includes("@" + handle.toLowerCase()) ? "multi" : "delegated";
  }

  const confirmationButtons = '[data-testid="sheetDialog"] button, [data-testid="confirmationSheetDialog"] button, [data-testid="confirmationSheetConfirm"]';

  function confirmButton(existing: ReadonlySet<Element>): HTMLElement | null {
    for (const button of document.querySelectorAll(confirmationButtons)) {
      if (!(button instanceof HTMLElement) || existing.has(button) || button.matches(":disabled")) continue;
      if (button.closest('[hidden], [aria-hidden="true"], [inert], [aria-disabled="true"]')) continue;
      const label = button.textContent?.trim() || button.getAttribute("aria-label")?.trim() || "";
      const explicit = /^switch to @(\w+)$/i.exec(label)?.[1];
      if (explicit?.toLowerCase() === wanted) return button;
      if (/^(?:switch accounts?|切换账号|切换帐号|切换账户|切換帳號|アカウントを切り替える|changer de compte)$/i.test(label)) {
        return button;
      }
    }
    return null;
  }

  if (location.pathname.startsWith("/i/flow/login") || location.pathname === "/login") {
    return { signedIn: false, accounts: [], switching: false };
  }

  const wanted = (request.switchTo ?? "").trim().replace(/^@+/, "").toLowerCase();
  let active = activeHandle();
  if (
    wanted &&
    location.pathname.startsWith("/compose/") &&
    Boolean(document.querySelector('[role="dialog"]')) &&
    (!active || active.toLowerCase() !== wanted)
  ) {
    const accounts: BrowserDiscoveredAccount[] = active
      ? [{ familyId: "x", handle: active, displayName: `@${active}`, kind: "primary", isActive: true }]
      : [];
    return { signedIn: accounts.length > 0, accounts, switching: false, needsHome: true };
  }
  let switcher = findAccountSwitcher();
  if (!switcher && !menuList()) {
    await waitFor(() => findAccountSwitcher() ?? menuList(), location.pathname === "/home" ? 8000 : 1500);
    switcher = findAccountSwitcher();
    active = activeHandle();
  }
  if (!switcher && !menuList()) {
    const accounts: BrowserDiscoveredAccount[] = active
      ? [{ familyId: "x", handle: active, displayName: `@${active}`, kind: "primary", isActive: true }]
      : [];
    const alreadyOnTarget = Boolean(wanted && active && active.toLowerCase() === wanted);
    return {
      signedIn: accounts.length > 0,
      accounts,
      switching: false,
      ...(!alreadyOnTarget && location.pathname !== "/home" ? { needsHome: true } : {}),
    };
  }

  const wasOpen = Boolean(menuList());
  let list: HTMLElement | null = settledList();
  if (!list && (switcher || wasOpen)) {
    const openDeadline = Date.now() + MENU_SETTLE_MS;
    if (!wasOpen && switcher instanceof HTMLElement) switcher.click();
    while (Date.now() < openDeadline) {
      list = await waitFor(settledList, Math.min(900, Math.max(100, openDeadline - Date.now())));
      if (list) break;
      if (!menuList()) {
        switcher = findAccountSwitcher();
        if (switcher instanceof HTMLElement) switcher.click();
      }
    }
    list = list ?? menuList();
  }

  if (!list && wanted && location.pathname !== "/home") {
    const accounts: BrowserDiscoveredAccount[] = active
      ? [{ familyId: "x", handle: active, displayName: `@${active}`, kind: "primary", isActive: true }]
      : [];
    return { signedIn: accounts.length > 0, accounts, switching: false, needsHome: true };
  }

  if (list) {
    const initial = list;
    for (const header of collapsedHeaders(initial)) header.click();
    await waitFor(() => (collapsedHeaders(menuList() ?? initial).length === 0 ? true : null), SECTION_EXPAND_MS);
  }

  if (list && wanted && active.toLowerCase() !== wanted) {
    const targetVisible = () => {
      const current = settledList();
      return current && rows(current).some((cell) =>
        handleOf(cell).toLowerCase() === wanted) ? current : null;
    };
    list = await waitFor(targetVisible, SECTION_EXPAND_MS) ?? settledList();
  }
  const entries = list ? rows(list) : [];
  const checked = entries.find((cell) => cell.matches('[role="menuitemradio"][aria-checked="true"]'));
  active = (checked && handleOf(checked)) || activeHandle();
  const accounts: BrowserDiscoveredAccount[] = [];
  for (const cell of entries) {
    const handle = handleOf(cell);
    if (!handle) continue;
    const isRadio = cell.matches('[role="menuitemradio"]');
    const kind = kindOf(cell, handle);
    const isActive =
      cell.getAttribute("aria-checked") === "true" ||
      Boolean(active && handle.toLowerCase() === active.toLowerCase());
    const rawName = (cell.textContent ?? "").split(`@${handle}`)[0]?.replace(/\s+/g, " ").trim() ?? "";
    const displayName = rawName.replace(/^\d+(?=[A-Za-z\u4e00-\u9fff])/, "").trim();
    accounts.push({ familyId: "x", handle, displayName: displayName || `@${handle}`, kind, isActive });
    if (!isActive && handle.toLowerCase() === wanted && cell instanceof HTMLElement) {
      const clickTarget =
        isRadio || cell.matches('button, [role="button"], a')
          ? cell
          : (cell.querySelector('button, [role="button"]') ?? cell);
      const existing = new Set(document.querySelectorAll(confirmationButtons));
      if (clickTarget instanceof HTMLElement) clickTarget.click();
      if (kind === "delegated") {
        const outcome = await waitFor(() => {
          const btn = confirmButton(existing);
          if (btn) return { kind: "confirm" as const, btn };
          if (activeHandle().toLowerCase() === wanted) return { kind: "landed" as const };
          return null;
        }, CONFIRM_SHEET_MS);
        if (outcome?.kind === "confirm") {
          outcome.btn.click();
        }
      }
      return { signedIn: true, accounts, switching: true, previousHandle: active };
    }
  }

  if (!wasOpen && menuList() && switcher instanceof HTMLElement) switcher.click();
  if (accounts.length === 0 && active) {
    accounts.push({ familyId: "x", handle: active, displayName: `@${active}`, kind: "primary", isActive: true });
  }
  return { signedIn: accounts.length > 0, accounts, switching: false };
}

export async function waitForXArticleDraftSavedMainWorld(): Promise<InjectResult> {
  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  const deadline = Date.now() + 10000;
  const saved = /\bsaved\b|上次保存|最后保存|已保存|已儲存|最後儲存|保存済み|enregistré/i;
  const failed = /\bnot saved\b|\bunsaved\b|(?:failed|unable) to save|could(?:n’t|n't| not) save|未保存|保存失败|儲存失敗/i;
  const pending = /\bsaving\b|正在保存|上传中|正在上传|正在准备媒体|preparing media|uploading/i;
  let stable = 0;
  do {
    const labels = Array.from(document.querySelectorAll(
      '[role="status"], [role="alert"], [aria-live], header, [role="banner"], [data-testid*="save" i], span',
    )).filter((el) => !el.closest('[contenteditable="true"], article, textarea') && (el.textContent?.length ?? 0) < 300)
      .map((el) => el.textContent ?? "").join("\n");
    if (failed.test(labels)) break;
    const busy = Boolean(document.querySelector('[role="progressbar"]')) || pending.test(labels);
    stable = !busy && saved.test(labels) ? stable + 1 : 0;
    if (stable >= 2) {
      window.scrollTo?.({ top: 0, behavior: "instant" });
      return { ok: true, draftUrl: location.href };
    }
    await sleep(200);
  } while (Date.now() < deadline);
  return {
    ok: false,
    code: "dom-changed",
    detail: "X has not confirmed that the article is saved. Check the editor and media before switching accounts.",
    draftUrl: location.href,
  };
}

export async function injectXArticleMainWorld(payload: ArticleInjectPayload): Promise<InjectResult> {
  const mismatch = new Error("Check the signed-in X account before filling.");
  function verifyAccount(): void {
    if (!payload.automatic) return;
    const expected = (payload.expectedHandle ?? "").trim().replace(/^@+/, "").toLowerCase();
    const avatars = document.querySelectorAll(
      '[data-testid="SideNav_AccountSwitcher_Button"] [data-testid^="UserAvatar-Container-"], [data-testid="DashButton_ProfileIcon_Link"] [data-testid^="UserAvatar-Container-"]',
    );
    const avatar = avatars[0];
    const handle = /^UserAvatar-Container-([A-Za-z0-9_]{1,30})$/.exec(avatar?.getAttribute("data-testid") ?? "")?.[1];
    if (
      location.origin !== "https://x.com" ||
      avatars.length !== 1 ||
      !avatar ||
      avatar.closest('article, [contenteditable], [hidden], [aria-hidden="true"]') ||
      !handle ||
      handle.toLowerCase() === "unknown" ||
      handle.toLowerCase() !== expected
    )
      throw mismatch;
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function normalize(value: string): string {
    return value.replace(/\s+/g, " ").trim();
  }

  function escapeHtml(value: string): string {
    return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function readText(el: HTMLElement): string {
    return normalize(el.innerText || el.textContent || "");
  }

  function detectActiveXHandle(): string {
    const reserved = /^(?:profile|home|explore|notifications|messages|i|compose|settings|login|logout|search|jobs|lists|bookmarks|communities|premium|grok|account)$/i;
    const prefix = "UserAvatar-Container-";
    const xdsSwitcher = Array.from(document.querySelectorAll('button[aria-haspopup="menu"]')).find(
      (b) =>
        !b.closest('main, aside, article, [role="dialog"]') &&
        (Boolean(b.querySelector("img")) ||
          /@[A-Za-z0-9_]{1,30}/.test(b.textContent ?? "") ||
          /^(?:account menu|accounts menu|账号菜单|帳戶選單|アカウントメニュー)$/i.test(b.getAttribute("aria-label") ?? "")),
    );
    const switcher =
      document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]') ??
      document.querySelector('[data-testid="DashButton_ProfileIcon_Link"]') ??
      xdsSwitcher;
    if (switcher) {
      for (const av of switcher.querySelectorAll(`[data-testid^="${prefix}"]`)) {
        const candidate = av.getAttribute("data-testid")?.slice(prefix.length) ?? "";
        if (candidate && candidate.toLowerCase() !== "unknown") return candidate;
      }
      for (const node of switcher.querySelectorAll('[dir="ltr"]')) {
        const exact = /^@([A-Za-z0-9_]{1,30})$/.exec((node.textContent ?? "").trim());
        if (exact?.[1]) return exact[1];
      }
      for (const img of switcher.querySelectorAll("img[alt]")) {
        const exact = /^@([A-Za-z0-9_]{1,30})$/.exec((img.getAttribute("alt") ?? "").trim());
        if (exact?.[1]) return exact[1];
      }
      const matched = /@([A-Za-z0-9_]{1,30})/.exec(`${switcher.textContent ?? ""} ${switcher.getAttribute("aria-label") ?? ""}`);
      if (matched?.[1]) return matched[1];
    }
    const candidates = [
      document.querySelector('a[data-testid="AppTabBar_Profile_Link"]'),
      ...Array.from(document.querySelectorAll('nav a[href^="/"]')).filter(
        (a) => !a.closest('main, aside, article, [role="dialog"]'),
      ),
    ];
    for (const link of candidates) {
      if (!(link instanceof HTMLAnchorElement)) continue;
      const seg = (link.getAttribute("href") ?? link.pathname)
        .replace(/^https?:\/\/[^/]+/i, "")
        .replace(/^\/+|\/+$/g, "");
      if (seg && !seg.includes("/") && !seg.includes("?") && !reserved.test(seg) && /^[A-Za-z0-9_]{1,30}$/.test(seg)) {
        return seg;
      }
    }
    return "";
  }

  function waitForSelector(selector: string, timeoutMs: number): Promise<Element | null> {
    return new Promise((resolve) => {
      const existing = document.querySelector(selector);
      if (existing) {
        resolve(existing);
        return;
      }
      const root = document.documentElement;
      if (!root) {
        resolve(null);
        return;
      }
      let settled = false;
      const finish = (value: Element | null): void => {
        if (settled) return;
        settled = true;
        observer.disconnect();
        clearTimeout(timer);
        resolve(value);
      };
      const observer = new MutationObserver(() => {
        const found = document.querySelector(selector);
        if (found) finish(found);
      });
      observer.observe(root, { childList: true, subtree: true });
      const timer = setTimeout(() => finish(document.querySelector(selector)), timeoutMs);
    });
  }

  function setControlValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  const titleSelectors = [
    'textarea[placeholder="Add a title"]',
    'textarea[placeholder="添加标题"]',
    'textarea[placeholder="输入标题"]',
    'textarea[placeholder="タイトルを追加"]',
    'textarea[placeholder="제목 추가"]',
    'textarea[name="Article Title"]',
    '[data-testid="articleTitle"] textarea',
    '[data-testid="article-title"] textarea',
    '[data-testid*="title" i] textarea',
    '[data-testid*="title" i] [contenteditable="true"]',
    'textarea[placeholder*="Title" i]',
    'textarea[placeholder*="标题"]',
    '[contenteditable="true"][aria-label*="Title" i]',
    '[contenteditable="true"][aria-label*="标题"]',
  ];

  function findTitle(): HTMLElement | null {
    for (const selector of titleSelectors) {
      const found = document.querySelector(selector);
      if (found instanceof HTMLElement) return found;
    }
    return null;
  }

  function findBody(exclude: Element | null): HTMLElement | null {
    const selectors = [
      '.x-article-editor[contenteditable="true"]',
      '[data-lexical-editor="true"][contenteditable="true"]',
      '[data-article-part="body"][contenteditable="true"]',
      '.DraftEditor-editorContainer [contenteditable="true"]',
      '.public-DraftEditor-content[contenteditable="true"]',
      '[data-testid="articleBodyEditor"] [contenteditable="true"]',
      '[contenteditable="true"][aria-label*="article" i]',
      '[contenteditable="true"][aria-label*="正文"]',
      'main [contenteditable="true"][role="textbox"]',
      '[role="main"] [contenteditable="true"][role="textbox"]',
    ];
    for (const selector of selectors) {
      const nodes = document.querySelectorAll(selector);
      for (const node of nodes) {
        if (!(node instanceof HTMLElement) || node === exclude) continue;
        const testId = node.getAttribute("data-testid") ?? "";
        if (testId.startsWith("tweetTextarea_")) continue;
        return node;
      }
    }
    return null;
  }

  function isLexicalBody(el: HTMLElement): boolean {
    return (
      el.hasAttribute("data-lexical-editor") ||
      el.classList.contains("x-article-editor") ||
      el.getAttribute("data-article-part") === "body"
    );
  }

  function adaptHtmlForLexical(raw: string): string {
    if (/<h1\b/i.test(raw)) return raw;
    return raw
      .replace(/<h2(\b[^>]*)>([\s\S]*?)<\/h2>/gi, "<h1$1>$2</h1>")
      .replace(/<h3(\b[^>]*)>([\s\S]*?)<\/h3>/gi, "<h2$1>$2</h2>");
  }

  function findWriteControl(): { readonly href: string; click: () => void } | null {
    const direct = document.querySelector(
      '[data-testid="empty_state_button_text"], a[href*="/compose/articles/new"]',
    );
    if (direct instanceof HTMLElement) {
      const host = direct.closest('a, button, [role="button"]');
      const target = host instanceof HTMLElement ? host : direct;
      const href = target instanceof HTMLAnchorElement ? target.href : "";
      return { href, click: () => target.click() };
    }
    const createPattern =
      /^(?:write|write an article|new article|create article|create|compose|撰写|撰写文章|写文章|写长文|新建文章|创建文章|作成|記事を作成)$/i;
    const ariaCreatePattern =
      /(?:write\b|new article|create article|compose article|撰写|写文章|新建文章|创建文章|記事を作成)/i;
    const forbidden = /publish|post|reply|delete|search|settings|grok|premium|发布|发帖|删除|搜索|设置|公開/i;
    const clickable = document.querySelectorAll(
      'main a, main button, main [role="button"], [role="main"] a, [role="main"] button, [role="main"] [role="button"]',
    );
    for (const btn of clickable) {
      if (!(btn instanceof HTMLElement)) continue;
      if (btn.closest('[data-testid="SideNav_AccountSwitcher_Button"]')) continue;
      if (btn instanceof HTMLAnchorElement && /\/compose\/articles\/edit\//.test(btn.getAttribute("href") ?? btn.href)) {
        continue;
      }
      const label = (btn.getAttribute("aria-label") ?? "").trim();
      const text = (btn.textContent ?? "").replace(/\s+/g, " ").trim();
      if (forbidden.test(label) || forbidden.test(text)) continue;
      if (createPattern.test(label) || createPattern.test(text) || ariaCreatePattern.test(label)) {
        const href = btn instanceof HTMLAnchorElement ? btn.href : "";
        return { href, click: () => btn.click() };
      }
    }
    const testIdBtn = document.querySelector(
      'main [data-testid*="create" i], main [data-testid*="write" i], [role="main"] [data-testid*="create" i], [role="main"] [data-testid*="write" i]',
    );
    if (testIdBtn instanceof HTMLElement) {
      const host = testIdBtn.closest('a, button, [role="button"]');
      const target = host instanceof HTMLElement ? host : testIdBtn;
      const label = `${target.getAttribute("aria-label") ?? ""} ${target.textContent ?? ""}`;
      if (!forbidden.test(label)) {
        const href = target instanceof HTMLAnchorElement ? target.href : "";
        return { href, click: () => target.click() };
      }
    }
    return null;
  }

  function placeCaretInside(target: HTMLElement): void {
    target.focus();
    const selection = window.getSelection();
    if (!selection) return;
    const leaf = target.querySelector('[data-block="true"]') ?? target.querySelector('[data-contents="true"]') ?? target;
    const range = document.createRange();
    range.selectNodeContents(leaf);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  async function dispatchRichPaste(target: HTMLElement, html: string, plain: string): Promise<boolean> {
    const view = document.defaultView;
    const DataTransferCtor = view?.DataTransfer ?? DataTransfer;
    const ClipboardEventCtor = view?.ClipboardEvent ?? ClipboardEvent;
    const EventCtor = view?.Event ?? Event;
    if (isLexicalBody(target)) {
      target.focus();
      selectContents(target);
      document.dispatchEvent(new EventCtor("selectionchange"));
      await sleep(80);
    } else {
      placeCaretInside(target);
    }
    verifyAccount();
    const transfer = new DataTransferCtor();
    transfer.setData("text/html", isLexicalBody(target) ? adaptHtmlForLexical(html) : html);
    transfer.setData("text/plain", plain);
    return !target.dispatchEvent(
      new ClipboardEventCtor("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: transfer,
      }),
    );
  }

  function selectContents(target: HTMLElement): void {
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(target);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  const bodyReadySelector = [
    '.x-article-editor[contenteditable="true"]',
    '[data-lexical-editor="true"][contenteditable="true"]',
    '[data-article-part="body"][contenteditable="true"]',
    '.DraftEditor-editorContainer [contenteditable="true"]',
    '.public-DraftEditor-content[contenteditable="true"]',
    '[data-testid="articleBodyEditor"] [contenteditable="true"]',
  ].join(", ");

  const editorReadySelector = [
    bodyReadySelector,
    'textarea[placeholder="Add a title"]',
    'textarea[name="Article Title"]',
    'textarea[placeholder*="标题"]',
  ].join(", ");

  try {
    if (location.pathname.startsWith("/i/flow/login") || location.pathname === "/login") {
      return {
        ok: false,
        code: "not-signed-in",
        draftUrl: location.href,
        detail: "Sign in to X first, then retry. Or copy the article and paste it after you sign in.",
      };
    }

    const shellSelector = [
      editorReadySelector,
      '[data-testid="SideNav_AccountSwitcher_Button"]',
      'button[aria-haspopup="menu"]',
      '[data-testid="paywallScrim"]',
      '[data-testid="empty_state_button_text"]',
      'a[href*="/compose/articles/edit"]',
      "main button",
      "[role='main'] button",
    ].join(", ");
    const shell = await waitForSelector(shellSelector, payload.skipOpen ? 8000 : 10000);
    if (!shell) {
      return {
        ok: false,
        code: "dom-changed",
        draftUrl: location.href,
        detail: "X didn’t finish loading the Articles page. Copy the article and paste it into the body.",
      };
    }

    verifyAccount();
    let activeHandle = detectActiveXHandle();
    const expected = (payload.expectedHandle ?? "").trim().replace(/^@+/, "") || activeHandle;
    function accountError(): InjectResult | null {
      activeHandle = detectActiveXHandle();
      if (!expected || !activeHandle || activeHandle.toLowerCase() === expected.toLowerCase()) return null;
      return {
        ok: false,
        code: "account-mismatch",
        activeHandle,
        draftUrl: location.href,
        detail: `Active X session is @${activeHandle}, expected @${expected}. Switch accounts and retry.`,
      };
    }
    const initialError = accountError();
    if (initialError) return initialError;

    let titleEl = findTitle();
    let bodyEl = findBody(titleEl);
    if (!titleEl && !bodyEl && document.querySelector('[data-testid="paywallScrim"]')) {
      return {
        ok: false,
        code: "dom-changed",
        ...(activeHandle ? { activeHandle } : {}),
        draftUrl: location.href,
        detail: `X Articles requires X Premium on @${activeHandle || "this account"}. Switch format to X Post / Thread or choose a Premium X account.`,
      };
    }
    if (!titleEl && !bodyEl && !payload.skipOpen) {
      const deadline = Date.now() + 6000;
      let write = findWriteControl();
      while (!titleEl && !bodyEl && !write && Date.now() < deadline) {
        await sleep(120);
        titleEl = findTitle();
        bodyEl = findBody(titleEl);
        if (!titleEl && !bodyEl) {
          write = findWriteControl();
        }
      }
      if (!titleEl && !bodyEl) {
        if (!write) {
          return {
            ok: false,
            code: "dom-changed",
            ...(activeHandle ? { activeHandle } : {}),
            draftUrl: location.href,
            detail:
              "X Articles editor isn’t on this page. This account may not have Articles access. Copy the article and paste it into Write.",
          };
        }
        if (write.href && write.href !== location.href && /\/compose\/articles\/(?:edit|new)/.test(write.href)) {
          return {
            ok: false,
            code: "dom-changed",
            reopenUrl: write.href,
            ...(activeHandle ? { activeHandle } : {}),
            draftUrl: location.href,
            detail: "Opening the X Articles editor.",
          };
        }
        const startHref = location.href;
        for (let attemptIdx = 0; attemptIdx < 3; attemptIdx += 1) {
          const currentWrite = attemptIdx === 0 ? write : findWriteControl();
          verifyAccount();
          const switchError = accountError();
          if (switchError) return switchError;
          currentWrite?.click();
          const ready = await waitForSelector(bodyReadySelector, 2500);
          if (ready) break;
          if (location.href !== startHref) {
            await waitForSelector(bodyReadySelector, 6500);
            break;
          }
        }
        titleEl = findTitle();
        bodyEl = findBody(titleEl);
        if (!titleEl && !bodyEl) {
          return {
            ok: false,
            code: "dom-changed",
            reopenUrl: "",
            ...(activeHandle ? { activeHandle } : {}),
            draftUrl: location.href,
            detail: "Opening the X Articles editor.",
          };
        }
      }
    }

    if (!bodyEl) {
      await waitForSelector(bodyReadySelector, payload.skipOpen ? 8000 : 6500);
      titleEl = findTitle();
      bodyEl = findBody(titleEl);
    }

    if (!bodyEl) {
      return {
        ok: false,
        code: "dom-changed",
        ...(activeHandle ? { activeHandle } : {}),
        draftUrl: location.href,
        detail:
          "Couldn’t find the X Articles body editor. Copy the formatted article and paste it into the body. ZuPost will not click Publish.",
      };
    }

    const titleError = accountError();
    if (titleError) return titleError;
    const lead = (payload.lead ?? "").trim();
    const baseHtml = payload.anchoredHtml || payload.htmlContent;
    const html =
      lead && !baseHtml.includes(lead) && !baseHtml.includes(escapeHtml(lead))
        ? `<p>${escapeHtml(lead)}</p>${baseHtml}`
        : baseHtml;
    const plain = normalize(payload.plainText);
    const snippet = plain.slice(0, 48);

    verifyAccount();
    if (titleEl instanceof HTMLInputElement || titleEl instanceof HTMLTextAreaElement) {
      if (titleEl.value.trim() !== payload.title.trim()) {
        titleEl.click();
        verifyAccount();
        titleEl.focus();
        verifyAccount();
        if (typeof document.execCommand === "function") {
          document.execCommand("selectAll", false);
          document.execCommand("insertText", false, payload.title);
          await sleep(60);
        }
        if (titleEl.value.trim() !== payload.title.trim()) {
          verifyAccount();
          setControlValue(titleEl, payload.title);
        }
      }
    } else if (titleEl instanceof HTMLElement && !readText(titleEl).includes(payload.title.slice(0, 12))) {
      titleEl.focus();
      verifyAccount();
      selectContents(titleEl);
      if (typeof document.execCommand === "function") {
        document.execCommand("insertText", false, payload.title);
      } else {
        titleEl.textContent = payload.title;
        titleEl.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: payload.title }));
      }
    }

    const bodyError = accountError();
    if (bodyError) return bodyError;
    const before = readText(bodyEl);
    if (!(snippet && before.includes(snippet.slice(0, Math.min(24, snippet.length))))) {
      const consumed = await dispatchRichPaste(bodyEl, html, payload.plainText);
      await sleep(220);
      let after = readText(bodyEl);
      const landed = Boolean(snippet) && after.includes(snippet.slice(0, Math.min(24, snippet.length)));
      if (!landed && !(consumed && after.length > before.length)) {
        bodyEl.focus();
        selectContents(bodyEl);
        if (typeof document.execCommand === "function") {
          verifyAccount();
          document.execCommand("insertText", false, payload.plainText);
          await sleep(120);
        }
        after = readText(bodyEl);
      }
      const confirmed =
        (Boolean(snippet) && after.includes(snippet.slice(0, Math.min(24, snippet.length)))) ||
        (consumed && after.length > before.length);
      if (!confirmed) {
        return {
          ok: false,
          code: "dom-changed",
          ...(activeHandle ? { activeHandle } : {}),
          draftUrl: location.href,
          detail:
            "X didn’t accept the article text. Copy the formatted article and paste it into the body. ZuPost will not click Publish.",
        };
      }
    }

    verifyAccount();
    const finalError = accountError();
    if (finalError) return finalError;
    return {
      ok: true,
      draftUrl: location.href,
      ...(activeHandle ? { activeHandle } : {}),
    };
  } catch (err) {
    if (err === mismatch)
      return { ok: false, code: "account-mismatch", draftUrl: location.href, detail: mismatch.message };
    return {
      ok: false,
      code: "dom-changed",
      draftUrl: location.href,
      detail: err instanceof Error ? err.message : "Couldn’t fill X Articles.",
    };
  }
}

export async function injectXArticleMediaMainWorld(payload: XMediaInjectPayload): Promise<InjectResult> {
  const mismatch = new Error("Check the signed-in X account before filling.");
  function verifyAccount(): void {
    if (!payload.automatic) return;
    const expected = (payload.expectedHandle ?? "").trim().replace(/^@+/, "").toLowerCase();
    const avatars = document.querySelectorAll(
      '[data-testid="SideNav_AccountSwitcher_Button"] [data-testid^="UserAvatar-Container-"], [data-testid="DashButton_ProfileIcon_Link"] [data-testid^="UserAvatar-Container-"]',
    );
    const avatar = avatars[0];
    const handle = /^UserAvatar-Container-([A-Za-z0-9_]{1,30})$/.exec(avatar?.getAttribute("data-testid") ?? "")?.[1];
    if (
      location.origin !== "https://x.com" ||
      avatars.length !== 1 ||
      !avatar ||
      avatar.closest('article, [contenteditable], [hidden], [aria-hidden="true"]') ||
      !handle ||
      handle.toLowerCase() === "unknown" ||
      handle.toLowerCase() !== expected
    )
      throw mismatch;
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  const view = document.defaultView;
  const FileCtor = view?.File ?? File;
  const DataTransferCtor = view?.DataTransfer ?? DataTransfer;
  const ClipboardEventCtor = view?.ClipboardEvent ?? ClipboardEvent;
  const DragEventCtor = view?.DragEvent ?? DragEvent;
  const MouseEventCtor = view?.MouseEvent ?? MouseEvent;
  const EventCtor = view?.Event ?? Event;

  function decodeFile(entry: XMediaInjectPayload["file"]): File {
    const bin = atob(entry.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new FileCtor([bytes], entry.name, { type: entry.mime });
  }

  function findBody(): HTMLElement | null {
    const selectors = [
      '.x-article-editor[contenteditable="true"]',
      '[data-lexical-editor="true"][contenteditable="true"]',
      '[data-article-part="body"][contenteditable="true"]',
      '.DraftEditor-editorContainer [contenteditable="true"]',
      '.public-DraftEditor-content[contenteditable="true"]',
      '[data-testid="articleBodyEditor"] [contenteditable="true"]',
      'main [contenteditable="true"][role="textbox"]',
      '[role="main"] [contenteditable="true"][role="textbox"]',
    ];
    for (const selector of selectors) {
      const nodes = document.querySelectorAll(selector);
      for (const node of nodes) {
        if (!(node instanceof HTMLElement)) continue;
        const testId = node.getAttribute("data-testid") ?? "";
        if (testId.startsWith("tweetTextarea_")) continue;
        return node;
      }
    }
    return null;
  }

  function isLexicalBody(el: HTMLElement): boolean {
    return (
      el.hasAttribute("data-lexical-editor") ||
      el.classList.contains("x-article-editor") ||
      el.getAttribute("data-article-part") === "body"
    );
  }

  function findDedicatedCoverInput(): HTMLInputElement | null {
    const named = document.querySelector('[data-testid="fileInput"]');
    if (named instanceof HTMLInputElement) return named;
    const all = Array.from(document.querySelectorAll('input[type="file"]')).filter(
      (el): el is HTMLInputElement => el instanceof HTMLInputElement,
    );
    const singleImage = all.find(
      (el) => !el.hasAttribute("multiple") && (el.accept === "" || el.accept.includes("image")),
    );
    if (singleImage) return singleImage;
    const anyImage = document.querySelector('input[type="file"][accept*="image"]');
    return anyImage instanceof HTMLInputElement ? anyImage : null;
  }

  async function fillLexicalDecoratorCaption(
    decorator: Element | null,
    captionText: string | undefined,
    returnFocusEl: HTMLElement,
  ): Promise<void> {
    const cleanCaption = (captionText ?? "").trim();
    const uploadingRe = /正在准备媒体|preparing media|uploading/i;
    if (decorator) {
      const deadline = Date.now() + 6500;
      while (Date.now() < deadline) {
        const hasCaptionInput = Boolean(decorator.querySelector('textarea, input[type="text"]'));
        const stillUploading = uploadingRe.test(decorator.textContent ?? "");
        if (hasCaptionInput || !stillUploading) break;
        await sleep(140);
      }
      if (cleanCaption) {
        let captionInput = decorator.querySelector('textarea, input[type="text"]');
        if (!captionInput) {
          const waitCapDeadline = Date.now() + 2000;
          while (Date.now() < waitCapDeadline && !captionInput) {
            await sleep(120);
            captionInput = decorator.querySelector('textarea, input[type="text"]');
          }
        }
        if (captionInput instanceof HTMLTextAreaElement || captionInput instanceof HTMLInputElement) {
          captionInput.click();
          captionInput.focus();
          await sleep(60);
          verifyAccount();
          if (typeof document.execCommand === "function") {
            document.execCommand("selectAll", false);
            document.execCommand("insertText", false, cleanCaption);
            await sleep(80);
          }
          verifyAccount();
          if (captionInput.value.trim() !== cleanCaption) {
            const proto =
              captionInput instanceof HTMLTextAreaElement
                ? (view?.HTMLTextAreaElement.prototype ?? HTMLTextAreaElement.prototype)
                : (view?.HTMLInputElement.prototype ?? HTMLInputElement.prototype);
            const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
            if (setter) setter.call(captionInput, cleanCaption);
            else captionInput.value = cleanCaption;
            captionInput.dispatchEvent(new EventCtor("input", { bubbles: true }));
            captionInput.dispatchEvent(new EventCtor("change", { bubbles: true }));
          }
          returnFocusEl.focus();
        }
      }
    }
  }

  function isButtonEnabled(btn: HTMLElement): boolean {
    if (btn instanceof HTMLButtonElement && btn.disabled) return false;
    if (btn.hasAttribute("disabled")) return false;
    if (btn.getAttribute("aria-disabled") === "true") return false;
    return true;
  }

  function findCoverApplyButton(): HTMLElement | null {
    const forbidden = /publish|post|delete|cancel|发布|发帖|删除|取消/i;
    const direct = document.querySelector('[data-testid="applyButton"]');
    if (direct instanceof HTMLElement) {
      const label = `${direct.getAttribute("aria-label") ?? ""} ${direct.textContent ?? ""}`;
      if (!forbidden.test(label)) return direct;
    }
    const dialogButtons = document.querySelectorAll(
      '[role="dialog"] button, [role="dialog"] [role="button"], [aria-modal="true"] button, [aria-modal="true"] [role="button"], [data-testid="sheetDialog"] button, [data-testid="sheetDialog"] [role="button"], #layers button, #layers [role="button"]',
    );
    const okPattern = /^(?:apply|save|done|confirm|应用|保存|完成|确定)$/i;
    for (const btn of dialogButtons) {
      if (!(btn instanceof HTMLElement)) continue;
      if (btn.closest('[data-testid="SideNav_AccountSwitcher_Button"]')) continue;
      const text = (btn.textContent ?? "").replace(/\s+/g, " ").trim();
      const aria = (btn.getAttribute("aria-label") ?? "").trim();
      if (forbidden.test(text) || forbidden.test(aria)) continue;
      if (okPattern.test(text) || okPattern.test(aria)) return btn;
    }
    return null;
  }

  async function confirmEditMediaModal(waitAppearMs: number): Promise<boolean> {
    const appearDeadline = Date.now() + waitAppearMs;
    let applyBtn: HTMLElement | null = null;
    while (Date.now() < appearDeadline) {
      const candidate = findCoverApplyButton();
      if (candidate && isButtonEnabled(candidate)) {
        applyBtn = candidate;
        break;
      }
      await sleep(100);
    }
    if (!applyBtn) return false;

    const modalRoot =
      applyBtn.closest('[role="dialog"], [aria-modal="true"], [data-testid="sheetDialog"]') ??
      document.querySelector('[role="dialog"], [aria-modal="true"], [data-testid="sheetDialog"]');
    if (modalRoot) {
      const imgDeadline = Date.now() + 1800;
      while (Date.now() < imgDeadline) {
        const imgs = Array.from(modalRoot.querySelectorAll("img"));
        if (imgs.length === 0 || imgs.every((im) => im.complete)) break;
        await sleep(80);
      }
    }
    await sleep(220);

    const liveBtn = findCoverApplyButton() ?? applyBtn;
    if (liveBtn && isButtonEnabled(liveBtn)) {
      liveBtn.click();
    }

    const closeDeadline = Date.now() + 4500;
    let retried = false;
    const retryAt = Date.now() + 1100;
    while (Date.now() < closeDeadline) {
      await sleep(120);
      const stillThere = findCoverApplyButton();
      if (!stillThere) {
        await sleep(300);
        return true;
      }
      if (!retried && Date.now() >= retryAt && isButtonEnabled(stillThere)) {
        retried = true;
        stillThere.click();
      }
    }
    return !findCoverApplyButton();
  }

  async function waitUploadSettle(maxMs: number): Promise<void> {
    const deadline = Date.now() + maxMs;
    while (Date.now() < deadline) {
      if (!document.querySelector('[role="progressbar"]')) return;
      await sleep(150);
    }
  }

  function countBodyVisuals(root: Element): number {
    return root.querySelectorAll('img, video, figure, [data-lexical-decorator="true"]').length;
  }

  async function waitForVisualIncrease(root: Element, beforeCount: number, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (findCoverApplyButton()) {
        await confirmEditMediaModal(500);
      }
      if (countBodyVisuals(root) > beforeCount) return true;
      await sleep(100);
    }
    return countBodyVisuals(root) > beforeCount;
  }

  function findDeepestTextNode(container: Node): Text | null {
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let last: Text | null = null;
    while (walker.nextNode()) {
      if (walker.currentNode.nodeType === Node.TEXT_NODE) {
        last = walker.currentNode as Text;
      }
    }
    return last;
  }

  function findAnchorTokenNode(root: Element, token: string | undefined): {
    readonly textNode: Text;
    readonly blockEl: HTMLElement | undefined;
    readonly offset: number;
  } | null {
    if (!token) return null;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const current = walker.currentNode;
      if (current.nodeType !== Node.TEXT_NODE) continue;
      const textNode = current as Text;
      const idx = textNode.data.indexOf(token);
      if (idx >= 0) {
        const block = textNode.parentElement?.closest('[data-block="true"], p, div, li, blockquote, h1, h2, h3');
        return {
          textNode,
          blockEl: block instanceof HTMLElement ? block : undefined,
          offset: idx,
        };
      }
    }
    return null;
  }

  function scrubAnchorToken(root: Element, token: string | undefined): void {
    if (!token) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const hits: Text[] = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.nodeType === Node.TEXT_NODE && (node.nodeValue ?? "").includes(token)) {
        hits.push(node as Text);
      }
    }
    for (const t of hits) {
      t.data = t.data.replaceAll(token, "");
    }
  }

  async function lockCaretAtAnchorOrBlock(
    body: HTMLElement,
    anchorHit: { readonly textNode: Text; readonly blockEl: HTMLElement | undefined; readonly offset: number } | null,
    block: Element | undefined,
    beforeBlock: boolean,
  ): Promise<HTMLElement> {
    body.focus();
    const selection = (document.defaultView ?? window).getSelection();
    if (anchorHit && payload.anchorToken) {
      anchorHit.blockEl?.scrollIntoView?.({ block: "center" });
      if (selection) {
        const range = document.createRange();
        range.setStart(anchorHit.textNode, anchorHit.offset);
        range.setEnd(anchorHit.textNode, anchorHit.offset + payload.anchorToken.length);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      const leafEl = anchorHit.textNode.parentElement ?? anchorHit.blockEl ?? body;
      leafEl.dispatchEvent(new MouseEventCtor("mousedown", { bubbles: true, cancelable: true }));
      leafEl.dispatchEvent(new MouseEventCtor("mouseup", { bubbles: true, cancelable: true }));
      leafEl.dispatchEvent(new MouseEventCtor("click", { bubbles: true, cancelable: true }));
      body.dispatchEvent(new EventCtor("keyup", { bubbles: true }));
      body.dispatchEvent(new EventCtor("select", { bubbles: true }));
      document.dispatchEvent(new EventCtor("selectionchange"));
      await sleep(30);
      let cleared = false;
      if (typeof document.execCommand === "function") {
        try {
          cleared = document.execCommand("delete", false);
        } catch {
          cleared = false;
        }
      }
      if (!cleared && anchorHit.textNode.isConnected && anchorHit.textNode.data.includes(payload.anchorToken)) {
        anchorHit.textNode.data = anchorHit.textNode.data.replace(payload.anchorToken, "");
        if (selection && anchorHit.textNode.isConnected) {
          const collapsed = document.createRange();
          const safeOff = Math.min(anchorHit.offset, anchorHit.textNode.data.length);
          collapsed.setStart(anchorHit.textNode, safeOff);
          collapsed.collapse(true);
          selection.removeAllRanges();
          selection.addRange(collapsed);
        }
        body.dispatchEvent(new EventCtor("input", { bubbles: true }));
        body.dispatchEvent(new EventCtor("select", { bubbles: true }));
        document.dispatchEvent(new EventCtor("selectionchange"));
      }
      return anchorHit.blockEl ?? body;
    }

    if (block instanceof HTMLElement) {
      block.scrollIntoView?.({ block: "center" });
    }
    if (selection && block) {
      const textLeaf = findDeepestTextNode(block);
      const range = document.createRange();
      if (textLeaf) {
        const pos = beforeBlock ? 0 : textLeaf.data.length;
        range.setStart(textLeaf, pos);
        range.collapse(true);
      } else {
        range.selectNodeContents(block);
        range.collapse(beforeBlock);
      }
      selection.removeAllRanges();
      selection.addRange(range);
    }
    const clickTarget = block instanceof HTMLElement ? block : body;
    clickTarget.dispatchEvent(new MouseEventCtor("mousedown", { bubbles: true, cancelable: true }));
    clickTarget.dispatchEvent(new MouseEventCtor("mouseup", { bubbles: true, cancelable: true }));
    clickTarget.dispatchEvent(new MouseEventCtor("click", { bubbles: true, cancelable: true }));
    body.dispatchEvent(new EventCtor("keyup", { bubbles: true }));
    body.dispatchEvent(new EventCtor("select", { bubbles: true }));
    document.dispatchEvent(new EventCtor("selectionchange"));
    return clickTarget;
  }

  function findToolbarInsertButton(): HTMLElement | null {
    const controls = document.querySelectorAll('button, [role="button"]');
    const pattern = /^(?:insert|插入|挿入)$/i;
    for (const el of controls) {
      if (!(el instanceof HTMLElement)) continue;
      const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      const aria = (el.getAttribute("aria-label") ?? "").trim();
      if (pattern.test(text) || pattern.test(aria)) return el;
    }
    return null;
  }

  function findInsertMediaFileInput(coverInput: Element | null, exclude?: ReadonlySet<Element>): HTMLInputElement | null {
    const all = Array.from(document.querySelectorAll('input[type="file"]')).filter(
      (el): el is HTMLInputElement => el instanceof HTMLInputElement,
    );
    const nonCover = all.find(
      (el) =>
        el !== coverInput &&
        !exclude?.has(el) &&
        (el.accept === "" || el.accept.includes("image") || el.accept.includes("video")),
    );
    if (nonCover) return nonCover;
    return null;
  }

  function findMediaMenuItem(): HTMLElement | null {
    const items = document.querySelectorAll(
      '[role="menuitem"], [role="menu"] button, [role="menu"] [role="button"], #layers [role="menuitem"], #layers [role="button"], #layers button',
    );
    const mediaRe = /^(?:media|image|photo|add media|媒体|添加媒体|图片|照片|メディア|画像)$/i;
    for (const item of items) {
      if (!(item instanceof HTMLElement)) continue;
      if (item.closest('[data-testid="SideNav_AccountSwitcher_Button"]')) continue;
      const txt = (item.textContent ?? "").replace(/\s+/g, " ").trim();
      const aria = (item.getAttribute("aria-label") ?? "").trim();
      if (mediaRe.test(txt) || mediaRe.test(aria)) return item;
    }
    return null;
  }

  async function revealInlineMediaInput(coverInput: Element | null): Promise<HTMLInputElement | null> {
    const beforeInputs = new Set<Element>(Array.from(document.querySelectorAll('input[type="file"]')));
    const insertBtn = findToolbarInsertButton();
    if (!insertBtn) {
      return findInsertMediaFileInput(coverInput);
    }

    if (findMediaMenuItem()) {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await sleep(100);
    }

    insertBtn.click();
    await sleep(240);

    const newlyMounted = findInsertMediaFileInput(coverInput, beforeInputs);
    if (newlyMounted) return newlyMounted;

    const mediaItem = findMediaMenuItem();
    if (!mediaItem) {
      return findInsertMediaFileInput(coverInput);
    }
    const nested = mediaItem.querySelector('input[type="file"]');
    if (nested instanceof HTMLInputElement) return nested;

    let intercepted: HTMLInputElement | null = null;
    const origClick = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function interceptedClick(this: HTMLInputElement): void {
      if (this.type === "file") {
        intercepted = this;
        return;
      }
      origClick.call(this);
    };
    try {
      mediaItem.click();
      const waitDeadline = Date.now() + 900;
      while (Date.now() < waitDeadline && !intercepted) {
        const mounted = findInsertMediaFileInput(coverInput, beforeInputs);
        if (mounted) {
          intercepted = mounted;
          break;
        }
        await sleep(80);
      }
    } finally {
      HTMLInputElement.prototype.click = origClick;
    }
    return intercepted ?? findInsertMediaFileInput(coverInput, beforeInputs) ?? findInsertMediaFileInput(coverInput);
  }

  try {
    verifyAccount();
    const file = decodeFile(payload.file);
    if (payload.role === "cover") {
      const input = findDedicatedCoverInput();
      if (!(input instanceof HTMLInputElement)) {
        return { ok: false, draftUrl: location.href, detail: "Couldn’t find the X Articles cover file input." };
      }
      const transfer = new DataTransferCtor();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new EventCtor("change", { bubbles: true }));
      input.dispatchEvent(new EventCtor("input", { bubbles: true }));

      const bodyCandidate = findBody();
      const modalWaitMs = bodyCandidate && isLexicalBody(bodyCandidate) ? 1200 : 3200;
      const hadModal = await confirmEditMediaModal(modalWaitMs);
      if (hadModal) {
        await waitUploadSettle(3500);
      }
      if (findCoverApplyButton()) {
        return {
          ok: false,
          draftUrl: location.href,
          detail: "X’s Edit media dialog stayed open. Click Apply in X and retry.",
        };
      }
      return { ok: true, draftUrl: location.href };
    }

    if (findCoverApplyButton()) {
      await confirmEditMediaModal(1500);
    }
    await waitUploadSettle(4000);

    const body = findBody();
    if (!body) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the X Articles body for an inline image." };
    }
    const root = body.closest(".DraftEditor-root") ?? body.parentElement ?? body;
    const beforeCount = countBodyVisuals(root);
    const anchorHit = findAnchorTokenNode(body, payload.anchorToken);

    if (isLexicalBody(body)) {
      const prevDecorators = new Set<Element>(
        Array.from(body.querySelectorAll('[data-lexical-decorator="true"]')),
      );
      body.focus();
      const selection = (document.defaultView ?? window).getSelection();
      if (anchorHit && payload.anchorToken && selection) {
        anchorHit.blockEl?.scrollIntoView?.({ block: "center" });
        const range = document.createRange();
        range.setStart(anchorHit.textNode, anchorHit.offset);
        range.setEnd(anchorHit.textNode, anchorHit.offset + payload.anchorToken.length);
        selection.removeAllRanges();
        selection.addRange(range);
        document.dispatchEvent(new EventCtor("selectionchange"));
        await sleep(130);
      } else if (selection) {
        const topChildren = Array.from(body.children);
        const rawIdx = typeof payload.blockIndex === "number" ? payload.blockIndex : topChildren.length - 1;
        const targetChild = topChildren[Math.min(Math.max(0, rawIdx), Math.max(0, topChildren.length - 1))];
        const range = document.createRange();
        if (targetChild) {
          range.selectNodeContents(targetChild);
          range.collapse(rawIdx < 0);
        } else {
          range.selectNodeContents(body);
          range.collapse(false);
        }
        selection.removeAllRanges();
        selection.addRange(range);
        document.dispatchEvent(new EventCtor("selectionchange"));
        await sleep(130);
      }

      verifyAccount();
      const lexicalPasteTransfer = new DataTransferCtor();
      lexicalPasteTransfer.items.add(file);
      body.dispatchEvent(
        new ClipboardEventCtor("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData: lexicalPasteTransfer,
        }),
      );
      if (await waitForVisualIncrease(root, beforeCount, 2400)) {
        const newDecorator =
          Array.from(body.querySelectorAll('[data-lexical-decorator="true"]')).find(
            (el) => !prevDecorators.has(el),
          ) ?? null;
        scrubAnchorToken(body, payload.anchorToken);
        await fillLexicalDecoratorCaption(newDecorator, payload.caption, body);
        return { ok: true, draftUrl: location.href };
      }
    }

    const blocks = root.querySelectorAll('[data-block="true"]');
    const rawIndex = typeof payload.blockIndex === "number" ? payload.blockIndex : blocks.length - 1;
    const beforeFirst = rawIndex < 0;
    const clampedIndex = Math.min(Math.max(beforeFirst ? 0 : rawIndex, 0), Math.max(0, blocks.length - 1));
    const block = blocks[clampedIndex];
    let dropTarget = await lockCaretAtAnchorOrBlock(body, anchorHit, block, beforeFirst);
    await sleep(60);

    verifyAccount();
    const pasteTransfer = new DataTransferCtor();
    pasteTransfer.items.add(file);
    body.dispatchEvent(
      new ClipboardEventCtor("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: pasteTransfer,
      }),
    );
    if (await waitForVisualIncrease(root, beforeCount, 700)) {
      scrubAnchorToken(body, payload.anchorToken);
      await waitUploadSettle(4500);
      return { ok: true, draftUrl: location.href };
    }

    if (!anchorHit) {
      dropTarget = await lockCaretAtAnchorOrBlock(body, null, block, beforeFirst);
      await sleep(60);
    }
    verifyAccount();
    const dropTransfer = new DataTransferCtor();
    dropTransfer.items.add(file);
    dropTarget.dispatchEvent(new DragEventCtor("dragenter", { bubbles: true, cancelable: true, dataTransfer: dropTransfer }));
    dropTarget.dispatchEvent(new DragEventCtor("dragover", { bubbles: true, cancelable: true, dataTransfer: dropTransfer }));
    dropTarget.dispatchEvent(new DragEventCtor("drop", { bubbles: true, cancelable: true, dataTransfer: dropTransfer }));
    if (await waitForVisualIncrease(root, beforeCount, 700)) {
      scrubAnchorToken(body, payload.anchorToken);
      await waitUploadSettle(4500);
      return { ok: true, draftUrl: location.href };
    }

    if (!anchorHit) {
      await lockCaretAtAnchorOrBlock(body, null, block, beforeFirst);
      await sleep(60);
    }
    const coverInput = findDedicatedCoverInput();
    const inlineInput = await revealInlineMediaInput(coverInput);
    if (inlineInput) {
      try {
        inlineInput.value = "";
      } catch {}
      verifyAccount();
      const fileTransfer = new DataTransferCtor();
      fileTransfer.items.add(file);
      inlineInput.files = fileTransfer.files;
      inlineInput.dispatchEvent(new EventCtor("change", { bubbles: true }));
      inlineInput.dispatchEvent(new EventCtor("input", { bubbles: true }));
      if (await waitForVisualIncrease(root, beforeCount, 4500)) {
        scrubAnchorToken(body, payload.anchorToken);
        await waitUploadSettle(5000);
        return { ok: true, draftUrl: location.href };
      }
    }

    scrubAnchorToken(body, payload.anchorToken);
    return {
      ok: false,
      draftUrl: location.href,
      detail: "X didn’t accept the inline image. Paste or insert it from the Insert → Media menu.",
    };
  } catch (err) {
    if (err === mismatch)
      return { ok: false, code: "account-mismatch", draftUrl: location.href, detail: mismatch.message };
    return {
      ok: false,
      draftUrl: location.href,
      detail: err instanceof Error ? err.message : "Couldn’t attach the X Articles image.",
    };
  }
}

export async function injectXThreadMainWorld(payload: ThreadInjectPayload): Promise<InjectResult> {
  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function normalize(value: string): string {
    return value.replace(/\s+/g, " ").trim();
  }

  function readText(el: HTMLElement): string {
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
      return normalize(el.value);
    }
    return normalize(el.innerText || el.textContent || "");
  }

  function decodeFile(entry: ThreadInjectPayload["segments"][number]["files"][number]): File {
    const view = document.defaultView;
    const FileCtor = view?.File ?? File;
    const bin = atob(entry.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new FileCtor([bytes], entry.name, { type: entry.mime });
  }

  function detectActiveXHandle(): string {
    const reserved = /^(?:profile|home|explore|notifications|messages|i|compose|settings|login|logout|search|jobs|lists|bookmarks|communities|premium|grok|account)$/i;
    const prefix = "UserAvatar-Container-";
    const xdsSwitcher = Array.from(document.querySelectorAll('button[aria-haspopup="menu"]')).find(
      (b) =>
        !b.closest('main, aside, article, [role="dialog"]') &&
        (Boolean(b.querySelector("img")) ||
          /@[A-Za-z0-9_]{1,30}/.test(b.textContent ?? "") ||
          /^(?:account menu|accounts menu|账号菜单|帳戶選單|アカウントメニュー)$/i.test(b.getAttribute("aria-label") ?? "")),
    );
    const switcher =
      document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]') ??
      document.querySelector('[data-testid="DashButton_ProfileIcon_Link"]') ??
      xdsSwitcher;
    if (switcher) {
      for (const av of switcher.querySelectorAll(`[data-testid^="${prefix}"]`)) {
        const candidate = av.getAttribute("data-testid")?.slice(prefix.length) ?? "";
        if (candidate && candidate.toLowerCase() !== "unknown") return candidate;
      }
      for (const node of switcher.querySelectorAll('[dir="ltr"]')) {
        const exact = /^@([A-Za-z0-9_]{1,30})$/.exec((node.textContent ?? "").trim());
        if (exact?.[1]) return exact[1];
      }
      for (const img of switcher.querySelectorAll("img[alt]")) {
        const exact = /^@([A-Za-z0-9_]{1,30})$/.exec((img.getAttribute("alt") ?? "").trim());
        if (exact?.[1]) return exact[1];
      }
      const matched = /@([A-Za-z0-9_]{1,30})/.exec(`${switcher.textContent ?? ""} ${switcher.getAttribute("aria-label") ?? ""}`);
      if (matched?.[1]) return matched[1];
    }
    const candidates = [
      document.querySelector('a[data-testid="AppTabBar_Profile_Link"]'),
      ...Array.from(document.querySelectorAll('nav a[href^="/"]')).filter(
        (a) => !a.closest('main, aside, article, [role="dialog"]'),
      ),
    ];
    for (const link of candidates) {
      if (!(link instanceof HTMLAnchorElement)) continue;
      const seg = (link.getAttribute("href") ?? link.pathname)
        .replace(/^https?:\/\/[^/]+/i, "")
        .replace(/^\/+|\/+$/g, "");
      if (seg && !seg.includes("/") && !seg.includes("?") && !reserved.test(seg) && /^[A-Za-z0-9_]{1,30}$/.test(seg)) {
        return seg;
      }
    }
    return "";
  }

  function waitForSelector(selector: string, timeoutMs: number): Promise<Element | null> {
    return new Promise((resolve) => {
      const existing = document.querySelector(selector);
      if (existing) {
        resolve(existing);
        return;
      }
      const root = document.documentElement;
      if (!root) {
        resolve(null);
        return;
      }
      let settled = false;
      const finish = (value: Element | null): void => {
        if (settled) return;
        settled = true;
        observer.disconnect();
        clearTimeout(timer);
        resolve(value);
      };
      const observer = new MutationObserver(() => {
        const found = document.querySelector(selector);
        if (found) finish(found);
      });
      observer.observe(root, { childList: true, subtree: true });
      const timer = setTimeout(() => finish(document.querySelector(selector)), timeoutMs);
    });
  }

  function listComposers(): readonly HTMLElement[] {
    const root = document.querySelector('[role="dialog"]') ?? document;
    const exactDraft = Array.from(
      root.querySelectorAll('[data-testid^="tweetTextarea_"][contenteditable="true"]'),
    ).filter((el): el is HTMLElement => el instanceof HTMLElement);
    if (exactDraft.length > 0) return exactDraft;
    const textareas = Array.from(
      root.querySelectorAll(root === document ? '[role="dialog"] textarea, main textarea' : "textarea"),
    ).filter((el): el is HTMLTextAreaElement =>
      el instanceof HTMLTextAreaElement && !el.disabled && !el.readOnly && !el.closest('[hidden], [aria-hidden="true"]'),
    );
    if (textareas.length > 0) return textareas;
    const draftFallback = Array.from(
      root.querySelectorAll('.public-DraftEditor-content[contenteditable="true"]'),
    ).filter((el): el is HTMLElement => el instanceof HTMLElement);
    if (draftFallback.length > 0) return draftFallback;
    const legacyBoxes = Array.from(root.querySelectorAll('[data-testid^="tweetTextarea_"]'))
      .filter((el): el is HTMLElement => {
        if (!(el instanceof HTMLElement)) return false;
        const tid = el.getAttribute("data-testid") ?? "";
        return !tid.endsWith("_label") && !tid.includes("RichTextInputContainer");
      })
      .map((el) => {
        const inner = el.querySelector('[contenteditable="true"]');
        return inner instanceof HTMLElement ? inner : el;
      });
    return legacyBoxes;
  }

  function findAddThreadButton(): HTMLElement | null {
    const root = document.querySelector('[role="dialog"]') ?? document;
    for (const btn of root.querySelectorAll("button")) {
      if (!(btn instanceof HTMLButtonElement) || btn.disabled || btn.getAttribute("aria-disabled") === "true") continue;
      const label = (btn.getAttribute("aria-label") || btn.textContent || "").trim();
      if (btn.dataset.testid === "addButton" || /^(?:add another post|add post|添加另一个帖子|添加另一篇帖子|添加帖子)$/i.test(label)) {
        return btn;
      }
    }
    return null;
  }

  function dialogHandle(): string {
    const avatar = document.querySelector('[role="dialog"] img[alt^="@"]');
    return /^@([A-Za-z0-9_]{1,30})$/.exec(avatar?.getAttribute("alt") ?? "")?.[1] ?? "";
  }

  function selectContents(target: HTMLElement): void {
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(target);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  try {
    if (location.pathname.startsWith("/i/flow/login") || location.pathname === "/login") {
      return {
        ok: false,
        code: "not-signed-in",
        draftUrl: location.href,
        detail: "Sign in to X first, then retry. Or copy the post and paste it after you sign in.",
      };
    }

    const composerReadySelector =
      '[data-testid^="tweetTextarea_"][contenteditable="true"], [role="dialog"] textarea, .public-DraftEditor-content[contenteditable="true"], [data-testid^="tweetTextarea_"]';
    const shell = await waitForSelector(
      `${composerReadySelector}, [data-testid="SideNav_AccountSwitcher_Button"], button[aria-haspopup="menu"]`,
      10000,
    );
    if (!shell) {
      return {
        ok: false,
        code: "dom-changed",
        draftUrl: location.href,
        detail: "X didn’t finish loading the composer. Copy the post and paste it into the box.",
      };
    }
    if (listComposers().length === 0) {
      await waitForSelector(composerReadySelector, 8000);
    }
    await sleep(200);

    const activeHandle = dialogHandle() || detectActiveXHandle();
    const expected = (payload.expectedHandle ?? "").trim().replace(/^@+/, "") || activeHandle;
    function accountError(): InjectResult | null {
      if (!expected) return null;
      const handles = [dialogHandle(), detectActiveXHandle()].filter(Boolean);
      const other = handles.find((handle) => handle.toLowerCase() !== expected.toLowerCase());
      if (handles.length > 0 && !other) return null;
      return {
        ok: false,
        code: "account-mismatch",
        ...(other ? { activeHandle: other } : {}),
        draftUrl: location.href,
        detail: other
          ? `Active X session is @${other}, expected @${expected}. Switch accounts and retry.`
          : `Couldn’t verify @${expected} in the X composer. Check the account and retry.`,
      };
    }
    function segmentError(index: number, detail: string): InjectResult {
      return {
        ok: false,
        code: "dom-changed",
        ...(activeHandle ? { activeHandle } : {}),
        draftUrl: location.href,
        detail: `X post ${index + 1} of ${payload.segments.length}: ${detail}`,
      };
    }

    if (payload.segments.length === 0) {
      return { ok: false, draftUrl: location.href, detail: "This X post has no text to fill." };
    }

    const texts = payload.segments.map((seg, idx) => {
      const tagSuffix =
        idx === payload.segments.length - 1 && payload.tags.length > 0
          ? ` ${payload.tags.map((tag) => `#${tag.replace(/^#/, "")}`).join(" ")}`
          : "";
      return seg.text + tagSuffix;
    });
    function verifyPosts(count: number): InjectResult | null {
      const changed = accountError();
      if (changed) return changed;
      const editors = listComposers();
      for (let index = 0; index < count; index += 1) {
        const box = editors[index];
        const wanted = normalize(texts[index] ?? "");
        if (!box || (wanted && !readText(box).includes(wanted))) {
          return segmentError(index, "X didn’t keep the complete post. Check the thread and retry.");
        }
      }
      return null;
    }
    function previewCount(scope: ParentNode): number {
      return Array.from(scope.querySelectorAll('[data-testid="attachments"]')).reduce((total, group) => {
        const controls = group.querySelectorAll('[aria-label="Remove media" i], [aria-label="移除媒体"]').length;
        const images = group.querySelectorAll('img[src]:not([src*="/emoji/"])').length;
        return total + (controls || images);
      }, 0);
    }
    function preparingMedia(scope: ParentNode): boolean {
      if (scope.querySelector('[data-testid="attachments"] [role="progressbar"]')) return true;
      return Array.from(scope.querySelectorAll('[aria-label], [role="status"]')).some((node) =>
        /preparing (?:your )?media|uploading (?:media|image)|准备媒体|正在上传/i.test(node.getAttribute("aria-label") || node.textContent || ""),
      );
    }
    let expectedImages = 0;
    for (const [idx, seg] of payload.segments.entries()) {
      const beforeAdd = verifyPosts(idx);
      if (beforeAdd) return beforeAdd;
      if (idx > 0 && !listComposers()[idx]) {
        const addBtn = findAddThreadButton();
        if (!addBtn) return segmentError(idx, "Couldn’t add another post. Check the thread and retry.");
        addBtn.click();
        const deadline = Date.now() + 6500;
        while (!listComposers()[idx] && Date.now() < deadline) await sleep(80);
        const afterAdd = verifyPosts(idx);
        if (afterAdd) return afterAdd;
      }

      const editor = listComposers()[idx];
      if (!editor) return segmentError(idx, "Couldn’t find the X composer. Paste this post manually.");
      const scope = editor.closest('[role="dialog"]') ?? document;
      if (previewCount(scope) !== expectedImages || preparingMedia(scope)) {
        return segmentError(idx, "The media in this composer changed. Check the draft and retry.");
      }
      const text = texts[idx] ?? seg.text;
      const before = readText(editor);
      if (before && before !== normalize(text)) {
        return segmentError(idx, "This composer already contains text. Open an empty draft and retry.");
      }
      editor.focus();
      const view = document.defaultView;
      const DataTransferCtor = view?.DataTransfer ?? DataTransfer;
      const ClipboardEventCtor = view?.ClipboardEvent ?? ClipboardEvent;
      const EventCtor = view?.Event ?? Event;

      if (editor instanceof HTMLTextAreaElement) {
        const taProto = view?.HTMLTextAreaElement.prototype ?? HTMLTextAreaElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(taProto, "value")?.set;
        if (setter) {
          setter.call(editor, text);
        } else {
          editor.value = text;
        }
        editor.dispatchEvent(new EventCtor("input", { bubbles: true }));
        editor.dispatchEvent(new EventCtor("change", { bubbles: true }));
        await sleep(120);
      } else {
        selectContents(editor);
        const transfer = new DataTransferCtor();
        transfer.setData("text/plain", text);
        editor.dispatchEvent(
          new ClipboardEventCtor("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: transfer,
          }),
        );
        await sleep(180);
      }

      const afterInput = accountError();
      if (afterInput) return afterInput;
      if (text.trim() && !readText(editor) && !(editor instanceof HTMLTextAreaElement) &&
          editor.isConnected && typeof document.execCommand === "function") {
        editor.focus();
        selectContents(editor);
        document.execCommand("insertText", false, text);
        await sleep(100);
      }
      const rejected = verifyPosts(idx + 1);
      if (rejected) return rejected;

      if (seg.files.length > 0) {
        const inputs = scope.querySelectorAll('input[type="file"]');
        const fileInput = inputs.length === 1 ? inputs[0] : inputs[idx];
        if (!(fileInput instanceof HTMLInputElement) || fileInput.disabled || seg.files.length > 4) {
          return segmentError(idx, "Couldn’t attach all images. Check the draft and retry.");
        }
        const fileTransfer = new DataTransferCtor();
        for (const entry of seg.files) fileTransfer.items.add(decodeFile(entry));
        fileInput.files = fileTransfer.files;
        fileInput.dispatchEvent(new EventCtor("change", { bubbles: true }));
        fileInput.dispatchEvent(new EventCtor("input", { bubbles: true }));
        expectedImages += seg.files.length;
        const deadline = Date.now() + 12000;
        let stableSince = 0;
        for (;;) {
          const invalid = verifyPosts(idx + 1);
          if (invalid) return invalid;
          const alert = scope.querySelector('[role="alert"]')?.textContent ?? "";
          if (!editor.isConnected || /fail|error|couldn.t|cannot|invalid|too large|失败|错误|无法|过大/i.test(alert)) {
            return segmentError(idx, "X couldn’t attach the media. Check the draft and retry.");
          }
          if (previewCount(scope) === expectedImages && !preparingMedia(scope)) {
            stableSince ||= Date.now();
            if (Date.now() - stableSince >= 350) break;
          } else {
            stableSince = 0;
          }
          if (Date.now() >= deadline) {
            return segmentError(idx, "X didn’t confirm all media previews. Check the upload before retrying.");
          }
          await sleep(100);
        }
      }
    }

    const finalError = verifyPosts(payload.segments.length);
    if (finalError) return finalError;
    return {
      ok: true,
      draftUrl: location.href,
      ...(activeHandle ? { activeHandle } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      code: "dom-changed",
      draftUrl: location.href,
      detail: err instanceof Error ? err.message : "Couldn’t fill X post.",
    };
  }
}
