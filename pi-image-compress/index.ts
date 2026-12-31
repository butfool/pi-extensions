import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { ImageContent } from "@earendil-works/pi-ai";
import sharp, { type Metadata, type Sharp, type WebpOptions } from "sharp";

// 扩展是唯一的图片编码器：settings.json 里 images.autoResize 已关闭，
// 因此 pi 不做任何缩放与编码，原始字节直接到这里。
export const MAX_WIDTH = 1536;
export const MAX_HEIGHT = 2048;

// base64 长度上限。代理侧 client_max_body_size 是 10M，单幅压到这个量级
// 才能让一个会话累积几十幅截图仍然通过；压不下来就抛错，让问题暴露。
export const MAX_BASE64_BYTES = 122880;

// 小图（图标、缩略图）保持原样，避免重编码反而变大。
export const SMALL_BASE64_BYTES = 30720;

// 逐级下降直到落在字节上限内；截图类图片通常停在第一档。
const QUALITIES = [82, 74, 66, 58, 50];

const base64Length = (bytes: Buffer) => Math.ceil(bytes.byteLength / 3) * 4;

function fitInside(width: number, height: number) {
  let w = width;
  let h = height;
  if (w > MAX_WIDTH) {
    h = Math.round((h * MAX_WIDTH) / w);
    w = MAX_WIDTH;
  }
  if (h > MAX_HEIGHT) {
    w = Math.round((w * MAX_HEIGHT) / h);
    h = MAX_HEIGHT;
  }
  return { width: Math.max(1, w), height: Math.max(1, h) };
}

/** Display size after EXIF orientation. Stored width/height ignore orientations 5–8. */
function orientedSize(meta: Metadata) {
  if (meta.pageHeight && meta.width) return { width: meta.width, height: meta.pageHeight };
  const auto = meta.autoOrient;
  if (auto?.width && auto?.height) {
    return { width: auto.width, height: auto.height };
  }
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  const orientation = meta.orientation ?? 1;
  if (orientation >= 5 && orientation <= 8) {
    return { width: height, height: width };
  }
  return { width, height };
}

function prepare(input: Buffer, width: number, height: number) {
  return sharp(input, { animated: true })
    .autoOrient()
    .resize({ width, height, fit: "inside", withoutEnlargement: true });
}

async function encodeWebp(pipeline: Sharp, metadata: Metadata) {
  const options: WebpOptions = {
    effort: 6,
    smartSubsample: true,
    ...(metadata.delay ? { delay: metadata.delay } : {}),
    ...(metadata.loop !== undefined ? { loop: metadata.loop } : {}),
  };
  const encode = (image: Sharp, quality: number) =>
    image.webp({ ...options, quality }).toBuffer({ resolveWithObject: true });

  const first = await encode(pipeline.clone(), QUALITIES[0]!);
  if (base64Length(first.data) <= MAX_BASE64_BYTES) return first;

  // Later WebP encodes share the decoded, oriented and resized pixels.
  const raw = await pipeline.raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels, pageHeight } = raw.info;
  for (const quality of QUALITIES.slice(1)) {
    const bytes = await encode(sharp(raw.data, { raw: { width, height, channels, pageHeight } }), quality);
    if (base64Length(bytes.data) <= MAX_BASE64_BYTES) return bytes;
  }
  return null;
}

export interface Compressed {
  block: ImageContent;
  width: number;
  height: number;
  scaledDownFrom?: { width: number; height: number };
}

/** 返回 null 表示这张图不需要改动。 */
export async function compressImage(block: ImageContent): Promise<Compressed | null> {
  const input = Buffer.from(block.data, "base64");
  const meta = await sharp(input, { animated: true }).metadata();
  const original = orientedSize(meta);
  if (!original.width || !original.height) {
    throw new Error("图片尺寸无法解码");
  }

  const withinBox = original.width <= MAX_WIDTH && original.height <= MAX_HEIGHT;
  const size = base64Length(input);
  if (
    (block.mimeType === "image/webp" && withinBox && size <= MAX_BASE64_BYTES) ||
    (withinBox && size <= SMALL_BASE64_BYTES)
  ) {
    return null;
  }

  let target = fitInside(original.width, original.height);
  let bytes = await encodeWebp(prepare(input, target.width, target.height), meta);
  while (bytes === null) {
    const nextWidth = target.width === 1 ? 1 : Math.max(1, Math.floor(target.width * 0.75));
    const nextHeight = target.height === 1 ? 1 : Math.max(1, Math.floor(target.height * 0.75));
    if (nextWidth === target.width && nextHeight === target.height) {
      break;
    }
    target = { width: nextWidth, height: nextHeight };
    bytes = await encodeWebp(prepare(input, target.width, target.height), meta);
  }

  if (bytes === null) {
    throw new Error(
      `图片无法压进 ${MAX_BASE64_BYTES} 字节的 base64 上限（原始 ${original.width}x${original.height}）`,
    );
  }

  const encoded = bytes.data.toString("base64");
  if (encoded === block.data && block.mimeType === "image/webp") {
    return null;
  }

  const width = bytes.info.width;
  const height = bytes.info.pageHeight ?? bytes.info.height;
  const scaledDown = width < original.width || height < original.height;
  return {
    block: { type: "image", data: encoded, mimeType: "image/webp" },
    width,
    height,
    scaledDownFrom: scaledDown ? original : undefined,
  };
}

