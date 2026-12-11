import { createPdfWorker, type PdfAnswer, type PdfAsk, type PdfHello } from "./pdf-worker.ts";

export interface OpenedDeckSlides {
  readonly count: number;
  readonly ratio: number;
  readonly slideTexts: ReadonlyMap<number, string>;
  ensureSlideTexts?(maxPages?: number): Promise<ReadonlyMap<number, string>>;
  prefetch?(pages: readonly number[], width?: number): void;
  drawToCanvas(page: number, canvas: HTMLCanvasElement, width: number): Promise<void>;
  renderSlideJpeg(
    page: number,
    width?: number,
  ): Promise<{ readonly bytes: Uint8Array; readonly width: number; readonly height: number } | undefined>;
  close(): void;
}

type El = Record<string, unknown>;

const PT = 4 / 3;
const HEX_COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\))$/i;

const num = (v: unknown, d = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
const colorOf = (v: unknown, fallback = ""): string => (typeof v === "string" && HEX_COLOR.test(v.trim()) ? v.trim() : fallback);

function isRecord(v: unknown): v is El {
  return typeof v === "object" && v !== null;
}

const plainHtml = (html: unknown): string =>
  String(html ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li)>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();

function extractPptxSlideText(slide: El | undefined): string {
  if (!slide) return "";
  const out: string[] = [];
  const walk = (e: El | undefined, depth = 0): void => {
    if (!e || depth > 8) return;
    if (typeof e.content === "string") {
      const t = plainHtml(e.content);
      if (t) out.push(t);
    }
    if (Array.isArray(e.data)) {
      for (const row of e.data) {
        if (!Array.isArray(row)) continue;
        for (const cell of row) {
          if (isRecord(cell) && typeof cell.text === "string") {
            const t = plainHtml(cell.text);
            if (t) out.push(t);
          }
        }
      }
    }
    if (Array.isArray(e.elements)) {
      for (const child of e.elements) {
        if (isRecord(child)) walk(child, depth + 1);
      }
    }
  };
  const layoutEls = Array.isArray(slide.layoutElements) ? slide.layoutElements : [];
  const els = Array.isArray(slide.elements) ? slide.elements : [];
  for (const raw of [...layoutEls, ...els]) {
    if (isRecord(raw)) walk(raw);
  }
  return out.join("\n").slice(0, 10_000);
}

function loadDataImg(src: string): Promise<HTMLImageElement | null> {
  if (typeof Image === "undefined" || !src.startsWith("data:image/")) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function drawPptxSlideToCanvas(slide: El | undefined, size: El, canvas: HTMLCanvasElement, targetWidth: number): Promise<void> {
  const baseW = Math.max(100, num(size.width, 960) * PT);
  const baseH = Math.max(100, num(size.height, 540) * PT);
  const scale = targetWidth / baseW;
  const outW = Math.max(1, Math.round(targetWidth));
  const outH = Math.max(1, Math.round(baseH * scale));
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const fill = isRecord(slide?.fill) ? slide.fill : undefined;
  const fillVal = isRecord(fill?.value) ? fill.value : undefined;
  const firstGradColor =
    Array.isArray(fillVal?.colors) && isRecord(fillVal.colors[0]) ? fillVal.colors[0].color : undefined;
  const bg =
    fill?.type === "color"
      ? colorOf(fill.value, "#FAF9F5")
      : fill?.type === "gradient"
        ? colorOf(firstGradColor, "#FAF9F5")
        : "#FAF9F5";
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, outW, outH);

  if (fill?.type === "image" && fillVal) {
    const b64 = typeof fillVal.base64 === "string" ? fillVal.base64 : typeof fillVal.picBase64 === "string" ? fillVal.picBase64 : "";
    const bgImg = b64 ? await loadDataImg(b64) : null;
    if (bgImg) ctx.drawImage(bgImg, 0, 0, outW, outH);
  }

  const drawElement = async (e: El, ox = 0, oy = 0, depth = 0): Promise<void> => {
    if (depth > 6) return;
    const x = (ox + num(e.left)) * PT * scale;
    const y = (oy + num(e.top)) * PT * scale;
    const w = Math.max(0, num(e.width) * PT * scale);
    const h = Math.max(0, num(e.height) * PT * scale);
    const type = String(e.type ?? "");

    if (type === "group" && Array.isArray(e.elements)) {
      for (const child of e.elements) {
        if (isRecord(child)) await drawElement(child, ox + num(e.left), oy + num(e.top), depth + 1);
      }
      return;
    }

    if (type === "image" && typeof e.src === "string") {
      const img = await loadDataImg(e.src);
      if (img && w > 0 && h > 0) ctx.drawImage(img, x, y, w, h);
      return;
    }

    const ef = isRecord(e.fill) ? e.fill : undefined;
    const shapeFill = ef?.type === "color" ? colorOf(ef.value) : "";
    if (shapeFill && w > 0 && h > 0) {
      ctx.fillStyle = shapeFill;
      ctx.fillRect(x, y, w, h);
    }
    const bw = num(e.borderWidth);
    const bc = colorOf(e.borderColor);
    if (bw > 0 && bc && w > 0 && h > 0) {
      ctx.strokeStyle = bc;
      ctx.lineWidth = Math.max(1, bw * scale);
      ctx.strokeRect(x, y, w, h);
    }

    if (typeof e.content === "string" && w > 12) {
      const rawText = plainHtml(e.content);
      if (rawText) {
        const fontMatch = /font-size\s*:\s*([\d.]+)\s*(pt|px)/i.exec(e.content);
        const rawSize = fontMatch ? Number.parseFloat(fontMatch[1] ?? "18") : 18;
        const unit = (fontMatch?.[2] ?? "pt").toLowerCase();
        const pxSize = Math.max(12, Math.round((unit === "pt" ? rawSize * PT : rawSize) * scale));
        const colorMatch = /color\s*:\s*(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\))/i.exec(e.content);
        ctx.fillStyle = colorMatch?.[1] ?? "#171C23";
        ctx.font = `600 ${pxSize}px -apple-system, BlinkMacSystemFont, "Inter", "PingFang SC", sans-serif`;
        const pad = Math.round(8 * scale);
        const maxLineW = Math.max(20, w - pad * 2);
        const lineH = Math.round(pxSize * 1.38);
        let cy = y + pad + pxSize;
        for (const para of rawText.split("\n")) {
          let line = "";
          for (const ch of para) {
            const cand = line + ch;
            if (ctx.measureText(cand).width > maxLineW && line) {
              if (cy <= y + h + lineH) ctx.fillText(line, x + pad, cy);
              cy += lineH;
              line = ch;
            } else {
              line = cand;
            }
          }
          if (line && cy <= y + h + lineH) {
            ctx.fillText(line, x + pad, cy);
            cy += lineH;
          }
        }
      }
    }
  };

  const layoutEls = Array.isArray(slide?.layoutElements) ? slide.layoutElements : [];
  const els = Array.isArray(slide?.elements) ? slide.elements : [];
  for (const raw of [...layoutEls, ...els]) {
    if (isRecord(raw)) await drawElement(raw);
  }
}

