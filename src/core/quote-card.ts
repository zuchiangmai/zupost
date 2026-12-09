import type { AssetRef, TapeQuoteItem } from "../contracts/composer.ts";

export async function renderQuoteCardAsset(input: {
  readonly quote: TapeQuoteItem;
  readonly eventTitle: string;
  readonly fromRef: string;
}): Promise<AssetRef> {
  const width = 1080;
  const height = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Couldn’t initialize canvas.");
  }

  ctx.fillStyle = "#f7f6f2";
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = "#dfddd5";
  ctx.lineWidth = 4;
  ctx.strokeRect(56, 56, width - 112, height - 112);

  ctx.fillStyle = "#256396";
  ctx.fillRect(104, 116, 22, 22);

  ctx.fillStyle = "#525e68";
  ctx.font = "600 30px system-ui, -apple-system, sans-serif";
  ctx.fillText(`ZuChiangMai · ${input.eventTitle}`, 144, 138);

  ctx.fillStyle = "#14202b";
  ctx.font = "600 54px Georgia, serif";
  const words = `“${input.quote.text}”`.split(/\s+/);
  let line = "";
  let y = 320;
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width > width - 220) {
      ctx.fillText(line, 108, y);
      line = word;
      y += 76;
    } else {
      line = candidate;
    }
  }
  if (line) {
    ctx.fillText(line, 108, y);
  }

  ctx.fillStyle = "#256396";
  for (let i = 0; i < 36; i += 1) {
    const barH = 18 + Math.round(Math.abs(Math.sin(i * 0.55)) * 54);
    ctx.fillRect(108 + i * 24, 1060 - barH / 2, 10, barH);
  }

  const clock = input.quote.timeLabel ?? "";
  const cite = [input.quote.speaker, clock].filter(Boolean).join(" · ");
  ctx.fillStyle = "#14202b";
  ctx.font = "600 34px system-ui, -apple-system, sans-serif";
  ctx.fillText(cite, 108, 1188);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn’t encode Quote Card."))), "image/png");
  });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const cid = `quote-card-${Date.now()}`;

  return {
    cid,
    name: `${cid}.png`,
    mime: "image/png",
    size: bytes.byteLength,
    width,
    height,
    origin: "archive",
    fromRef: input.fromRef,
    credit: cite,
    source: { kind: "inline", bytes },
    aspectCrops: {
      "4:5": { kind: "inline", bytes },
    },
  };
}
