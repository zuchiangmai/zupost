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
    const switcher = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    if (switcher) {
      const m = /@([A-Za-z0-9_]{1,30})/.exec(switcher.textContent ?? "");
      if (m?.[1]) return m[1];
    }
    const profileLink = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    if (profileLink instanceof HTMLAnchorElement) {
      const seg = profileLink.pathname.replace(/^\/+|\/+$/g, "");
      if (seg && !seg.includes("/") && /^[A-Za-z0-9_]{1,30}$/.test(seg)) return seg;
    }
    return "";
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
  if (host.endsWith("medium.com")) {
    const mLink = document.querySelector('a[href^="https://medium.com/@"], a[href^="/@"]');
    if (mLink instanceof HTMLAnchorElement) {
      const m = /\/@([A-Za-z0-9_.-]+)/.exec(mLink.href);
      if (m?.[1]) return m[1];
    }
    return "";
  }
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

export async function injectSubstackArticleMainWorld(payload: ArticleInjectPayload): Promise<InjectResult> {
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

  try {
    const titleEl = await waitForSelector("textarea#post-title, textarea[placeholder*='Title']");
    await sleep(700);
    if (titleEl instanceof HTMLTextAreaElement) {
      titleEl.value = payload.title;
      titleEl.dispatchEvent(new Event("input", { bubbles: true }));
      titleEl.dispatchEvent(new Event("change", { bubbles: true }));
    }

    if (payload.lead) {
      const subtitleEl = document.querySelector("textarea#post-subtitle, textarea[placeholder*='subtitle' i]");
      if (subtitleEl instanceof HTMLTextAreaElement) {
        subtitleEl.value = payload.lead;
        subtitleEl.dispatchEvent(new Event("input", { bubbles: true }));
        subtitleEl.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }

    const editor = await waitForSelector('div[contenteditable="true"]');
    if (editor instanceof HTMLElement) {
      editor.focus();
      const pasteEvent = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: new DataTransfer(),
      });
      pasteEvent.clipboardData?.setData("text/html", payload.htmlContent);
      pasteEvent.clipboardData?.setData("text/plain", payload.plainText);
      editor.dispatchEvent(pasteEvent);
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      editor.dispatchEvent(new Event("change", { bubbles: true }));
    }

    if (payload.cover) {
      const fileInput = document.querySelector("input#cover-file");
      if (fileInput instanceof HTMLInputElement) {
        const dt = new DataTransfer();
        dt.items.add(decodeFile(payload.cover));
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event("change", { bubbles: true }));
        fileInput.dispatchEvent(new Event("input", { bubbles: true }));
      }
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
    await sleep(900);

    if (payload.cover) {
      const fileInput = document.querySelector('input[type="file"][accept*="image"]');
      if (fileInput instanceof HTMLInputElement) {
        const dt = new DataTransfer();
        dt.items.add(decodeFile(payload.cover));
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event("change", { bubbles: true }));
        fileInput.dispatchEvent(new Event("input", { bubbles: true }));
        await sleep(1000);
      }
    }

    const titleEl = document.querySelector(titleSelector);
    if (titleEl instanceof HTMLTextAreaElement || titleEl instanceof HTMLInputElement) {
      titleEl.value = payload.title;
      titleEl.dispatchEvent(new Event("input", { bubbles: true }));
      titleEl.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (titleEl instanceof HTMLElement) {
      titleEl.focus();
      titleEl.textContent = payload.title;
      titleEl.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: payload.title }));
    }

    const editors = Array.from(
      document.querySelectorAll('.ProseMirror, .ql-editor, div[contenteditable="true"]'),
    ).filter((el): el is HTMLElement => el instanceof HTMLElement && el !== titleEl);
    const bodyEl = editors[editors.length - 1];
    if (!bodyEl) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the LinkedIn Article editor." };
    }

    bodyEl.focus();
    const pasteEvent = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: new DataTransfer(),
    });
    pasteEvent.clipboardData?.setData("text/html", payload.htmlContent);
    pasteEvent.clipboardData?.setData("text/plain", payload.plainText);
    bodyEl.dispatchEvent(pasteEvent);
    bodyEl.dispatchEvent(new Event("input", { bubbles: true }));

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
  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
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

  try {
    await waitForSelector("h3[data-testid='editorTitleParagraph'], span.defaultValue.defaultValue--root, div[contenteditable='true']");
    await sleep(800);

    const titleEl = document.querySelector("h3[data-testid='editorTitleParagraph']");
    if (titleEl instanceof HTMLElement && payload.title) {
      const host = titleEl.closest('[contenteditable="true"]');
      const editable = host instanceof HTMLElement ? host : titleEl;
      editable.focus();
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(titleEl);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      document.execCommand("insertText", false, payload.title);
      editable.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: payload.title }));
    }

    const editor = document.querySelector('div[contenteditable="true"]');
    if (!(editor instanceof HTMLElement)) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the Medium editor." };
    }

    editor.focus();
    const paste = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: new DataTransfer(),
    });
    paste.clipboardData?.setData("text/html", payload.htmlContent);
    paste.clipboardData?.setData("text/plain", payload.plainText);
    editor.dispatchEvent(paste);
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    editor.dispatchEvent(new Event("change", { bubbles: true }));

    return { ok: true, draftUrl: location.href };
  } catch (err) {
    return {
      ok: false,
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
    editor.innerText = payload.title ? `${payload.title}\n\n${combined}` : combined;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    editor.dispatchEvent(new Event("change", { bubbles: true }));
    await sleep(400);

    const filesToAttach = payload.deckPdf
      ? [payload.deckPdf]
      : payload.segments.flatMap((s) => s.files).slice(0, 8);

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
      editor.dispatchEvent(pasteEvent);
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

    const dialog = document.querySelector("div[role='dialog']") ?? document.body;
    const editor =
      dialog.querySelector('div[contenteditable="true"][aria-placeholder]') ??
      dialog.querySelector('div[contenteditable="true"]');
    if (!(editor instanceof HTMLElement)) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the Threads composer." };
    }

    editor.click();
    editor.focus();
    const combined = payload.segments.map((s) => s.text).join("\n\n");
    const pasteEvent = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: new DataTransfer(),
    });
    pasteEvent.clipboardData?.setData("text/plain", combined);
    editor.dispatchEvent(pasteEvent);

    const media = payload.segments.flatMap((s) => s.files).slice(0, 10);
    if (media.length > 0) {
      const fileInput = document.querySelector('input[type="file"][accept*="image/"]');
      if (fileInput instanceof HTMLInputElement) {
        const dt = new DataTransfer();
        for (const f of media) dt.items.add(decodeFile(f));
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event("change", { bubbles: true }));
        fileInput.dispatchEvent(new Event("input", { bubbles: true }));
      }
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

    const editor = document.querySelector('div[contenteditable="true"]');
    if (!(editor instanceof HTMLElement)) {
      return { ok: false, draftUrl: location.href, detail: "Couldn’t find the Bluesky composer." };
    }

    editor.focus();
    const first = payload.segments[0]?.text ?? "";
    editor.textContent = first;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    editor.dispatchEvent(new Event("change", { bubbles: true }));

    const files = (payload.segments[0]?.files ?? []).slice(0, 4);
    if (files.length > 0) {
      const fileInput = document.querySelector('input[type="file"][accept*="image"]');
      if (fileInput instanceof HTMLInputElement) {
        const dt = new DataTransfer();
        for (const f of files) dt.items.add(decodeFile(f));
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event("change", { bubbles: true }));
        fileInput.dispatchEvent(new Event("input", { bubbles: true }));
      }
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

    for (let i = 0; i < payload.segments.length; i += 1) {
      const seg = payload.segments[i];
      if (!seg) continue;
      if (i > 0) {
        const dialogScope = document.querySelector('div[role="dialog"]') ?? document;
        const addBtn = Array.from(dialogScope.querySelectorAll("button")).find((btn) => {
          const label = `${btn.getAttribute("aria-label") ?? ""} ${btn.getAttribute("title") ?? ""} ${btn.textContent ?? ""}`.trim();
          if (/^(cast|publish|post|schedule|cancel|close)$/i.test(label)) return false;
          return /add cast|add another|reply|thread/i.test(label) || label === "+";
        });
        if (addBtn instanceof HTMLElement) {
          addBtn.click();
          await sleep(450);
        }
        root = document.querySelector('div[role="dialog"]') ?? document;
        editors = listEditors(root);
      }
      const targetEditor = editors[Math.min(i, editors.length - 1)];
      if (!targetEditor) break;
      writeEditorText(targetEditor, seg.text);

      const files = seg.files.slice(0, 2);
      if (files.length > 0) {
        const scope = document.querySelector('div[role="dialog"]') ?? document;
        const inputs = Array.from(scope.querySelectorAll('input[type="file"]')).filter(
          (el): el is HTMLInputElement =>
            el instanceof HTMLInputElement && (!el.accept || el.accept.includes("image") || el.accept.includes("*")),
        );
        const fileInput = inputs[Math.min(i, Math.max(0, inputs.length - 1))];
        if (fileInput) {
          const dt = new DataTransfer();
          for (const f of files) dt.items.add(decodeFile(f));
          fileInput.files = dt.files;
          fileInput.dispatchEvent(new Event("change", { bubbles: true }));
          fileInput.dispatchEvent(new Event("input", { bubbles: true }));
          await sleep(450);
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

    const files = payload.segments.flatMap((s) => s.files).slice(0, 10);
    const fileInput = document.querySelector('input[type="file"]');
    if (fileInput instanceof HTMLInputElement && files.length > 0) {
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
    }

    const captionEditors = document.querySelectorAll(
      'div[contenteditable="true"][role="textbox"][data-lexical-editor="true"]',
    );
    const captionEditor = captionEditors[captionEditors.length - 1];
    if (captionEditor instanceof HTMLElement) {
      captionEditor.focus();
      const combined = payload.segments.map((s) => s.text).join("\n\n");
      const pasteEvent = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: new DataTransfer(),
      });
      pasteEvent.clipboardData?.setData("text/plain", combined);
      captionEditor.dispatchEvent(pasteEvent);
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
    const modernTitleSection = document.querySelector(
      'faceplate-form-section[name="type"][pattern*="TEXT"]',
    );
    const titleEl =
      modernTitleSection?.querySelector('post-composer-title[name="title"]')?.shadowRoot?.querySelector("textarea") ??
      document.querySelector("faceplate-textarea-input")?.shadowRoot?.querySelector('textarea[id="innerTextArea"]');

    if (titleEl instanceof HTMLTextAreaElement && payload.title) {
      titleEl.value = payload.title.slice(0, 300);
      titleEl.dispatchEvent(new Event("input", { bubbles: true }));
      titleEl.dispatchEvent(new Event("change", { bubbles: true }));
    }

    const modernEditor = document
      .querySelector('shreddit-composer[name="body"]')
      ?.querySelector('div[contenteditable="true"]');
    const allEditors = document.querySelectorAll('div[contenteditable="true"]');
    const editor = modernEditor ?? allEditors[allEditors.length - 1];

    if (editor instanceof HTMLElement) {
      editor.focus();
      const files = payload.segments.flatMap((s) => s.files);
      if (files.length > 0) {
        const dt = new DataTransfer();
        for (const f of files) dt.items.add(decodeFile(f));
        editor.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
        await sleep(800);
      }
      const combined = payload.segments.map((s) => s.text).join("\n\n");
      const pasteEvent = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: new DataTransfer(),
      });
      pasteEvent.clipboardData?.setData("text/plain", combined);
      editor.dispatchEvent(pasteEvent);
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
    const pasteEvent = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: new DataTransfer(),
    });
    pasteEvent.clipboardData?.setData("text/plain", combined);
    editor.dispatchEvent(pasteEvent);

    const files = payload.segments.flatMap((s) => s.files);
    if (files.length > 0) {
      const fileInput = document.querySelector('input[type="file"][accept*="image/*"]');
      if (fileInput instanceof HTMLInputElement) {
        const dt = new DataTransfer();
        for (const f of files) dt.items.add(decodeFile(f));
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event("change", { bubbles: true }));
        fileInput.dispatchEvent(new Event("input", { bubbles: true }));
      }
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
      const paste = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: new DataTransfer(),
      });
      paste.clipboardData?.setData("text/plain", payload.title);
      titleBox.dispatchEvent(paste);
    }

    const descBox = document.querySelector("#description-textarea #textbox");
    if (descBox instanceof HTMLElement) {
      descBox.focus();
      const paste = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: new DataTransfer(),
      });
      paste.clipboardData?.setData("text/plain", payload.description);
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
