// Browser side: the logo and the icon of the sign-in pages, drawn again from the chosen file, so nothing the camera or a program wrote into it leaves the device.
import { cutOff } from "../../../../lib/whole-image";
import { SIGN_IN_ICON_SIDES, SIGN_IN_LOGO_SIDE, SIGN_IN_PICTURE_MAX } from "../../../../modules/org/sign-in-look/sizes";
import { COLORS } from "../../../../styles/tokens";
import { decode, toBlob } from "../../pemeriksaan/_media/encode";

const TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const FILE_MAX = 20 * 1_048_576; // what a tablet can still open
export class PictureError extends Error {}
type Draw = { width: number; height: number; at(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void };

async function open<T>(file: Blob, fn: (d: Draw) => Promise<T>): Promise<T> {
  if (!TYPES.has(file.type)) throw new PictureError("Pilih gambar JPEG, PNG, atau WebP. SVG belum bisa.");
  if (file.size > FILE_MAX) throw new PictureError("Gambar ini lebih dari 20 MB. Pilih gambar yang lebih kecil.");
  const bad = new PictureError("Gambar ini tidak utuh atau tidak bisa dibaca. Pilih gambar lain.");
  if (cutOff(new Uint8Array(await file.arrayBuffer()))) throw bad;
  const src = await decode(file).catch(() => { throw bad; });
  try {
    return await fn({ width: src.width, height: src.height, at: (g, x, y, w, h) => g.drawImage(src.draw, x, y, w, h) });
  } finally {
    src.close();
  }
}
function canvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const g = c.getContext("2d");
  if (!g) throw new PictureError("Peramban ini tidak bisa menyiapkan gambar. Coba peramban lain.");
  g.imageSmoothingQuality = "high";
  return [c, g];
}
async function png(c: HTMLCanvasElement): Promise<Blob> {
  const b = await toBlob(c, "image/png", 1);
  if (!b) throw new PictureError("Peramban ini tidak bisa menyiapkan gambar. Coba peramban lain.");
  if (b.size > SIGN_IN_PICTURE_MAX) throw new PictureError("Gambar ini terlalu rumit untuk logo atau ikon. Pilih gambar yang lebih sederhana.");
  return b;
}

/** PNG, so a transparent logo stays transparent in every browser. */
export const drawLogo = (file: Blob): Promise<Blob> => open(file, async (d) => {
  const k = Math.min(1, SIGN_IN_LOGO_SIDE / Math.max(d.width, d.height));
  const [c, g] = canvas(Math.max(1, Math.round(d.width * k)), Math.max(1, Math.round(d.height * k)));
  d.at(g, 0, 0, c.width, c.height);
  return png(c);
});

/** The three sizes in the order of SIGN_IN_ICON_SIDES. A picture that is not square stands in the middle of a white square; the home screen gets no see-through parts, which some devices paint black. */
export const drawIcons = (file: Blob): Promise<Blob[]> => open(file, async (d) => {
  const square = Math.abs(d.width - d.height) <= Math.max(d.width, d.height) * 0.02;
  const out: Blob[] = [];
  for (const side of SIGN_IN_ICON_SIDES) {
    const [c, g] = canvas(side, side);
    if (side > 48 || !square) {
      g.fillStyle = COLORS.bg;
      g.fillRect(0, 0, side, side);
    }
    const room = square ? side : side * 0.88;
    const k = room / Math.max(d.width, d.height);
    const [w, h] = square ? [side, side] : [d.width * k, d.height * k];
    d.at(g, (side - w) / 2, (side - h) / 2, w, h);
    out.push(await png(c));
  }
  return out;
});
