import type { ArticleWork, AssetRef, ChannelOverride, PublishJob, PublishWork, ShortSegment } from "../contracts/composer.ts";
import { fetchCityBlobBytes, localMediaCacheUrl, readLocalMediaObjectUrl, storeLocalMediaBytes } from "./pol-bridge.ts";

export function isSlideVector(asset: AssetRef): boolean {
  return /^image\/svg\+xml/i.test(asset.mime) ||
    (asset.source.kind === "url" && /^data:image\/svg\+xml/i.test(asset.source.url));
}

function renderedSlide(asset: AssetRef, slide: AssetRef): AssetRef {
  const { aspectCrops, ...original } = asset;
  const { cid, name, mime, source, size, width, height } = slide;
  return {
    ...original, cid, name, mime, source, size,
    ...(width ? { width } : {}), ...(height ? { height } : {}),
  };
}

const preparing = new Map<string, Promise<AssetRef>>();

export async function renderSlideImage(asset: AssetRef, cityHost: string): Promise<AssetRef> {
  const existing = preparing.get(asset.cid);
  if (existing) return renderedSlide(asset, await existing);
  const render = async (): Promise<AssetRef> => {
    const cid = "local-slide-png-" + asset.cid;
    const cached = await readLocalMediaObjectUrl(cid);
    const input = cached ?? (asset.source.kind === "url" && asset.source.url.startsWith("data:image/svg+xml")
      ? asset.source.url
      : undefined);
    const bytes = input ? undefined : asset.source.kind === "inline"
      ? asset.source.bytes : await fetchCityBlobBytes(asset.cid, asset.mime, cityHost);
    if (!input && !bytes?.length) throw new Error("Slide data unavailable.");
    const src = input ?? URL.createObjectURL(new Blob([Uint8Array.from(bytes ?? [])], { type: "image/svg+xml" }));
    try {
      const picture = new Image();
      picture.src = src;
      await picture.decode();
      const { naturalWidth, naturalHeight } = picture;
      if (!naturalWidth || !naturalHeight) throw new Error("Slide dimensions unavailable.");
      const scale = Math.min(1, 2400 / Math.max(naturalWidth, naturalHeight));
      const width = Math.max(1, Math.round(naturalWidth * scale));
      const height = Math.max(1, Math.round(naturalHeight * scale));
      let size = asset.size;
      if (!cached) {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Slide rendering unavailable.");
        ctx.drawImage(picture, 0, 0, width, height);
        const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
        if (!blob) throw new Error("Slide rendering failed.");
        size = blob.size;
        await storeLocalMediaBytes(cid, new Uint8Array(await blob.arrayBuffer()), "image/png");
      }
      const { aspectCrops, ...original } = asset;
      return {
        ...original, cid, width, height, size, mime: "image/png", origin: "local",
        name: asset.name.replace(/\.[^.]+$/, "") + ".png",
        source: { kind: "url", url: localMediaCacheUrl(cid) },
      };
    } finally {
      if (!input) URL.revokeObjectURL(src);
    }
  };
  const pending = render();
  preparing.set(asset.cid, pending);
  try {
    return await pending;
  } finally {
    preparing.delete(asset.cid);
  }
}

export async function prepareSlideImages(
  job: PublishJob,
  convert: (asset: AssetRef, cityHost: string) => Promise<AssetRef> = renderSlideImage,
): Promise<PublishJob> {
  const cached = new Map<string, Promise<AssetRef>>();
  function image(asset: AssetRef): Promise<AssetRef> {
    if (!isSlideVector(asset)) return Promise.resolve(asset);
    const pending = cached.get(asset.cid);
    if (pending) return pending.then((slide) => renderedSlide(asset, slide));
    const task = convert(asset, job.cityHost);
    cached.set(asset.cid, task);
    return task;
  }
  const images = (assets: readonly AssetRef[]) => Promise.all(assets.map(image));
  const segments = (parts: readonly ShortSegment[]) => Promise.all(parts.map(async (part) => ({
    ...part, media: await images(part.media),
  })));
  async function article(work: ArticleWork): Promise<ArticleWork> {
    return {
      ...work,
      ...(work.cover ? { cover: await image(work.cover) } : {}),
      figures: await Promise.all(work.figures.map(async (figure) => ({
        ...figure,
        asset: await image(figure.asset),
        ...(figure.gallery ? { gallery: await images(figure.gallery) } : {}),
      }))),
      ...(work.shortSegments ? { shortSegments: await segments(work.shortSegments) } : {}),
      ...(work.deckSections ? {
        deckSections: await Promise.all(work.deckSections.map(async (section) => {
          const mapped = section.imageCid ? await cached.get(section.imageCid) : undefined;
          return mapped ? { ...section, imageCid: mapped.cid, imageMime: mapped.mime } : section;
        })),
      } : {}),
    };
  }
  async function prepare(work: PublishWork): Promise<PublishWork> {
    switch (work.kind) {
      case "article": return article(work);
      case "short": return {
        ...work,
        segments: await segments(work.segments),
        ...(work.pairedArticle ? { pairedArticle: await article(work.pairedArticle) } : {}),
      };
      case "video": return {
        ...work,
        ...(work.coverVertical ? { coverVertical: await image(work.coverVertical) } : {}),
        ...(work.coverHorizontal ? { coverHorizontal: await image(work.coverHorizontal) } : {}),
      };
      case "audio": return { ...work, ...(work.cover ? { cover: await image(work.cover) } : {}) };
    }
  }
  const work = await prepare(job.work);
  const targets = await Promise.all(job.targets.map(async (target) => target.edition ? {
    ...target,
    edition: { ...target.edition, work: await article(target.edition.work) },
  } : target));
  const overrides: Record<string, ChannelOverride> = {};
  for (const [channel, entry] of Object.entries(job.overrides ?? {})) {
    if (!entry) continue;
    overrides[channel] = {
      ...entry,
      ...(entry.extraAssets ? { extraAssets: await images(entry.extraAssets) } : {}),
      ...(entry.segments ? { segments: await segments(entry.segments) } : {}),
      ...(entry.excludedCids ? { excludedCids: await Promise.all(entry.excludedCids.map(async (cid) =>
        (await cached.get(cid))?.cid ?? cid)) } : {}),
    };
  }
  return { ...job, work, targets, ...(job.overrides ? { overrides } : {}) };
}