function dimensionCaption(result: Compressed) {
  if (!result.scaledDownFrom) {
    return undefined;
  }
  const original = result.scaledDownFrom;
  const x = (original.width / result.width).toFixed(4);
  const y = (original.height / result.height).toFixed(4);
  const scale = x === y ? `coordinates by ${x}` : `x by ${x} and y by ${y}`;
  return `[Image: original ${original.width}x${original.height}, displayed at ${result.width}x${result.height}. Multiply ${scale} to map to original image.]`;
}

function rewriteReadFormat(text: string) {
  return text.replace(/^Read image file \[image\/[a-z]+\]/, "Read image file [image/webp]");
}

type ImageCache = Map<string, Promise<Compressed | null>>;

function compressCached(block: ImageContent, cache: ImageCache) {
  const key = `${block.mimeType}\0${block.data}`;
  let pending = cache.get(key);
  if (!pending) {
    pending = compressImage(block);
    cache.set(key, pending);
  }
  return pending;
}

function isImageBlock(value: unknown): value is ImageContent & Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const block = value as { type?: unknown; data?: unknown; mimeType?: unknown };
  return block.type === "image" && typeof block.data === "string" && typeof block.mimeType === "string";
}

function structuredHasImage(value: unknown): boolean {
  if (isImageBlock(value)) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some(structuredHasImage);
  }
  if (value && typeof value === "object") {
    return Object.values(value).some(structuredHasImage);
  }
  return false;
}

async function compressStructured(value: unknown, cache: ImageCache): Promise<{ value: unknown; changed: boolean }> {
  if (isImageBlock(value)) {
    const result = await compressCached(
      { type: "image", data: value.data, mimeType: value.mimeType },
      cache,
    );
    if (!result) {
      return { value, changed: false };
    }
    return {
      value: {
        ...value,
        data: result.block.data,
        mimeType: result.block.mimeType,
        ...(typeof value.note === "string" ? { note: rewriteReadFormat(value.note) } : {}),
      },
      changed: true,
    };
  }
  if (Array.isArray(value)) {
    let changed = false;
    const next = [];
    for (const item of value) {
      const rewritten = await compressStructured(item, cache);
      next.push(rewritten.value);
      changed ||= rewritten.changed;
    }
    return { value: changed ? next : value, changed };
  }
  if (value && typeof value === "object") {
    let changed = false;
    const entries: [string, unknown][] = [];
    for (const [key, item] of Object.entries(value)) {
      const rewritten = await compressStructured(item, cache);
      entries.push([key, rewritten.value]);
      changed ||= rewritten.changed;
    }
    return { value: changed ? Object.fromEntries(entries) : value, changed };
  }
  return { value, changed: false };
}

export default function (pi: ExtensionAPI) {
  pi.on("tool_result", async (event) => {
    const contentHasImage = event.content.some((block) => block.type === "image");
    const structuredHasImages = event.structuredContent !== undefined && structuredHasImage(event.structuredContent);
    if (!contentHasImage && !structuredHasImages) {
      return;
    }

    const cache: ImageCache = new Map();
    const content: typeof event.content = [];
    let changed = false;

    for (const block of event.content) {
      if (block.type !== "image") {
        content.push(block);
        continue;
      }

      const result = await compressCached(block, cache);
      if (!result) {
        content.push(block);
        continue;
      }

      content.push(result.block);
      const caption = dimensionCaption(result);
      if (caption) {
        content.push({ type: "text", text: caption });
      }
      changed = true;
    }

    // read 工具会写一行 “Read image file [image/jpeg]”；转成 WebP 后要把格式改成实际值。
    const rewritten = changed
      ? content.map((block) => (block.type === "text" ? { ...block, text: rewriteReadFormat(block.text) } : block))
      : event.content;

    let structuredContent = event.structuredContent;
    let structuredChanged = false;
    if (structuredHasImages) {
      const rewrittenStructured = await compressStructured(structuredContent, cache);
      structuredContent = rewrittenStructured.value as typeof structuredContent;
      structuredChanged = rewrittenStructured.changed;
    }

    if (!changed && !structuredChanged) {
      return;
    }

    // Replacing content without structuredContent drops it, and codemode scripts
    // receive structuredContent instead of the model-facing blocks.
    if (event.structuredContent !== undefined) {
      return { content: rewritten, structuredContent };
    }
    if (!changed) {
      return;
    }
    return { content: rewritten };
  });

  pi.on("input", async (event) => {
    if (!event.images || event.images.length === 0) {
      return { action: "continue" as const };
    }

    const images: ImageContent[] = [];
    let changed = false;
    for (const image of event.images) {
      const result = await compressImage(image);
      images.push(result?.block ?? image);
      changed ||= result !== null;
    }

    if (!changed) {
      return { action: "continue" as const };
    }
    return { action: "transform" as const, text: event.text, images };
  });
}
