import type { BrowserDiscoveredAccount } from "../contracts/messages.ts";
import type { ArticleInjectPayload, InjectResult, ThreadInjectPayload, XMediaInjectPayload } from "./inject-types.ts";

export async function discoverXAccountsMainWorld(): Promise<{
  readonly signedIn: boolean;
  readonly accounts: readonly BrowserDiscoveredAccount[];
}> {
  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function extractHandle(text: string): string {
    const m = /@([A-Za-z0-9_]{1,30})/.exec(text);
    return m?.[1] ?? "";
  }

  function extractName(rawText: string, handle: string): string {
    const cleaned = rawText
      .replace(new RegExp(`@${handle}\\b`, "i"), "")
      .replace(/\s+/g, " ")
      .trim();
    return cleaned || `@${handle}`;
  }

  if (location.pathname.startsWith("/i/flow/login") || location.pathname === "/login") {
    return { signedIn: false, accounts: [] };
  }

  const switcher = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
  if (!(switcher instanceof HTMLElement)) {
    const profileLink = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    if (profileLink instanceof HTMLAnchorElement) {
      const seg = profileLink.pathname.replace(/^\/+|\/+$/g, "");
      if (seg && !seg.includes("/") && /^[A-Za-z0-9_]{1,30}$/.test(seg)) {
        return {
          signedIn: true,
          accounts: [
            {
              familyId: "x",
              handle: seg,
              displayName: seg,
              kind: "primary",
              isActive: true,
            },
          ],
        };
      }
    }
    return { signedIn: false, accounts: [] };
  }

  const activeText = switcher.innerText || switcher.textContent || "";
  const activeHandle = extractHandle(activeText);
  const found = new Map<string, BrowserDiscoveredAccount>();
  if (activeHandle) {
    found.set(activeHandle.toLowerCase(), {
      familyId: "x",
      handle: activeHandle,
      displayName: extractName(activeText, activeHandle),
      kind: "primary",
      isActive: true,
    });
  }

  const findMenuRoot = (): HTMLElement | null => {
    const logoutBtn = document.querySelector('[data-testid="AccountSwitcher_Logout_Button"]');
    if (logoutBtn instanceof HTMLElement) {
      const parent =
        logoutBtn.closest('[role="menu"], [data-testid="Dropdown"], [role="dialog"]') ??
        logoutBtn.parentElement?.parentElement;
      if (parent instanceof HTMLElement) return parent;
    }
    const menus = document.querySelectorAll('#layers [role="menu"], #layers [data-testid="Dropdown"], [role="menu"]');
    for (const m of menus) {
      if (m instanceof HTMLElement && /@[A-Za-z0-9_]{1,30}/.test(m.textContent ?? "")) {
        return m;
      }
    }
    return null;
  };

  const wasOpen = Boolean(findMenuRoot());
  if (!wasOpen) {
    switcher.click();
    const deadline = Date.now() + 2200;
    while (Date.now() < deadline && !findMenuRoot()) {
      await sleep(80);
    }
  }

  const menu = findMenuRoot();
  if (menu) {
    const collapsed = menu.querySelectorAll('[aria-expanded="false"]');
    for (const header of collapsed) {
      if (header instanceof HTMLElement) header.click();
    }
    if (collapsed.length > 0) {
      await sleep(180);
    }

    const forbidden = /log\s*out|sign\s*out|add an existing|manage accounts|登出|退出|添加现有|管理账号|切换账号设置/i;
    let currentKind: "primary" | "delegated" | "multi" = "multi";
    const candidates = menu.querySelectorAll(
      '[role="menuitem"], [role="button"], button, a, [data-testid="UserCell"], h2, h3, span, div',
    );
    for (const el of candidates) {
      if (!(el instanceof HTMLElement)) continue;
      const ownText = (el.innerText || el.textContent || "").trim();
      if (!ownText || ownText.length > 140) continue;
      if (/^(?:委派账号|delegate accounts?|delegated accounts?)$/i.test(ownText)) {
        currentKind = "delegated";
        continue;
      }
      if (/^(?:个人账号|personal accounts?|your accounts?)$/i.test(ownText)) {
        currentKind = "multi";
        continue;
      }
      const isRow =
        el.matches('[role="menuitem"], [role="button"], button, a, [data-testid="UserCell"]') ||
        Boolean(el.getAttribute("data-testid")?.includes("AccountSwitcher"));
      if (!isRow) continue;
      if (forbidden.test(ownText)) continue;
      const handle = extractHandle(ownText);
      if (!handle) continue;
      const key = handle.toLowerCase();
      const isActive = activeHandle.toLowerCase() === key;
      const existing = found.get(key);
      if (!existing || (existing.kind === "multi" && currentKind === "delegated")) {
        found.set(key, {
          familyId: "x",
          handle,
          displayName: extractName(ownText, handle),
          kind: isActive ? "primary" : currentKind,
          isActive,
        });
      }
    }

    if (!wasOpen) {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await sleep(60);
      if (findMenuRoot()) {
        switcher.click();
      }
    }
  }

  return {
    signedIn: found.size > 0 || Boolean(activeHandle),
    accounts: [...found.values()],
  };
}

