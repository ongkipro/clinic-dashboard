// Public site media (HYG-AUDIT-10; PR-64, G-29, spec 17 "tenant accent/logo/hero photo only"; migration 0173): the clinic's hero photo
// and logo. Never patient data. The browser re-encodes the file first (preparePhoto: EXIF dropped, ≤ 2048 px, WebP or JPEG); the server
// still sniffs the type from the bytes (raster only: JPEG, PNG, WebP; SVG and PDF refused), refuses any EXIF/XMP left, caps the size and
// names the file by its sha256. Bytes go to the database (site_media_put with the content) or, when OBJECT_STORE_* is configured, to the
// object store at tenants/<tenant>/public-media/<sha256>, encrypted like every object (crypt.ts, unchanged). Serving is unbound
// (booking host): public_site_media_get answers only for a file the live, published site names; the reader re-checks the sha256.
import { createHash } from "node:crypto";
import type pg from "pg";
import { CommandError, type ErrorCode } from "../../lib/command";
import { configuredObjects, type ConfiguredObjects } from "../../lib/object-store";
import { openObject, sealObject } from "../../lib/object-store/crypt";
import { hasExif, sniff } from "../clinical/media/image";

export const PUBLIC_MEDIA_MAX_BYTES = 5_242_880;
export type PublicMediaKind = "hero" | "logo";

export class PublicMediaError extends CommandError {
  constructor(code: ErrorCode, readonly reason?: string) {
    super(code);
  }
}
const CODE = /^(ERR_[A-Z_]+):\s*(.*)$/;
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT"]);
const KEY = /^tenants\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/public-media\/[0-9a-f]{64}$/;
const FILE = /^[0-9a-f]{64}\.(?:jpg|jpeg|png|webp)$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

// The type from the bytes, or a refusal with a reason the screen names.
export function checkPublicImage(bytes: Buffer): { contentType: "image/jpeg" | "image/png" | "image/webp" } {
  if (bytes.length < 1 || bytes.length > PUBLIC_MEDIA_MAX_BYTES) throw new PublicMediaError("ERR_INVALID_INPUT", "size");
  const s = sniff(bytes);
  if (!s || s.contentType === "application/pdf") throw new PublicMediaError("ERR_INVALID_INPUT", "type");
  if (hasExif(bytes)) throw new PublicMediaError("ERR_INVALID_INPUT", "exif");
  return { contentType: s.contentType };
}

// Stores the image and points the site's hero photo or logo at it (inside the caller's tenant transaction). With an object store the
// database registers first (role, site row, audit) and names the key from the actor's tenant; then the object is uploaded. A failed
// upload rolls the registration back. Same bytes again = the same row and key (content-addressed), so a retry is harmless.
// An upload whose transaction then rolls back leaves an unreferenced encrypted object; the orphan GC (src/workers/object-gc.ts, 0183)
// deletes it after 24 h (site_media_put holds the shared upload lock until commit).
export async function putSiteMedia(db: pg.ClientBase, kind: PublicMediaKind, bytes: Buffer, objects: ConfiguredObjects | null = configuredObjects()): Promise<{ ref: string }> {
  const { contentType } = checkPublicImage(bytes);
  const sha = sha256(bytes);
  let r: { ref: string; objectKey: string | null };
  try {
    r = (await db.query(`select site_media_put($1, $2, $3, $4, $5) as r`, [kind, sha, contentType, bytes.length, objects ? null : bytes])).rows[0].r;
  } catch (e) {
    const m = CODE.exec((e as { message?: string }).message ?? "");
    if (m && KNOWN.has(m[1])) throw new PublicMediaError(m[1] as ErrorCode, m[2]);
    throw e;
  }
  if (r.objectKey !== null) {
    // The same image is already in the object store but no store is configured now (storage removed after use): refuse clearly.
    if (!objects) throw new PublicMediaError("ERR_INVALID_INPUT", "storage");
    if (!KEY.test(r.objectKey) || !r.objectKey.endsWith(`/${sha}`)) throw new PublicMediaError("ERR_FORBIDDEN");
    await objects.os.put(r.objectKey, sealObject(objects.ring, r.objectKey, bytes));
  }
  return { ref: r.ref };
}

// One published image for the booking host, or null (any refusal is the same not-found).
export async function readPublicMedia(db: Pick<pg.Pool, "query">, slug: string, file: string, objects: ConfiguredObjects | null = configuredObjects()): Promise<{ contentType: string; bytes: Buffer } | null> {
  if (!SLUG.test(slug) || !FILE.test(file)) return null;
  const row = (await db.query(`select content_type, size_bytes, content, object_key from public_site_media_get($1, $2)`, [slug, file])).rows[0] as
    { content_type: string; size_bytes: number; content: Buffer | null; object_key: string | null } | undefined;
  if (!row) return null;
  let bytes = row.content;
  if (!bytes) {
    if (!objects || !row.object_key || !KEY.test(row.object_key)) return null;
    const blob = await objects.os.get(row.object_key, PUBLIC_MEDIA_MAX_BYTES + 96);
    if (!blob) return null;
    try {
      bytes = openObject(objects.ring, row.object_key, blob);
    } catch {
      return null;
    }
  }
  return sha256(bytes) === file.slice(0, 64) && bytes.length === row.size_bytes ? { contentType: row.content_type, bytes } : null;
}