async function canvasToJpegBytes(canvas: HTMLCanvasElement): Promise<Uint8Array | undefined> {
  if (typeof canvas.toBlob !== "function") return undefined;
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), "image/jpeg", 0.9));
  if (!blob) return undefined;
  return new Uint8Array(await blob.arrayBuffer());
}

async function openPdfDeckSlidesWorker(bytes: Uint8Array): Promise<OpenedDeckSlides> {
  const worker = createPdfWorker();
  const channel = new MessageChannel();
  const port = channel.port1;
  const waiting = new Map<number, { ok(a: PdfAnswer): void; no(e: Error): void; timer: ReturnType<typeof setTimeout> }>();
  let next = 0;
  let closed = false;
  const failAll = (e: Error): void => {
    for (const w of waiting.values()) {
      clearTimeout(w.timer);
      w.no(e);
    }
    waiting.clear();
  };
  port.onmessage = (ev: MessageEvent<PdfAnswer>) => {
    const a = ev.data;
    const w = waiting.get(a.id);
    if (!w) return;
    clearTimeout(w.timer);
    waiting.delete(a.id);
    if (a.kind === "failed") w.no(new Error(a.message));
    else w.ok(a);
  };
  port.onmessageerror = () => failAll(new Error("PDF worker message error"));
  worker.addEventListener("error", () => failAll(new Error("PDF worker failed")));
  const hello: PdfHello = { port: channel.port2 };
  worker.postMessage(hello, [channel.port2]);

  const ask = (make: (id: number) => PdfAsk, transfer: Transferable[] = [], timeoutMs = 8_000): Promise<PdfAnswer> =>
    new Promise((ok, no) => {
      if (closed) return no(new Error("PDF closed"));
      const id = next++;
      const timer = setTimeout(() => {
        if (!waiting.has(id)) return;
        waiting.delete(id);
        no(new Error("PDF worker timed out"));
      }, timeoutMs);
      waiting.set(id, { ok, no, timer });
      port.postMessage(make(id), transfer);
    });

  const MAX_CACHED_BITMAPS = 24;
  const bitmapCache = new Map<number, ImageBitmap>();
  const inflightDraws = new Map<number, Promise<ImageBitmap | undefined>>();
  const prefetchQueue: number[] = [];
  let prefetchTargetWidth = 920;
  let prefetchRunning = false;
  let activeDraws = 0;

  const computeRenderWidth = (width: number): number => {
    const dpr = Math.min(1.5, globalThis.devicePixelRatio || 1);
    return Math.min(1280, Math.max(320, Math.round(width * dpr)));
  };

  const storeCachedBitmap = (idx: number, bitmap: ImageBitmap): ImageBitmap => {
    const prev = bitmapCache.get(idx);
    if (prev && prev !== bitmap) {
      prev.close();
    }
    bitmapCache.delete(idx);
    bitmapCache.set(idx, bitmap);
    while (bitmapCache.size > MAX_CACHED_BITMAPS) {
      const oldestKey = bitmapCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = bitmapCache.get(oldestKey);
      bitmapCache.delete(oldestKey);
      oldest?.close();
    }
    return bitmap;
  };

  const getCachedBitmap = (idx: number): ImageBitmap | undefined => {
    const hit = bitmapCache.get(idx);
    if (!hit) return undefined;
    bitmapCache.delete(idx);
    bitmapCache.set(idx, hit);
    return hit;
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    prefetchQueue.length = 0;
    for (const bmp of bitmapCache.values()) {
      bmp.close();
    }
    bitmapCache.clear();
    inflightDraws.clear();
    failAll(new Error("PDF closed"));
    port.close();
    worker.terminate();
  };

  const copy = bytes.slice();
  const opened = await ask((id) => ({ id, op: "open", bytes: copy }), [copy.buffer], 15_000).catch((err: unknown) => {
    close();
    throw err;
  });
  if (opened.kind !== "opened") {
    close();
    throw new Error("PDF could not be opened");
  }

  const renderPageBitmap = (idx: number, width: number): Promise<ImageBitmap | undefined> => {
    const hit = getCachedBitmap(idx);
    if (hit) return Promise.resolve(hit);
    const pending = inflightDraws.get(idx);
    if (pending) return pending;
    const renderW = computeRenderWidth(width);
    const task = ask((id) => ({ id, op: "draw", page: idx, width: renderW }), [], 12_000)
      .then((ans) => {
        if (closed) {
          if (ans.kind === "drawn") ans.bitmap.close();
          return undefined;
        }
        if (ans.kind !== "drawn") return undefined;
        return storeCachedBitmap(idx, ans.bitmap);
      })
      .catch(() => undefined)
      .finally(() => {
        inflightDraws.delete(idx);
      });
    inflightDraws.set(idx, task);
    return task;
  };

  const drainPrefetch = (): void => {
    if (prefetchRunning || closed || activeDraws > 0) return;
    if (prefetchQueue.length === 0) return;
    prefetchRunning = true;
    void (async () => {
      try {
        while (!closed && activeDraws === 0 && prefetchQueue.length > 0) {
          const nextIdx = prefetchQueue.shift();
          if (nextIdx === undefined) break;
          if (bitmapCache.has(nextIdx) || inflightDraws.has(nextIdx)) continue;
          await renderPageBitmap(nextIdx, prefetchTargetWidth);
        }
      } finally {
        prefetchRunning = false;
        if (!closed && activeDraws === 0 && prefetchQueue.length > 0) {
          drainPrefetch();
        }
      }
    })();
  };

  const prefetch = (pages: readonly number[], width = 920): void => {
    if (closed) return;
    prefetchTargetWidth = width;
    const normalized: number[] = [];
    for (const p of pages) {
      const idx = p - 1;
      if (idx < 0 || idx >= opened.count) continue;
      if (bitmapCache.has(idx) || inflightDraws.has(idx) || normalized.includes(idx)) continue;
      normalized.push(idx);
    }
    if (normalized.length === 0) return;
    for (let i = normalized.length - 1; i >= 0; i -= 1) {
      const idx = normalized[i];
      if (idx === undefined) continue;
      const existingAt = prefetchQueue.indexOf(idx);
      if (existingAt >= 0) prefetchQueue.splice(existingAt, 1);
      prefetchQueue.unshift(idx);
    }
    if (prefetchQueue.length > 16) {
      prefetchQueue.length = 16;
    }
    drainPrefetch();
  };

  const slideTexts = new Map<number, string>();
  let textTask: Promise<ReadonlyMap<number, string>> | null = null;
  const ensureSlideTexts = (maxPages = 30): Promise<ReadonlyMap<number, string>> => {
    if (textTask) return textTask;
    textTask = (async () => {
      const textLimit = Math.min(opened.count, maxPages);
      for (let start = 0; start < textLimit; start += 6) {
        if (closed) break;
        const batch = Array.from({ length: Math.min(6, textLimit - start) }, (_, offset) => start + offset);
        const answers = await Promise.all(
          batch.map((pageIdx) => ask((id) => ({ id, op: "text", page: pageIdx }), [], 4_000).catch(() => undefined)),
        );
        for (let j = 0; j < batch.length; j++) {
          const ans = answers[j];
          const pageIdx = batch[j];
          if (pageIdx !== undefined && ans?.kind === "text" && ans.text.trim()) {
            slideTexts.set(pageIdx + 1, ans.text.trim());
          }
        }
      }
      return slideTexts;
    })();
    return textTask;
  };

  const ratio = opened.width > 0 ? opened.height / opened.width : 9 / 16;

  return {
    count: opened.count,
    ratio,
    slideTexts,
    ensureSlideTexts,
    prefetch,
    async drawToCanvas(page, canvas, width) {
      const idx = Math.max(0, Math.min(opened.count - 1, page - 1));
      const cached = getCachedBitmap(idx);
      if (cached) {
        canvas.width = cached.width;
        canvas.height = cached.height;
        const ctx = canvas.getContext("2d");
        ctx?.drawImage(cached, 0, 0);
        return;
      }
      activeDraws += 1;
      try {
        const bitmap = await renderPageBitmap(idx, width);
        if (!bitmap || closed) return;
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d");
        ctx?.drawImage(bitmap, 0, 0);
      } finally {
        activeDraws = Math.max(0, activeDraws - 1);
        if (activeDraws === 0 && prefetchQueue.length > 0) {
          drainPrefetch();
        }
      }
    },
    async renderSlideJpeg(page, width = 1600) {
      const idx = Math.max(0, Math.min(opened.count - 1, page - 1));
      const ans = await ask((id) => ({ id, op: "jpeg", page: idx, width }), [], 12_000);
      if (ans.kind !== "jpeg") return undefined;
      return { bytes: ans.bytes, width: ans.width, height: ans.height };
    },
    close,
  };
}

