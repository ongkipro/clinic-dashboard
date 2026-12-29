// The picture a shared link of a clinic's site shows when the page has no photo of its own (PR-64): the clinic's name on its own colour, drawn here with
// the font that comes with Next. Its address is a content hash like every public picture, so the media route serves it and it may be kept for ever.
import { createHash } from "node:crypto";

export const SHARE_SIZE = { width: 1200, height: 630 };
type Look = { slug: string; brand: string; accent: string };

// The font holds these letters. For any other one the drawing library asks a font service outside, so such a name gets no picture.
const DRAWABLE = /^[\x20-\x7e\u00c0-\u00ff]{1,120}$/;
const plain = (brand: string) => brand.normalize("NFC").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2015]/g, "-").replace(/\s+/g, " ").trim();

/** Its address on the clinic's host; null when the name cannot be drawn. A change of the drawing needs another version word. */
export function sharePictureRef({ slug, brand, accent }: Look): string | null {
  const name = plain(brand);
  return DRAWABLE.test(name) ? `/media/public/${slug}/${createHash("sha256").update(`share-v1\n${name}\n${accent}`).digest("hex")}.png` : null;
}

// lazy: the last 50 of this process; a cache at the edge keeps the rest. The key is name and colour, so a query string never draws again.
const drawn = new Map<string, Promise<ArrayBuffer>>();
export function sharePicture(look: Look): Promise<ArrayBuffer> {
  const key = sharePictureRef(look);
  if (!key) return Promise.reject(new Error("share_picture_name"));
  const known = drawn.get(key);
  if (known) return known;
  const made = draw(plain(look.brand), look.accent);
  made.catch(() => drawn.delete(key));
  drawn.set(key, made);
  if (drawn.size > 50) drawn.delete(drawn.keys().next().value!);
  return made;
}

async function draw(name: string, accent: string): Promise<ArrayBuffer> {
  const { ImageResponse } = await import("next/og"); // only when one is drawn: it brings a renderer
  const size = name.length > 60 ? 64 : name.length > 28 ? 84 : 112;
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", padding: 96, background: accent, color: "#FFFFFF", fontSize: size, lineHeight: 1.12, letterSpacing: "-0.02em" }}>
      <div style={{ display: "flex", borderLeft: "8px solid #FFFFFF", paddingLeft: 48, maxWidth: 1000, wordBreak: "break-word" }}>{name}</div>
    </div>,
    SHARE_SIZE,
  ).arrayBuffer();
}
