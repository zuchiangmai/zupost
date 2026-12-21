import type { ArticleInjectPayload, InjectResult, XArticleCheck, XCaptionPayload, XMediaInjectPayload, XMissingFigure } from "./inject-types.ts";

export type XArticleMediaRequest = XMediaInjectPayload & { readonly check?: XArticleCheck; readonly figureIndex?: number };

async function runXArticleMainWorld(request?: ArticleInjectPayload | XArticleMediaRequest | XArticleCheck | XCaptionPayload): Promise<InjectResult> {
  const mismatch = new Error("Check the signed-in X account before filling.");
  const expected = (request?.expectedHandle ?? "").trim().replace(/^@+/, "").toLowerCase();
  const dialogSelector = '[role="dialog"],[aria-modal="true"],[data-testid="sheetDialog"]';
  function verifyAccount(masked?: ReadonlySet<Element>): void {
    if (!/^https:\/\/(?:x|twitter)\.com$/.test(location.origin) || !/^\/compose\/articles(?:\/|$)/.test(location.pathname)) throw mismatch;
    if (expected && articleAccount(undefined, masked) !== expected) throw mismatch;
    if (request && "automatic" in request && request.automatic && (!expected || location.origin !== "https://x.com")) throw mismatch;
    if (request && "draftUrl" in request && request.draftUrl && new URL(request.draftUrl).pathname !== location.pathname) throw mismatch;
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function articleAccount(record?: Set<Element>, masked?: ReadonlySet<Element>): string {
    const handles = new Set<string>();
    const excluded = (node: Element): boolean => {
      if (node.closest('[hidden],[contenteditable="true"],aside,' + dialogSelector)) return true;
      if (node.closest('[aria-hidden="true"],[inert]') && !masked?.has(node)) return true;
      return false;
    };
    const add = (handle?: string): void => {
      if (handle && /^[a-z0-9_]{1,15}$/i.test(handle) && handle.toLowerCase() !== "unknown") handles.add(handle.toLowerCase());
    };
    for (const row of document.querySelectorAll(
      '[data-testid="SideNav_AccountSwitcher_Button"], [data-testid="DashButton_ProfileIcon_Link"], ' +
      'button[aria-haspopup="menu"], button[aria-label], [role="menu"] [role="menuitemradio"][aria-checked="true"]',
    )) {
      if (excluded(row)) continue;
      if (!row.matches('[data-testid="SideNav_AccountSwitcher_Button"],[data-testid="DashButton_ProfileIcon_Link"],[role="menuitemradio"]')) {
        if (row.closest('main,article,[role="menu"]')) continue;
        if (!row.matches('[aria-haspopup="menu"]') &&
          !/^(?:accounts? menu|账号菜单|帳戶選單|アカウントメニュー)$/i.test(row.getAttribute("aria-label") ?? "")) continue;
      }
      const items = row.querySelectorAll('[data-testid^="UserAvatar-Container-"], img[alt^="@"], [dir="ltr"]');
      let found = false;
      for (const item of items) {
        const value = item.getAttribute("data-testid")?.replace(/^UserAvatar-Container-/, "@") || item.getAttribute("alt") || item.textContent;
        const handle = /^@([a-z0-9_]{1,15})$/i.exec(value?.trim() ?? "")?.[1];
        if (handle && handle.toLowerCase() !== "unknown") {
          found = true;
          add(handle);
        }
      }
      const label = (row.getAttribute("aria-label") ?? "") + " " + (row.textContent ?? "");
      const fallback = /@([a-z0-9_]{1,15})(?![a-z0-9_])/i.exec(label)?.[1];
      if (!found) add(fallback);
      if (found || fallback) record?.add(row);
    }
    for (const link of document.querySelectorAll(
      '[data-article-part="byline"] a[href], a[data-article-part="byline"], a[data-testid="AppTabBar_Profile_Link"], nav a[href]',
    )) {
      if (!(link instanceof HTMLAnchorElement) || link.origin !== location.origin || excluded(link)) continue;
      if (!link.closest('[data-article-part="byline"]') && !link.matches('a[data-testid="AppTabBar_Profile_Link"]') &&
        !/^(?:profile|个人资料|個人資料|プロフィール|profil|perfil)$/i.test((link.getAttribute("aria-label") || link.textContent || "").trim())) continue;
      const handle = /^\/([a-z0-9_]{1,15})\/?$/i.exec(link.pathname)?.[1];
      if (handle && !/^(?:profile|home|explore|notifications|messages|i|compose|settings|login|logout|search|jobs|lists|bookmarks|communities|premium|grok|account)$/i.test(handle)) {
        record?.add(link);
        add(handle);
      }
    }
    return handles.size === 1 ? handles.values().next().value ?? "" : "";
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
    'textarea[data-article-part="title"]',
    'textarea[aria-label="文章标题"]',
    'textarea[aria-label="Article title"]',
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
      if (found instanceof HTMLElement && !found.closest('[data-article-part=body],figure,[hidden],[aria-hidden=true]')) return found;
    }
    return null;
  }

  function findBody(exclude: Element | null = null): HTMLElement | null {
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
        if (!(node instanceof HTMLElement) || node === exclude || node.closest(dialogSelector)) continue;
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

  function failure(detail: string, code: NonNullable<InjectResult["code"]> = "dom-changed"): InjectResult {
    const handle = articleAccount();
    return { ok: false, code, detail, draftUrl: location.href, ...(handle ? { activeHandle: handle } : {}) };
  }

  function visible(el: Element): boolean {
    if (el.closest('[hidden],[inert],[aria-hidden="true"]')) return false;
    for (let parent: Element | null = el; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    }
    return true;
  }

  function liveDialog(): Element | undefined {
    return Array.from(document.querySelectorAll(dialogSelector)).find(visible);
  }

  async function waitDialogRelease(modal: Element, witnesses: ReadonlySet<Element>, deadline: number): Promise<boolean> {
    const released = (): boolean =>
      liveDialog() !== modal && !liveDialog() &&
      !Array.from(witnesses).some((el) => el.isConnected && el.closest('[aria-hidden="true"],[inert]'));
    while (!released() && Date.now() < deadline) {
      await sleep(80);
    }
    return released();
  }

  function dialogNamed(modal: Element, label: RegExp): boolean {
    const heading = modal.querySelector('h1,h2,[role="heading"]');
    return Boolean(heading && visible(heading) && label.test(normalize(heading.textContent ?? "")));
  }

  function hasMediaDialog(): boolean {
    return Array.from(document.querySelectorAll('button,[role="button"]')).some((element) =>
      !element.closest('aside,nav,[contenteditable="true"],[role="dialog"]') &&
      /^(?:添加媒体内容|新增媒體內容|add media content|add media)$/i.test(normalize(element.getAttribute("aria-label") || element.textContent || "")) &&
      visible(element));
  }

  function editorActivity(el: Element, body: Element | null): boolean {
    if (!visible(el) || el.closest('nav,aside,[role="listitem"],a[href*="/compose/articles/edit/"]')) return false;
    if (el.closest('[data-article-part="header-start"],[data-article-part="cover"],[data-testid="attachments"]')) return true;
    if (body?.contains(el) || (body && el.contains(body))) return true;
    const section = el.closest('section,[role="region"]');
    if (section) return Boolean(body && section.contains(body));
    return /media|upload|sav(?:e|ing)|媒体|上传|保存/i.test(el.getAttribute("aria-label") ?? "");
  }

  function saveState(): "failed" | "pending" | "saved" | "unknown" {
    const excluded = 'nav,aside,[role="listitem"],[role="list"],[contenteditable="true"],a,textarea,button,[role="dialog"]';
    const header = Array.from(document.querySelectorAll('[data-article-part="header-start"]'))
      .find((el) => !el.closest(excluded) && visible(el));
    const editor = findBody(findTitle());
    const scope = header ?? editor?.closest('section,[role="region"]') ?? document.querySelector("main") ?? document;
    const selector = header
      ? 'span,[role="status"],[role="alert"],[aria-live],[data-testid*="save" i]'
      : 'h2 span,[role="heading"] span,[role="status"],[role="alert"],[aria-live],[data-testid*="save" i]';
    const draftCount = /^(?:draft|草稿|草案)\s*[·•-]\s*\d[\d,.\s]*\s*(?:words?|characters?|个字|個字|字|词|詞)\s*[·•-]\s*/i;
    const labels: string[] = [];
    const collect = (el: Element, requireCount: boolean) => {
      if (el.closest(excluded) || (el.textContent?.length ?? 0) >= 170 || !visible(el)) return;
      if (el.querySelector(excluded) || Array.from(el.querySelectorAll("*")).some((child) => !visible(child))) return;
      const line = normalize(el instanceof HTMLElement ? el.innerText || el.textContent || "" : el.textContent || "");
      if (!requireCount || draftCount.test(line)) labels.push(line.replace(draftCount, ""));
    };
    for (const el of scope.querySelectorAll(selector)) collect(el, false);
    if (header) collect(header, false);
    else for (const el of scope.querySelectorAll('h2,[role="heading"],header')) collect(el, true);
    const alerts = Array.from(document.querySelectorAll('[role="alert"],[data-testid="toast"]'))
      .filter(visible).map((el) => el.textContent ?? "");
    const failed = /无法保存|未能保存|未保存|保存失败|保存出错|儲存失敗|無法儲存|上传失败|媒体处理失败|(?:failed|unable) to (?:save|upload)|(?:couldn['’]t|could not|can['’]t|cannot) (?:save|upload)|\b(?:not saved|unsaved|save failed|upload failed)\b/i;
    if ([...labels, ...alerts].some((text) => failed.test(text))) return "failed";
    const pending = /正在保存|保存中|上传中|正在上传|正在(?:准备|处理)媒体|正在儲存|処理中|\bsaving\b|(?:preparing|processing) media|uploading/i;
    const busy = Array.from(document.querySelectorAll(
      '[role="progressbar"],[aria-busy="true"],[data-lexical-decorator="true"],[data-article-part="cover"],[data-testid="attachments"]',
    )).some((el) => {
      if (!editorActivity(el, editor)) return false;
      return el.matches('[role="progressbar"],[aria-busy="true"]') ||
        pending.test((el.textContent ?? "") + " " + (el.querySelector("img")?.getAttribute("alt") ?? ""));
    });
    if (busy || labels.some((text) => pending.test(text))) return "pending";
    return labels.some((text) =>
      /^(?:(?:draft|草稿|草案)\s*[·•-]\s*)?(?:saved(?:\s+(?:just now|at .+|\d+ .+ ago))?|last saved(?:\s.*)?|上一次保存.*|上次保存.*|最后保存.*|刚刚最后保存.*|已保存|已儲存|最後儲存.*|保存済み|enregistré)[.。]?$/i.test(text)
    ) ? "saved" : "unknown";
  }

  function hasImage(img: HTMLImageElement, fresh: boolean, allowOriginBlob = false): boolean {
    const src = img.currentSrc || img.getAttribute("src") || "";
    const pattern = fresh
      ? allowOriginBlob ? /^(?:https:\/\/|blob:https:\/\/(?:x|twitter)\.com\/)/i : /^https:\/\//i
      : /^(?:https:\/\/|blob:)/i;
    if (!pattern.test(src)) return false;
    if (img.loading === "lazy" && !img.complete) img.loading = "eager";
    return img.complete && img.naturalWidth > 0 && img.naturalHeight > 0;
  }

  function coverImages(body: Element): HTMLImageElement[] {
    const selector = [
      '[data-article-part="cover"] img', '[data-testid*="cover" i] img', 'img[data-testid*="cover" i]',
      'img[alt*="cover" i]', 'img[alt*="封面"]', 'img[alt*="カバー"]',
    ].join(",");
    const candidates = new Set(document.querySelectorAll(selector));
    const title = findTitle();
    for (const input of document.querySelectorAll('input[type="file"][data-testid="fileInput"]')) {
      if (body.contains(input) || input.closest('[role="dialog"],aside,nav')) continue;
      for (let area = input.parentElement; area && area !== document.body; area = area.parentElement) {
        if (area.contains(body) || (title && area.contains(title))) break;
        const photo = area.querySelector("img");
        if (!photo || !area.querySelector('button[aria-label]')) continue;
        if (Array.from(area.querySelectorAll('button[aria-label]')).some((button) =>
          /^(?:移除照片|移除图片|移除封面|remove (?:photo|image|cover)|delete photo|削除)$/i.test(button.getAttribute("aria-label") ?? ""))) {
          candidates.add(photo);
        }
        break;
      }
    }
    return Array.from(candidates).filter((el): el is HTMLImageElement =>
      el instanceof HTMLImageElement && !body.contains(el) &&
      !el.closest('aside,nav,[role="list"],[role="listitem"],[role="dialog"],a[href*="/compose/articles/edit/"],[hidden],[inert]') &&
      Boolean(el.parentElement && visible(el.parentElement)));
  }

  function compact(text: string): string {
    return text.normalize("NFC").replace(/[\u200b\ufeff]/g, "").replace(/\s+/g, "");
  }

  function layout(root: Element | DocumentFragment, check: XArticleCheck, lexicalSource = false, readBold = check.mode === "readback") {
    const slots: Array<{
      offset: number;
      token?: string;
      caption?: string;
      field?: HTMLTextAreaElement | HTMLInputElement;
      prompt?: HTMLElement;
      loaded?: boolean;
    }> = [];
    const links: string[] = [];
    const headings: string[] = [];
    const chunks: string[] = [];
    const words: string[] = [];
    const bold = new Set<number>();
    let length = 0;
    function visit(node: Node, parent = node.parentElement): void {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = compact(node.nodeValue ?? "");
        words.push(node.nodeValue ?? "");
        if (text) {
          chunks.push(text);
          if (readBold && parent) {
            const weight = parent.isConnected ? getComputedStyle(parent).fontWeight : "";
            if (parent.closest("strong,b") || weight === "bold" || weight === "bolder" || Number(weight) >= 600) {
              for (let i = 0; i < text.length; i++) bold.add(length + i);
            }
          }
          length += text.length;
        }
        return;
      }
      if (!(node instanceof Element)) return;
      const mediaSection = node.matches('section[data-block="true"]') && node.querySelector("img");
      if (node.matches('button,textarea,input,script,style,[hidden],[aria-hidden="true"]') ||
        (!mediaSection && !node.querySelector('section[data-block="true"] img') && node.matches('[role="button"]'))) return;
      const imageBlock = node.parentNode === root && node.matches('div[contenteditable="false"]') &&
        node.querySelector("textarea") && node.querySelectorAll("img").length === 1;
      if (mediaSection || imageBlock || node.matches('figure,[data-lexical-decorator="true"],img,[data-testid="tweetPhoto"]')) {
        const img = node instanceof HTMLImageElement ? node : node.querySelector("img");
        if (img && (img.src.includes("/emoji/") || img.classList.contains("Emoji"))) {
          visit(document.createTextNode(img.alt), img);
          return;
        }
        if (!img && node.querySelector("hr")) return;
        const cap = node.querySelector('textarea,input[type="text"],figcaption');
        const spans = mediaSection && !cap ? Array.from(node.querySelectorAll("span")).filter((item) =>
          !item.querySelector("span") && !item.closest("button,[aria-hidden=true],[hidden]") && item.textContent?.trim()) : [];
        const caption = cap instanceof HTMLInputElement || cap instanceof HTMLTextAreaElement ? cap.value
          : cap?.textContent ?? spans.map((item) => item.textContent).join("");
        const prompt = spans.length === 1 && /^(?:提供字幕[（(]可选[）)]|(?:provide|add|give)(?: a)? caption \(optional\))$/i.test(normalize(caption))
          ? spans[0] : undefined;
        slots.push({
          offset: length,
          loaded: Boolean(
            img &&
              hasImage(
                img,
                check.mode === "readback",
                Boolean(mediaSection) && !node.querySelector('[role="progressbar"],[aria-busy="true"]'),
              ),
          ),
          caption: prompt ? "" : normalize(caption),
          ...(prompt ? { prompt } : {}),
          ...(cap instanceof HTMLTextAreaElement || cap instanceof HTMLInputElement ? { field: cap } : {}),
        });
        return;
      }
      if (node.matches("p,[data-block=true],div,span") && !node.querySelector("img,figure,[data-lexical-decorator]")) {
        const marker = node.textContent?.trim() ?? "";
        if (/^ZUPOSTIMG\d+$/.test(marker) && check.figures.some((figure) => figure.anchorToken === marker)) {
          slots.push({ offset: length, token: marker });
          return;
        }
      }
      if (node instanceof HTMLAnchorElement && node.getAttribute("href")) {
        const destination = node.getAttribute("data-expanded-url") || node.getAttribute("href") || "";
        try {
          links.push(compact(node.textContent ?? "") + "\n" + new URL(destination, location.href).href);
        } catch {
          links.push(destination);
        }
      }
      const heading = node.matches("h1, h2, h3, h4, h5, h6, [role=heading]") || /^h[1-6]$/i.test(node.getAttribute("data-tag") ?? "");
      if (heading && node.textContent?.trim()) {
        const tag = node.getAttribute("data-tag") ?? node.tagName;
        const depth = Number(node.getAttribute("aria-level") || tag.slice(1)) || 2;
        headings.push((lexicalSource ? Math.min(3, Math.max(2, depth)) : depth) + ":" + compact(node.textContent));
      }
      const block = node.matches("p,li,h1,h2,h3,h4,h5,h6,blockquote,br,pre,[data-block=true]");
      if (block) words.push(" ");
      for (const child of node.childNodes) visit(child);
      if (block) words.push(" ");
    }
    for (const node of root.childNodes) visit(node);
    return { text: chunks.join(""), words: normalize(words.join("").normalize("NFC").replace(/[\u200b\ufeff]/g, "")), slots, links, headings, bold };
  }

  function inspect(check: XArticleCheck, title: HTMLElement, body: HTMLElement): InjectResult {
    const text = title instanceof HTMLTextAreaElement || title instanceof HTMLInputElement ? title.value : title.textContent ?? "";
    if (normalize(text) !== normalize(check.title)) return failure("The saved X title differs from this edition.", "save-pending");
    const lexical = isLexicalBody(body);
    const template = document.createElement("template");
    template.innerHTML = check.html;
    let wanted = layout(template.content, check, lexical);
    const actual = layout(body, check, false, wanted.bold.size > 0);
    const paragraphCaptions = !lexical && check.legacyHtml && (actual.text !== wanted.text || actual.words !== wanted.words);
    if (paragraphCaptions && check.legacyHtml) {
      template.innerHTML = check.legacyHtml;
      wanted = layout(template.content, check);
    }
    if (actual.text !== wanted.text || actual.words !== wanted.words || (!wanted.text && !check.figures.length)) {
      return failure("The saved X text differs from this edition. Your edits are intact.", "save-pending");
    }
    if (JSON.stringify(wanted.links) !== JSON.stringify(actual.links)) return failure("Check the links in the X draft.", "save-pending");
    if (JSON.stringify(wanted.headings) !== JSON.stringify(actual.headings)) return failure("Check the headings in the X draft.", "save-pending");
    for (const i of wanted.bold) {
      if (!actual.bold.has(i)) return failure("Check the bold text in the X draft. Your edits are intact.", "save-pending");
    }
    const covers = coverImages(body);
    const needsCover = check.cover && !covers.length;
    if (covers.length > (check.cover ? 1 : 0) || covers.some((img) => !hasImage(img, check.mode === "readback"))) {
      return failure("Check the cover in the X draft.", "save-pending");
    }
    const missing: XMissingFigure[] = [];
    const captions: number[] = [];
    let cursor = 0;
    if (wanted.slots.length !== check.figures.length) return failure("Check image positions before continuing.");
    const remaining = new Map<number, number>();
    for (const { offset } of wanted.slots) remaining.set(offset, (remaining.get(offset) ?? 0) + 1);
    for (const { offset } of actual.slots) remaining.set(offset, (remaining.get(offset) ?? 0) - 1);
    if (actual.slots.some((slot) => !slot.token && (remaining.get(slot.offset) ?? 0) > 0)) {
      return failure("Check the order of the adjacent X images before continuing.", "save-pending");
    }
    for (const [index, slot] of wanted.slots.entries()) {
      const figure = check.figures[index];
      if (!figure || slot.token !== figure.anchorToken) return failure("Check the order of the article images.");
      const live = actual.slots[cursor];
      if (!live || live.offset > slot.offset || (live.token && live.token !== slot.token && live.offset === slot.offset)) {
        missing.push({ index, offset: slot.offset });
        continue;
      }
      if (live.offset !== slot.offset) return failure("An image is in a different paragraph in X.", "save-pending");
      cursor++;
      if (live.token) {
        missing.push({ index, anchorToken: live.token, offset: slot.offset });
      } else {
        if (!live.loaded) return failure("An X image is still loading.", "save-pending");
        if (!paragraphCaptions && normalize(figure.caption ?? "") !== live.caption) {
          if (live.caption || !(live.field || live.prompt) || check.mode !== "partial") return failure("Check the image captions in X.", "save-pending");
          captions.push(index);
        }
      }
    }
    if (cursor !== actual.slots.length) return failure("The X draft has unexpected images or placeholders.", "save-pending");
    if (check.mode !== "partial" && (needsCover || missing.length)) {
      return failure(needsCover ? "X didn’t save the cover." : "X didn’t save every inline image.", "save-pending");
    }
    return {
      ok: true, activeHandle: articleAccount(), draftUrl: location.origin + location.pathname,
      article: { missing, captions, needsCover, lexical },
    };
  }

  async function checked(check?: XArticleCheck): Promise<InjectResult> {
    const waitMs = check?.timeoutMs ?? 12000;
    const end = Date.now() + waitMs;
    const editPath = /^\/compose\/articles\/edit\/\d+\/?$/;
    let last = failure("X hasn’t confirmed the save. Keep the draft open.", "save-pending");
    let stableSince = 0;
    let previous = "";
    let extraSettleTick = false;
    const settledFor = Math.min(Math.floor(waitMs / 3), check?.mode === "readback" ? 260 : 950);
    while (true) {
      if (!/^https:\/\/(?:x|twitter)\.com$/.test(location.origin)) return failure("Open this draft in X Articles.");
      if (check?.draftUrl && new URL(check.draftUrl).pathname !== location.pathname) return failure("The X article address changed.");
      const save = saveState();
      if (save === "failed") return failure("X couldn’t save the article. Keep the draft open and retry.", "save-pending");
      let result: InjectResult | undefined;
      if (editPath.test(location.pathname) && save === "saved") {
        if (!check) result = { ok: true, draftUrl: location.href };
        else {
          const title = findTitle();
          const body = findBody(title);
          const active = articleAccount();
          if (active && active !== check.expectedHandle.toLowerCase()) return failure("The X account changed.", "account-mismatch");
          if (!title || !body) last = failure("The saved X editor didn’t open.");
          else if (!active) last = failure("Check the X account.", "account-mismatch");
          else result = inspect(check, title, body);
        }
      } else if (check && (!findTitle() || !findBody(findTitle()))) last = failure("The X article editor didn’t open.");
      if (result?.ok) {
        const signature = JSON.stringify(result);
        if (signature !== previous) stableSince = Date.now();
        previous = signature;
        if (Date.now() - stableSince >= settledFor) return result;
      } else {
        previous = "";
        if (result) last = result;
      }
      if (Date.now() >= end) {
        if (!previous || extraSettleTick) break;
        extraSettleTick = true;
      }
      await sleep(150);
    }
    return last;
  }

  async function captionInDialog(body: HTMLElement, prompt: HTMLElement, caption: string): Promise<InjectResult> {
    const witnesses = new Set<Element>();
    const stop = () => failure("Check the image caption in X. Your edits are intact.", "save-pending");
    if (!visible(prompt) || articleAccount(witnesses) !== expected || liveDialog()) return stop();
    const image = prompt.closest("section")?.querySelector("img");
    if (!image || !body.contains(image)) return stop();
    prompt.click();
    const end = Date.now() + 4500;
    while (!liveDialog() && Date.now() < end) await sleep(100);
    const modal = liveDialog();
    const heading = /^(?:编辑字幕|編輯字幕|edit caption|add caption)$/i;
    if (!modal || !dialogNamed(modal, heading)) return stop();
    const fields = modal.querySelectorAll('[contenteditable="true"]');
    const edit = fields[0];
    if (fields.length !== 1 || !(edit instanceof HTMLElement) || !visible(edit) || compact(readText(edit))) return stop();
    const text = () => normalize(readText(edit).replace(/[\u200b\ufeff]/g, ""));
    verifyAccount(witnesses);
    edit.focus();
    const sel = window.getSelection();
    if (sel) {
      const leaf = edit.querySelector('[data-block="true"]') ?? edit.querySelector('[data-contents="true"]') ?? edit;
      const range = document.createRange();
      range.selectNodeContents(leaf);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
    }
    await sleep(80);
    verifyAccount(witnesses);
    if (liveDialog() !== modal || !modal.contains(edit) || text() || !body.contains(image)) return stop();
    const transfer = new DataTransfer();
    transfer.setData("text/plain", caption);
    edit.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    await sleep(320);
    if (!text() && liveDialog() === modal && modal.contains(edit) && typeof document.execCommand === "function") {
      verifyAccount(witnesses);
      edit.focus();
      document.execCommand("insertText", false, caption);
      await sleep(200);
    }
    const saves = Array.from(modal.querySelectorAll('button,[role="button"]')).filter((button) =>
      visible(button) && /^(?:保存|儲存|save)$/i.test(normalize(button.getAttribute("aria-label") || button.textContent || "")));
    const save = saves[0];
    if (saves.length !== 1 || !(save instanceof HTMLElement) || save.matches('[disabled],[aria-disabled="true"]') ||
      liveDialog() !== modal || !dialogNamed(modal, heading) || !modal.contains(edit) || text() !== normalize(caption) ||
      !body.contains(image) || !body.contains(prompt)) return stop();
    verifyAccount(witnesses);
    save.click();
    if (!await waitDialogRelease(modal, witnesses, Date.now() + 5000)) return stop();
    verifyAccount();
    return { ok: true, draftUrl: location.href };
  }

  async function writeCaption(check: XCaptionPayload): Promise<InjectResult> {
    const index = check.captionIndex;
    const title = findTitle();
    const body = findBody(title);
    if (!title || !body || saveState() !== "saved" || liveDialog()) {
      return failure("Wait for the image to save before adding its caption.", "save-pending");
    }
    const status = inspect(check, title, body);
    const progress = status.article;
    if (!status.ok || !progress || !progress.captions.includes(index)) {
      return failure("X changed the image or its caption. Check the draft before retrying.", "save-pending");
    }
    const position = index - progress.missing.filter((slot) => slot.index < index).length;
    const slot = layout(body, check).slots.filter((item) => !item.token)[position];
    const field = slot?.field;
    const caption = check.figures[index]?.caption?.trim();
    try {
      verifyAccount();
      if (slot?.prompt && caption && body.contains(slot.prompt)) return await captionInDialog(body, slot.prompt, caption);
      if (!field || !caption || field.value || !field.isConnected || field.readOnly || field.disabled) {
        return failure("The image caption is unavailable.", "save-pending");
      }
      field.focus();
      verifyAccount();
      if (field.value || !body.contains(field)) return failure("Check the image caption.", "save-pending");
      setControlValue(field, caption);
      field.blur();
      await sleep(180);
      verifyAccount();
      return { ok: true, draftUrl: location.href };
    } catch (e) {
      if (e === mismatch) return failure(mismatch.message, "account-mismatch");
      return failure("X couldn’t keep the image caption.", "save-pending");
    }
  }

  async function fill(payload: ArticleInjectPayload): Promise<InjectResult> {
    function adaptHtmlForLexical(raw: string): string {
      return raw
        .replace(/<h2(\b[^>]*)>([\s\S]*?)<\/h2>/gi, "<h1$1>$2</h1>")
        .replace(/<h[3-6](\b[^>]*)>([\s\S]*?)<\/h[3-6]>/gi, "<h2$1>$2</h2>");
    }

    const untitledPattern = /^(?:untitled(?: post| article)?|无标题|無標題|未命名(?:稿件|文章)?|未命名的文章)$/i;

    function draftList() {
      const title = normalize(payload.title).normalize("NFC");
      const genericTitle = !title || untitledPattern.test(title);
      const found = new Set<string>();
      const rows: string[] = [];
      const byHref = new Map<string, string[]>();
      let uncertain = false;
      for (const link of document.querySelectorAll('a[href*="/compose/articles/edit/"]')) {
        if (!(link instanceof HTMLAnchorElement) || link.origin !== location.origin ||
          !/^\/compose\/articles\/edit\/\d+\/?$/.test(link.pathname) || !visible(link) ||
          link.closest('nav,[role="dialog"],[contenteditable="true"]')) continue;
        const labels = [link, ...link.querySelectorAll("span,div,h2,h3,[dir]")].flatMap((node) =>
          [node.getAttribute("title"), node.getAttribute("aria-label"), node.textContent]
            .map((label) => normalize(label ?? "").normalize("NFC")).filter(Boolean));
        const href = link.origin + link.pathname.replace(/\/$/, "");
        const list = byHref.get(href) ?? [];
        list.push(...labels);
        byHref.set(href, list);
      }
      for (const [href, labels] of byHref) {
        rows.push(JSON.stringify([href, labels]));
        if (genericTitle) continue;
        if (labels.includes(title)) {
          found.add(href);
        } else {
          const abbreviated = labels.some((label) => {
            if (!/(?:…|\.{3})$/.test(label)) return false;
            const prefix = label.replace(/(?:…|\.{3})+$/, "").trim();
            return prefix.length >= 3 && title.startsWith(prefix);
          });
          if (abbreviated) uncertain = true;
        }
      }
      return { found, uncertain, rows };
    }

    async function matchingArticle(startHref: string): Promise<InjectResult | undefined> {
      const normalizedTitle = normalize(payload.title).normalize("NFC");
      if (!expected || !normalizedTitle || untitledPattern.test(normalizedTitle)) {
        await sleep(600);
        return;
      }
      const end = Date.now() + 15000;
      let last = "";
      let stableSince = 0;
      let extraSettleTick = false;
      while (true) {
        verifyAccount();
        if (location.href !== startHref || findTitle() || findBody()) break;
        const scope = document.querySelector('main,[role="main"]') ?? document;
        const { found, uncertain, rows } = draftList();
        const explicitEmpty = scope.querySelector('[data-testid="empty_state_button_text"]');
        const loadingList = !rows.length && !(explicitEmpty && visible(explicitEmpty)) &&
          Array.from(scope.querySelectorAll('[role="progressbar"],[aria-busy="true"]')).some(visible);
        if (loadingList) {
          last = "";
        } else {
          const signature = JSON.stringify(rows);
          if (signature !== last) stableSince = Date.now();
          last = signature;
          const delay = rows.length || (explicitEmpty && visible(explicitEmpty)) ? 950 : 1200;
          if (Date.now() - stableSince >= delay) {
            if (uncertain || found.size > 1 || (found.size && payload.automatic)) break;
            const existingDraftUrl = found.values().next().value;
            if (!existingDraftUrl) return;
            return { ...failure("Checking the saved article in X.", "save-pending"), existingDraftUrl };
          }
        }
        if (Date.now() >= end) {
          if (!last || extraSettleTick) break;
          extraSettleTick = true;
        }
        await sleep(180);
      }
      return failure("Check the existing drafts in X. No new article was created.", "save-pending");
    }

    function findWriteControl(): { readonly href: string; readonly blocked?: boolean; click: () => void } | null {
      const writeTarget = (target: HTMLElement) => {
        const anchor = target.closest("a");
        const href = anchor instanceof HTMLAnchorElement ? anchor.href : "";
        if (payload.xDelegated) {
          const unsafe = !visible(target) || target.closest('[aria-disabled="true"],[disabled],[download],[role="dialog"],[contenteditable="true"]');
          const invalidLink = anchor && ((anchor.target && anchor.target !== "_self") || !/^https:\/\/x\.com\/compose\/articles\/new\/?$/.test(href));
          if (unsafe || invalidLink) return { href, blocked: true, click: () => undefined };
        }
        return { href, click: () => target.click() };
      };
      const direct = document.querySelector(
        '[data-testid="empty_state_button_text"], a[href*="/compose/articles/new"]',
      );
      if (direct instanceof HTMLElement) {
        const host = direct.closest('a, button, [role="button"]');
        const target = host instanceof HTMLElement ? host : direct;
        return writeTarget(target);
      }
      const createPattern =
        /^(?:write|write an article|new article|create article|create|compose|撰写|撰写文章|写文章|写长文|新建文章|创建文章|作成|記事を作成)$/i;
      const ariaCreatePattern =
        /(?:write\b|new article|create article|compose article|撰写|写文章|新建文章|创建文章|記事を作成)/i;
      const forbidden = /publish|post|reply|delete|search|settings|grok|premium|发布|发帖|删除|搜索|设置|公開/i;
      const clickable = document.querySelectorAll(
        'main a, main button, main [role="button"], [role="main"] a, [role="main"] button, [role="main"] [role="button"], ' +
        'header a, header button, header [role="button"], ' +
        '[data-testid="primaryColumn"] a, [data-testid="primaryColumn"] button, [data-testid="primaryColumn"] [role="button"]',
      );
      for (const btn of clickable) {
        if (!(btn instanceof HTMLElement)) continue;
        if (btn.closest('nav, aside, header[role="banner"], [role="dialog"], [data-testid="SideNav_AccountSwitcher_Button"]')) continue;
        if (btn instanceof HTMLAnchorElement && /\/compose\/articles\/edit\//.test(btn.getAttribute("href") ?? btn.href)) {
          continue;
        }
        const label = (btn.getAttribute("aria-label") ?? "").trim();
        const text = (btn.textContent ?? "").replace(/\s+/g, " ").trim();
        if (forbidden.test(label) || forbidden.test(text)) continue;
        if (createPattern.test(label) || createPattern.test(text) || ariaCreatePattern.test(label)) {
          return writeTarget(btn);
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
          return writeTarget(target);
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

    const bound = payload.original || payload.identifyOriginal;
    const unchangedAt = () => Boolean(expected && !payload.automatic && payload.resumeUrl === location.origin + location.pathname &&
      /^https:\/\/x\.com\/compose\/articles\/edit\/\d+$/.test(payload.resumeUrl) &&
      (!payload.original || payload.original.url === payload.resumeUrl));
    if (bound && !unchangedAt()) return failure("Open the original X draft.", "save-pending");
    const originalBody = (el: HTMLElement) => {
      if (!unchangedAt() || !el.isConnected || liveDialog() || !readText(el) || coverImages(el).length ||
        el.querySelector("figure,img,a,video,iframe,blockquote,strong,em,b,i,h1,h2,h3,ol,ul,pre,[contenteditable=false],[data-lexical-decorator]")) return;
      return JSON.stringify([el.innerText || el.textContent, ...Array.from(el.querySelectorAll("*"), (node) =>
        [node.tagName, node.getAttribute("style"), node.textContent])]);
    };
    let before: string | undefined;
    let beforeTitle: string | undefined;
    async function dispatchRichPaste(target: HTMLElement, html: string, plain: string): Promise<boolean> {
      const view = document.defaultView;
      const DataTransferCtor = view?.DataTransfer ?? DataTransfer;
      const ClipboardEventCtor = view?.ClipboardEvent ?? ClipboardEvent;
      const EventCtor = view?.Event ?? Event;
      if (isLexicalBody(target) || bound) {
        target.focus();
        selectContents(target);
        document.dispatchEvent(new EventCtor("selectionchange"));
        await sleep(80);
      } else {
        placeCaretInside(target);
      }
      verifyAccount();
      if (bound) {
        const selection = window.getSelection();
        const title = findTitle();
        const text = title instanceof HTMLTextAreaElement || title instanceof HTMLInputElement ? title.value : title?.textContent;
        if (!before || originalBody(target) !== before || text !== beforeTitle || !selection || selection.rangeCount !== 1 ||
            selection.isCollapsed || selection.getRangeAt(0).toString() !== target.textContent || !target.contains(selection.getRangeAt(0).commonAncestorContainer))
          throw new Error("The original article changed. Check it in X.");
      } else if (!target.isConnected || readText(target) || target.querySelector("figure,img")) throw new Error("The X editor changed. Your edits are intact.");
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
        'button[aria-haspopup="menu"],button[aria-label="账号菜单"],button[aria-label="Account menu"]',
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

      const activeHandle = articleAccount();
      if (expected && activeHandle !== expected) return failure("Check the signed-in X account.", "account-mismatch");
      verifyAccount();
      if (payload.resumeUrl && new URL(payload.resumeUrl).pathname !== location.pathname) return failure("The original X draft didn’t open.");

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
      if (!titleEl && !bodyEl && !payload.skipOpen && !payload.resumeUrl && !location.pathname.includes("/edit/")) {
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
          if (write.blocked) return failure("Check Write in the delegated account. No new article was created.", "save-pending");
          const startHref = location.href;
          const existing = await matchingArticle(startHref);
          verifyAccount();
          if (existing) return existing;
          if (!payload.xDelegated && write.href && write.href !== location.href && /\/compose\/articles\/(?:edit|new)/.test(write.href)) {
            return {
              ok: false,
              code: "dom-changed",
              reopenUrl: write.href,
              ...(activeHandle ? { activeHandle } : {}),
              draftUrl: location.href,
              detail: "Opening the X Articles editor.",
            };
          }
          if (location.href === startHref && !findBody() && !findTitle()) {
            const control = findWriteControl();
            if (!control || control.blocked || control.href !== write.href) return failure("Check the X Articles page before starting.");
            control.click();
          }
          await waitForSelector(bodyReadySelector, 10000);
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

      verifyAccount();
      if (!titleEl) return failure("The X title field didn’t open. Check the editor.");
      const currentTitle = titleEl instanceof HTMLInputElement || titleEl instanceof HTMLTextAreaElement ? titleEl.value : readText(titleEl);
      const currentBody = readText(bodyEl);
      const replacement: XArticleCheck = payload.originalCheck ?? {
        title: payload.title, expectedHandle: expected, html: payload.htmlContent,
        mode: "partial", figures: [], cover: false,
      };
      if (bound) {
        if (payload.original && !payload.identifyOriginal && unchangedAt() && !liveDialog() && saveState() === "saved" &&
            replacement.title === payload.title && replacement.html === payload.htmlContent &&
            replacement.expectedHandle === expected && inspect(replacement, titleEl, bodyEl).ok)
          return { ok: true, draftUrl: location.href, activeHandle: articleAccount() };
        beforeTitle = currentTitle;
        before = originalBody(bodyEl);
        if (!before || !currentTitle.trim() || !(titleEl instanceof HTMLTextAreaElement || titleEl instanceof HTMLInputElement) ||
            saveState() !== "saved" || !unchangedAt()) return failure("Check the saved text draft before replacing it.", "save-pending");
        const proof = new TextEncoder().encode(JSON.stringify([payload.resumeUrl, expected, currentTitle, before]));
        const signature = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", proof)), b => b.toString(16).padStart(2,"0")).join("");
        verifyAccount();
        if (!titleEl.isConnected || titleEl.value !== currentTitle || originalBody(bodyEl) !== before || saveState() !== "saved")
          return failure("The selected X draft changed.", "save-pending");
        if (payload.identifyOriginal) return { ok:true, draftUrl: location.href, activeHandle, originalTitle: currentTitle,
          original: { url: location.origin + location.pathname, signature } };
        if (signature !== payload.original?.signature) {
          return failure("The original X draft changed. Check it before updating.", "save-pending");
        }
      } else if (payload.resumeUrl) {
        if (normalize(currentTitle) !== normalize(payload.title) || (!currentBody && !bodyEl.querySelector("figure,img"))) {
          return failure("Wait for the original X draft to finish loading.", "save-pending");
        }
        return { ok: true, draftUrl: location.href, activeHandle: articleAccount() };
      }
      if (!bound && (currentTitle.trim() || currentBody || bodyEl.querySelector("figure,img"))) {
        return failure("This X article already has content. Your edits are intact.");
      }
      const lead = (payload.lead ?? "").trim();
      const nativeCaptions = isLexicalBody(bodyEl) || hasMediaDialog();
      const baseHtml = !nativeCaptions && payload.legacyHtml ? payload.legacyHtml : payload.anchoredHtml || payload.htmlContent;
      const html =
        lead && !baseHtml.includes(lead) && !baseHtml.includes(escapeHtml(lead))
          ? `<p>${escapeHtml(lead)}</p>${baseHtml}`
          : baseHtml;


      const intendedBody = () => {
        if (!bodyEl?.isConnected || !unchangedAt() || liveDialog()) return false;
        const title = document.createElement("textarea");
        title.value = payload.title;
        return inspect(replacement, title, bodyEl).ok;
      };
      if (bound && !intendedBody()) {
        await dispatchRichPaste(bodyEl, html, payload.plainText);
        await sleep(260);
        verifyAccount();
        if (!intendedBody()) return failure("X didn’t keep the new text. Check the original draft.", "save-pending");
      }
      verifyAccount();
      if (titleEl instanceof HTMLInputElement || titleEl instanceof HTMLTextAreaElement) {
        if (titleEl.value.trim() !== payload.title.trim()) {
          titleEl.click();
          verifyAccount();
          titleEl.focus();
          verifyAccount();
          if (bound && (!titleEl.isConnected || titleEl.value !== currentTitle || !intendedBody()))
            return failure("The selected X draft changed.", "save-pending");
          if (bound) setControlValue(titleEl, payload.title);
          else if (typeof document.execCommand === "function") {
            document.execCommand("selectAll", false);
            document.execCommand("insertText", false, payload.title);
            await sleep(60);
          }
          if (titleEl.value.trim() !== payload.title.trim()) {
            if (titleEl.value.trim()) return failure("The X title changed. Your edits are intact.", "save-pending");
            verifyAccount();
            setControlValue(titleEl, payload.title);
          }
        }
      } else if (titleEl instanceof HTMLElement && normalize(readText(titleEl)) !== normalize(payload.title)) {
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

      verifyAccount();
      const written = titleEl instanceof HTMLInputElement || titleEl instanceof HTMLTextAreaElement ? titleEl.value : readText(titleEl);
      if (normalize(written) !== normalize(payload.title)) return failure("X didn’t keep the full title.");
      if (!bodyEl.isConnected) return failure("The X article editor changed while filling the title.");
      if (!bound) {
        await dispatchRichPaste(bodyEl, html, payload.plainText);
        await sleep(260);
      }
      if (!bodyEl.isConnected || !readText(bodyEl) || (bound && !intendedBody())) {
        return failure("X didn’t accept the article text. Check the editor before you paste again.");
      }

      verifyAccount();
      return {
        ok: true,
        draftUrl: location.href,
        ...(activeHandle ? { activeHandle } : {}),
      };
    } catch (err) {
      if (err === mismatch)
        return failure(mismatch.message, "account-mismatch");
      return {
        ok: false,
        code: "dom-changed",
        draftUrl: location.href,
        detail: err instanceof Error ? err.message : "Couldn’t fill X Articles.",
      };
    }
  }

  async function attach(payload: XArticleMediaRequest): Promise<InjectResult> {
    function checkPosition(): InjectResult | undefined {
      if (!payload.check) return;
      const title = findTitle();
      const body = findBody(title);
      if (!title || !body || saveState() !== "saved") return failure("Wait for X to finish saving the article.", "save-pending");
      const result = inspect(payload.check, title, body);
      if (!result.ok || !result.article) return result;
      if (payload.role === "cover") return result.article.needsCover ? undefined : result;
      const slot = result.article.missing.find((item) => item.index === payload.figureIndex);
      if (!slot) return result;
      if (slot.anchorToken !== payload.anchorToken || slot.offset !== payload.offset) {
        return failure("The image position changed. Check the original X draft.", "save-pending");
      }
    }

    const view = document.defaultView;
    const FileCtor = view?.File ?? File;
    const DataTransferCtor = view?.DataTransfer ?? DataTransfer;
    const ClipboardEventCtor = view?.ClipboardEvent ?? ClipboardEvent;
    const MouseEventCtor = view?.MouseEvent ?? MouseEvent;
    const EventCtor = view?.Event ?? Event;

    function decodeFile(entry: XMediaInjectPayload["file"]): File {
      const bin = atob(entry.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      return new FileCtor([bytes], entry.name, { type: entry.mime });
    }

    function findDedicatedCoverInput(): HTMLInputElement | null {
      const named = document.querySelector('[data-article-part="cover"] input[type=file], [data-testid="fileInput"]');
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
      if (!cleanCaption) return;
      const uploadingRe = /正在(?:准备|处理)媒体|正在上传|(?:preparing|processing) media|uploading/i;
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
      const modal = liveDialog();
      if (!modal) return null;
      const heading = modal.querySelector('h1,h2,[role="heading"]')?.textContent || modal.getAttribute("aria-label");
      if (heading && !/media|photo|image|crop|媒体|圖片|图片|照片|裁剪|画像/i.test(heading)) return null;
      for (const btn of modal.querySelectorAll('button,[role="button"],[data-testid="applyButton"]')) {
        if (!(btn instanceof HTMLElement) || !visible(btn)) continue;
        const labels = [btn.textContent, btn.getAttribute("aria-label")].map((text) => normalize(text ?? "")).filter(Boolean);
        if (labels.length && labels.every((label) => /^(?:apply|应用|套用|適用)$/i.test(label))) return btn;
      }
      return null;
    }

    async function confirmEditMediaModal(waitAppearMs: number, body: Element, witnesses: Set<Element>): Promise<boolean> {
      const appearDeadline = Date.now() + waitAppearMs;
      let applyBtn: HTMLElement | null = null;
      while (true) {
        const candidate = findCoverApplyButton();
        if (candidate && isButtonEnabled(candidate)) {
          applyBtn = candidate;
          break;
        }
        if (Date.now() >= appearDeadline) break;
        await sleep(100);
      }
      if (!applyBtn) return false;

      const modalRoot = applyBtn.closest(dialogSelector);
      if (!modalRoot) return false;
      {
        const imgDeadline = Date.now() + 1800;
        while (Date.now() < imgDeadline) {
          const imgs = Array.from(modalRoot.querySelectorAll("img"));
          if (imgs.length === 0 || imgs.every((im) => im.complete)) break;
          await sleep(80);
        }
      }
      await sleep(220);

      if (findBody() !== body || !body.isConnected || !modalRoot.contains(applyBtn) ||
        findCoverApplyButton() !== applyBtn || !isButtonEnabled(applyBtn)) return false;
      verifyAccount(witnesses);
      applyBtn.click();
      if (await waitDialogRelease(modalRoot, witnesses, Date.now() + 4500)) {
        await sleep(300);
        return true;
      }
      return false;
    }

    async function waitUploadSettle(maxMs: number): Promise<void> {
      const deadline = Date.now() + maxMs;
      while (Date.now() < deadline) {
        const body = findBody();
        if (!Array.from(document.querySelectorAll('[role="progressbar"]')).some((el) => editorActivity(el, body))) return;
        await sleep(150);
      }
    }

    function countBodyVisuals(root: Element): number {
      return root.querySelectorAll('img,video').length;
    }

    const witnesses = new Set<Element>();
    async function waitForVisualIncrease(root: Element, beforeCount: number, timeoutMs: number): Promise<boolean> {
      const deadline = Date.now() + timeoutMs;
      while (true) {
        if (liveDialog()) {
          if (!await confirmEditMediaModal(1000, root, witnesses)) throw new Error("Check the X media dialog before retrying.");
          verifyAccount();
        }
        if (countBodyVisuals(root) > beforeCount) return true;
        if (Date.now() >= deadline) break;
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

    async function vacantPosition(body: HTMLElement, offset: number): Promise<HTMLElement | null> {
      const lexical = isLexicalBody(body);
      const blocks = () => lexical ? Array.from(body.children) : Array.from(body.querySelectorAll('[data-block="true"]'));
      const position = () => {
        let cursor = 0;
        let previous: HTMLElement | undefined;
        let next: HTMLElement | undefined;
        for (const block of blocks()) {
          if (!(block instanceof HTMLElement)) continue;
          if (block.matches('figure,[data-lexical-decorator="true"]') || block.querySelector('img,figure,video,textarea')) {
            if (cursor === offset) previous = undefined;
            continue;
          }
          const value = compact(block.textContent ?? "");
          if (payload.markers?.includes(value)) {
            if (cursor === offset) break;
            continue;
          }
          if (cursor === offset && !value && block.matches('p,[data-block="true"]')) return { empty: block };
          if (cursor === offset && value) {
            next = block;
            break;
          }
          cursor += value.length;
          if (cursor > offset) return {};
          if (cursor === offset) previous = block;
        }
        return { previous, next };
      };
      const { empty, previous, next } = position();
      if (empty) return empty;
      const boundary = previous ?? next;
      const selection = view?.getSelection();
      if (!lexical || !boundary || !selection || typeof document.execCommand !== "function") return null;
      body.focus();
      const range = document.createRange();
      range.selectNodeContents(boundary);
      range.collapse(!previous);
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new EventCtor("selectionchange"));
      await sleep(100);
      verifyAccount();
      if (!boundary.isConnected || !selection.isCollapsed || !boundary.contains(selection.anchorNode)) return null;
      document.execCommand("insertParagraph", false);
      await sleep(180);
      verifyAccount();
      return position().empty ?? null;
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
      keepMarker = false,
    ): Promise<HTMLElement> {
      body.focus();
      const selection = (document.defaultView ?? window).getSelection();
      if (anchorHit && payload.anchorToken) {
        anchorHit.blockEl?.scrollIntoView?.({ block: "center" });
        if (selection) {
          const range = document.createRange();
          range.setStart(anchorHit.textNode, anchorHit.offset);
          range.setEnd(anchorHit.textNode, anchorHit.offset + payload.anchorToken.length);
          if (keepMarker) range.collapse(true);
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
        verifyAccount();
        if (!selection || !body.contains(anchorHit.textNode) || selection.anchorNode !== anchorHit.textNode ||
          anchorHit.blockEl?.textContent?.trim() !== payload.anchorToken) throw new Error("Check the X image position.");
        if (keepMarker) return anchorHit.blockEl ?? body;
        if (selection.toString() !== payload.anchorToken) throw new Error("Check the selected text in X.");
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
      const pattern = /^(?:insert|add media(?: content)?|插入|添加媒体内容|挿入)$/i;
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

      verifyAccount();
      insertBtn.click();
      const menuDeadline = Date.now() + 4000;
      while (!findMediaMenuItem() && !findInsertMediaFileInput(coverInput, beforeInputs) &&
        !liveDialog() && Date.now() < menuDeadline) await sleep(100);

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
        verifyAccount();
        mediaItem.click();
        const waitDeadline = Date.now() + 4500;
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
      if (liveDialog()) return failure("Close the X dialog before adding media.", "save-pending");
      if (expected && articleAccount(witnesses) !== expected) throw mismatch;
      const existing = checkPosition();
      if (existing) return existing;
      const file = decodeFile(payload.file);
      if (payload.role === "cover") {
        const body = findBody();
        if (!body) return failure("The X editor is unavailable.");
        if (coverImages(body).length) return failure("This X draft already has a cover.");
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
        const hadModal = await confirmEditMediaModal(modalWaitMs, body, witnesses);
        if (hadModal) {
          await waitUploadSettle(3500);
        }
        if (liveDialog()) {
          return {
            ok: false,
            draftUrl: location.href,
            detail: "Check the open X dialog and retry the cover.",
          };
        }
        verifyAccount();
        return { ok: true, draftUrl: location.href };
      }

      await waitUploadSettle(4000);

      const body = findBody();
      if (!body) {
        return { ok: false, draftUrl: location.href, detail: "Couldn’t find the X Articles body for an inline image." };
      }
      const root = body;
      const beforeCount = countBodyVisuals(root);
      verifyAccount();
      const updated = checkPosition();
      if (updated) return updated;
      const anchorHit = findAnchorTokenNode(body, payload.anchorToken);
      if (payload.anchorToken && !anchorHit) return failure("The X image position changed. Check the draft before retrying.", "save-pending");

      const gap = !payload.anchorToken && payload.offset !== undefined ? await vacantPosition(body, payload.offset) : null;
      if (!payload.anchorToken && payload.offset !== undefined && !gap) {
        return failure("The original image position is unavailable. Your text is intact.", "save-pending");
      }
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
          const targetChild = gap ?? topChildren[Math.min(Math.max(0, rawIdx), Math.max(0, topChildren.length - 1))];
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
        if (payload.check && (!body.isConnected || !selection || !body.contains(selection.anchorNode) ||
          (anchorHit && (selection.anchorNode !== anchorHit.textNode || selection.toString() !== payload.anchorToken)) ||
          (gap && (!gap.isConnected || !gap.contains(selection.anchorNode) || gap.textContent?.trim())) ||
          countBodyVisuals(body) !== beforeCount)) {
          return failure("The image position changed. Check the original X draft.", "save-pending");
        }
        const lexicalPasteTransfer = new DataTransferCtor();
        lexicalPasteTransfer.items.add(file);
        body.dispatchEvent(
          new ClipboardEventCtor("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: lexicalPasteTransfer,
          }),
        );
        if (await waitForVisualIncrease(root, beforeCount, 25000)) {
          const newDecorator =
            Array.from(body.querySelectorAll('[data-lexical-decorator="true"]')).find(
              (el) => !prevDecorators.has(el),
            ) ?? null;
          verifyAccount();
          await fillLexicalDecoratorCaption(newDecorator, payload.caption, body);
          return { ok: true, draftUrl: location.href };
        }
        return failure("The inline image didn’t appear. Check the X draft before retrying.", "save-pending");
      }

      const blocks = root.querySelectorAll('[data-block="true"]');
      const rawIndex = typeof payload.blockIndex === "number" ? payload.blockIndex : blocks.length - 1;
      const beforeFirst = rawIndex < 0;
      const clampedIndex = Math.min(Math.max(beforeFirst ? 0 : rawIndex, 0), Math.max(0, blocks.length - 1));
      const block = gap ?? blocks[clampedIndex];
      const deferRemoval = hasMediaDialog();
      await lockCaretAtAnchorOrBlock(body, anchorHit, block, beforeFirst, deferRemoval);
      await sleep(60);
      verifyAccount();
      const inlineInput = await revealInlineMediaInput(findDedicatedCoverInput());
      const modal = liveDialog();
      if (!body.isConnected || countBodyVisuals(root) !== beforeCount) return failure("Check the previous image in X.", "save-pending");
      if (modal) {
        const controls = modal.querySelectorAll('input[type="file"]');
        const addPhoto = Array.from(modal.querySelectorAll('button,[role="button"]')).some((button) =>
          /^(?:添加照片或视频|新增相片或影片|add photos? or videos?|add photos? and videos?)$/i.test(
            normalize(button.getAttribute("aria-label") || button.textContent || "")) && visible(button));
        if (!dialogNamed(modal, /^(?:插入|insert|挿入)$/i) || !addPhoto ||
          !inlineInput || controls.length !== 1 || controls[0] !== inlineInput || inlineInput.disabled ||
          inlineInput.files?.length || (inlineInput.accept && !/image/i.test(inlineInput.accept))) {
          return failure("Check the X media dialog before retrying.", "save-pending");
        }
      } else if (deferRemoval && !inlineInput) {
        return failure("X didn’t open the media picker. Check the article.", "save-pending");
      }
      verifyAccount(modal ? witnesses : undefined);
      const transfer = new DataTransferCtor();
      transfer.items.add(file);
      if (inlineInput) {
        inlineInput.value = "";
        inlineInput.files = transfer.files;
        inlineInput.dispatchEvent(new EventCtor("change", { bubbles: true }));
        inlineInput.dispatchEvent(new EventCtor("input", { bubbles: true }));
        if (modal) {
          if (!await waitDialogRelease(modal, witnesses, Date.now() + 12000)) {
            return failure("Check the open X media dialog.", "save-pending");
          }
          verifyAccount();
        }
      } else {
        body.dispatchEvent(new ClipboardEventCtor("paste", { bubbles: true, cancelable: true, clipboardData: transfer }));
      }
      if (await waitForVisualIncrease(root, beforeCount, payload.check ? 25000 : 4500)) {
        verifyAccount();
        if (deferRemoval && payload.anchorToken) {
          const pending = findAnchorTokenNode(body, payload.anchorToken);
          if (pending) {
            const row = pending.blockEl?.closest('[data-block="true"]');
            const allRows = Array.from(body.querySelectorAll('[data-block="true"]'));
            const rowIndex = row ? allRows.indexOf(row) : -1;
            const next = rowIndex >= 0 ? allRows[rowIndex + 1] : undefined;
            if (!next?.matches('section[data-block="true"],figure') || !next.querySelector("img")) {
              return failure("Check the position of the uploaded X image.", "save-pending");
            }
            await lockCaretAtAnchorOrBlock(body, pending, block, beforeFirst);
          }
        } else scrubAnchorToken(body, payload.anchorToken);
        await waitUploadSettle(5000);
        return { ok: true, draftUrl: location.href };
      }

      return {
        ok: false,
        draftUrl: location.href,
        detail: "X didn’t accept the inline image. Paste or insert it from the Insert → Media menu.",
      };
    } catch (err) {
      if (err === mismatch)
        return failure(mismatch.message, "account-mismatch");
      return {
        ok: false,
        draftUrl: location.href,
        detail: err instanceof Error ? err.message : "Couldn’t attach the X Articles image.",
      };
    }
  }

  if (request && "captionIndex" in request) return writeCaption(request);
  if (!request || "mode" in request) return checked(request);
  if ("file" in request) return attach(request);
  return fill(request);
}

export const injectXArticleMainWorld: (payload: ArticleInjectPayload) => Promise<InjectResult> = runXArticleMainWorld;
export const injectXArticleMediaMainWorld: (payload: XArticleMediaRequest) => Promise<InjectResult> = runXArticleMainWorld;
export const writeXArticleCaptionMainWorld: (payload: XCaptionPayload) => Promise<InjectResult> = runXArticleMainWorld;
export const waitForXArticleDraftSavedMainWorld: (payload?: XArticleCheck) => Promise<InjectResult> = runXArticleMainWorld;