async function openPdfDeckSlidesDirect(bytes: Uint8Array): Promise<OpenedDeckSlides> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  if (!pdfjs.GlobalWorkerOptions.workerPort && typeof Worker !== "undefined") {
    pdfjs.GlobalWorkerOptions.workerPort = createPdfWorker();
  }
  const initOptions = {
    data: bytes.slice(),
    isEvalSupported: false,
    enableXfa: false,
    disableAutoFetch: true,
    disableFontFace: true,
  };
  const task = pdfjs.getDocument(initOptions as Parameters<typeof pdfjs.getDocument>[0]);
  const doc = await task.promise;
  const firstPage = await doc.getPage(1);
  const firstViewport = firstPage.getViewport({ scale: 1 });
  const ratio = firstViewport.width > 0 ? firstViewport.height / firstViewport.width : 9 / 16;
  const slideTexts = new Map<number, string>();
  let textTask: Promise<ReadonlyMap<number, string>> | null = null;
  const ensureSlideTexts = (maxPages = 30): Promise<ReadonlyMap<number, string>> => {
    if (textTask) return textTask;
    textTask = (async () => {
      const textLimit = Math.min(doc.numPages, maxPages);
      for (let p = 1; p <= textLimit; p++) {
        const pg = p === 1 ? firstPage : await doc.getPage(p);
        const content = await pg.getTextContent().catch(() => undefined);
        if (content) {
          const line = content.items
            .map((it) => ("str" in it && typeof it.str === "string" ? it.str : ""))
            .join(" ")
            .replace(/\s+/g, " ")
            .trim();
          if (line) slideTexts.set(p, line.slice(0, 20_000));
        }
      }
      return slideTexts;
    })();
    return textTask;
  };
  const renderPageToCanvas = async (page: number, canvas: HTMLCanvasElement, targetWidth: number): Promise<void> => {
    const clamped = Math.max(1, Math.min(doc.numPages, page));
    const pg = clamped === 1 ? firstPage : await doc.getPage(clamped);
    const v1 = pg.getViewport({ scale: 1 });
    const vp = pg.getViewport({ scale: Math.max(200, targetWidth) / Math.max(1, v1.width) });
    canvas.width = Math.max(1, Math.floor(vp.width));
    canvas.height = Math.max(1, Math.floor(vp.height));
    await pg.render({ canvas, viewport: vp, annotationMode: pdfjs.AnnotationMode.DISABLE }).promise;
  };
  return {
    count: doc.numPages,
    ratio,
    slideTexts,
    ensureSlideTexts,
    async drawToCanvas(page, canvas, width) {
      const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
      await renderPageToCanvas(page, canvas, Math.round(width * dpr));
    },
    async renderSlideJpeg(page, width = 1600) {
      if (typeof document === "undefined") return undefined;
      const canvas = document.createElement("canvas");
      await renderPageToCanvas(page, canvas, width);
      const jpeg = await canvasToJpegBytes(canvas);
      if (!jpeg) return undefined;
      return { bytes: jpeg, width: canvas.width, height: canvas.height };
    },
    close() {
      void task.destroy().catch(() => {});
    },
  };
}

