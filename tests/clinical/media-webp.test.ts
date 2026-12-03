// HYG-AUDIT-43 wave 9 (DEC-153, migration 0164): WebP photos and browser-made thumbnails. The sniffer reads WebP (lossy, lossless,
// extended) from its own bytes and refuses truncated or wrong-signature files; a WebP photo is stored and served with its type; a
// thumbnail is accepted only as a small image of the photo's orientation and aspect, stored as its own blob, named in the metadata, and
// served through the same token (the redeem audits it as a view); a row without one serves the full image; removal hides both.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CommandError } from "../../src/lib/command";
import { hasExif, sniff } from "../../src/modules/clinical/media/image";
import { addMedia, issueToken, listMedia, redeemToken, removeMedia } from "../../src/modules/clinical/media/media";
import { type P, pdf, png, type T, webpExtended, webpLossless, webpLossy, world, type World } from "./media-world";

let w: World;
let A: T;
let B: T;
let DOC: P; let BC: P; let DOC2: P; let BDOC: P;
const key = () => crypto.randomUUID();
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const reason = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e as { reason?: string }).reason ?? (e as Error).message);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

beforeAll(async () => {
  w = await world();
  A = await w.tenant();
  DOC = await w.person(A, "doctor", A.b1);
  BC = await w.person(A, "bc", A.b1);
  DOC2 = await w.person(A, "doctor", A.b1);
  B = await w.tenant();
  BDOC = await w.person(B, "doctor", B.b1);
}, 300_000);
afterAll(async () => w?.close());

describe("WebP from its own bytes", () => {
  it("reads lossy, lossless and extended WebP sizes", () => {
    expect(sniff(webpLossy(2048, 1536))).toEqual({ contentType: "image/webp", width: 2048, height: 1536 });
    expect(sniff(webpLossless(480, 360))).toEqual({ contentType: "image/webp", width: 480, height: 360 });
    expect(sniff(webpLossless(1, 16384))).toEqual({ contentType: "image/webp", width: 1, height: 16384 });
    expect(sniff(webpExtended(1536, 2048))).toEqual({ contentType: "image/webp", width: 1536, height: 2048 });
  });
  it("refuses truncated, oversized and wrong-signature WebP", () => {
    expect(sniff(webpLossy(640, 480).subarray(0, 20))).toBeNull(); // header only
    expect(sniff(webpLossy(640, 480).subarray(0, 28))).toBeNull(); // RIFF size past the end
    const badStart = webpLossy(640, 480);
    badStart[23] = 0x00; // VP8 start code 9d 01 2a broken
    expect(sniff(badStart)).toBeNull();
    const notKey = webpLossy(640, 480);
    notKey[20] = 0x01; // an inter frame cannot start the stream
    expect(sniff(notKey)).toBeNull();
    const badSig = webpLossless(64, 64);
    badSig[20] = 0x2e; // VP8L signature 0x2f
    expect(sniff(badSig)).toBeNull();
    const other = webpLossy(64, 64);
    other.write("ALPH", 12, "latin1"); // an unknown first chunk
    expect(sniff(other)).toBeNull();
    expect(sniff(webpExtended(30000, 10))).toBeNull(); // past the 20000 px bound
    expect(sniff(webpLossy(0, 10))).toBeNull();
    const notWebp = webpLossy(64, 64);
    notWebp.write("WAVE", 8, "latin1");
    expect(sniff(notWebp)).toBeNull();
  });
});

