import type { ArticleInjectPayload, InjectResult, ThreadInjectPayload, XMediaInjectPayload } from "./inject-types.ts";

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
    'textarea[placeholder="タイトルを追加"]',
    'textarea[placeholder="제목 추가"]',
    'textarea[name="Article Title"]',
    '[data-testid="articleTitle"] textarea',
    '[data-testid="article-title"] textarea',
    'textarea[placeholder*="Title"]',
    'textarea[placeholder*="标题"]',
    '[contenteditable="true"][aria-label*="Title"]',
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
      '[contenteditable="true"][aria-label*="article"]',
      '[contenteditable="true"][aria-label*="正文"]',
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
      const host = direct.closest("a, button");
      const target = host instanceof HTMLElement ? host : direct;
      const href = target instanceof HTMLAnchorElement ? target.href : "";
      return { href, click: () => target.click() };
    }
    const createPattern = /^(?:write|write an article|new article|create article|撰写|写文章|写长文|新建文章|创建文章|作成)$/i;
    const forbidden = /publish|post|reply|delete|发布|发帖|删除|公開/i;
    const buttons = document.querySelectorAll("main a, main button, [role='main'] a, [role='main'] button");
    for (const btn of buttons) {
      if (!(btn instanceof HTMLElement)) continue;
      const label = (btn.getAttribute("aria-label") ?? "").trim();
      const text = (btn.textContent ?? "").replace(/\s+/g, " ").trim();
      if (forbidden.test(label) || forbidden.test(text)) continue;
      if (createPattern.test(label) || createPattern.test(text)) {
        const href = btn instanceof HTMLAnchorElement ? btn.href : "";
        return { href, click: () => btn.click() };
      }
    }
    return null;
  }

  function dispatchRichPaste(target: HTMLElement, html: string, plain: string): boolean {
    const transfer = new DataTransfer();
    transfer.setData("text/html", html);
    transfer.setData("text/plain", plain);
    target.focus();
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
      return {
        ok: false,
        code: "account-mismatch",
        activeHandle,
        draftUrl: location.href,
        detail: `Active X session is @${activeHandle}, expected @${expected}. Switch accounts in X’s bottom-left menu and retry, or paste the copied article yourself.`,
      };
    }

    let titleEl = findTitle();
    let bodyEl = findBody(titleEl);
    if (!titleEl && !bodyEl && !payload.skipOpen) {
      const write = findWriteControl();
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
      await waitForSelector(editorReadySelector, 4000);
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
      await sleep(250);
      const apply = document.querySelector('[data-testid="applyButton"]');
      if (apply instanceof HTMLElement) {
        const label = `${apply.getAttribute("aria-label") ?? ""} ${apply.textContent ?? ""}`;
        if (!/publish|post|发布|发帖|削除|删除/i.test(label)) apply.click();
      }
      return { ok: true, draftUrl: location.href };
    }

    const body = findBody();
    if (!body) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the X Articles body for an inline image." };
    }
    const root = body.closest(".DraftEditor-root") ?? body.parentElement ?? body;
    const blocks = root.querySelectorAll('[data-block="true"]');
    const index = typeof payload.blockIndex === "number" ? payload.blockIndex : blocks.length - 1;
    const block = blocks[Math.min(Math.max(index, 0), Math.max(0, blocks.length - 1))];
    const selection = window.getSelection();
    if (selection && block) {
      const range = document.createRange();
      range.selectNodeContents(block);
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    body.focus();
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const consumed = !body.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: transfer,
      }),
    );
    await sleep(200);
    const hasVisual = Boolean(root.querySelector("img, video"));
    if (consumed || hasVisual) return { ok: true, draftUrl: location.href };
    return {
      ok: false,
      draftUrl: location.href,
      detail: "X didn’t accept the inline image. Paste it into the article body yourself.",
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
