// The sign-in pages in the look of the clinic (0647, DEC-368): logo, icon of the tab and the home screen, name and colour, as the Owner approved them. The clinic is known before
// the sign-in only by the key of its own link, never by a name somebody could guess. The bytes stand with the pictures of the clinic (public_site_media). The browser draws the
// chosen file again (settings page), so no camera data leaves the device; the server takes only clean JPEG, PNG or WebP, never SVG, and icons only as PNG of the exact sizes.
import { createHash } from "node:crypto";
import type pg from "pg";
import { CommandError, type ErrorCode } from "../../../lib/command";
import { configuredObjects, type ConfiguredObjects } from "../../../lib/object-store";
import { sniff } from "../../clinical/media/image";
import { checkPublicImage, type MediaRow, openPicture, type PublicImage, uploadPicture } from "../../public-site/media";
import { SIGN_IN_ICON_SIDES, SIGN_IN_PICTURE_MAX } from "./sizes";

export const LINK_KEY = /^[0-9a-f]{32}$/;
const FILE = /^[0-9a-f]{64}\.(?:jpg|png|webp)$/;
const CODE = /^(ERR_[A-Z_]+):\s*(.*)$/;
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]);
async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const m = CODE.exec((e as { message?: string }).message ?? "");
    if (m && KNOWN.has(m[1])) throw new CommandError(m[1] as ErrorCode, m[2]);
    throw e;
  }
}

/** For the Owner. `now`: name, colour and logo of the clinic today; the rest is what the sign-in pages show since the last save (version 0: never saved). */
export type SignInLookView = {
  version: number; enabled: boolean; key: string | null; name: string | null; accent: string | null; logo: string | null; icon: string | null; icon48: string | null; set_at: string | null;
  now: { name: string; accent: string | null; logo: string | null };
};
export const signInLook = (db: pg.ClientBase): Promise<SignInLookView> => call(async () => (await db.query(`select sign_in_look_view() as r`)).rows[0].r);

async function put(db: pg.ClientBase, kind: "logo" | "icon", bytes: Buffer, contentType: string, objects: ConfiguredObjects | null): Promise<string> {
  const sha = createHash("sha256").update(bytes).digest("hex");
  const key = await call(async () => (await db.query<{ k: string | null }>(`select sign_in_picture_put($1, $2, $3, $4, $5) as k`, [kind, sha, contentType, bytes.length, objects ? null : bytes])).rows[0].k);
  await uploadPicture(key, sha, bytes, objects);
  return sha;
}
/** Stores the logo, also as the logo of Situs Klinik; the answer is its hash for saveSignInLook. */
export async function putSignInLogo(db: pg.ClientBase, file: Buffer, objects: ConfiguredObjects | null = configuredObjects()): Promise<string> {
  if (file.length > SIGN_IN_PICTURE_MAX) throw new CommandError("ERR_INVALID_INPUT", "size");
  const { contentType, picture } = checkPublicImage(file);
  return put(db, "logo", picture, contentType, objects);
}
/** The icon in the three sizes of SIGN_IN_ICON_SIDES, in that order. */
export async function putSignInIcons(db: pg.ClientBase, files: readonly Buffer[], objects: ConfiguredObjects | null = configuredObjects()): Promise<string[]> {
  if (files.length !== SIGN_IN_ICON_SIDES.length) throw new CommandError("ERR_INVALID_INPUT", "type");
  const pictures = files.map((b, i) => {
    if (b.length > SIGN_IN_PICTURE_MAX) throw new CommandError("ERR_INVALID_INPUT", "size");
    const { contentType, picture } = checkPublicImage(b);
    const s = sniff(picture);
    if (contentType !== "image/png" || !s || !("width" in s) || s.width !== SIGN_IN_ICON_SIDES[i] || s.height !== SIGN_IN_ICON_SIDES[i]) throw new CommandError("ERR_INVALID_INPUT", "type");
    return picture;
  });
  const out: string[] = [];
  for (const p of pictures) out.push(await put(db, "icon", p, "image/png", objects));
  return out;
}

/** Name and colour are taken from the clinic's own settings by the database, and answered; with `newLink` they stay as approved before. `logo`, `icons`: hashes; left out keeps what is there, null takes it away. */
export type SignInLookSave = { seen: number; enabled: boolean; logo?: string | null; icons?: string[] | null; newLink?: boolean };
export async function saveSignInLook(db: pg.ClientBase, v: SignInLookSave): Promise<{ version: number; key: string; name: string; accent: string | null }> {
  return call(async () => (await db.query(`select sign_in_look_save($1, $2, $3, $4, $5) as r`, [
    v.seen, v.enabled, v.logo === undefined ? null : (v.logo ?? ""), v.icons === undefined ? null : (v.icons ?? []), v.newLink ?? false,
  ])).rows[0].r);
}

/** What stands behind a key, before anybody signed in. Null for every key that shows nothing: unknown, renewed, switched off, clinic closed. */
export type SignInLook = { name: string; accent: string | null; logo: string | null; icon: string | null; icon192: string | null; icon48: string | null };
export async function lookByKey(db: Pick<pg.Pool, "query">, key: string): Promise<SignInLook | null> {
  if (!LINK_KEY.test(key)) return null;
  return (await db.query(`select sign_in_look_by_key($1) as r`, [key])).rows[0].r;
}
export async function pictureByKey(db: Pick<pg.Pool, "query">, key: string, file: string, objects: ConfiguredObjects | null = configuredObjects()): Promise<PublicImage> {
  if (!LINK_KEY.test(key) || !FILE.test(file)) return null;
  return openPicture((await db.query(`select content_type, size_bytes, content, object_key from sign_in_picture_by_key($1, $2)`, [key, file])).rows[0] as MediaRow, file, objects);
}
/** The key a device may remember: of the bound clinic, or of the clinic of an open invitation (its hashed token). Null while the look is off. */
export async function linkKeyFor(db: Pick<pg.ClientBase, "query">, invitation: string | null = null): Promise<string | null> {
  return (await db.query(`select sign_in_key_for($1) as k`, [invitation])).rows[0].k;
}