// DEC-153 / REVIEW-W9-final m2: the server refuses a photo that still carries EXIF (GPS), not only the browser path.
const jpegWithExif = () => {
  const exif = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), Buffer.alloc(8)]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.from([0, exif.length + 2]), exif]);
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, sof, Buffer.from([0xff, 0xda, 0x00, 0x02, 0xff, 0xd9])]);
};
const withChunk = (b: Buffer, fourcc: string) => {
  const data = Buffer.alloc(4);
  const head = Buffer.alloc(8); head.write(fourcc, 0, "latin1"); head.writeUInt32LE(4, 4);
  const out = Buffer.concat([b, head, data]); out.writeUInt32LE(out.length - 8, 4);
  return out;
};
const pngWithExif = (b: Buffer) => {
  const exif = Buffer.alloc(16); exif.writeUInt32BE(4, 0); exif.write("eXIf", 4, "latin1");
  const iend = Buffer.alloc(12); iend.write("IEND", 4, "latin1");
  return Buffer.concat([b.subarray(0, 33), exif, iend]); // signature + IHDR chunk, then eXIf, then IEND
};
describe("EXIF is refused on the server", () => {
  it("finds EXIF in JPEG APP1, a PNG eXIf chunk and a WebP EXIF chunk, and not in clean files", () => {
    expect(hasExif(jpegWithExif())).toBe(true);
    expect(sniff(jpegWithExif())).not.toBeNull();
    expect(hasExif(withChunk(webpExtended(640, 480), "EXIF"))).toBe(true);
    expect(hasExif(withChunk(webpExtended(640, 480), "ICCP"))).toBe(false);
    expect(hasExif(withChunk(webpExtended(640, 480), "XMP "))).toBe(true);
    const ns = Buffer.from("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>", "latin1");
    const xmp = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, ns.length + 2]), ns, Buffer.from([0xff, 0xd9])]);
    expect(hasExif(xmp)).toBe(true);
    expect(hasExif(pngWithExif(png(64, 48)))).toBe(true);
    for (const clean of [png(64, 48), webpLossy(640, 480), webpLossless(64, 48), webpExtended(640, 480)]) expect(hasExif(clean)).toBe(false);
  });
});

