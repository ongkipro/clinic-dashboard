// The photo of a staff member and of a product (0636). Not patient photos: nothing here touches clinical_media. The browser decodes the chosen file and draws it again at 480 px
// (preparePhoto, as every picture of this application), so no camera or location data leaves the device; the server accepts only such a small, complete, clean picture. The bytes
// stand with the pictures of the clinic (public_site_media, database or encrypted object store). The database decides who may change and who sees.
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import type pg from "pg";
import { CommandError, type ErrorCode } from "../../../lib/command";
import { configuredObjects, type ConfiguredObjects } from "../../../lib/object-store";
import { imageEnd } from "../../../lib/whole-image";
import { hasExif, sniff } from "../../clinical/media/image";
import { type MediaRow, openPicture, type PublicImage, uploadPicture } from "../../public-site/media";

export type PhotoKind = "staff" | "item";
export const PHOTO_MAX_BYTES = 524_288; // of the small picture; also in photo_set
export const PHOTO_MAX_SIDE = 1024;
const FILE = /^[0-9a-f]{64}\.(?:jpg|png|webp)$/;
const CODE = /^(ERR_[A-Z_]+):\s*(.*)$/;
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT"]);

const TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const side = (n: number) => Number.isInteger(n) && n >= 1 && n <= PHOTO_MAX_SIDE;

// lazy: no decoder on the server (sharp is no dependency of ours); a file made by hand can still hold damaged pixels, and then shows the initials. Upgrade: decode with sharp.
/** The type from the bytes, or a refusal whose reason the form says: size, type, exif, broken. The browser sends what it drew itself, so nothing may stand behind the picture. */
export function checkPhoto(b: Buffer): string {
  const no = (reason: string) => new CommandError("ERR_INVALID_INPUT", reason);
  if (b.length === 0 || b.length > PHOTO_MAX_BYTES) throw no("size");
  const s = sniff(b);
  if (!s || !("width" in s) || !TYPES.has(s.contentType)) throw no("type");
  if (!side(s.width) || !side(s.height)) throw no("size");
  if (imageEnd(b, crc32) !== b.length) throw no("broken");
  if (hasExif(b)) throw no("exif");
  return s.contentType;
}

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const m = CODE.exec((e as { message?: string }).message ?? "");
    if (m && KNOWN.has(m[1])) throw new CommandError(m[1] as ErrorCode, m[2]);
    throw e;
  }
}

/** The database registers first (who may, version, audit) and names the key; a failed upload rolls that back. The same picture again changes nothing. */
// A row without its object cannot stay: the upload is before the commit, and outside a transaction photo_set refuses, because the clinic is bound to the transaction. An object
// without a row can stay when the commit fails after the upload. It is harmless: encrypted, named by its content, listed nowhere, and the orphan GC (0183) deletes it after 24 h.
export async function setPhoto(db: pg.ClientBase, kind: PhotoKind, id: string, bytes: Buffer, objects: ConfiguredObjects | null = configuredObjects()): Promise<void> {
  const type = checkPhoto(bytes);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const key = await call(async () => (await db.query<{ k: string | null }>(`select photo_set($1, $2, $3, $4, $5, $6) as k`, [kind, id, sha, type, bytes.length, objects ? null : bytes])).rows[0].k);
  await uploadPicture(key, sha, bytes, objects);
}
export async function removePhoto(db: pg.ClientBase, kind: PhotoKind, id: string): Promise<void> {
  await call(() => db.query(`select photo_remove($1, $2)`, [kind, id]));
}

/** id -> file name, only for who has a photo now. */
export type PhotoFiles = Record<string, string>;
const files = async (db: pg.ClientBase, items: readonly string[] | null): Promise<PhotoFiles> =>
  Object.fromEntries((await call(() => db.query<{ id: string; file: string }>(`select id, file from photo_files($1)`, [items]))).rows.map((r) => [r.id, r.file]));
/** Of every staff member: the shell reads it once and every avatar looks its own up (components/photo.tsx). */
export const staffPhotos = (db: pg.ClientBase) => files(db, null);
/** Of these products; an id may be the catalogue item or its stock item. */
export const itemPhotos = (db: pg.ClientBase, ids: readonly string[]) => (ids.length === 0 ? Promise.resolve<PhotoFiles>({}) : files(db, ids));

/** The picture, only while it is the photo of somebody or something in this clinic. */
export async function openPhoto(db: pg.ClientBase, file: string, objects: ConfiguredObjects | null = configuredObjects()): Promise<PublicImage> {
  if (!FILE.test(file)) return null;
  return openPicture((await call(() => db.query(`select content_type, size_bytes, content, object_key from photo_open($1)`, [file]))).rows[0] as MediaRow, file, objects);
}
