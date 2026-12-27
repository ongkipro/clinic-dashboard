// Browser-side photo preparation (HYG-AUDIT-43, DEC-153; privacy 13): decode with the EXIF orientation applied, scale the longest side
// to ≤ 2048 px (full) and ≤ 480 px (thumbnail), and ALWAYS re-encode through a canvas, so no EXIF (GPS location, device data) reaches the
// server. WebP first; where the canvas cannot encode WebP it silently returns PNG (Safari/iOS, WebKit bug 226950), so the blob's own type
// is checked (never the user agent) and the image is encoded as JPEG instead. Native APIs only.
import { cutOff } from "../../../../lib/whole-image";

export const FULL_SIDE = 2048;
export const THUMB_SIDE = 480;

type Source = { draw: CanvasImageSource; width: number; height: number; close(): void };

export async function decode(file: Blob): Promise<Source> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { draw: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
  } catch {
    // An <img> decode applies the EXIF orientation too (CSS image-orientation: from-image is the default).
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { draw: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

export const toBlob = (c: HTMLCanvasElement, type: string, q: number) => new Promise<Blob | null>((ok) => c.toBlob(ok, type, q));

async function encode(src: Source, side: number, webpQ: number, jpegQ: number): Promise<{ blob: Blob; width: number; height: number }> {
  const scale = Math.min(1, side / Math.max(src.width, src.height));
  const width = Math.max(1, Math.round(src.width * scale));
  const height = Math.max(1, Math.round(src.height * scale));
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const g = c.getContext("2d");
  if (!g) throw new Error("canvas");
  g.imageSmoothingQuality = "high";
  g.drawImage(src.draw, 0, 0, width, height);
  let blob = await toBlob(c, "image/webp", webpQ);
  if (!blob || blob.type !== "image/webp") blob = await toBlob(c, "image/jpeg", jpegQ);
  if (!blob) throw new Error("encode");
  return { blob, width, height };
}

export type Prepared = { full: Blob; thumb: Blob; width: number; height: number };
// One decode, two encodes: the full image (WebP 0.82 / JPEG 0.85) and the thumbnail (WebP 0.72 / JPEG 0.75).
// `small`: the longest side of the second one, when a page needs another size than the thumbnail.
export async function preparePhoto(file: Blob, small = THUMB_SIDE): Promise<Prepared> {
  // A browser draws a half-sent file as far as it goes and leaves the rest blank, without an error.
  if (cutOff(new Uint8Array(await file.arrayBuffer()))) throw new Error("incomplete");
  const src = await decode(file);
  try {
    const full = await encode(src, FULL_SIDE, 0.82, 0.85);
    const thumb = await encode(src, small, 0.72, 0.75);
    return { full: full.blob, thumb: thumb.blob, width: full.width, height: full.height };
  } finally {
    src.close();
  }
}
export const extension = (b: Blob) => (b.type === "image/webp" ? "webp" : "jpg");
