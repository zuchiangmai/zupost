import type { SerializedFileTransfer } from "../core/asset-resolver.ts";
import type {
  ArticleInjectPayload,
  InjectResult,
  ThreadInjectPayload,
  VideoInjectPayload,
} from "./inject-types.ts";

export type {
  ArticleInjectPayload,
  InjectResult,
  ThreadInjectPayload,
  VideoInjectPayload,
  XMediaInjectPayload,
} from "./inject-types.ts";

export {
  injectXArticleMainWorld,
  injectXArticleMediaMainWorld,
  injectXThreadMainWorld,
  runXAccountMenuMainWorld,
  waitForXArticleDraftSavedMainWorld,
} from "./x-mainworld.ts";

export function probePageActiveHandleMainWorld(): string {
  const host = location.hostname.toLowerCase();
  if (host === "x.com" || host.endsWith(".x.com") || host === "twitter.com") {
    const identities = new Map<string, string>();
    const hidden = '[hidden], [aria-hidden="true"], [inert]';
    function add(handle: string | undefined): void {
      if (handle && /^[A-Za-z0-9_]{1,15}$/.test(handle)) identities.set(handle.toLowerCase(), handle);
    }
    function fromAccount(row: Element): void {
      let matched = false;
      for (const el of row.querySelectorAll('[dir="ltr"], img[alt], [data-testid^="UserAvatar-Container-"]')) {
        const avatar = /^UserAvatar-Container-([A-Za-z0-9_]{1,15})$/.exec(el.getAttribute("data-testid") ?? "")?.[1];
        const value = el.getAttribute("alt") ?? el.textContent ?? "";
        const handle = avatar && avatar.toLowerCase() !== "unknown" ? avatar : /^@([A-Za-z0-9_]{1,15})$/.exec(value.trim())?.[1];
        if (handle) {
          matched = true;
          add(handle);
        }
      }
      if (!matched) {
        const label = (row.getAttribute("aria-label") ?? "") + " " + (row.textContent ?? "");
        add(/@([A-Za-z0-9_]{1,15})(?![A-Za-z0-9_])/.exec(label)?.[1]);
      }
    }

    for (const el of document.querySelectorAll(
      '[data-testid="SideNav_AccountSwitcher_Button"], [data-testid="DashButton_ProfileIcon_Link"], ' +
      'button[aria-haspopup="menu"], button[aria-label], [role="menu"] [role="menuitemradio"][aria-checked="true"]',
    )) {
      if (el.closest(hidden)) continue;
      if (el.matches('[data-testid="SideNav_AccountSwitcher_Button"], [data-testid="DashButton_ProfileIcon_Link"]') ||
        el.matches('[role="menuitemradio"][aria-checked="true"]')) {
        fromAccount(el);
        continue;
      }
      if (el.closest('main, aside, article, [role="dialog"], [role="menu"]')) continue;
      if (/^(?:accounts? menu|账号菜单|帳戶選單|アカウントメニュー)$/i.test(el.getAttribute("aria-label") ?? "") ||
        (el.getAttribute("aria-haspopup") === "menu" &&
          (el.querySelector('img[alt^="@"]') || /@[A-Za-z0-9_]+/.test(el.textContent ?? "")))) {
        fromAccount(el);
      }
    }
    const isArticle = /^\/compose\/articles(?:\/|$)/.test(location.pathname);
    const profile = /^(?:profile|个人资料|個人資料|プロフィール|profil|perfil)$/i;
    for (const link of document.querySelectorAll(
      'a[data-testid="AppTabBar_Profile_Link"], nav a[href], [data-article-part="byline"] a[href], a[data-article-part="byline"]',
    )) {
      if (!(link instanceof HTMLAnchorElement) || link.closest(hidden) || link.origin !== location.origin) continue;
      const byline = isArticle && link.closest('[data-article-part="byline"]');
      if (!byline && !link.matches('[data-testid="AppTabBar_Profile_Link"]') &&
        (link.closest('main, aside, article, [role="dialog"]') ||
          !profile.test((link.getAttribute("aria-label") || link.textContent || "").trim()))) continue;
      const handle = /^\/([A-Za-z0-9_]{1,15})\/?$/.exec(link.pathname)?.[1];
      if (handle && !/^(?:profile|home|explore|notifications|messages|i|compose|settings|login|logout|search|jobs|lists|bookmarks|communities|premium|grok|account)$/i.test(handle)) {
        add(handle);
      }
    }
    return identities.size === 1 ? identities.values().next().value ?? "" : "";
  }
  if (host.endsWith("substack.com")) {
    if (host !== "substack.com" && host !== "www.substack.com") {
      const sub = host.replace(/\.substack\.com$/, "");
      if (sub) return sub;
    }
    const dash = document.querySelector('a[href*=".substack.com/publish"]');
    if (dash instanceof HTMLAnchorElement) {
      const subMatch = /^([a-z0-9-]+)\.substack\.com$/i.exec(dash.hostname);
      if (subMatch?.[1]) return subMatch[1];
    }
    const prof = document.querySelector('a[href^="https://substack.com/@"], a[href^="/@"]');
    if (prof instanceof HTMLAnchorElement) {
      const hm = /\/@([A-Za-z0-9_-]+)/.exec(prof.href);
      if (hm?.[1]) return hm[1];
    }
    return "";
  }
  if (host.endsWith("bsky.app")) {
    const prof = document.querySelector('a[aria-label="Profile"][href^="/profile/"], a[href^="/profile/"]');
    if (prof instanceof HTMLAnchorElement) {
      const m = /^\/profile\/([^\/?#]+)/.exec(prof.pathname);
      if (m?.[1] && !m[1].startsWith("did:")) return m[1];
    }
    return "";
  }
  if (host.endsWith("linkedin.com")) {
    const meLink = document.querySelector('a[href*="/in/"]');
    if (meLink instanceof HTMLAnchorElement) {
      const m = /\/in\/([^\/?#]+)/.exec(meLink.pathname);
      if (m?.[1]) return m[1];
    }
    return "";
  }
  if (host.endsWith("reddit.com")) {
    const uLink = document.querySelector('a[href^="/user/"]');
    if (uLink instanceof HTMLAnchorElement) {
      const m = /^\/user\/([^\/?#]+)/.exec(uLink.pathname);
      if (m?.[1] && m[1] !== "me") return m[1];
    }
    return "";
  }
  function currentMediumHandle(): string {
    if (location.origin !== "https://medium.com") return "";
    const handles = new Set<string>();
    const links = document.querySelectorAll(
      '[data-testid="userMenu"] a[href], [data-testid="userMenuPopover"] a[href], [data-testid="userMenuButton"] a[href], a[data-testid="userMenuButton"][href]',
    );
    for (const link of links) {
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.origin !== location.origin ||
        link.closest('article, [contenteditable], [hidden], [aria-hidden="true"]')
      )
        continue;
      const handle = /^\/@([A-Za-z0-9_.-]+)\/?$/.exec(link.pathname)?.[1];
      if (handle) handles.add(handle.toLowerCase());
    }
    return handles.size === 1 ? ([...handles][0] ?? "") : "";
  }
  if (host === "medium.com") return currentMediumHandle();
  if (host.endsWith("farcaster.xyz") || host.endsWith("warpcast.com")) {
    const reserved = new Set([
      "",
      "~",
      "home",
      "explore",
      "notifications",
      "bookmarks",
      "direct-casts",
      "invites",
      "channels",
      "wallet",
      "settings",
    ]);
    const prof =
      document.querySelector('a[title="Profile"][href^="/"], a[aria-label="Profile"][href^="/"]') ??
      Array.from(document.querySelectorAll('nav a[href^="/"], aside a[href^="/"]')).find((el) => {
        if (!(el instanceof HTMLAnchorElement)) return false;
        const seg = el.pathname.replace(/^\/+|\/+$/g, "");
        return Boolean(seg && !seg.includes("/") && !reserved.has(seg.toLowerCase()));
      });
    if (prof instanceof HTMLAnchorElement) {
      const seg = prof.pathname.replace(/^\/+|\/+$/g, "");
      if (seg && !seg.includes("/") && !reserved.has(seg.toLowerCase()) && /^[A-Za-z0-9_.-]{1,32}$/.test(seg)) {
        return seg;
      }
    }
    return "";
  }
  return "";
}

export function probePublishedPermalinkMainWorld(): readonly string[] {
  const candidates: string[] = [];
  const pushHref = (raw: string | null | undefined): void => {
    if (!raw) return;
    try {
      const resolved = new URL(raw, location.origin).href;
      if (!candidates.includes(resolved)) candidates.push(resolved);
    } catch {}
  };
  if (/(?:^|\.)(?:x|twitter)\.com$/i.test(location.hostname)) {
    for (const link of document.querySelectorAll('[data-testid="toast"] a[href]')) pushHref(link.getAttribute("href"));
    return candidates.length === 1 ? candidates : [];
  }
  pushHref(location.href);
  const selectors = [
    '#layers [data-testid="toast"] a[href]',
    '#layers [role="alert"] a[href]',
    '[role="status"] a[href]',
    'a[href*="/status/"]',
    'a[href*="/article/"]',
    'a[href*="/articles/"]',
    'a[href*="/p/"]',
    'a[href*="/pulse/"]',
  ];
  for (const sel of selectors) {
    for (const el of document.querySelectorAll(sel)) {
      if (el instanceof HTMLAnchorElement) {
        pushHref(el.getAttribute("href") || el.href);
      }
    }
  }
  return candidates.slice(0, 24);
}

export async function injectSubstackArticleMainWorld(payload: ArticleInjectPayload): Promise<InjectResult> {
  const view = document.defaultView;
  const FileCtor = view?.File ?? File;
  const DataTransferCtor = view?.DataTransfer ?? DataTransfer;
  const ClipboardEventCtor = view?.ClipboardEvent ?? ClipboardEvent;
  const DragEventCtor = view?.DragEvent ?? DragEvent;
  const EventCtor = view?.Event ?? Event;

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function decodeFile(entry: SerializedFileTransfer): File {
    const bin = atob(entry.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new FileCtor([bytes], entry.name, { type: entry.mime });
  }

  function escapeHtml(raw: string): string {
    return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function waitForSelector(selector: string, timeoutMs = 12000): Promise<Element> {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(selector);
      if (existing) {
        resolve(existing);
        return;
      }
      const observer = new MutationObserver(() => {
        const found = document.querySelector(selector);
        if (found) {
          observer.disconnect();
          resolve(found);
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => {
        observer.disconnect();
        reject(new Error(`Missing element: ${selector}`));
      }, timeoutMs);
    });
  }

  async function pasteInlineFigures(
    editor: HTMLElement,
    ordered: ReadonlyArray<{
      readonly blockIndex: number;
      readonly anchorToken?: string;
      readonly caption?: string;
      readonly file: SerializedFileTransfer;
    }>,
  ): Promise<void> {
    for (const item of ordered) {
      if (!publicationMatches()) throw new Error("The publication changed.");
      const token = item.anchorToken;
      let matchedNode: Text | null = null;
      let tokenIdx = -1;
      if (token) {
        const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const cur = walker.currentNode;
          if (cur.nodeType === Node.TEXT_NODE && (cur.nodeValue ?? "").includes(token)) {
            matchedNode = cur as Text;
            tokenIdx = matchedNode.data.indexOf(token);
            break;
          }
        }
      }

      editor.focus();
      const sel = (view ?? window).getSelection();
      if (matchedNode && token && tokenIdx >= 0 && sel) {
        const range = document.createRange();
        range.setStart(matchedNode, tokenIdx);
        range.setEnd(matchedNode, tokenIdx + token.length);
        sel.removeAllRanges();
        sel.addRange(range);
        document.dispatchEvent(new EventCtor("selectionchange"));
      } else if (sel) {
        const blocks = editor.querySelectorAll("p, h1, h2, h3, blockquote, ul, ol");
        const rawIdx = item.blockIndex;
        const target = blocks[Math.min(Math.max(0, rawIdx < 0 ? 0 : rawIdx), Math.max(0, blocks.length - 1))];
        if (target) {
          const range = document.createRange();
          range.selectNodeContents(target);
          range.collapse(rawIdx < 0);
          sel.removeAllRanges();
          sel.addRange(range);
          document.dispatchEvent(new EventCtor("selectionchange"));
        }
      }

      const beforeImgs = editor.querySelectorAll("img").length;
      const file = decodeFile(item.file);
      const fileDt = new DataTransferCtor();
      fileDt.items.add(file);
      if (!publicationMatches()) throw new Error("The publication changed.");
      editor.dispatchEvent(
        new ClipboardEventCtor("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData: fileDt,
        }),
      );
      let waitedMs = 0;
      while (waitedMs < 3000) {
        await sleep(120);
        waitedMs += 120;
        if (editor.querySelectorAll("img").length > beforeImgs) {
          break;
        }
      }

      if (editor.querySelectorAll("img").length <= beforeImgs) {
        const dropDt = new DataTransferCtor();
        dropDt.items.add(file);
        if (!publicationMatches()) throw new Error("The publication changed.");
        editor.dispatchEvent(new DragEventCtor("drop", { bubbles: true, cancelable: true, dataTransfer: dropDt }));
        let dropWaitedMs = 0;
        while (dropWaitedMs < 600) {
          await sleep(120);
          dropWaitedMs += 120;
          if (editor.querySelectorAll("img").length > beforeImgs) {
            break;
          }
        }
      }

      if (!publicationMatches()) throw new Error("The publication changed.");
      if (payload.automatic && editor.querySelectorAll("img").length <= beforeImgs)
        throw new Error("Check the images in the Substack draft.");
      if (editor.querySelectorAll("img").length <= beforeImgs && sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const figEl = document.createElement("figure");
        const imgEl = document.createElement("img");
        imgEl.src = `data:${item.file.mime};base64,${item.file.base64}`;
        imgEl.alt = item.file.name;
        figEl.appendChild(imgEl);
        if (item.caption) {
          const capEl = document.createElement("figcaption");
          capEl.textContent = item.caption;
          figEl.appendChild(capEl);
        }
        range.insertNode(figEl);
      }

      if (token) {
        const cleanWalker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
        const stray: Text[] = [];
        while (cleanWalker.nextNode()) {
          if (cleanWalker.currentNode.nodeType === Node.TEXT_NODE && (cleanWalker.currentNode.nodeValue ?? "").includes(token)) {
            stray.push(cleanWalker.currentNode as Text);
          }
        }
        for (const s of stray) {
          s.data = s.data.replaceAll(token, "");
          if (s.parentElement?.tagName.toLowerCase() === "p" && s.parentElement.textContent?.trim() === "" && !s.parentElement.querySelector("img")) {
            s.parentElement.remove();
          }
        }
      }
    }
    editor.dispatchEvent(new EventCtor("input", { bubbles: true }));
    editor.dispatchEvent(new EventCtor("change", { bubbles: true }));
  }

  let draftId: string | undefined;
  const publicationMatches = (): boolean => {
    const publication = payload.expectedPublication?.toLowerCase();
    if (!publication) return !payload.automatic;
    if (payload.automatic) {
      const path = /^\/publish\/post(?:\/(\d+))?\/?$/.exec(location.pathname);
      if (!path || publication !== payload.expectedHandle?.toLowerCase() || (draftId && path[1] !== draftId)) return false;
      draftId ??= path[1];
    }
    return location.origin === "https://" + publication + ".substack.com" && /^\/publish\/post(?:\/|$)/.test(location.pathname);
  };
  const wrongPublication = (): InjectResult => ({
    ok: false, code: "account-mismatch", draftUrl: location.href, detail: "Open the selected publication in Substack and retry.",
  });

  try {
    if (!publicationMatches()) return wrongPublication();
    const titleEl = await waitForSelector("textarea#post-title, textarea[placeholder*='Title']");
    await sleep(300);
    if (!publicationMatches()) return wrongPublication();
    const editor = await waitForSelector('.ProseMirror[contenteditable="true"], div[contenteditable="true"]');
    if (!(editor instanceof HTMLElement)) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the Substack editor." };
    }
    if (!publicationMatches()) return wrongPublication();
    const subtitleEl = document.querySelector("textarea#post-subtitle, textarea[placeholder*='subtitle' i]");
    if (payload.automatic && (
      !(titleEl instanceof HTMLTextAreaElement) || !titleEl.isConnected || titleEl.value || titleEl.readOnly || titleEl.disabled ||
      (subtitleEl instanceof HTMLTextAreaElement && subtitleEl.value) ||
      editor.textContent?.trim() || editor.querySelector("img, video, audio, iframe, figure, [data-node-view-wrapper]")
    )) return { ok: false, draftUrl: location.href, code: "dom-changed", detail: "Use an empty Substack draft." };
    if (titleEl instanceof HTMLTextAreaElement) {
      titleEl.value = payload.title;
      titleEl.dispatchEvent(new EventCtor("input", { bubbles: true }));
      titleEl.dispatchEvent(new EventCtor("change", { bubbles: true }));
    }

    let fallbackSubtitle = payload.subtitle || payload.lead;
    if (fallbackSubtitle) {
      if (!publicationMatches()) return wrongPublication();
      if (subtitleEl instanceof HTMLTextAreaElement) {
        subtitleEl.value = fallbackSubtitle;
        subtitleEl.dispatchEvent(new EventCtor("input", { bubbles: true }));
        subtitleEl.dispatchEvent(new EventCtor("change", { bubbles: true }));
        if (subtitleEl.value === fallbackSubtitle) fallbackSubtitle = undefined;
      }
    }

    if (!publicationMatches()) return wrongPublication();
    editor.focus();
    const rawInline = payload.inlineFigures ?? [...payload.reverseFigures].reverse();
    const body = payload.anchoredHtml || payload.htmlContent || `<p>${escapeHtml(payload.plainText)}</p>`;
    const baseHtmlBody = fallbackSubtitle ? `<p>${escapeHtml(fallbackSubtitle)}</p>${body}` : body;
    const firstFig = rawInline[0];
    const firstIsLeading = Boolean(
      firstFig &&
        (firstFig.blockIndex < 0 ||
          !payload.plainText.trim() ||
          (firstFig.anchorToken && baseHtmlBody.trimStart().startsWith(`<p>${firstFig.anchorToken}</p>`))),
    );
    const coverMatchesLeading = Boolean(
      payload.cover &&
        firstFig &&
        firstIsLeading &&
        firstFig.file.base64 === payload.cover.base64 &&
        firstFig.file.mime === payload.cover.mime,
    );
    let coverAnchorToken: string | undefined;
    if (payload.cover && !coverMatchesLeading) {
      let idx = 0;
      coverAnchorToken = "ZUPOSTCOVER000";
      while (baseHtmlBody.includes(coverAnchorToken) || payload.plainText.includes(coverAnchorToken)) {
        idx += 1;
        coverAnchorToken = `ZUPOSTCOVER${String(idx).padStart(3, "0")}`;
      }
    }
    const orderedFigures =
      payload.cover && coverAnchorToken
        ? [{ blockIndex: -1, anchorToken: coverAnchorToken, file: payload.cover }, ...rawInline]
        : rawInline;
    const htmlBody = coverAnchorToken ? `<p>${coverAnchorToken}</p>${baseHtmlBody}` : baseHtmlBody;
    const dt = new DataTransferCtor();
    dt.setData("text/html", htmlBody);
    dt.setData("text/plain", fallbackSubtitle ? fallbackSubtitle + "\n\n" + payload.plainText : payload.plainText);
    const pasteEvent = new ClipboardEventCtor("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
    if (!publicationMatches()) return wrongPublication();
    const before = editor.textContent;
    editor.dispatchEvent(pasteEvent);
    await sleep(160);
    if (!editor.isConnected || ((payload.plainText.trim() || coverAnchorToken) && before === editor.textContent)) {
      return { ok: false, draftUrl: location.href, detail: "Substack didn’t accept the article body. Paste it manually." };
    }
    if (!publicationMatches()) return wrongPublication();
    await pasteInlineFigures(editor, orderedFigures);
    if (!publicationMatches()) return wrongPublication();

    if (payload.automatic) {
      const normalize = (text: string) => text.replace(/[\s\u200b\ufeff]+/g, "");
      const template = document.createElement("template");
      template.innerHTML = htmlBody;
      let expected = template.content.textContent ?? "";
      for (const fig of orderedFigures) if (fig.anchorToken) expected = expected.replaceAll(fig.anchorToken, "");
      for (let i = 0; i < 30 && !/^\/publish\/post\/\d+\/?$/.test(location.pathname); i++) {
        if (!publicationMatches()) return wrongPublication();
        await sleep(100);
      }
      if (!publicationMatches()) return wrongPublication();
      if (!(titleEl instanceof HTMLTextAreaElement) || !titleEl.isConnected || titleEl.value !== payload.title ||
        (subtitleEl instanceof HTMLTextAreaElement && !fallbackSubtitle && subtitleEl.value !== (payload.subtitle || payload.lead || "")) ||
        !editor.isConnected || !normalize(expected) || normalize(editor.textContent ?? "") !== normalize(expected) ||
        editor.querySelectorAll("img").length < orderedFigures.length || !/^\/publish\/post\/\d+\/?$/.test(location.pathname)) {
        return { ok: false, draftUrl: location.href, code: "save-pending", detail: "Check the saved Substack draft." };
      }
      return { ok: true, draftUrl: location.href, activeHandle: location.hostname.split(".")[0] ?? "" };
    }
    return { ok: true, draftUrl: location.href };
  } catch (err) {
    return {
      ok: false,
      draftUrl: location.href,
      detail: err instanceof Error ? err.message : "Couldn’t fill Substack.",
    };
  }
}

export async function injectLinkedInArticleMainWorld(payload: ArticleInjectPayload): Promise<InjectResult> {
  const view = document.defaultView;
  const FileCtor = view?.File ?? File;
  const DataTransferCtor = view?.DataTransfer ?? DataTransfer;
  const ClipboardEventCtor = view?.ClipboardEvent ?? ClipboardEvent;
  const DragEventCtor = view?.DragEvent ?? DragEvent;
  const EventCtor = view?.Event ?? Event;

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function decodeFile(entry: SerializedFileTransfer): File {
    const bin = atob(entry.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new FileCtor([bytes], entry.name, { type: entry.mime });
  }

  function escapeHtml(raw: string): string {
    return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function waitForSelector(selector: string, timeoutMs = 15000): Promise<Element> {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(selector);
      if (existing) {
        resolve(existing);
        return;
      }
      const observer = new MutationObserver(() => {
        const found = document.querySelector(selector);
        if (found) {
          observer.disconnect();
          resolve(found);
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => {
        observer.disconnect();
        reject(new Error(`Missing element: ${selector}`));
      }, timeoutMs);
    });
  }

  async function pasteInlineFigures(editor: HTMLElement): Promise<void> {
    const ordered = payload.inlineFigures ?? [...payload.reverseFigures].reverse();
    for (const item of ordered) {
      const token = item.anchorToken;
      let matchedNode: Text | null = null;
      let tokenIdx = -1;
      if (token) {
        const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const cur = walker.currentNode;
          if (cur.nodeType === Node.TEXT_NODE && (cur.nodeValue ?? "").includes(token)) {
            matchedNode = cur as Text;
            tokenIdx = matchedNode.data.indexOf(token);
            break;
          }
        }
      }
      editor.focus();
      const sel = (view ?? window).getSelection();
      if (matchedNode && token && tokenIdx >= 0 && sel) {
        const range = document.createRange();
        range.setStart(matchedNode, tokenIdx);
        range.setEnd(matchedNode, tokenIdx + token.length);
        sel.removeAllRanges();
        sel.addRange(range);
        document.dispatchEvent(new EventCtor("selectionchange"));
      }
      const beforeImgs = editor.querySelectorAll("img").length;
      const file = decodeFile(item.file);
      const fileDt = new DataTransferCtor();
      fileDt.items.add(file);
      editor.dispatchEvent(
        new ClipboardEventCtor("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData: fileDt,
        }),
      );
      await sleep(160);
      if (editor.querySelectorAll("img").length <= beforeImgs) {
        const dropDt = new DataTransferCtor();
        dropDt.items.add(file);
        editor.dispatchEvent(new DragEventCtor("drop", { bubbles: true, cancelable: true, dataTransfer: dropDt }));
        await sleep(140);
      }
      if (editor.querySelectorAll("img").length <= beforeImgs && sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const figEl = document.createElement("figure");
        const imgEl = document.createElement("img");
        imgEl.src = `data:${item.file.mime};base64,${item.file.base64}`;
        imgEl.alt = item.file.name;
        figEl.appendChild(imgEl);
        range.insertNode(figEl);
      }
      if (token) {
        const cleanWalker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
        const stray: Text[] = [];
        while (cleanWalker.nextNode()) {
          if (cleanWalker.currentNode.nodeType === Node.TEXT_NODE && (cleanWalker.currentNode.nodeValue ?? "").includes(token)) {
            stray.push(cleanWalker.currentNode as Text);
          }
        }
        for (const s of stray) {
          s.data = s.data.replaceAll(token, "");
          if (s.parentElement?.tagName.toLowerCase() === "p" && s.parentElement.textContent?.trim() === "" && !s.parentElement.querySelector("img")) {
            s.parentElement.remove();
          }
        }
      }
    }
    editor.dispatchEvent(new EventCtor("input", { bubbles: true }));
  }

  try {
    const titleSelector = [
      'textarea[placeholder*="Title" i]',
      'textarea[placeholder*="标题"]',
      'input[placeholder*="Title" i]',
      'h1[contenteditable="true"]',
      '[contenteditable="true"][aria-label*="Title" i]',
      '[contenteditable="true"][aria-label*="标题"]',
    ].join(", ");

    await waitForSelector(`${titleSelector}, .ProseMirror, .ql-editor, div[contenteditable="true"]`);
    await sleep(300);

    if (payload.cover) {
      const fileInput = document.querySelector('input[type="file"][accept*="image"]');
      if (!(fileInput instanceof HTMLInputElement) || fileInput.disabled) {
        return { ok: false, draftUrl: location.href, detail: "Couldn’t attach the LinkedIn cover. Add it manually." };
      }
      const dt = new DataTransferCtor();
      dt.items.add(decodeFile(payload.cover));
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new EventCtor("change", { bubbles: true }));
      fileInput.dispatchEvent(new EventCtor("input", { bubbles: true }));
      await sleep(600);
    }

    const titleEl = document.querySelector(titleSelector);
    if (titleEl instanceof HTMLTextAreaElement || titleEl instanceof HTMLInputElement) {
      titleEl.value = payload.title;
      titleEl.dispatchEvent(new EventCtor("input", { bubbles: true }));
      titleEl.dispatchEvent(new EventCtor("change", { bubbles: true }));
    } else if (titleEl instanceof HTMLElement) {
      titleEl.focus();
      titleEl.textContent = payload.title;
      titleEl.dispatchEvent(new EventCtor("input", { bubbles: true }));
    }

    const editors = Array.from(
      document.querySelectorAll('.ProseMirror, .ql-editor, div[contenteditable="true"]'),
    ).filter((el): el is HTMLElement => el instanceof HTMLElement && el !== titleEl);
    const bodyEl = editors[editors.length - 1];
    if (!bodyEl) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the LinkedIn Article editor." };
    }

    const baseHtml = payload.anchoredHtml || payload.htmlContent;
    const lead = (payload.lead ?? "").trim();
    const htmlBody =
      lead && !baseHtml.includes(lead) && !baseHtml.includes(escapeHtml(lead))
        ? `<p>${escapeHtml(lead)}</p>${baseHtml}`
        : baseHtml;

    bodyEl.focus();
    const dt = new DataTransferCtor();
    dt.setData("text/html", htmlBody);
    dt.setData("text/plain", payload.plainText);
    const pasteEvent = new ClipboardEventCtor("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
    const before = bodyEl.textContent;
    bodyEl.dispatchEvent(pasteEvent);
    await sleep(160);
    if (!bodyEl.isConnected || (payload.plainText.trim() && before === bodyEl.textContent)) {
      return { ok: false, draftUrl: location.href, detail: "LinkedIn Article didn’t accept the article body. Paste it manually." };
    }
    await pasteInlineFigures(bodyEl);

    return { ok: true, draftUrl: location.href };
  } catch (err) {
    return {
      ok: false,
      draftUrl: location.href,
      detail: err instanceof Error ? err.message : "Couldn’t fill LinkedIn Article.",
    };
  }
}

export async function injectMediumArticleMainWorld(payload: ArticleInjectPayload): Promise<InjectResult> {
  function currentMediumHandle(): string {
    if (location.origin !== "https://medium.com") return "";
    const handles = new Set<string>();
    const links = document.querySelectorAll(
      '[data-testid="userMenu"] a[href], [data-testid="userMenuPopover"] a[href], [data-testid="userMenuButton"] a[href], a[data-testid="userMenuButton"][href]',
    );
    for (const link of links) {
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.origin !== location.origin ||
        link.closest('article, [contenteditable], [hidden], [aria-hidden="true"]')
      )
        continue;
      const handle = /^\/@([A-Za-z0-9_.-]+)\/?$/.exec(link.pathname)?.[1];
      if (handle) handles.add(handle.toLowerCase());
    }
    return handles.size === 1 ? ([...handles][0] ?? "") : "";
  }

  const mismatch = new Error("Check the signed-in Medium account before filling.");
  const expected = (payload.expectedHandle ?? "").trim().replace(/^@+/, "").toLowerCase();
  function verifyAccount(): void {
    const observed = currentMediumHandle();
    if (!payload.automatic && (!expected || !observed)) return;
    if (!expected || observed !== expected) throw mismatch;
  }

  const view = document.defaultView;
  const FileCtor = view?.File ?? File;
  const DataTransferCtor = view?.DataTransfer ?? DataTransfer;
  const ClipboardEventCtor = view?.ClipboardEvent ?? ClipboardEvent;
  const DragEventCtor = view?.DragEvent ?? DragEvent;
  const EventCtor = view?.Event ?? Event;

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function decodeFile(entry: SerializedFileTransfer): File {
    const bin = atob(entry.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new FileCtor([bytes], entry.name, { type: entry.mime });
  }

  function escapeHtml(raw: string): string {
    return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function waitForSelector(selector: string, timeoutMs = 15000): Promise<Element> {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(selector);
      if (existing) {
        resolve(existing);
        return;
      }
      const observer = new MutationObserver(() => {
        const found = document.querySelector(selector);
        if (found) {
          observer.disconnect();
          resolve(found);
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => {
        observer.disconnect();
        reject(new Error(`Missing element: ${selector}`));
      }, timeoutMs);
    });
  }

  async function pasteInlineFigures(editor: HTMLElement): Promise<void> {
    const ordered = payload.inlineFigures ?? [...payload.reverseFigures].reverse();
    for (const item of ordered) {
      const token = item.anchorToken;
      let matchedNode: Text | null = null;
      let tokenIdx = -1;
      if (token) {
        const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const cur = walker.currentNode;
          if (cur.nodeType === Node.TEXT_NODE && (cur.nodeValue ?? "").includes(token)) {
            matchedNode = cur as Text;
            tokenIdx = matchedNode.data.indexOf(token);
            break;
          }
        }
      }
      editor.focus();
      const sel = (view ?? window).getSelection();
      if (matchedNode && token && tokenIdx >= 0 && sel) {
        const range = document.createRange();
        range.setStart(matchedNode, tokenIdx);
        range.setEnd(matchedNode, tokenIdx + token.length);
        sel.removeAllRanges();
        sel.addRange(range);
        document.dispatchEvent(new EventCtor("selectionchange"));
      }
      verifyAccount();
      const beforeImgs = editor.querySelectorAll("img").length;
      const file = decodeFile(item.file);
      const fileDt = new DataTransferCtor();
      fileDt.items.add(file);
      editor.dispatchEvent(
        new ClipboardEventCtor("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData: fileDt,
        }),
      );
      await sleep(160);
      verifyAccount();
      if (editor.querySelectorAll("img").length <= beforeImgs) {
        const dropDt = new DataTransferCtor();
        dropDt.items.add(file);
        editor.dispatchEvent(new DragEventCtor("drop", { bubbles: true, cancelable: true, dataTransfer: dropDt }));
        await sleep(140);
      }
      verifyAccount();
      if (editor.querySelectorAll("img").length <= beforeImgs && sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const figEl = document.createElement("figure");
        const imgEl = document.createElement("img");
        imgEl.src = `data:${item.file.mime};base64,${item.file.base64}`;
        imgEl.alt = item.file.name;
        figEl.appendChild(imgEl);
        range.insertNode(figEl);
      }
      if (token) {
        const cleanWalker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
        const stray: Text[] = [];
        while (cleanWalker.nextNode()) {
          if (cleanWalker.currentNode.nodeType === Node.TEXT_NODE && (cleanWalker.currentNode.nodeValue ?? "").includes(token)) {
            stray.push(cleanWalker.currentNode as Text);
          }
        }
        for (const s of stray) {
          s.data = s.data.replaceAll(token, "");
          if (s.parentElement?.tagName.toLowerCase() === "p" && s.parentElement.textContent?.trim() === "" && !s.parentElement.querySelector("img")) {
            s.parentElement.remove();
          }
        }
      }
    }
    editor.dispatchEvent(new EventCtor("input", { bubbles: true }));
    editor.dispatchEvent(new EventCtor("change", { bubbles: true }));
  }

  try {
    await waitForSelector("h3[data-testid='editorTitleParagraph'], span.defaultValue.defaultValue--root, div[contenteditable='true']");
    await sleep(300);

    verifyAccount();
    const titleEl = document.querySelector("h3[data-testid='editorTitleParagraph']");
    if (titleEl instanceof HTMLElement && payload.title) {
      const host = titleEl.closest('[contenteditable="true"]');
      const editable = host instanceof HTMLElement ? host : titleEl;
      editable.focus();
      const sel = (view ?? window).getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(titleEl);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      verifyAccount();
      let insertedTitle = false;
      if (typeof document.execCommand === "function") {
        try {
          insertedTitle = document.execCommand("insertText", false, payload.title);
        } catch {
          insertedTitle = false;
        }
      }
      if (!insertedTitle) {
        verifyAccount();
        titleEl.textContent = payload.title;
      }
      editable.dispatchEvent(new EventCtor("input", { bubbles: true }));
    }

    const editor = document.querySelector('div[contenteditable="true"]');
    if (!(editor instanceof HTMLElement)) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the Medium editor." };
    }

    const baseHtml = payload.anchoredHtml || payload.htmlContent;
    const lead = (payload.lead ?? "").trim();
    const htmlBody =
      lead && !baseHtml.includes(lead) && !baseHtml.includes(escapeHtml(lead))
        ? `<p>${escapeHtml(lead)}</p>${baseHtml}`
        : baseHtml;

    editor.focus();
    const dt = new DataTransferCtor();
    dt.setData("text/html", htmlBody);
    dt.setData("text/plain", payload.plainText);
    const paste = new ClipboardEventCtor("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
    verifyAccount();
    const before = editor.textContent;
    editor.dispatchEvent(paste);
    await sleep(160);
    if (!editor.isConnected || (payload.plainText.trim() && before === editor.textContent)) {
      return { ok: false, draftUrl: location.href, detail: "Medium didn’t accept the article body. Paste it manually." };
    }
    verifyAccount();
    await pasteInlineFigures(editor);

    verifyAccount();
    const activeHandle = currentMediumHandle();
    return { ok: true, draftUrl: location.href, ...(activeHandle ? { activeHandle } : {}) };
  } catch (err) {
    return {
      ok: false,
      ...(err === mismatch ? { code: "account-mismatch" } : {}),
      draftUrl: location.href,
      detail: err instanceof Error ? err.message : "Couldn’t fill Medium.",
    };
  }
}

export async function injectLinkedInMainWorld(payload: ThreadInjectPayload): Promise<InjectResult> {
  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function decodeFile(entry: SerializedFileTransfer): File {
    const bin = atob(entry.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new File([bytes], entry.name, { type: entry.mime });
  }

  function waitInRoot(selector: string, root: Document | ShadowRoot, timeoutMs = 12000): Promise<Element> {
    return new Promise((resolve, reject) => {
      const existing = root.querySelector(selector);
      if (existing) {
        resolve(existing);
        return;
      }
      const observer = new MutationObserver(() => {
        const found = root.querySelector(selector);
        if (found) {
          observer.disconnect();
          resolve(found);
        }
      });
      observer.observe(root, { childList: true, subtree: true });
      setTimeout(() => {
        observer.disconnect();
        reject(new Error(`Missing element: ${selector}`));
      }, timeoutMs);
    });
  }

  try {
    const trigger = await waitInRoot(
      "div[componentkey='draft-text-replaceable-component'], div.share-box-feed-entry__top-bar > button, button.share-box-feed-entry__trigger",
      document,
    );
    await sleep(500);
    if (trigger instanceof HTMLElement) {
      trigger.click();
    }

    const outlet = await waitInRoot("div#interop-outlet", document, 4000).catch(() => null);
    const root: Document | ShadowRoot = outlet instanceof HTMLElement && outlet.shadowRoot ? outlet.shadowRoot : document;

    const editor = await waitInRoot('div.ql-editor[contenteditable="true"]', root);
    await sleep(400);
    if (!(editor instanceof HTMLElement)) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the LinkedIn composer." };
    }

    editor.focus();
    const combined = payload.segments.map((s) => s.text).join("\n\n");
    const content = payload.title ? `${payload.title}\n\n${combined}` : combined;
    editor.innerText = content;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    editor.dispatchEvent(new Event("change", { bubbles: true }));
    await sleep(400);

    const compact = (text: string): string => text.replace(/\s+/g, "");
    if (!editor.isConnected || !compact(editor.innerText).includes(compact(content))) {
      return { ok: false, draftUrl: location.href, detail: "LinkedIn didn’t keep the post text." };
    }
    const filesToAttach = payload.deckPdf ? [payload.deckPdf] : payload.segments.flatMap((s) => s.files);
    if (filesToAttach.length > 8) {
      return { ok: false, draftUrl: location.href, detail: "Choose up to 8 images for LinkedIn." };
    }

    if (filesToAttach.length > 0) {
      const dt = new DataTransfer();
      for (const f of filesToAttach) {
        dt.items.add(decodeFile(f));
      }
      const pasteEvent = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      if (editor.dispatchEvent(pasteEvent)) {
        return { ok: false, draftUrl: location.href, detail: "LinkedIn didn’t accept the attachments. Add them manually." };
      }
    }

    return { ok: true, draftUrl: location.href };
  } catch (err) {
    return {
      ok: false,
      draftUrl: location.href,
      detail: err instanceof Error ? err.message : "Couldn’t fill LinkedIn.",
    };
  }
}

export async function injectThreadsMainWorld(payload: ThreadInjectPayload): Promise<InjectResult> {
  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function decodeFile(entry: SerializedFileTransfer): File {
    const bin = atob(entry.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new File([bytes], entry.name, { type: entry.mime });
  }

  function findCreateButton(): HTMLElement | null {
    const labels = ["Create", "New post", "创建", "建立", "新貼文"];
    for (const label of labels) {
      const svg = document.querySelector(`svg[aria-label="${label}"]`);
      const hit = svg?.closest("a, div, button");
      if (hit instanceof HTMLElement) return hit;
    }
    return null;
  }

  try {
    await sleep(1200);
    const createBtn = findCreateButton();
    if (createBtn) {
      createBtn.click();
      await sleep(1500);
    }

    const scope = document.querySelector('[role="dialog"]') ?? document.body;
    const list = () => scope.querySelectorAll('div[contenteditable="true"]');
    if (!payload.segments.length || !list().length) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the Threads composer." };
    }
    for (const [i, seg] of payload.segments.entries()) {
      if (i > 0 && !list()[i]) {
        const add = Array.from(scope.querySelectorAll('button, [role="button"]')).find((btn) =>
          /^(?:add to thread|add another post|添加到串文|添加到串帖|新增至串文)$/i.test((btn.getAttribute("aria-label") || btn.textContent || "").trim()),
        );
        if (add instanceof HTMLElement) {
          add.click();
          const deadline = Date.now() + 4000;
          while (!list()[i] && Date.now() < deadline) await sleep(100);
        }
      }
      const editor = list()[i];
      if (!(editor instanceof HTMLElement) || editor.textContent?.trim()) {
        return { ok: false, draftUrl: location.href, detail: "Couldn’t find an empty Threads post. Check the thread and retry." };
      }
      editor.focus();
      const data = new DataTransfer();
      data.setData("text/plain", seg.text);
      editor.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
      await sleep(160);
      if (seg.files.length) {
        const inputs = scope.querySelectorAll('input[type="file"][accept*="image"]');
        const input = inputs.length === 1 ? inputs[0] : inputs[i];
        if (!(input instanceof HTMLInputElement) || input.disabled || seg.files.length > 10) {
          return { ok: false, draftUrl: location.href, detail: "Couldn’t attach all images to Threads." };
        }
        const dt = new DataTransfer();
        for (const file of seg.files) dt.items.add(decodeFile(file));
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
    const editors = list();
    const compact = (text: string): string => text.replace(/\s+/g, "");
    if (!scope.isConnected || payload.segments.some((seg, i) =>
      !editors[i] || compact(editors[i]?.textContent ?? "") !== compact(seg.text),
    )) {
      return { ok: false, draftUrl: location.href, detail: "Threads didn’t keep the complete draft. Check each post." };
    }
    return { ok: true, draftUrl: location.href };
  } catch (err) {
    return {
      ok: false,
      draftUrl: location.href,
      detail: err instanceof Error ? err.message : "Couldn’t fill Threads.",
    };
  }
}

export async function injectBlueskyMainWorld(payload: ThreadInjectPayload): Promise<InjectResult> {
  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function decodeFile(entry: SerializedFileTransfer): File {
    const bin = atob(entry.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new File([bytes], entry.name, { type: entry.mime });
  }

  try {
    await sleep(1500);
    const composeBtn =
      document.querySelector('button[data-testid="composeFAB"]') ??
      document.querySelector('button[aria-label="Compose new post"]') ??
      document.querySelector('button[aria-label="New post"]');
    if (composeBtn instanceof HTMLElement) {
      composeBtn.click();
      await sleep(800);
    }

    const scope = document.querySelector('[role="dialog"]') ?? document.body;
    const list = () => scope.querySelectorAll('div[contenteditable="true"]');
    if (!payload.segments.length || !list().length) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the Bluesky composer." };
    }
    for (const [i, seg] of payload.segments.entries()) {
      if (i > 0 && !list()[i]) {
        const add = Array.from(scope.querySelectorAll('button, [role="button"]')).find((btn) =>
          /^(?:add another post|add post|添加另一个帖子|添加帖子)$/i.test((btn.getAttribute("aria-label") || btn.textContent || "").trim()),
        );
        if (add instanceof HTMLElement) {
          add.click();
          const deadline = Date.now() + 4000;
          while (!list()[i] && Date.now() < deadline) await sleep(100);
        }
      }
      const editor = list()[i];
      if (!(editor instanceof HTMLElement) || editor.textContent?.trim()) {
        return { ok: false, draftUrl: location.href, detail: "Couldn’t find an empty Bluesky post. Check the thread and retry." };
      }
      editor.focus();
      editor.textContent = seg.text;
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      editor.dispatchEvent(new Event("change", { bubbles: true }));
      await sleep(160);
      if (seg.files.length) {
        const inputs = scope.querySelectorAll('input[type="file"][accept*="image"]');
        const input = inputs.length === 1 ? inputs[0] : inputs[i];
        if (!(input instanceof HTMLInputElement) || input.disabled || seg.files.length > 4) {
          return { ok: false, draftUrl: location.href, detail: "Couldn’t attach all images to Bluesky." };
        }
        const dt = new DataTransfer();
        for (const file of seg.files) dt.items.add(decodeFile(file));
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
    const editors = list();
    const compact = (text: string): string => text.replace(/\s+/g, "");
    if (!scope.isConnected || payload.segments.some((seg, i) =>
      !editors[i] || compact(editors[i]?.textContent ?? "") !== compact(seg.text),
    )) {
      return { ok: false, draftUrl: location.href, detail: "Bluesky didn’t keep the complete draft. Check each post." };
    }
    return { ok: true, draftUrl: location.href };
  } catch (err) {
    return {
      ok: false,
      draftUrl: location.href,
      detail: err instanceof Error ? err.message : "Couldn’t fill Bluesky.",
    };
  }
}

export async function injectFarcasterMainWorld(payload: ThreadInjectPayload): Promise<InjectResult> {
  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function decodeFile(entry: SerializedFileTransfer): File {
    const bin = atob(entry.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new File([bytes], entry.name, { type: entry.mime });
  }

  function detectActiveHandle(): string {
    const reserved = new Set([
      "",
      "~",
      "home",
      "explore",
      "notifications",
      "bookmarks",
      "direct-casts",
      "invites",
      "channels",
      "wallet",
      "settings",
    ]);
    const prof =
      document.querySelector('a[title="Profile"][href^="/"], a[aria-label="Profile"][href^="/"]') ??
      Array.from(document.querySelectorAll('nav a[href^="/"], aside a[href^="/"]')).find((el) => {
        if (!(el instanceof HTMLAnchorElement)) return false;
        const seg = el.pathname.replace(/^\/+|\/+$/g, "");
        return Boolean(seg && !seg.includes("/") && !reserved.has(seg.toLowerCase()));
      });
    if (prof instanceof HTMLAnchorElement) {
      const seg = prof.pathname.replace(/^\/+|\/+$/g, "");
      if (seg && !seg.includes("/") && !reserved.has(seg.toLowerCase()) && /^[A-Za-z0-9_.-]{1,32}$/.test(seg)) {
        return seg;
      }
    }
    return "";
  }

  function listEditors(root: ParentNode): HTMLElement[] {
    const nodes = Array.from(
      root.querySelectorAll(
        'div[role="textbox"][contenteditable="true"], div[data-slate-editor="true"][contenteditable="true"], div.ProseMirror[contenteditable="true"], div[contenteditable="true"], textarea[placeholder*="cast" i], textarea[placeholder*="What" i]',
      ),
    );
    return nodes.filter((el): el is HTMLElement => el instanceof HTMLElement);
  }

  function writeEditorText(editor: HTMLElement, text: string): void {
    editor.click();
    editor.focus();
    const current = (
      editor instanceof HTMLTextAreaElement ? editor.value : editor.textContent ?? ""
    ).trim();
    if (current === text.trim() && current.length > 0) return;
    if (editor instanceof HTMLTextAreaElement) {
      editor.value = text;
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      editor.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    const dt = new DataTransfer();
    dt.setData("text/plain", text);
    const paste = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
    editor.dispatchEvent(paste);
    if ((editor.textContent ?? "").trim().length === 0 && text.trim().length > 0) {
      editor.textContent = text;
      editor.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
    }
  }

  try {
    await sleep(900);
    const activeHandle = detectActiveHandle();
    if (payload.expectedHandle) {
      const expected = payload.expectedHandle.trim().replace(/^@+/, "");
      if (activeHandle && expected && activeHandle.toLowerCase() !== expected.toLowerCase()) {
        return {
          ok: false,
          code: "account-mismatch",
          activeHandle,
          draftUrl: location.href,
          detail: `Signed in as @${activeHandle}, expected @${expected}.`,
        };
      }
    }

    let root: ParentNode = document.querySelector('div[role="dialog"]') ?? document;
    let editors = listEditors(root);
    if (editors.length === 0) {
      const openBtn =
        document.querySelector('button[aria-label="Cast" i], button[title="Cast" i], a[href^="/~/compose"]') ??
        Array.from(document.querySelectorAll("aside button, nav button, header button")).find(
          (el) => (el.textContent ?? "").trim().toLowerCase() === "cast",
        );
      if (openBtn instanceof HTMLElement) {
        openBtn.click();
        await sleep(700);
      }
      root = document.querySelector('div[role="dialog"]') ?? document;
      editors = listEditors(root);
    }

    if (editors.length === 0) {
      const signInWall = Array.from(document.querySelectorAll("button, a")).some((el) =>
        /^(sign in|log in|connect)$/i.test((el.textContent ?? "").trim()),
      );
      return {
        ok: false,
        code: signInWall ? "not-signed-in" : "dom-changed",
        ...(activeHandle ? { activeHandle } : {}),
        draftUrl: location.href,
        detail: signInWall
          ? "Sign in to Farcaster in this browser and retry."
          : "Couldn’t find the Farcaster cast composer.",
      };
    }

    for (const [i, seg] of payload.segments.entries()) {
      if (i > 0 && !editors[i]) {
        const add = Array.from(root.querySelectorAll("button")).find((btn) => {
          const label = (btn.getAttribute("aria-label") || btn.getAttribute("title") || btn.textContent || "").trim();
          return /^(?:add cast|add another(?: cast)?|add to thread|\+)$/i.test(label);
        });
        if (add instanceof HTMLElement) {
          add.click();
          const deadline = Date.now() + 4000;
          while (!listEditors(root)[i] && Date.now() < deadline) await sleep(100);
        }
      }
      editors = listEditors(root);
      const targetEditor = editors[i];
      if (!targetEditor) {
        return { ok: false, draftUrl: location.href, detail: "Couldn’t add another cast. Check the thread and retry." };
      }
      const current = targetEditor instanceof HTMLTextAreaElement ? targetEditor.value : targetEditor.textContent;
      if (current?.trim() && current.trim() !== seg.text.trim()) {
        return { ok: false, draftUrl: location.href, detail: "This cast already has text. Open an empty draft and retry." };
      }
      writeEditorText(targetEditor, seg.text);
      await sleep(120);

      if (seg.files.length) {
        const inputs = Array.from(root.querySelectorAll('input[type="file"]')).filter(
          (el): el is HTMLInputElement =>
            el instanceof HTMLInputElement && (!el.accept || el.accept.includes("image") || el.accept.includes("*")),
        );
        const fileInput = inputs.length === 1 ? inputs[0] : inputs[i];
        if (!fileInput || fileInput.disabled || seg.files.length > 2) {
          return { ok: false, draftUrl: location.href, detail: "Couldn’t attach all images to this cast." };
        }
        const dt = new DataTransfer();
        for (const f of seg.files) dt.items.add(decodeFile(f));
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event("change", { bubbles: true }));
        fileInput.dispatchEvent(new Event("input", { bubbles: true }));
        await sleep(450);
      }
    }

    editors = listEditors(root);
    const compact = (text: string): string => text.replace(/\s+/g, "");
    if (!payload.segments.length || payload.segments.some((seg, i) => {
      const editor = editors[i];
      const value = editor instanceof HTMLTextAreaElement ? editor.value : editor?.textContent;
      return !editor?.isConnected || compact(value ?? "") !== compact(seg.text);
    })) {
      return { ok: false, draftUrl: location.href, detail: "Farcaster didn’t keep the complete draft. Check each cast." };
    }

    return {
      ok: true,
      draftUrl: location.href,
      ...(activeHandle ? { activeHandle } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      draftUrl: location.href,
      detail: err instanceof Error ? err.message : "Couldn’t fill Farcaster.",
    };
  }
}

export async function injectInstagramMainWorld(payload: ThreadInjectPayload): Promise<InjectResult> {
  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function decodeFile(entry: SerializedFileTransfer): File {
    const bin = atob(entry.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new File([bytes], entry.name, { type: entry.mime });
  }

  function clickNextButton(): boolean {
    const buttons = Array.from(document.querySelectorAll('div[role="button"][tabindex="0"], button'));
    const nextBtn = buttons.find((el) => {
      const txt = el.textContent?.trim() ?? "";
      return txt === "Next" || txt === "继续" || txt === "下一步";
    });
    if (nextBtn instanceof HTMLElement) {
      nextBtn.click();
      return true;
    }
    return false;
  }

  try {
    await sleep(1200);
    const signIn = document.querySelector('input[type="password"]') ||
      Array.from(document.querySelectorAll('button, a, [role="button"]')).some((el) =>
        /^(?:log in|sign in|登录|登入)$/i.test((el.textContent ?? "").trim()),
      );
    if (signIn) {
      return { ok: false, code: "not-signed-in", draftUrl: location.href, detail: "Sign in to Instagram and retry." };
    }
    const files = payload.segments.flatMap((s) => s.files);
    if (!files.length || files.length > 10) {
      return { ok: false, draftUrl: location.href, detail: "Choose 1 to 10 images for Instagram." };
    }
    const createSvg =
      document.querySelector('svg[aria-label="New post"]') ??
      document.querySelector('svg[aria-label="新帖子"]') ??
      document.querySelector('svg[aria-label="新貼文"]');
    const createBtn = createSvg?.closest("a, button, div");
    if (createBtn instanceof HTMLElement) {
      createBtn.click();
      await sleep(900);
    }

    const postTypeSvg =
      document.querySelector('svg[aria-label="Post"]') ??
      document.querySelector('svg[aria-label="帖子"]');
    if (postTypeSvg) {
      postTypeSvg.dispatchEvent(new Event("click", { bubbles: true }));
      await sleep(800);
    }

    const fileInput = document.querySelector('input[type="file"]');
    if (!(fileInput instanceof HTMLInputElement) || fileInput.disabled) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the Instagram image picker." };
    }
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(decodeFile(f));
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    fileInput.dispatchEvent(new Event("input", { bubbles: true }));
    await sleep(2200);
    if (clickNextButton()) {
      await sleep(1200);
      clickNextButton();
      await sleep(1200);
    }

    const captionEditors = document.querySelectorAll(
      'div[contenteditable="true"][role="textbox"][data-lexical-editor="true"]',
    );
    const captionEditor = captionEditors[captionEditors.length - 1];
    if (!(captionEditor instanceof HTMLElement)) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the Instagram caption editor." };
    }
    captionEditor.focus();
    const combined = payload.segments.map((s) => s.text).join("\n\n");
    const captionDt = new DataTransfer();
    captionDt.setData("text/plain", combined);
    const pasteEvent = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: captionDt,
    });
    captionEditor.dispatchEvent(pasteEvent);
    await sleep(160);
    const compact = (text: string): string => text.replace(/\s+/g, "");
    if (!captionEditor.isConnected || compact(captionEditor.textContent ?? "") !== compact(combined)) {
      return { ok: false, draftUrl: location.href, detail: "Instagram didn’t keep the caption. Check the draft." };
    }

    return { ok: true, draftUrl: location.href };
  } catch (err) {
    return {
      ok: false,
      draftUrl: location.href,
      detail: err instanceof Error ? err.message : "Couldn’t fill Instagram.",
    };
  }
}

export async function injectRedditMainWorld(payload: ThreadInjectPayload): Promise<InjectResult> {
  const view = document.defaultView;
  const FileCtor = view?.File ?? File;
  const DataTransferCtor = view?.DataTransfer ?? DataTransfer;
  const ClipboardEventCtor = view?.ClipboardEvent ?? ClipboardEvent;
  const EventCtor = view?.Event ?? Event;

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function decodeFile(entry: SerializedFileTransfer): File {
    const bin = atob(entry.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new FileCtor([bytes], entry.name, { type: entry.mime });
  }

  try {
    await sleep(300);
    const signIn = document.querySelector('input[type="password"]') ||
      Array.from(document.querySelectorAll('button, a, [role="button"]')).some((el) =>
        /^(?:log in|sign in|登录|登入)$/i.test((el.textContent ?? "").trim()),
      );
    if (signIn) {
      return { ok: false, code: "not-signed-in", draftUrl: location.href, detail: "Sign in to Reddit and retry." };
    }
    const board = /^\/(r\/[A-Za-z0-9_]+)\/submit\/?$/i.exec(location.pathname)?.[1];
    if (!board || (payload.destinationSubtarget && board.toLowerCase() !== payload.destinationSubtarget.trim().toLowerCase())) {
      return { ok: false, draftUrl: location.href, detail: "Choose the correct subreddit and retry." };
    }
    const modernTitleSection = document.querySelector(
      'faceplate-form-section[name="type"][pattern*="TEXT"]',
    );
    const titleEl =
      modernTitleSection?.querySelector('post-composer-title[name="title"]')?.shadowRoot?.querySelector("textarea") ??
      document.querySelector("faceplate-textarea-input")?.shadowRoot?.querySelector('textarea[id="innerTextArea"]') ??
      document.querySelector('textarea[name="title"], textarea[placeholder*="title" i]');

    if (payload.title && !(titleEl instanceof HTMLTextAreaElement)) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the Reddit title field." };
    }
    if (titleEl instanceof HTMLTextAreaElement && payload.title) {
      titleEl.value = payload.title.slice(0, 300);
      titleEl.dispatchEvent(new EventCtor("input", { bubbles: true }));
      titleEl.dispatchEvent(new EventCtor("change", { bubbles: true }));
    }

    const modernEditor = document
      .querySelector('shreddit-composer[name="body"]')
      ?.querySelector('div[contenteditable="true"]');
    const allEditors = document.querySelectorAll('div[contenteditable="true"]');
    const editor = modernEditor ?? allEditors[allEditors.length - 1];

    if (!(editor instanceof HTMLElement) || !payload.segments.length) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the Reddit post editor." };
    }
    const placeAtEnd = (): void => {
      editor.focus();
      const sel = (view ?? window).getSelection();
      if (!sel) return;
      const range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    };

    for (let i = 0; i < payload.segments.length; i += 1) {
      const seg = payload.segments[i];
      if (!seg) continue;
      const text = i > 0 ? `\n\n${seg.text}` : seg.text;
      if (text.trim().length > 0) {
        placeAtEnd();
        const textDt = new DataTransferCtor();
        textDt.setData("text/plain", text);
        editor.dispatchEvent(
          new ClipboardEventCtor("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: textDt,
          }),
        );
        await sleep(160);
      }
      if (seg.files.length > 0) {
        placeAtEnd();
        const fileDt = new DataTransferCtor();
        for (const f of seg.files) fileDt.items.add(decodeFile(f));
        const ignored = editor.dispatchEvent(
          new ClipboardEventCtor("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: fileDt,
          }),
        );
        if (ignored) return { ok: false, draftUrl: location.href, detail: "Reddit didn’t accept the images." };
        await sleep(240);
      }
    }

    const compact = (text: string): string => text.replace(/\s+/g, "");
    if (!editor.isConnected || compact(editor.textContent ?? "") !== compact(payload.segments.map((s) => s.text).join(""))) {
      return { ok: false, draftUrl: location.href, detail: "Reddit didn’t keep the complete post. Check the draft." };
    }
    return { ok: true, draftUrl: location.href };
  } catch (err) {
    return {
      ok: false,
      draftUrl: location.href,
      detail: err instanceof Error ? err.message : "Couldn’t fill Reddit.",
    };
  }
}

export async function injectSubstackNoteMainWorld(payload: ThreadInjectPayload): Promise<InjectResult> {
  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function decodeFile(entry: SerializedFileTransfer): File {
    const bin = atob(entry.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new File([bytes], entry.name, { type: entry.mime });
  }

  try {
    await sleep(1200);
    const newPostBtn = document.querySelector('button[type="button"][aria-label="New post"]');
    if (newPostBtn instanceof HTMLElement) {
      newPostBtn.click();
      await sleep(700);
    }

    const editor = document.querySelector('div[contenteditable="true"]');
    if (!(editor instanceof HTMLElement)) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the Substack Notes composer." };
    }

    editor.focus();
    const combined = payload.segments.map((s) => s.text).join("\n\n");
    const noteDt = new DataTransfer();
    noteDt.setData("text/plain", combined);
    const pasteEvent = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: noteDt,
    });
    editor.dispatchEvent(pasteEvent);
    await sleep(160);
    const compact = (text: string): string => text.replace(/\s+/g, "");
    if (!editor.isConnected || compact(editor.textContent ?? "") !== compact(combined)) {
      return { ok: false, draftUrl: location.href, detail: "Substack didn’t keep the complete note." };
    }

    const files = payload.segments.flatMap((s) => s.files);
    if (files.length > 0) {
      const fileInput = document.querySelector('input[type="file"][accept*="image"]');
      if (!(fileInput instanceof HTMLInputElement) || fileInput.disabled) {
        return { ok: false, draftUrl: location.href, detail: "Couldn’t attach images to the note." };
      }
      const dt = new DataTransfer();
      for (const f of files) dt.items.add(decodeFile(f));
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
      fileInput.dispatchEvent(new Event("input", { bubbles: true }));
    }

    return { ok: true, draftUrl: location.href };
  } catch (err) {
    return {
      ok: false,
      draftUrl: location.href,
      detail: err instanceof Error ? err.message : "Couldn’t fill Substack Note.",
    };
  }
}

export async function injectYouTubeVideoMainWorld(payload: VideoInjectPayload): Promise<InjectResult> {
  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function decodeFile(entry: SerializedFileTransfer): File {
    const bin = atob(entry.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new File([bytes], entry.name, { type: entry.mime });
  }

  try {
    await sleep(1200);
    const uploadIcon = document.querySelector("ytcp-icon-button#upload-icon");
    if (uploadIcon instanceof HTMLElement) {
      uploadIcon.click();
      await sleep(900);
    }

    const fileInput = document.querySelector('input[type="file"]');
    if (!(fileInput instanceof HTMLInputElement)) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the YouTube upload input." };
    }

    const dt = new DataTransfer();
    dt.items.add(decodeFile(payload.video));
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    fileInput.dispatchEvent(new Event("input", { bubbles: true }));
    await sleep(2500);

    const titleBox = document.querySelector("#title-textarea #textbox");
    if (titleBox instanceof HTMLElement) {
      titleBox.focus();
      const titleDt = new DataTransfer();
      titleDt.setData("text/plain", payload.title);
      const paste = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: titleDt,
      });
      titleBox.dispatchEvent(paste);
    }

    const descBox = document.querySelector("#description-textarea #textbox");
    if (descBox instanceof HTMLElement) {
      descBox.focus();
      const descDt = new DataTransfer();
      descDt.setData("text/plain", payload.description);
      const paste = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: descDt,
      });
      descBox.dispatchEvent(paste);
    }

    if (payload.cover) {
      const coverInput = document.querySelector("input#file-loader.ytcp-thumbnail-uploader");
      if (coverInput instanceof HTMLInputElement) {
        const cdt = new DataTransfer();
        cdt.items.add(decodeFile(payload.cover));
        coverInput.files = cdt.files;
        coverInput.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }

    return { ok: true, draftUrl: location.href };
  } catch (err) {
    return {
      ok: false,
      draftUrl: location.href,
      detail: err instanceof Error ? err.message : "Couldn’t fill YouTube Studio.",
    };
  }
}