describe("WebP photo with a thumbnail", () => {
  it("stores both blobs, lists the thumbnail size and serves each through one token", async () => {
    const p = await w.patient(A);
    const v = await w.visit(A, p);
    const full = webpLossy(2048, 1536, 64);
    const thumb = webpLossy(480, 360);
    const { mediaId } = await w.as(BC, (db) => addMedia(db, key(), { visitId: v, kind: "photo", angle: "depan", fileName: "foto-depan.webp", bytes: full, thumb }));
    const row = (await w.h.admin.query(`select content_type, thumb_sha256, thumb_width, thumb_height from clinical_media where id = $1`, [mediaId])).rows[0];
    expect(row).toEqual({ content_type: "image/webp", thumb_sha256: sha(thumb), thumb_width: 480, thumb_height: 360 });
    expect((await w.h.admin.query(`select count(*)::int as n from clinical_media_blobs where tenant_id = $1 and sha256 = any($2)`, [A.tenantId, [sha(full), sha(thumb)]])).rows[0].n).toBe(2);
    const [listed] = await w.as(DOC, (db) => listMedia(db, p));
    expect(listed).toMatchObject({ id: mediaId, content_type: "image/webp", width: 2048, height: 1536, thumb_width: 480, thumb_height: 360 });

    const t1 = await w.as(DOC, (db) => issueToken(db, key(), mediaId, "view", 60));
    const small = await w.as(DOC, (db) => redeemToken(db, t1.token, undefined, { thumb: true }));
    expect(small).toMatchObject({ contentType: "image/webp", thumb: true });
    expect(small.bytes.equals(thumb)).toBe(true);
    const t2 = await w.as(DOC, (db) => issueToken(db, key(), mediaId, "view", 60));
    const big = await w.as(DOC, (db) => redeemToken(db, t2.token));
    expect(big.thumb).toBe(false);
    expect(big.bytes.equals(full)).toBe(true);
    // The thumbnail load is a view like any other (media_viewed per redeem).
    expect((await w.audits(mediaId)).filter((r) => r.action === "media_view").map((r) => r.reason_code)).toEqual(["media_viewed", "media_viewed"]);
  });

  it("a row without a thumbnail serves the full image for a thumbnail request", async () => {
    const p = await w.patient(A);
    const v = await w.visit(A, p);
    const full = png(1200, 1600);
    const { mediaId } = await w.as(DOC, (db) => addMedia(db, key(), { visitId: v, kind: "photo", angle: "samping", fileName: "lama.png", bytes: full }));
    const t = await w.as(DOC, (db) => issueToken(db, key(), mediaId, "view", 60));
    const s = await w.as(DOC, (db) => redeemToken(db, t.token, undefined, { thumb: true }));
    expect(s).toMatchObject({ contentType: "image/png", thumb: false });
    expect(s.bytes.equals(full)).toBe(true);
  });

  it("refuses an oversize, heavy, wrong-orientation, wrong-aspect or PDF thumbnail, and a thumbnail on a document", async () => {
    const p = await w.patient(A);
    const v = await w.visit(A, p);
    const full = webpLossy(2048, 1536);
    const add = (thumb: Buffer, kind: "photo" | "document" = "photo") =>
      w.as(DOC, (db) => addMedia(db, key(), kind === "photo"
        ? { visitId: v, kind, angle: "depan", fileName: "f.webp", bytes: full, thumb }
        : { visitId: v, kind, fileName: "rujukan.pdf", bytes: pdf(), thumb }));
    for (const [why, t] of [
      ["side over 512", webpLossy(640, 480)],
      ["over 256 KiB", webpLossy(480, 360, 262_144)],
      ["portrait for a landscape photo", webpLossy(360, 480)],
      ["aspect off by more than 2 %", webpLossy(480, 300)],
      ["a PDF", pdf("thumb")],
      ["not an image", Buffer.from("bukan gambar")],
    ] as const) expect(await reason(add(t)), why).toBe("thumb");
    expect(await reason(add(webpLossy(48, 36), "document"))).toBe("thumb");
    expect(await reason(w.as(DOC, (db) => addMedia(db, key(), { visitId: v, kind: "photo", angle: "depan", fileName: "gps.jpg", bytes: jpegWithExif() })))).toBe("exif");
    // Within 2 %: 480 x 361 against 4:3.
    expect(await code(add(webpLossy(480, 361)))).toBe("ok");
  });

  it("media_add refuses a thumbnail blob the tenant does not hold, and half the thumbnail keys", async () => {
    const p = await w.patient(A);
    const v = await w.visit(A, p);
    const full = webpLossy(1600, 1200, 8);
    const base = { kind: "photo", angle: "atas", width: 1600, height: 1200, sha256: sha(full), content_type: "image/webp", size_bytes: full.length, file_name: "f.webp" };
    const call = (meta: object) => w.as(DOC, async (db) => {
      await db.query(`select media_blob_put($1, $2, $3)`, [sha(full), "image/webp", full]);
      return db.query(`select media_add($1, $2::jsonb)`, [v, JSON.stringify(meta)]);
    });
    expect(await reason(call({ ...base, thumb_sha256: "a".repeat(64), thumb_width: 400, thumb_height: 300 }))).toMatch(/ERR_INVALID_INPUT: thumb/);
    expect(await reason(call({ ...base, thumb_sha256: "a".repeat(64) }))).toMatch(/ERR_INVALID_INPUT: media/);
    expect(await reason(call({ ...base, thumb_sha256: sha(full), thumb_width: 600, thumb_height: 450 }))).toMatch(/ERR_INVALID_INPUT: (thumb|media)/);
  });

  it("media_add refuses a photo without the clinical_photo consent even when the action is bypassed; a document needs none", async () => {
    const p = await w.patient(A, "Pasien Tanpa Persetujuan", false);
    const v = await w.visit(A, p);
    const bytes = webpLossy(1600, 1200, 21);
    const refused = w.as(BC, (db) => addMedia(db, key(), { visitId: v, kind: "photo", angle: "depan", fileName: "f.webp", bytes, thumb: webpLossy(480, 360, 21) }));
    expect(await code(refused)).toBe("ERR_FORBIDDEN");
    expect(await reason(w.as(DOC, (db) => addMedia(db, key(), { visitId: v, kind: "photo", angle: "depan", fileName: "f.webp", bytes })))).toBe("no_photo_consent");
    expect(await code(w.as(DOC, (db) => addMedia(db, key(), { visitId: v, kind: "document", fileName: "rujukan.pdf", bytes: pdf("tanpa") })))).toBe("ok");
    expect((await w.h.admin.query(`select kind from clinical_media where visit_id = $1`, [v])).rows).toEqual([{ kind: "document" }]);
  });

  it("media_add refuses a thumbnail blob that exists only in another tenant", async () => {
    const p = await w.patient(A);
    const v = await w.visit(A, p);
    const full = webpLossy(1600, 1200, 31);
    const foreign = webpLossy(480, 360, 31);
    await w.as(BDOC, (db) => db.query(`select media_blob_put($1, $2, $3)`, [sha(foreign), "image/webp", foreign]));
    expect((await w.h.admin.query(`select count(*)::int as n from clinical_media_blobs where tenant_id = $1 and sha256 = $2`, [B.tenantId, sha(foreign)])).rows[0].n).toBe(1);
    const meta = { kind: "photo", angle: "depan", width: 1600, height: 1200, sha256: sha(full), content_type: "image/webp", size_bytes: full.length, file_name: "f.webp",
      thumb_sha256: sha(foreign), thumb_width: 480, thumb_height: 360 };
    expect(await reason(w.as(DOC, async (db) => {
      await db.query(`select media_blob_put($1, $2, $3)`, [sha(full), "image/webp", full]);
      return db.query(`select media_add($1, $2::jsonb)`, [v, JSON.stringify(meta)]);
    }))).toMatch(/ERR_INVALID_INPUT: thumb/);
  });

  it("the thumbnail overload serves only the staff and role that redeemed the token", async () => {
    const p = await w.patient(A);
    const v = await w.visit(A, p);
    const thumb = webpLossy(360, 480, 33);
    const { mediaId } = await w.as(DOC, (db) => addMedia(db, key(), { visitId: v, kind: "photo", angle: "atas", fileName: "f.webp", bytes: webpLossy(1200, 1600, 33), thumb }));
    const t = await w.as(DOC, (db) => issueToken(db, key(), mediaId, "view", 60));
    const hash = createHash("sha256").update(t.token).digest("hex");
    // Redeemed and read by the owner of the token in one transaction: the thumbnail.
    const own = await w.as(DOC, async (db) => {
      await db.query(`select media_token_redeem($1)`, [hash]);
      return (await db.query(`select media_blob_get($1, true) as b`, [hash])).rows[0].b as Buffer;
    });
    expect(own.equals(thumb)).toBe(true);
    // Another doctor of the same branch, and a BC (another role), with the redeemed token's hash: not found.
    expect(await code(w.as(DOC2, (db) => db.query(`select media_blob_get($1, true)`, [hash])))).toBe("raw:P0002");
    expect(await code(w.as(BC, (db) => db.query(`select media_blob_get($1, true)`, [hash])))).toBe("raw:P0002");
  });

  it("removal hides the thumbnail as well", async () => {
    const p = await w.patient(A);
    const v = await w.visit(A, p);
    const { mediaId } = await w.as(BC, (db) => addMedia(db, key(), { visitId: v, kind: "photo", angle: "dekat", fileName: "f.webp", bytes: webpLossy(1200, 1600, 2), thumb: webpLossy(360, 480, 2) }));
    const t = await w.as(DOC, (db) => issueToken(db, key(), mediaId, "view", 60));
    await w.as(BC, (db) => removeMedia(db, key(), mediaId, "Salah pasien"));
    expect(await code(w.as(DOC, (db) => redeemToken(db, t.token, undefined, { thumb: true })))).toBe("ERR_FORBIDDEN");
    const hash = createHash("sha256").update(t.token).digest("hex");
    expect(await code(w.as(DOC, (db) => db.query(`select media_blob_get($1, true)`, [hash])))).toBe("raw:P0002");
    expect((await w.h.admin.query(`select removed_reason from clinical_media where id = $1`, [mediaId])).rows[0].removed_reason).toBe("Salah pasien");
  });
});
