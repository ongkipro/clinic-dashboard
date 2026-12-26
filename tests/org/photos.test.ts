// Migration 0636: one photo for a staff member and for a product. Who may set and take away, who sees, the file checks, replace and remove with their history and audit,
// another clinic, the vendor and the raw tables, both stores (database and object store) and the fallback of the components. Synthetic data only.
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type pg from "pg";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setDemoPhotos } from "../../scripts/demo/photo";
import type { Role } from "../../src/auth/policy";
import { ProductPicture, StaffPhotos } from "../../src/components/photo";
import { PersonAvatar } from "../../src/components/templates/person";
import { APP_GROUP_ROLE, VENDOR_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import type { KekRing } from "../../src/lib/keys/envelope";
import type { ObjectStore } from "../../src/lib/object-store/client";
import { imageEnd } from "../../src/lib/whole-image";
import { publish } from "../../src/modules/catalog/catalog";
import { assignBranch, assignRole, createMembership } from "../../src/modules/org/identity";
import { checkPhoto, itemPhotos, openPhoto, PHOTO_MAX_BYTES, removePhoto, setPhoto, staffPhotos } from "../../src/modules/org/photos/photos";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { pngOf } from "../support/whole-png";

const nameOf = (b: Buffer) => `${createHash("sha256").update(b).digest("hex")}.png`;
const why = (p: Promise<unknown>) => p.then(() => "ok", (e: Error & { code?: string; reason?: string }) => (e.code?.startsWith("ERR_") ? e.code : e.message));
const RING: KekRing = { current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) };
function memoryStore() {
  const m = new Map<string, Buffer>();
  return { m, async put(k: string, b: Buffer) { m.set(k, b); }, async get(k: string) { return m.get(k) ?? null; }, async head(k: string) { return m.has(k) ? { size: m.get(k)!.length } : null; },
    async delete(k: string) { m.delete(k); }, async list() { return { keys: [...m.keys()] }; } } as unknown as ObjectStore & { m: Map<string, Buffer> };
}

let h: Harness;
let app: pg.Pool;
let login: string;
let vendor: pg.Pool;
let ownerPool: pg.Pool;
let n = 0;
type Rig = { t: string; b1: string; b2: string; staff: Record<string, { id: string; role: Role; branch?: string }>; product: string; service: string; stock: string };
let A: Rig;
let B: Rig;
const as = <R>(r: Rig, who: string, fn: (db: pg.PoolClient) => Promise<R>) => {
  const p = r.staff[who];
  return withTenantContext(app, { tenantId: r.t, staffId: p.id, roles: [p.role], allowedBranchIds: p.branch ? [p.branch] : "*", ...(p.branch && { activeBranchId: p.branch }) } as never, fn);
};

async function rig(): Promise<Rig> {
  const k = ++n;
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [t, `PT Klinik Foto ${k}`]);
  const branch = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [t, `${c}${k}`])).rows[0].id as string;
  const [b1, b2] = [await branch("SATU"), await branch("DUA")];
  const staff: Rig["staff"] = {};
  for (const [key, role, br] of [["owner", "owner"], ["manager", "manager", b1], ["therapist", "therapist", b1], ["cashier", "fo_cashier", b1], ["pharmacist", "pharmacist", b1], ["other", "therapist", b2]] as [string, Role, string?][]) {
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ($1, $2, true) returning id`, [key, `${key}.foto${k}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: acc, displayName: `${key} ${k}` });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (br) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: br });
    staff[key] = { id: staffId, role, branch: br };
  }
  const r = { t, b1, b2, staff, product: "", service: "", stock: "" };
  r.product = (await as(r, "owner", (db) => publish(db, { kind: "product", code: `P${k}` }, { name: "Serum", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1000 } as never, "Barang baru"))).itemId;
  r.service = (await h.admin.query(`insert into catalog_items (tenant_id, kind, code, created_by) values ($1, 'service', $2, $3) returning id`, [t, `S${k}`, staff.owner.id])).rows[0].id;
  r.stock = (await h.admin.query(`insert into stock_items (tenant_id, catalog_item_id, unit, created_by, updated_by) values ($1, $2, 'pcs', $3, $3) returning id`, [t, r.product, staff.owner.id])).rows[0].id;
  return r;
}
const versions = async (r: Rig, id: string) =>
  (await h.admin.query(`select v.version, m.sha256, v.set_by from photo_versions v left join public_site_media m on m.id = v.media_id where v.tenant_id = $1 and coalesce(v.staff_id, v.item_id) = $2 order by v.version`, [r.t, id])).rows as { version: number; sha256: string | null; set_by: string }[];
