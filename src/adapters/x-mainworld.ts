import type { BrowserDiscoveredAccount } from "../contracts/messages.ts";
import type {
  InjectResult,
  ThreadInjectPayload,
  XAccountMenuRequest,
  XAccountMenuResult,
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
    if (!list?.querySelector(CELL)) return null;
    if (!list.querySelector('[role="progressbar"]')) return list;
    if (!wanted || !request.earlyLogin) return null;
    const live = rows(list).find((row) => {
      if (!row.matches('button, [role="button"], [role="menuitemradio"]') || row.matches(':disabled, [aria-disabled="true"]')) return false;
      const handle = handleOf(row);
      return handle.toLowerCase() === wanted && kindOf(row, handle) === "multi";
    });
    return live ? list : null;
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

  if (list && !(wanted && rows(list).some((entry) => handleOf(entry).toLowerCase() === wanted))) {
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

export {
  injectXArticleMainWorld,
  injectXArticleMediaMainWorld,
  waitForXArticleDraftSavedMainWorld,
} from "./x-article.ts";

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