async function openPdfDeckSlides(bytes: Uint8Array): Promise<OpenedDeckSlides> {
  if (typeof Worker !== "undefined") {
    try {
      return await openPdfDeckSlidesWorker(bytes);
    } catch {}
  }
  return openPdfDeckSlidesDirect(bytes);
}

function isPdfMagic(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46
  );
}

function isZipMagic(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

async function openPptxDeckSlides(bytes: Uint8Array): Promise<OpenedDeckSlides> {
  const { parse } = await import("pptxtojson");
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const rawJson: unknown = await parse(copy.buffer, { imageMode: "base64", videoMode: "none", audioMode: "none" });
  const json: El = isRecord(rawJson) ? rawJson : {};
  const size: El = isRecord(json.size) ? json.size : { width: 960, height: 540 };
  const slides: El[] = Array.isArray(json.slides) ? json.slides.filter(isRecord) : [];
  const slideTexts = new Map<number, string>();
  for (let i = 0; i < slides.length; i++) {
    const t = extractPptxSlideText(slides[i]);
    if (t) slideTexts.set(i + 1, t);
  }
  const ratio = num(size.height, 540) / Math.max(1, num(size.width, 960));

  return {
    count: Math.max(1, slides.length),
    ratio,
    slideTexts,
    ensureSlideTexts: async () => slideTexts,
    async drawToCanvas(page, canvas, width) {
      const idx = Math.max(0, Math.min(slides.length - 1, page - 1));
      await drawPptxSlideToCanvas(slides[idx], size, canvas, width);
    },
    async renderSlideJpeg(page, width = 1600) {
      if (typeof document === "undefined") return undefined;
      const idx = Math.max(0, Math.min(slides.length - 1, page - 1));
      const canvas = document.createElement("canvas");
      await drawPptxSlideToCanvas(slides[idx], size, canvas, width);
      const jpeg = await canvasToJpegBytes(canvas);
      if (!jpeg) return undefined;
      return { bytes: jpeg, width: canvas.width, height: canvas.height };
    },
    close() {},
  };
}

export async function openDeckSlides(bytes: Uint8Array, mime: string): Promise<OpenedDeckSlides | undefined> {
  if (typeof window === "undefined") return undefined;
  const lower = mime.trim().toLowerCase();
  try {
    if (lower.includes("pdf") || isPdfMagic(bytes)) {
      return await openPdfDeckSlides(bytes);
    }
    if (lower.includes("presentation") || lower.includes("powerpoint") || lower.endsWith("pptx") || isZipMagic(bytes)) {
      return await openPptxDeckSlides(bytes);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

const MAX_CACHED_OPENED_DECKS = 6;
const openedDeckLru = new Map<string, OpenedDeckSlides>();
const inflightDeckOpens = new Map<string, Promise<OpenedDeckSlides | undefined>>();

export function peekCachedDeckSlides(cid: string): OpenedDeckSlides | undefined {
  if (!cid) return undefined;
  const hit = openedDeckLru.get(cid);
  if (!hit) return undefined;
  openedDeckLru.delete(cid);
  openedDeckLru.set(cid, hit);
  return hit;
}

export function evictCachedDeckSlides(cid: string): void {
  const hit = openedDeckLru.get(cid);
  if (hit) {
    openedDeckLru.delete(cid);
    hit.close();
  }
}

export async function acquireCachedDeckSlides(
  cid: string,
  mime: string,
  loadBytes: () => Promise<Uint8Array | undefined>,
): Promise<OpenedDeckSlides | undefined> {
  if (!cid) return undefined;
  const cached = peekCachedDeckSlides(cid);
  if (cached) return cached;
  const pending = inflightDeckOpens.get(cid);
  if (pending) return pending;

  const task = (async (): Promise<OpenedDeckSlides | undefined> => {
    const bytes = await loadBytes().catch(() => undefined);
    if (!bytes || bytes.byteLength === 0) return undefined;
    const opened = await openDeckSlides(bytes, mime);
    if (!opened) return undefined;
    openedDeckLru.set(cid, opened);
    while (openedDeckLru.size > MAX_CACHED_OPENED_DECKS) {
      const oldestKey = openedDeckLru.keys().next().value;
      if (!oldestKey) break;
      const oldest = openedDeckLru.get(oldestKey);
      openedDeckLru.delete(oldestKey);
      oldest?.close();
    }
    return opened;
  })();

  inflightDeckOpens.set(cid, task);
  try {
    return await task;
  } finally {
    inflightDeckOpens.delete(cid);
  }
}