export async function waitForXArticleDraftSavedMainWorld(): Promise<InjectResult> {
  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  const deadline = Date.now() + 3500;
  const savedRe = /saved|刚刚最后保存|已保存|last saved|draft/i;
  while (Date.now() < deadline) {
    const busy = Boolean(document.querySelector('[role="progressbar"]'));
    const text = document.body?.innerText || document.body?.textContent || "";
    if (!busy && savedRe.test(text.slice(0, 600))) {
      window.scrollTo?.({ top: 0, behavior: "instant" });
      return { ok: true, draftUrl: location.href };
    }
    await sleep(200);
  }
  window.scrollTo?.({ top: 0, behavior: "instant" });
  return { ok: true, draftUrl: location.href };
}

export async function injectXArticleMainWorld(payload: ArticleInjectPayload): Promise<InjectResult> {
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
    const switcher = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    if (switcher) {
      const matched = /@([A-Za-z0-9_]{1,30})/.exec(switcher.textContent ?? "");
      if (matched?.[1]) return matched[1];
    }
    const profileLink = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    if (profileLink instanceof HTMLAnchorElement) {
      const seg = profileLink.pathname.replace(/^\/+|\/+$/g, "");
      if (seg && !seg.includes("/") && /^[A-Za-z0-9_]{1,30}$/.test(seg)) return seg;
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

  function findWriteControl(): { readonly href: string; click: () => void } | null {
    const direct = document.querySelector(
      '[data-testid="empty_state_button_text"], a[href*="/compose/articles/edit"], a[href*="/compose/articles/new"]',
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

  function dispatchRichPaste(target: HTMLElement, html: string, plain: string): boolean {
    placeCaretInside(target);
    const transfer = new DataTransfer();
    transfer.setData("text/html", html);
    transfer.setData("text/plain", plain);
    return !target.dispatchEvent(
      new ClipboardEvent("paste", {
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

  const editorReadySelector = [
    'textarea[placeholder="Add a title"]',
    'textarea[name="Article Title"]',
    'textarea[placeholder*="标题"]',
    '.DraftEditor-editorContainer [contenteditable="true"]',
    '.public-DraftEditor-content[contenteditable="true"]',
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

    const activeHandle = detectActiveXHandle();
    const expected = (payload.expectedHandle ?? "").trim().replace(/^@+/, "");
    if (expected && activeHandle && activeHandle.toLowerCase() !== expected.toLowerCase()) {
      if (!payload.alreadySwitchedAccount) {
        const switcher = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
        if (switcher instanceof HTMLElement) {
          switcher.click();
          const findMenu = (): HTMLElement | null => {
            const logoutBtn = document.querySelector('[data-testid="AccountSwitcher_Logout_Button"]');
            if (logoutBtn instanceof HTMLElement) {
              const host =
                logoutBtn.closest('[role="menu"], [data-testid="Dropdown"], [role="dialog"]') ??
                logoutBtn.parentElement?.parentElement;
              if (host instanceof HTMLElement) return host;
            }
            const menus = document.querySelectorAll('#layers [role="menu"], #layers [data-testid="Dropdown"], [role="menu"]');
            for (const m of menus) {
              if (m instanceof HTMLElement && /@[A-Za-z0-9_]{1,30}/.test(m.textContent ?? "")) return m;
            }
            return null;
          };
          const menuDeadline = Date.now() + 2500;
          while (Date.now() < menuDeadline && !findMenu()) {
            await sleep(80);
          }
          const menu = findMenu();
          if (menu) {
            const collapsed = menu.querySelectorAll('[aria-expanded="false"]');
            for (const hdr of collapsed) {
              if (hdr instanceof HTMLElement) hdr.click();
            }
            if (collapsed.length > 0) await sleep(180);
            const forbidden = /log\s*out|sign\s*out|add an existing|manage accounts|登出|退出|添加现有|管理账号/i;
            const escaped = expected.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const handleRe = new RegExp(`(?:^|[^A-Za-z0-9_])@${escaped}(?:$|[^A-Za-z0-9_])`, "i");
            const rows = menu.querySelectorAll('[role="menuitem"], [role="button"], button, a, [data-testid="UserCell"]');
            for (const row of rows) {
              if (!(row instanceof HTMLElement)) continue;
              const txt = (row.innerText || row.textContent || "").trim();
              if (!txt || forbidden.test(txt)) continue;
              if (handleRe.test(txt)) {
                row.click();
                return {
                  ok: false,
                  code: "account-mismatch",
                  switchedAccount: true,
                  reopenUrl: "https://x.com/compose/articles",
                  activeHandle,
                  draftUrl: location.href,
                  detail: `Switching X account from @${activeHandle} to @${expected}…`,
                };
              }
            }
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          }
        }
      }
      return {
        ok: false,
        code: "account-mismatch",
        activeHandle,
        draftUrl: location.href,
        detail: `Active X session is @${activeHandle}, expected @${expected}. Sign in or add @${expected} in X’s bottom-left account switcher and retry, or fill with @${activeHandle}.`,
      };
    }

    let titleEl = findTitle();
    let bodyEl = findBody(titleEl);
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
        write.click();
        await waitForSelector(editorReadySelector, 6500);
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

    if (!titleEl && !bodyEl) {
      await waitForSelector(editorReadySelector, payload.skipOpen ? 8000 : 1500);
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

    const lead = (payload.lead ?? "").trim();
    const html =
      lead && !payload.htmlContent.includes(lead)
        ? `<p>${escapeHtml(lead)}</p>${payload.htmlContent}`
        : payload.htmlContent;
    const plain = normalize(payload.plainText);
    const snippet = plain.slice(0, 48);

    if (titleEl instanceof HTMLInputElement || titleEl instanceof HTMLTextAreaElement) {
      if (titleEl.value.trim() !== payload.title.trim()) setControlValue(titleEl, payload.title);
    } else if (titleEl instanceof HTMLElement && !readText(titleEl).includes(payload.title.slice(0, 12))) {
      titleEl.focus();
      selectContents(titleEl);
      if (typeof document.execCommand === "function") {
        document.execCommand("insertText", false, payload.title);
      } else {
        titleEl.textContent = payload.title;
        titleEl.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: payload.title }));
      }
    }

    const before = readText(bodyEl);
    if (!(snippet && before.includes(snippet.slice(0, Math.min(24, snippet.length))))) {
      const consumed = dispatchRichPaste(bodyEl, html, payload.plainText);
      await sleep(220);
      let after = readText(bodyEl);
      const landed = Boolean(snippet) && after.includes(snippet.slice(0, Math.min(24, snippet.length)));
      if (!landed && !(consumed && after.length > before.length)) {
        bodyEl.focus();
        selectContents(bodyEl);
        if (typeof document.execCommand === "function") {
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
      detail: err instanceof Error ? err.message : "Couldn’t fill X Articles.",
    };
  }
}

export async function injectXArticleMediaMainWorld(payload: XMediaInjectPayload): Promise<InjectResult> {
  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function decodeFile(entry: XMediaInjectPayload["file"]): File {
    const bin = atob(entry.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], entry.name, { type: entry.mime });
  }

  function findBody(): HTMLElement | null {
    const selectors = [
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
    return root.querySelectorAll('img, video, figure').length;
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

  function placeCaretAtBlock(body: HTMLElement, block: Element | undefined): void {
    if (block instanceof HTMLElement) {
      block.scrollIntoView?.({ block: "center" });
      block.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      block.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
      block.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    }
    const selection = window.getSelection();
    if (selection && block) {
      const range = document.createRange();
      range.selectNodeContents(block);
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    body.focus();
    document.dispatchEvent(new Event("selectionchange"));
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
    const file = decodeFile(payload.file);
    if (payload.role === "cover") {
      const input =
        document.querySelector('[data-testid="fileInput"]') ??
        document.querySelector('input[type="file"][accept*="image"]');
      if (!(input instanceof HTMLInputElement)) {
        return { ok: false, draftUrl: location.href, detail: "Couldn’t find the X Articles cover file input." };
      }
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      input.dispatchEvent(new Event("input", { bubbles: true }));

      const hadModal = await confirmEditMediaModal(3200);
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
    const blocks = root.querySelectorAll('[data-block="true"]');
    const index = typeof payload.blockIndex === "number" ? payload.blockIndex : blocks.length - 1;
    const block = blocks[Math.min(Math.max(index, 0), Math.max(0, blocks.length - 1))];
    placeCaretAtBlock(body, block);
    await sleep(80);

    const pasteTransfer = new DataTransfer();
    pasteTransfer.items.add(file);
    body.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: pasteTransfer,
      }),
    );
    if (await waitForVisualIncrease(root, beforeCount, 700)) {
      await waitUploadSettle(4500);
      return { ok: true, draftUrl: location.href };
    }

    placeCaretAtBlock(body, block);
    await sleep(80);
    const dropTransfer = new DataTransfer();
    dropTransfer.items.add(file);
    const dropTarget = block instanceof HTMLElement ? block : body;
    dropTarget.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer: dropTransfer }));
    dropTarget.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dropTransfer }));
    dropTarget.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dropTransfer }));
    if (await waitForVisualIncrease(root, beforeCount, 700)) {
      await waitUploadSettle(4500);
      return { ok: true, draftUrl: location.href };
    }

    placeCaretAtBlock(body, block);
    await sleep(80);
    const coverInput =
      document.querySelector('[data-testid="fileInput"]') ??
      document.querySelector('input[type="file"][accept*="image"]');
    const inlineInput = await revealInlineMediaInput(coverInput);
    if (inlineInput) {
      try {
        inlineInput.value = "";
      } catch {}
      const fileTransfer = new DataTransfer();
      fileTransfer.items.add(file);
      inlineInput.files = fileTransfer.files;
      inlineInput.dispatchEvent(new Event("change", { bubbles: true }));
      inlineInput.dispatchEvent(new Event("input", { bubbles: true }));
      if (await waitForVisualIncrease(root, beforeCount, 4500)) {
        await waitUploadSettle(5000);
        return { ok: true, draftUrl: location.href };
      }
    }

    return {
      ok: false,
      draftUrl: location.href,
      detail: "X didn’t accept the inline image. Paste or insert it from the Insert → Media menu.",
    };
  } catch (err) {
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
    return normalize(el.innerText || el.textContent || "");
  }

  function decodeFile(entry: ThreadInjectPayload["segments"][number]["files"][number]): File {
    const bin = atob(entry.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], entry.name, { type: entry.mime });
  }

  function detectActiveXHandle(): string {
    const switcher = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    if (switcher) {
      const matched = /@([A-Za-z0-9_]{1,30})/.exec(switcher.textContent ?? "");
      if (matched?.[1]) return matched[1];
    }
    const profileLink = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    if (profileLink instanceof HTMLAnchorElement) {
      const seg = profileLink.pathname.replace(/^\/+|\/+$/g, "");
      if (seg && !seg.includes("/") && /^[A-Za-z0-9_]{1,30}$/.test(seg)) return seg;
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

  function findComposer(index: number): HTMLElement | null {
    const boxes = document.querySelectorAll('[data-testid^="tweetTextarea_"]');
    const preferred = boxes[index] ?? boxes[boxes.length - 1];
    if (preferred instanceof HTMLElement) return preferred;
    const fallback = document.querySelector('.public-DraftEditor-content[contenteditable="true"]');
    return fallback instanceof HTMLElement ? fallback : null;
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

    const shell = await waitForSelector(
      '[data-testid^="tweetTextarea_"], .public-DraftEditor-content[contenteditable="true"], [data-testid="SideNav_AccountSwitcher_Button"]',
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
    await sleep(200);

    const activeHandle = detectActiveXHandle();
    const expected = (payload.expectedHandle ?? "").trim().replace(/^@+/, "");
    if (expected && activeHandle && activeHandle.toLowerCase() !== expected.toLowerCase()) {
      if (!payload.alreadySwitchedAccount) {
        const switcher = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
        if (switcher instanceof HTMLElement) {
          switcher.click();
          const findMenu = (): HTMLElement | null => {
            const logoutBtn = document.querySelector('[data-testid="AccountSwitcher_Logout_Button"]');
            if (logoutBtn instanceof HTMLElement) {
              const host =
                logoutBtn.closest('[role="menu"], [data-testid="Dropdown"], [role="dialog"]') ??
                logoutBtn.parentElement?.parentElement;
              if (host instanceof HTMLElement) return host;
            }
            const menus = document.querySelectorAll('#layers [role="menu"], #layers [data-testid="Dropdown"], [role="menu"]');
            for (const m of menus) {
              if (m instanceof HTMLElement && /@[A-Za-z0-9_]{1,30}/.test(m.textContent ?? "")) return m;
            }
            return null;
          };
          const menuDeadline = Date.now() + 2500;
          while (Date.now() < menuDeadline && !findMenu()) {
            await sleep(80);
          }
          const menu = findMenu();
          if (menu) {
            const collapsed = menu.querySelectorAll('[aria-expanded="false"]');
            for (const hdr of collapsed) {
              if (hdr instanceof HTMLElement) hdr.click();
            }
            if (collapsed.length > 0) await sleep(180);
            const forbidden = /log\s*out|sign\s*out|add an existing|manage accounts|登出|退出|添加现有|管理账号/i;
            const escaped = expected.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const handleRe = new RegExp(`(?:^|[^A-Za-z0-9_])@${escaped}(?:$|[^A-Za-z0-9_])`, "i");
            const rows = menu.querySelectorAll('[role="menuitem"], [role="button"], button, a, [data-testid="UserCell"]');
            for (const row of rows) {
              if (!(row instanceof HTMLElement)) continue;
              const txt = (row.innerText || row.textContent || "").trim();
              if (!txt || forbidden.test(txt)) continue;
              if (handleRe.test(txt)) {
                row.click();
                return {
                  ok: false,
                  code: "account-mismatch",
                  switchedAccount: true,
                  reopenUrl: "https://x.com/compose/post",
                  activeHandle,
                  draftUrl: location.href,
                  detail: `Switching X account from @${activeHandle} to @${expected}…`,
                };
              }
            }
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          }
        }
      }
      return {
        ok: false,
        code: "account-mismatch",
        activeHandle,
        draftUrl: location.href,
        detail: `Active X session is @${activeHandle}, expected @${expected}. Switch accounts in X’s bottom-left menu and retry.`,
      };
    }

    if (payload.segments.length === 0) {
      return { ok: false, draftUrl: location.href, detail: "This X post has no text to fill." };
    }

    for (let idx = 0; idx < payload.segments.length; idx += 1) {
      const seg = payload.segments[idx];
      if (!seg) continue;
      if (idx > 0) {
        const addBtn = document.querySelector('button[data-testid="addButton"]');
        if (addBtn instanceof HTMLElement) {
          addBtn.click();
          await sleep(250);
          await waitForSelector('[data-testid^="tweetTextarea_"]', 4000);
        }
      }

      const editor = findComposer(idx);
      if (!editor) {
        return {
          ok: false,
          code: "dom-changed",
          ...(activeHandle ? { activeHandle } : {}),
          draftUrl: location.href,
          detail: "Couldn’t find the X composer. Copy the post and paste it into the box.",
        };
      }

      const tagSuffix =
        idx === payload.segments.length - 1 && payload.tags.length > 0
          ? ` ${payload.tags.map((tag) => `#${tag.replace(/^#/, "")}`).join(" ")}`
          : "";
      const text = `${seg.text}${tagSuffix}`;
      const snippet = normalize(text).slice(0, 48);
      const before = readText(editor);
      editor.focus();
      const transfer = new DataTransfer();
      transfer.setData("text/plain", text);
      const consumed = !editor.dispatchEvent(
        new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData: transfer,
        }),
      );
      await sleep(180);
      let after = readText(editor);
      const landed = Boolean(snippet) && after.includes(snippet.slice(0, Math.min(24, snippet.length)));
      if (!landed && !(consumed && after.length > before.length)) {
        editor.focus();
        selectContents(editor);
        if (typeof document.execCommand === "function") {
          document.execCommand("insertText", false, text);
          await sleep(100);
        }
        after = readText(editor);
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
          detail: "X didn’t accept the post text. Copy it and paste it into the composer. ZuPost will not click Post.",
        };
      }

      if (seg.files.length > 0) {
        const scoped = editor.closest("article, [data-testid='toolBar'], form, div") ?? document.body;
        const named = scoped.querySelector('[data-testid="fileInput"]') ?? document.querySelector('[data-testid="fileInput"]');
        const fallback = document.querySelectorAll('input[type="file"]');
        const fileInput = named instanceof HTMLInputElement ? named : fallback[fallback.length - 1];
        if (fileInput instanceof HTMLInputElement) {
          const fileTransfer = new DataTransfer();
          for (const entry of seg.files.slice(0, 4)) fileTransfer.items.add(decodeFile(entry));
          fileInput.files = fileTransfer.files;
          fileInput.dispatchEvent(new Event("change", { bubbles: true }));
          fileInput.dispatchEvent(new Event("input", { bubbles: true }));
          await sleep(200);
        }
      }
    }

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