const audit = async (r: Rig, id: string) =>
  (await h.admin.query(`select object_kind, reason_code from audit_events where tenant_id = $1 and object_id = $2 and reason_code like '%\\_photo\\_%' order by seq`, [r.t, id])).rows.map((x) => `${x.object_kind}:${x.reason_code}`);

beforeAll(async () => {
  h = await createHarness();
  login = await h.createLoginRole("", [APP_GROUP_ROLE]);
  app = await openAppPool({ connectionString: h.urlAs(login), max: 6 });
  vendor = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 2 }, VENDOR_GROUP_ROLE);
  ownerPool = testPool({ connectionString: h.ownerUrl(), max: 3 });
  A = await rig();
  B = await rig();
});
afterAll(async () => {
  await app?.end();
  await vendor?.end();
  await ownerPool?.end();
  await h?.close();
});

describe("the file", () => {
  const wholePicture = (b: Uint8Array) => imageEnd(b) !== null; // what the form asks before it draws the picture
  const refused = (b: Buffer) => { try { checkPhoto(b); return "ok"; } catch (e) { return (e as { reason?: string }).reason; } };
  const good = pngOf(200, 200);
  it("accepts a whole small picture", () => {
    expect(checkPhoto(good)).toBe("image/png");
  });
  it("names why not: type, too large, too wide, broken, camera data", () => {
    expect(refused(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe("type");
    expect(refused(Buffer.from("%PDF-1.4 x"))).toBe("type");
    expect(refused(Buffer.alloc(0))).toBe("size");
    expect(refused(Buffer.concat([good, Buffer.alloc(PHOTO_MAX_BYTES)]))).toBe("size");
    expect(refused(pngOf(1200, 10))).toBe("size");
    expect(refused(good.subarray(0, good.length - 20))).toBe("broken"); // half sent
    const flipped = Buffer.from(good);
    flipped[50] ^= 0xff; // a damaged byte in the picture itself
    expect(refused(flipped)).toBe("broken");
    // a JPEG that ends before its end marker, and one with an EXIF block
    const frame = Buffer.from("ffc0000b080001000201011100", "hex");
    const scan = Buffer.from("ffda0008010100003f0000", "hex");
    expect(refused(Buffer.concat([Buffer.from("ffd8", "hex"), frame, scan]))).toBe("broken");
    expect(refused(Buffer.concat([Buffer.from("ffd8ffe1000a457869660000aaaa", "hex"), frame, scan, Buffer.from("ffd9", "hex")]))).toBe("exif");
  });
  it("the form knows a file that stops half way, and lets a phone append something after the end", () => {
    const seg = "ffe1000a457869660000ffd9"; // a thumbnail's end marker inside the EXIF block is not the end of the picture
    const jpeg = (tail: string) => Buffer.from(`ffd8${seg}ffc0000b080001000201011100ffda00080101000000003f00${tail}`, "hex");
    const webp = (n: number) => Buffer.concat([Buffer.from("RIFF"), Buffer.from([n, 0, 0, 0]), Buffer.from("WEBPVP8 "), Buffer.from([2, 0, 0, 0, 1, 2])]);
    for (const whole of [good, Buffer.concat([good, Buffer.from("film")]), jpeg("1234ff00ffd9"), jpeg("1234ffd900000018"), webp(14)]) expect(wholePicture(whole)).toBe(true);
    for (const half of [good.subarray(0, 60), good.subarray(0, good.length - 12), jpeg("1234ff00"), Buffer.from(`ffd8${seg}`, "hex"), webp(40), Buffer.from("x"), Buffer.alloc(0)]) expect(wholePicture(half)).toBe(false);
  });
  const FRAME = "ffc0000b080001000201011100";
  const jpegOf = (body: string, frame = FRAME) => Buffer.from(`ffd8${frame}${body}`, "hex");
  const SCAN = "ffda0008010100003f001234ff00ffd3aa";
  it("knows a second picture inside the first, fill bytes before a restart mark, a half WebP chunk and an IEND with something in it", () => {
    const half = jpegOf(SCAN); // no end marker
    expect(imageEnd(Buffer.concat([half, jpegOf(`${SCAN}ffd9`)]))).toBeNull();
    const filled = jpegOf("ffda0008010100003f0012ffffd055ffffff0066ffd9");
    expect(imageEnd(filled)).toBe(filled.length);
    const webp = (size: number, more: string) => Buffer.concat([Buffer.from("RIFF"), Buffer.from([size, 0, 0, 0]), Buffer.from("WEBPVP8 "), Buffer.from([2, 0, 0, 0, 1, 2]), Buffer.from(more)]);
    expect(imageEnd(webp(14, ""))).toBe(22);
    expect(imageEnd(webp(19, "ANMF\x10"))).toBeNull();
    const end = Buffer.from(good.subarray(0, good.length - 12));
    expect(imageEnd(Buffer.concat([end, Buffer.from([0, 0, 0, 4]), Buffer.from("IENDabcd"), Buffer.alloc(4)]))).toBeNull();
  });
  it("a JPEG is whole only from its frame through a scan to its own end marker, with nothing after it", () => {
    expect(checkPhoto(jpegOf(`${SCAN}ffd9`))).toBe("image/jpeg");
    expect(checkPhoto(jpegOf(`${SCAN}ffc4000500aabb${SCAN}ffffd9`))).toBe("image/jpeg"); // progressive: a table and a second scan, and a fill byte
    expect(refused(jpegOf("fffe0006ffdaffd9"))).toBe("broken"); // the marks of a scan and an end, inside a comment
    expect(refused(jpegOf(`ffe20010${"00".repeat(4)}ffda0000ffd9${"00".repeat(4)}`).subarray(0, 27))).toBe("broken"); // cut behind the end marker of a thumbnail
    expect(refused(jpegOf(`${SCAN}ffd9${"41".repeat(40)}ffd9`))).toBe("broken"); // something hidden behind the end
    expect(refused(jpegOf("ffd9"))).toBe("broken"); // no scan
  });
  it("sides of zero, another signature, a PNG or WebP without a picture in it: refused", () => {
    expect(refused(jpegOf(`${SCAN}ffd9`, "ffc0000b080000000201011100"))).toBe("type"); // height 0
    expect(refused(pngOf(0, 10))).toBe("type");
    expect(refused(Buffer.concat([Buffer.from("GIF89a\0\0", "latin1"), good.subarray(8)]))).toBe("type");
    expect(refused(Buffer.concat([good, Buffer.from("x")]))).toBe("broken");
    const canvas = Buffer.concat([Buffer.from("RIFF"), Buffer.from([22, 0, 0, 0]), Buffer.from("WEBPVP8X"), Buffer.from([10, 0, 0, 0, 0, 0, 0, 0, 9, 0, 0, 9, 0, 0])]);
    expect(refused(canvas)).toBe("broken"); // names its size, holds no picture
  });
  it("the form asks for the marks themselves, not for bytes that look like them", () => {
    expect(wholePicture(Buffer.from("ffd800daffd9", "hex"))).toBe(false);
    expect(wholePicture(Buffer.concat([Buffer.from("xPNGxxxx"), good.subarray(8)]))).toBe(false);
    expect(wholePicture(Buffer.concat([good.subarray(0, 33), good.subarray(good.length - 12)]))).toBe(false); // IHDR and IEND only
  });
  it("the database checks size, type and checksum again", async () => {
    const id = A.staff.therapist.id;
    const raw = (type: string, size: number, content: Buffer, sha = createHash("sha256").update(content).digest("hex")) =>
      why(as(A, "therapist", (db) => db.query(`select photo_set('staff', $1, $2, $3, $4, $5)`, [id, sha, type, size, content])));
    expect(await raw("image/svg+xml", good.length, good)).toMatch(/ERR_INVALID_INPUT: type/);
    expect(await raw("image/png", PHOTO_MAX_BYTES + 1, good)).toMatch(/ERR_INVALID_INPUT: size/);
    expect(await raw("image/png", good.length, good, "0".repeat(64))).toMatch(/ERR_INVALID_INPUT: checksum/);
    expect(await versions(A, id)).toEqual([]);
  });
});

describe("a staff photo", () => {
  const [one, two] = [pngOf(40, 40, [200, 10, 10]), pngOf(40, 40, [10, 200, 10])];
  it("own photo: set, the same again, replace, remove, remove again; history and audit; only the photo of now opens, for everybody of the clinic", async () => {
    const me = A.staff.therapist.id;
    const seen = async (who = "cashier") => (await as(A, who, staffPhotos))[me];
    expect(await seen()).toBeUndefined();
    await as(A, "therapist", (db) => setPhoto(db, "staff", me, one, null));
    await as(A, "therapist", (db) => setPhoto(db, "staff", me, one, null));
    expect(await seen()).toBe(nameOf(one));
    expect((await as(A, "pharmacist", (db) => openPhoto(db, nameOf(one), null)))?.bytes.equals(one)).toBe(true);
    await as(A, "therapist", (db) => setPhoto(db, "staff", me, two, null));
    expect(await seen("other")).toBe(nameOf(two));
    expect(await as(A, "therapist", (db) => openPhoto(db, nameOf(one), null))).toBeNull(); // replaced
    expect(await as(A, "therapist", (db) => openPhoto(db, nameOf(two).replace("png", "jpg"), null))).toBeNull(); // the ending of another type
    await as(A, "therapist", (db) => removePhoto(db, "staff", me));
    await as(A, "therapist", (db) => removePhoto(db, "staff", me));
    expect(await seen()).toBeUndefined();
    expect(await as(A, "owner", (db) => openPhoto(db, nameOf(two), null))).toBeNull(); // taken away
    expect((await versions(A, me)).map((v) => [v.version, v.sha256 && `${v.sha256}.png`, v.set_by])).toEqual([[1, nameOf(one), me], [2, nameOf(two), me], [3, null, me]]);
    expect(await audit(A, me)).toEqual(["staff:staff_photo_set", "staff:staff_photo_set", "staff:staff_photo_removed"]);
    await as(A, "therapist", (db) => setPhoto(db, "staff", me, one, null)); // the first one once more
    expect(await seen()).toBe(nameOf(one));
  });
  it("a colleague: the owner everywhere, the manager at the own branch, nobody else", async () => {
    const { therapist, other, cashier } = A.staff;
    const put = (who: string, id: string) => why(as(A, who, (db) => setPhoto(db, "staff", id, two, null)));
    const away = (who: string, id: string) => why(as(A, who, (db) => removePhoto(db, "staff", id)));
    expect(await put("owner", other.id)).toBe("ok");
    expect(await put("manager", cashier.id)).toBe("ok");
    expect(await put("manager", other.id)).toBe("ERR_NOT_FOUND"); // another branch
    for (const who of ["cashier", "pharmacist", "other"]) {
      expect(await put(who, therapist.id)).toBe("ERR_FORBIDDEN");
      expect(await away(who, therapist.id)).toBe("ERR_FORBIDDEN");
    }
    expect((await versions(A, other.id)).map((v) => v.set_by)).toEqual([A.staff.owner.id]);
  });
  it("two changes at once are two versions", async () => {
    const id = A.staff.pharmacist.id;
    await Promise.all([one, two].map((b) => as(A, "pharmacist", (db) => setPhoto(db, "staff", id, b, null))));
    expect((await versions(A, id)).map((v) => v.version)).toEqual([1, 2]);
  });
});

describe("a product photo", () => {
  const pic = pngOf(50, 50, [30, 30, 200]);
  it("owner and manager set it; found by the catalogue item and by its stock item; replaced and taken away with audit", async () => {
    await as(A, "manager", (db) => setPhoto(db, "item", A.product, pic, null));
    expect(await as(A, "cashier", (db) => itemPhotos(db, [A.product, A.stock, A.service]))).toEqual({ [A.product]: nameOf(pic), [A.stock]: nameOf(pic) });
    expect(await as(A, "cashier", (db) => itemPhotos(db, []))).toEqual({});
    expect((await as(A, "cashier", (db) => openPhoto(db, nameOf(pic), null)))?.contentType).toBe("image/png");
    await as(A, "owner", (db) => removePhoto(db, "item", A.product));
    expect(await as(A, "cashier", (db) => itemPhotos(db, [A.product]))).toEqual({});
    expect(await audit(A, A.product)).toEqual(["catalog_item:item_photo_set", "catalog_item:item_photo_removed"]);
  });
  it("refuses the other roles, a service, a stock id as the item and an unknown kind", async () => {
    for (const who of ["cashier", "pharmacist", "therapist"]) {
      expect(await why(as(A, who, (db) => setPhoto(db, "item", A.product, pic, null)))).toBe("ERR_FORBIDDEN");
      expect(await why(as(A, who, (db) => removePhoto(db, "item", A.product)))).toBe("ERR_FORBIDDEN");
    }
    expect(await why(as(A, "owner", (db) => setPhoto(db, "item", A.service, pic, null)))).toBe("ERR_NOT_FOUND");
    expect(await why(as(A, "owner", (db) => setPhoto(db, "item", A.stock, pic, null)))).toBe("ERR_NOT_FOUND");
    expect(await why(as(A, "owner", (db) => setPhoto(db, "patient" as never, A.product, pic, null)))).toBe("ERR_INVALID_INPUT");
  });
});

describe("walls", () => {
  const secret = pngOf(60, 60, [1, 2, 3]);
  it("another clinic: not listed, not opened, not changed, also with the same picture in both", async () => {
    await as(B, "therapist", (db) => setPhoto(db, "staff", B.staff.therapist.id, secret, null));
    await as(B, "owner", (db) => setPhoto(db, "item", B.product, secret, null));
    expect(Object.keys(await as(A, "owner", staffPhotos))).not.toContain(B.staff.therapist.id);
    expect(await as(A, "owner", (db) => itemPhotos(db, [B.product, B.stock]))).toEqual({});
    expect(await as(A, "owner", (db) => openPhoto(db, nameOf(secret), null))).toBeNull();
    for (const [kind, id] of [["staff", B.staff.therapist.id], ["item", B.product]] as const) {
      expect(await why(as(A, "owner", (db) => setPhoto(db, kind, id, secret, null)))).toBe("ERR_NOT_FOUND");
      expect(await why(as(A, "owner", (db) => removePhoto(db, kind, id)))).toBe("ERR_NOT_FOUND");
      expect((await versions(B, id)).length).toBe(1);
    }
    await as(A, "owner", (db) => setPhoto(db, "staff", A.staff.owner.id, secret, null));
    await as(A, "owner", (db) => removePhoto(db, "staff", A.staff.owner.id));
    expect(await as(A, "owner", (db) => openPhoto(db, nameOf(secret), null))).toBeNull(); // B still has it: A's answer stays A's
    expect(await as(B, "cashier", (db) => openPhoto(db, nameOf(secret), null))).not.toBeNull();
  });
  it("the table: no direct read or write for the app and the vendor, no function for the vendor, never changed or emptied", async () => {
    for (const pool of [app, vendor]) {
      expect(await why(pool.query(`select 1 from photo_versions`))).toMatch(/permission denied/);
      expect(await why(pool.query(`insert into photo_versions (tenant_id, staff_id, version, set_by) values ($1, $2, 9, $2)`, [A.t, A.staff.owner.id]))).toMatch(/permission denied/);
    }
    expect(await why(as(A, "owner", (db) => db.query(`select 1 from photo_versions`)))).toMatch(/permission denied/);
    for (const q of [`select * from photo_files(null)`, `select * from photo_open('${nameOf(secret)}')`, `select photo_set('staff', '${A.staff.owner.id}', '${"0".repeat(64)}', 'image/png', 1, null)`, `select photo_remove('staff', '${A.staff.owner.id}')`])
      expect(await why(vendor.query(q))).toMatch(/permission denied/);
    expect(await why(app.query(`select * from photo_actor('staff', $1)`, [A.staff.owner.id]))).toMatch(/permission denied/); // internal
    expect(await why(app.query(`select * from photo_files(null)`))).not.toBe("ok"); // no clinic bound
    expect(await why(h.admin.query(`update photo_versions set version = 7 where tenant_id = $1`, [A.t]))).toMatch(/ERR_IMMUTABLE/);
    expect(await why(h.admin.query(`delete from photo_versions where tenant_id = $1`, [A.t]))).toMatch(/ERR_IMMUTABLE/);
    expect(await why(h.admin.query(`truncate photo_versions`))).not.toBe("ok");
  });
  it("an ended member sees and changes nothing", async () => {
    const gone = B.staff.other;
    await as(B, "owner", (db) => db.query(`select staff_end_membership($1)`, [gone.id]));
    expect(await why(as(B, "other", staffPhotos))).toBe("ERR_FORBIDDEN");
    expect(await why(as(B, "other", (db) => setPhoto(db, "staff", gone.id, secret, null)))).not.toBe("ok");
  });
});

it("with an object store the bytes stand there encrypted; a failed upload leaves nothing behind", async () => {
  const store = memoryStore();
  const objects = { os: store, ring: RING } as never;
  const pic = pngOf(70, 70, [9, 90, 190]);
  const me = B.staff.cashier.id;
  await as(B, "cashier", (db) => setPhoto(db, "staff", me, pic, objects));
  expect([...store.m.keys()]).toEqual([`tenants/${B.t}/public-media/${nameOf(pic).slice(0, 64)}`]);
  expect([...store.m.values()][0].includes(pic.subarray(0, 40))).toBe(false);
  expect((await as(B, "owner", (db) => openPhoto(db, nameOf(pic), objects)))?.bytes.equals(pic)).toBe(true);
  const broken = { os: { ...store, async put() { throw new Error("down"); } }, ring: RING } as never;
  expect(await why(as(B, "cashier", (db) => setPhoto(db, "staff", me, pngOf(71, 71), broken)))).not.toBe("ok");
  expect((await versions(B, me)).length).toBe(1);
});

it("outside a transaction nothing is registered, so a row cannot stand there without its object", async () => {
  const store = memoryStore();
  const before = await versions(A, A.staff.pharmacist.id);
  const db = await app.connect();
  try {
    expect(await why(setPhoto(db, "staff", A.staff.pharmacist.id, pngOf(72, 72), { os: store, ring: RING } as never))).toBe("ERR_FORBIDDEN");
  } finally {
    db.release();
  }
  expect([await versions(A, A.staff.pharmacist.id), store.m.size]).toEqual([before, 0]);
});

it("the same picture saved by somebody else after this transaction took its snapshot: run again, never kept as a removal", async () => {
  const pic = pngOf(73, 73);
  const { pharmacist, therapist } = B.staff;
  let begun = () => {};
  const other = new Promise<void>((go) => { begun = go; }).then(() => as(B, "therapist", (db) => setPhoto(db, "staff", therapist.id, pic, null)));
  let tries = 0;
  await withTenantContext(app, { tenantId: B.t, staffId: pharmacist.id, roles: [pharmacist.role], allowedBranchIds: [B.b1], activeBranchId: B.b1 } as never, async (db) => {
    tries += 1;
    begun();
    await other;
    await setPhoto(db, "staff", pharmacist.id, pic, null);
  }, { oneSnapshot: true });
  expect(tries).toBe(2);
  expect((await versions(B, pharmacist.id)).map((v) => v.sha256 && `${v.sha256}.png`)).toEqual([nameOf(pic)]);
});

it("the demo command sets a photo from a file, only in a database marked as staging", async () => {
  const dir = mkdtempSync(join(tmpdir(), "foto-"));
  try {
    const file = join(dir, "orang.png");
    const pic = pngOf(80, 80, [4, 5, 6]);
    writeFileSync(file, pic);
    await h.admin.query(`update auth_user set email = 'owner.demo@klinik-estetika.test' where id = (select m.account_id from staff s join memberships m on m.id = s.membership_id where s.id = $1)`, [A.staff.owner.id]);
    await h.admin.query(`insert into public_sites (tenant_id, slug, brand_name, updated_by) values ($1, 'klinik-estetika-demo', 'Demo', $2)`, [A.t, A.staff.owner.id]);
    const run = (who: string, kind: "staff" | "product" = "staff", env = "staging") =>
      why(setDemoPhotos([{ kind, who, file }], { ownerDatabaseUrl: h.ownerUrl(), appDatabaseUrl: h.urlAs(login), env: { DEPLOY_ENV: env } }));
    await h.admin.query(`insert into platform_environment (id, deploy_env) values (1, 'local') on conflict (id) do update set deploy_env = 'local'`);
    expect(await run("cashier 1")).toMatch(/REFUSED/);
    await h.admin.query(`update platform_environment set deploy_env = 'staging' where id = 1`);
    expect(await run("cashier 1", "staff", "production")).toMatch(/REFUSED/);
    expect(await run("cashier 1")).toBe("ok");
    expect(await run("P1", "product")).toBe("ok");
    expect(await run("nobody")).toMatch(/0 match/);
    expect((await as(A, "owner", staffPhotos))[A.staff.cashier.id]).toBe(nameOf(pic));
    expect((await as(A, "owner", (db) => itemPhotos(db, [A.product])))[A.product]).toBe(nameOf(pic));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("the components", () => {
  const html = (el: React.ReactElement) => renderToStaticMarkup(el);
  const face = (files: Record<string, string>, staffId?: string) => html(createElement(StaffPhotos, { files } as never, createElement(PersonAvatar, { name: "Rina Kasir", staffId })));
  it("the avatar: initials without a photo, the photo over them with one, never for a name without a staff id", () => {
    expect(face({})).toContain("RK");
    expect(face({ s1: "a.webp" }, "s2")).not.toContain("<img");
    expect(face({ s1: "a.webp" })).not.toContain("<img");
    const withPhoto = face({ s1: "a.webp" }, "s1");
    expect(withPhoto).toContain('src="/saya/foto/a.webp"');
    expect(withPhoto).toContain("RK"); // stays under it, so a photo that does not load leaves the initials
    expect(withPhoto).toMatch(/loading="lazy"/);
    expect(withPhoto).toMatch(/alt=""/);
  });
  it("the product: the neutral box without a photo", () => {
    expect(html(createElement(ProductPicture, { file: null }))).toMatch(/<svg/);
    expect(html(createElement(ProductPicture, { file: null }))).not.toContain("<img");
    expect(html(createElement(ProductPicture, { file: "b.webp" }))).toContain('src="/saya/foto/b.webp"');
  });
});
