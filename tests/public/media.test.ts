// HYG-AUDIT-10 (wave 18, migration 0173): the public hero photo and logo. Upload by Owner/Admin Pusat/Marketing only, raster only, EXIF
// refused, content-hash names, audited; served unbound only for a file the live published site names; another tenant's path, an
// unpublished site and a never-published upload are the same not-found. Both stores: the database (default) and an in-memory object
// store with the real envelope encryption (no network). Synthetic data only.
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import type { ObjectStore } from "../../src/lib/object-store/client";
import type { KekRing } from "../../src/lib/keys/envelope";
import { assignBranch, assignRole, createMembership } from "../../src/modules/org/identity";
import { publish } from "../../src/modules/catalog/catalog";
import { getSiteAdminView, publishPublicSite, resolvePublicSiteBySlug, savePublicWebField, saveSiteSettings, unpublishPublicSite } from "../../src/modules/public-site";
import { checkPublicImage, putSiteMedia, readOwnMedia, readPublicMedia, removeSiteMedia } from "../../src/modules/public-site/media";
import { pngOf } from "../support/whole-png";
import { createHarness, testPool, type Harness } from "../rls/harness";
import { handlePublicMediaGet, MEDIA_CACHE, MEDIA_CSP } from "../../src/app/(public)/media/public/[slug]/[file]/handler";

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
// A PNG header (signature + IHDR 2×1) plus a distinct tail: enough for the server sniff (the browser does the real decode).
const png = (tag: string) => pngOf(2, 1, undefined, tag);
// A JPEG whose APP1 carries EXIF, then a frame header.
const JPEG_EXIF = Buffer.concat([Buffer.from("ffd8ffe1000a457869660000aaaa", "hex"), Buffer.from("ffc0000b080001000201011100ffd9", "hex")]);
// A CommandError as code:reason; a raw PostgreSQL error as its message.
const why = (p: Promise<unknown>) => p.then(() => "ok", (e: Error & { code?: string; reason?: string }) =>
  e.code?.startsWith("ERR_") ? `${e.code}${e.reason ? `:${e.reason}` : ""}` : e.message);
const RING: KekRing = { current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) };
function memoryStore(): ObjectStore & { m: Map<string, Buffer> } {
  const m = new Map<string, Buffer>();
  return { m, async put(k, b) { m.set(k, b); }, async get(k) { return m.get(k) ?? null; }, async head(k) { return m.has(k) ? { size: m.get(k)!.length } : null; }, async delete(k) { m.delete(k); }, async list() { return { objects: [], next: null }; } };
}

let h: Harness;
let app: pg.Pool;
let appUrl: string;
let ownerPool: pg.Pool;
let n = 0;
type Rig = { tenantId: string; owner: string; marketing: string; finance: string };
let A: Rig;
let B: Rig;

async function rig(label: string): Promise<Rig> {
  const k = ++n;
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, `PT Klinik Media ${label} ${k}`]);
  await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address, whatsapp_number, publish_from)
    values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Sintetis 1, Jakarta', '+6281234567890', clock_timestamp() - interval '1 day')`, [tenantId, `med${k}`, `Cabang ${label}`]);
  const staff = async (role: "owner" | "marketing" | "finance") => {
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ($1, $2, true) returning id`,
      [`${role} ${label}`, `${role}-media-${k}-${++n}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(ownerPool, { tenantId, accountId: acc, displayName: `${role} ${label}` });
    const c = await ownerPool.connect();
    try { await assignRole(c, { tenantId, staffId, role }); } finally { c.release(); }
    return staffId;
  };
  const r = { tenantId, owner: await staff("owner"), marketing: await staff("marketing"), finance: await staff("finance") };
  // Q-15 counsel evidence approved (the publish gate).
  const content = Buffer.from(`%PDF-1.4 counsel ${k}`);
  const item = (await h.admin.query(`insert into evidence_items (tenant_id, obligation_key, state, valid_until) values ($1, 'public_site_counsel', 'approved', '2030-12-31') returning id`, [tenantId])).rows[0].id;
  const file = (await h.admin.query(`insert into evidence_files (tenant_id, item_id, version, file_name, media_type, size_bytes, sha256, content, expert_name, document_date, uploaded_by, uploaded_as, uploaded_name)
    values ($1, $2, 1, 'counsel.pdf', 'application/pdf', $3, $4, $5, 'Konsultan Hukum', '2026-11-20', $6, 'owner', 'Owner') returning id`, [tenantId, item, content.length, sha(content), content, r.owner])).rows[0].id;
  await h.admin.query(`insert into evidence_approvals (tenant_id, item_id, file_id, decision, valid_until, decided_by, decided_as, decided_name)
    values ($1, $2, $3, 'approved', '2030-12-31', $4, 'owner', 'Owner')`, [tenantId, item, file, r.owner]);
  return r;
}
const as = <R>(r: Rig, role: "owner" | "marketing" | "finance", fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, { tenantId: r.tenantId, staffId: r[role], roles: [role], allowedBranchIds: "*" }, fn);
const settings = (slug: string, heroPhoto: string | null = null) => ({ slug, brandName: "Klinik Media Sintetis", heroPhoto, showTreatments: false, showBranches: true });

beforeAll(async () => {
  h = await createHarness();
  appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  app = await openAppPool({ connectionString: appUrl, max: 6 });
  ownerPool = testPool({ connectionString: h.ownerUrl(), max: 3 });
  A = await rig("Alfa");
  B = await rig("Beta");
});
afterAll(async () => {
  await app?.end();
  await ownerPool?.end();
  await h?.close();
});

describe("HYG-AUDIT-10 public hero photo and logo", () => {
  it("the server check: raster only, EXIF refused, 5 MB cap", () => {
    expect(checkPublicImage(png("a")).contentType).toBe("image/png");
    expect(() => checkPublicImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toThrow(expect.objectContaining({ reason: "type" }));
    expect(() => checkPublicImage(Buffer.from("%PDF-1.4 x"))).toThrow(expect.objectContaining({ reason: "type" }));
    expect(() => checkPublicImage(JPEG_EXIF)).toThrow(expect.objectContaining({ reason: "exif" }));
    expect(() => checkPublicImage(Buffer.concat([png("b"), Buffer.alloc(5_242_880)]))).toThrow(expect.objectContaining({ reason: "size" }));
  });

  it("database store: Simpan first; roles; audited; served only once published, re-pointed after a slug change; never across tenants", async () => {
    const hero = png("hero-alfa");
    const logo = png("logo-alfa");
    expect(await why(as(A, "owner", (db) => putSiteMedia(db, "hero", hero, null)))).toBe("ERR_NOT_FOUND:site settings missing");
    await as(A, "owner", (db) => saveSiteSettings(db, settings("media-alfa")));
    expect(await why(as(A, "finance", (db) => putSiteMedia(db, "hero", hero, null)))).toMatch(/^ERR_FORBIDDEN/);
    const h1 = await as(A, "owner", (db) => putSiteMedia(db, "hero", hero, null));
    expect(h1.ref).toBe(`/media/public/media-alfa/${sha(hero)}.png`);
    expect((await as(A, "owner", (db) => putSiteMedia(db, "hero", hero, null))).ref).toBe(h1.ref); // same bytes: same row
    await as(A, "marketing", (db) => putSiteMedia(db, "logo", logo, null));
    expect((await h.admin.query(`select count(*)::int c from public_site_media where tenant_id = $1`, [A.tenantId])).rows[0].c).toBe(2);
    expect((await h.admin.query(`select reason_code from audit_events where tenant_id = $1 and object_kind = 'public_site' and reason_code like 'public_site_%_set' order by seq`, [A.tenantId])).rows
      .map((r) => r.reason_code)).toEqual(["public_site_hero_set", "public_site_hero_set", "public_site_logo_set"]);
    // the app role cannot read or write the table directly (definers only); rows never change
    expect(await why(app.query(`select 1 from public_site_media`))).toMatch(/permission denied/);
    expect(await why(h.admin.query(`update public_site_media set created_at = now() where tenant_id = $1`, [A.tenantId]))).toMatch(/ERR_IMMUTABLE/);

    // not published yet: nothing is served
    expect(await readPublicMedia(app, "media-alfa", `${sha(hero)}.png`, null)).toBeNull();
    // the slug changes before the first publish (the form carries the old hero ref; the logo column keeps the old slug)
    await as(A, "owner", (db) => saveSiteSettings(db, settings("media-alfa-dua", h1.ref)));
    const pub = await as(A, "owner", (db) => publishPublicSite(db));
    expect(pub.ok).toBe(true);
    const site = await resolvePublicSiteBySlug("media-alfa-dua", app);
    expect(site.state === "published" && [site.dto.heroPhoto, site.dto.logo]).toEqual([
      `/media/public/media-alfa-dua/${sha(hero)}.png`, `/media/public/media-alfa-dua/${sha(logo)}.png`]);
    const got = await readPublicMedia(app, "media-alfa-dua", `${sha(hero)}.png`, null);
    expect(got).toEqual({ contentType: "image/png", bytes: hero });
    expect((await readPublicMedia(app, "media-alfa-dua", `${sha(logo)}.png`, null))?.bytes).toEqual(logo);
    // wrong extension, the old slug, an unknown file: not found
    expect(await readPublicMedia(app, "media-alfa-dua", `${sha(hero)}.webp`, null)).toBeNull();
    expect(await readPublicMedia(app, "media-alfa", `${sha(hero)}.png`, null)).toBeNull();
    expect(await readPublicMedia(app, "media-alfa-dua", `${"0".repeat(64)}.png`, null)).toBeNull();

    // cross-tenant: B publishes its own site; A's file under B's slug is not found, and B's upload never reaches A's slug
    await as(B, "owner", (db) => saveSiteSettings(db, settings("media-beta")));
    const bHero = png("hero-beta");
    await as(B, "owner", (db) => putSiteMedia(db, "hero", bHero, null));
    expect((await as(B, "owner", (db) => publishPublicSite(db))).ok).toBe(true);
    expect(await readPublicMedia(app, "media-beta", `${sha(hero)}.png`, null)).toBeNull();
    expect(await readPublicMedia(app, "media-alfa-dua", `${sha(bHero)}.png`, null)).toBeNull();
    expect((await readPublicMedia(app, "media-beta", `${sha(bHero)}.png`, null))?.bytes).toEqual(bHero);
    // an upload after the publish is not public until the next Terbitkan
    const hero2 = png("hero-alfa-2");
    await as(A, "owner", (db) => putSiteMedia(db, "hero", hero2, null));
    expect(await readPublicMedia(app, "media-alfa-dua", `${sha(hero2)}.png`, null)).toBeNull();
    // unpublished or suspended: nothing
    await as(B, "owner", (db) => unpublishPublicSite(db));
    expect(await readPublicMedia(app, "media-beta", `${sha(bHero)}.png`, null)).toBeNull();
    await h.admin.query(`update tenants_registry set lifecycle_state = 'suspended' where id = $1`, [A.tenantId]);
    expect(await readPublicMedia(app, "media-alfa-dua", `${sha(hero)}.png`, null)).toBeNull();
    await h.admin.query(`update tenants_registry set lifecycle_state = 'live' where id = $1`, [A.tenantId]);
  });

  it("a file that stops before its end is refused; what stands behind the end is cut off before it is stored", async () => {
    const jpeg = (body: string) => Buffer.from(`ffd8ffc0000b080001000201011100${body}`, "hex");
    const scan = "ffda0008010100003f001234";
    for (const half of [png("c").subarray(0, 60), jpeg("fffe0006ffdaffd9"), jpeg(scan), jpeg("ffd9")]) expect(() => checkPublicImage(half)).toThrow(expect.objectContaining({ reason: "broken" }));
    expect(checkPublicImage(Buffer.concat([jpeg(`${scan}ffd9`), Buffer.from("film\xff\xd9", "latin1")])).picture).toEqual(jpeg(`${scan}ffd9`));
    const logo = png("logo-alfa-ekor");
    const { ref } = await as(A, "owner", (db) => putSiteMedia(db, "logo", Buffer.concat([logo, Buffer.from("<script>")]), null));
    expect(ref).toContain(sha(logo));
    expect((await as(A, "owner", (db) => readOwnMedia(db, ref.split("/").pop()!, null)))?.bytes).toEqual(logo);
  });

  it("object store: the database names the key under the tenant, the bucket holds only ciphertext, the reader decrypts and re-checks", async () => {
    const os = memoryStore();
    const objects = { os, ring: RING };
    const logo = png("logo-alfa-objek");
    await as(A, "owner", (db) => putSiteMedia(db, "logo", logo, objects));
    const key = `tenants/${A.tenantId}/public-media/${sha(logo)}`;
    expect([...os.m.keys()]).toEqual([key]);
    expect(os.m.get(key)!.includes(Buffer.from("logo-alfa-objek"))).toBe(false);
    expect((await h.admin.query(`select content is null n from public_site_media where tenant_id = $1 and sha256 = $2`, [A.tenantId, sha(logo)])).rows[0].n).toBe(true);
    expect((await as(A, "owner", (db) => publishPublicSite(db))).ok).toBe(true);
    expect((await readPublicMedia(app, "media-alfa-dua", `${sha(logo)}.png`, objects))?.bytes).toEqual(logo);
    // no store configured, or the object swapped for another: not found (never wrong bytes)
    expect(await readPublicMedia(app, "media-alfa-dua", `${sha(logo)}.png`, null)).toBeNull();
    os.m.set(key, os.m.get(`${key}`)!.subarray(0, 40));
    expect(await readPublicMedia(app, "media-alfa-dua", `${sha(logo)}.png`, objects)).toBeNull();
  });

  it("the clinic's own host end to end: proxy allows and keeps the route's headers; the handler serves the published image; staff routes stay refused", async () => {
    Object.assign(process.env, { APP_HOST: "app.test", BOOKING_HOST: "booking.test", VENDOR_HOST: "vendor.test", CLINIC_SITE_DOMAIN: "clinics.localhost", APP_DATABASE_URL: appUrl });
    const OWN = "media-alfa-dua.clinics.localhost";
    const { proxy } = await import("../../src/proxy");
    const req = (host: string, path: string, method = "GET") => new NextRequest(new URL(`http://${host}${path}`), { method, headers: { host } });
    const site = await resolvePublicSiteBySlug("media-alfa-dua", app);
    if (site.state !== "published" || !site.dto.heroPhoto) throw new Error("seed: A must be published with a hero");
    const [, , , slug, file] = site.dto.heroPhoto.split("/");
    // the proxy passes it through without the page headers (Next keeps a header the proxy set, so they would override the route's)
    const p = await proxy(req(OWN, site.dto.heroPhoto));
    expect(p.headers.get("x-middleware-next")).toBe("1");
    for (const hd of ["cache-control", "cdn-cache-control", "content-security-policy", "vary"]) expect(p.headers.get(hd), hd).toBeNull();
    // only the exact image shape of this clinic: deeper, shorter, upper-case, another slug or extension is refused before any route
    const h64 = "a".repeat(64);
    for (const bad of [`/media/public/${slug}/${h64}.png/x`, `/media/public/${slug}/x/${h64}.png`, `/media/public/${slug}`, `/media/public/${slug}/`,
      `/media/public/${slug}/${h64}.gif`, `/media/public/${slug}/${"A".repeat(64)}.png`, `/media/public/${slug}/${h64.slice(1)}.png`,
      `/media/public/-bad-/${h64}.png`, `/media/public/media-lain/${file}`, `/media/public/${slug}/${h64}.png.png`]) {
      const r = await proxy(req(OWN, bad));
      expect([r.status, r.headers.get("x-host-policy")], bad).toEqual([404, "refused"]);
    }
    // a page on that host still gets them (regression guard for the exemption's scope)
    const page = await proxy(req(OWN, "/"));
    expect(page.headers.get("cache-control")).toBe("private, no-store");
    expect(page.headers.get("content-security-policy")).toBeTruthy();
    // the handler's own headers are the final ones
    const res = await handlePublicMediaGet(slug, file, { db: app, objects: null });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(MEDIA_CACHE);
    expect(res.headers.get("content-security-policy")).toBe(MEDIA_CSP);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(sha(Buffer.from(await res.arrayBuffer()))).toBe(file.slice(0, 64));
    const missing = await handlePublicMediaGet(slug, `${"0".repeat(64)}.png`, { db: app, objects: null });
    expect([missing.status, missing.headers.get("cache-control")]).toEqual([404, "no-store"]);
    // writes, Server Actions, the app host and the booking host and staff routes: refused
    expect((await proxy(req(OWN, site.dto.heroPhoto, "POST"))).status).toBe(404);
    for (const h of ["app.test", "booking.test"]) expect((await proxy(req(h, site.dto.heroPhoto))).status, h).toBe(404);
    for (const staffPath of ["/kasir", "/pasien/foto/00000000-0000-7000-8000-000000000000", "/situs"]) {
      expect((await proxy(req(OWN, staffPath))).status, staffPath).toBe(404);
    }
  });

  it("an image already in the object store, uploaded again with no store configured: a clear refusal, nothing changes", async () => {
    const logo = (await h.admin.query(`select logo from public_sites where tenant_id = $1`, [A.tenantId])).rows[0].logo as string;
    const objectLogo = png("logo-alfa-objek");
    expect(await why(as(A, "owner", (db) => putSiteMedia(db, "hero", objectLogo, null)))).toBe("ERR_INVALID_INPUT:storage");
    expect((await h.admin.query(`select logo from public_sites where tenant_id = $1`, [A.tenantId])).rows[0].logo).toBe(logo);
  });

  it("publish visibility is an exact field match: a ref inside free text does not publish an upload", async () => {
    const hidden = png("hero-tersembunyi");
    const current = await resolvePublicSiteBySlug("media-alfa-dua", app);
    if (current.state !== "published") throw new Error("seed");
    await as(A, "owner", (db) => putSiteMedia(db, "hero", hidden, null));
    const ref = `/media/public/media-alfa-dua/${sha(hidden)}.png`;
    // the hero goes back to the published image (the form carries a ref) and the one-line summary quotes the hidden ref
    await as(A, "owner", (db) => saveSiteSettings(db, { ...settings("media-alfa-dua", current.dto.heroPhoto), oneLine: `Lihat ${ref}` }));
    expect((await as(A, "owner", (db) => publishPublicSite(db))).ok).toBe(true);
    const after = await resolvePublicSiteBySlug("media-alfa-dua", app);
    expect(after.state === "published" && after.dto.oneLine).toContain(ref);
    expect(await readPublicMedia(app, "media-alfa-dua", `${sha(hidden)}.png`, null)).toBeNull();
  });

  it("the photo of one treatment (0594): stored without touching the main photo, only of this clinic, seen by the reviewer, follows a new address, and can be taken away", async () => {
    const C = await rig("Gama");
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('PJ', $1, true) returning id`, [`pj-media-${++n}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(ownerPool, { tenantId: C.tenantId, accountId: acc, displayName: "PJ" });
    const branch = (await h.admin.query(`select id from branches where tenant_id = $1`, [C.tenantId])).rows[0].id as string;
    const rid = await assignRole(h.admin, { tenantId: C.tenantId, staffId, role: "facility_head" });
    await assignBranch(h.admin, { tenantId: C.tenantId, staffRoleId: rid, branchId: branch });
    const head = <R>(fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, { tenantId: C.tenantId, staffId, roles: ["facility_head"], allowedBranchIds: [branch], activeBranchId: branch }, fn);
    const v = await as(C, "owner", (db) => publish(db, { kind: "service", code: "FOTO" }, { name: "Facial Foto", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 300_000, category: "facial", prep_min: 0, treatment_min: 30,
      buffer_min: 0, indications: "Indikasi", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Layanan baru"));
    if (v.approvalId) await head((db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    const text = { itemId: v.itemId, publicSlug: "facial-foto", published: true, publishPrice: false, purpose: "Membersihkan pori.", performedBy: "Dokter", intervalDays: 14 };
    const row = async () => (await as(C, "owner", (db) => getSiteAdminView(db))).services.find((x) => x.itemId === v.itemId)!.webField!;
    const pic = png("perawatan-gama");
    expect(await why(as(C, "marketing", (db) => putSiteMedia(db, "treatment", pic, null)))).toBe("ERR_NOT_FOUND:site settings missing");
    await as(C, "owner", (db) => saveSiteSettings(db, settings("media-gama")));
    expect(await why(as(C, "finance", (db) => putSiteMedia(db, "treatment", pic, null)))).toMatch(/^ERR_FORBIDDEN/);
    for (let i = 0; i < 2; i++) await as(C, "marketing", async (db) => savePublicWebField(db, { ...text, heroPhoto: (await putSiteMedia(db, "treatment", pic, null)).ref, heroAlt: "Ruang tindakan" }));
    expect((await h.admin.query(`select hero_photo, logo, (select count(*)::int from public_site_media m where m.tenant_id = s.tenant_id) as files from public_sites s where tenant_id = $1`, [C.tenantId])).rows[0]).toEqual({ hero_photo: null, logo: null, files: 1 });
    expect(await row()).toMatchObject({ heroPhoto: `/media/public/media-gama/${sha(pic)}.png`, heroAlt: "Ruang tindakan", intervalDays: 14 });
    // the one who approves text and picture as one sees the picture; Finance and another clinic do not
    expect((await head((db) => readOwnMedia(db, `${sha(pic)}.png`, null)))?.bytes).toEqual(pic);
    expect(await why(as(C, "finance", (db) => readOwnMedia(db, `${sha(pic)}.png`, null)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await as(A, "owner", (db) => readOwnMedia(db, `${sha(pic)}.png`, null))).toBeNull();
    expect(await why(as(C, "marketing", (db) => savePublicWebField(db, { ...text, heroPhoto: `/media/public/media-alfa-dua/${sha(png("hero-alfa"))}.png` })))).toMatch(/^ERR_INVALID_INPUT/);
    await as(C, "owner", (db) => saveSiteSettings(db, settings("media-gama-dua")));
    expect((await row()).heroPhoto).toBe(`/media/public/media-gama-dua/${sha(pic)}.png`);
    await as(C, "marketing", (db) => savePublicWebField(db, text)); // an absent value keeps what is stored
    expect(await row()).toMatchObject({ heroPhoto: `/media/public/media-gama-dua/${sha(pic)}.png`, heroAlt: "Ruang tindakan" });
    await as(C, "marketing", (db) => savePublicWebField(db, { ...text, heroPhoto: "", heroAlt: "", caption: "", intervalDays: 0 }));
    expect(await row()).toMatchObject({ heroPhoto: null, heroAlt: null, caption: null, intervalDays: null });
  });

  it("G4: site_media_remove checks role, kind, missing site, stale ref, double press, audit, isolation, and keeps published copy", async () => {
    const D = await rig("Delta");
    const accAdm = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('Adm', $1, true) returning id`, [`adm-media-${++n}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId: adminPusat } = await createMembership(ownerPool, { tenantId: D.tenantId, accountId: accAdm, displayName: "Admin Pusat" });
    await assignRole(h.admin, { tenantId: D.tenantId, staffId: adminPusat, role: "admin_pusat" });
    const asAdmin = <R>(fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, { tenantId: D.tenantId, staffId: adminPusat, roles: ["admin_pusat"], allowedBranchIds: "*" }, fn);

    // No site settings yet
    expect(await why(as(D, "owner", (db) => removeSiteMedia(db, "hero", null)))).toBe("ERR_NOT_FOUND:site settings missing");
    // Wrong kind
    expect(await why(as(D, "owner", (db) => db.query(`select site_media_remove('treatment', null)`)))).toMatch(/ERR_INVALID_INPUT: kind/);
    // Setup site + hero + hero_small + logo + publish
    await as(D, "owner", (db) => saveSiteSettings(db, settings("media-delta")));
    const dHero = png("hero-delta"), dSmall = png("hero-delta-small"), dLogo = png("logo-delta");
    const hRef = (await as(D, "owner", (db) => putSiteMedia(db, "hero", dHero, null))).ref;
    await as(D, "owner", (db) => putSiteMedia(db, "hero_small", dSmall, null));
    const lRef = (await as(D, "marketing", (db) => putSiteMedia(db, "logo", dLogo, null))).ref;
    expect((await as(D, "owner", (db) => publishPublicSite(db))).ok).toBe(true);

    // Forbidden role
    expect(await why(as(D, "finance", (db) => removeSiteMedia(db, "hero", hRef)))).toMatch(/^ERR_FORBIDDEN/);
    // Stale ref refused
    expect(await why(as(D, "owner", (db) => removeSiteMedia(db, "hero", "/media/public/media-delta/stale.png")))).toBe("ERR_CONFLICT:picture changed");
    expect(await why(as(D, "owner", (db) => removeSiteMedia(db, "hero", null)))).toBe("ERR_CONFLICT:picture changed");

    // Admin Pusat removes hero (also clears hero_photo_small)
    expect(await asAdmin((db) => removeSiteMedia(db, "hero", hRef))).toEqual({ removed: true });
    expect((await h.admin.query(`select hero_photo, hero_photo_small, logo from public_sites where tenant_id = $1`, [D.tenantId])).rows[0]).toEqual({
      hero_photo: null, hero_photo_small: null, logo: lRef,
    });
    // Double press returns { removed: false } and writes no extra audit row
    expect(await as(D, "owner", (db) => removeSiteMedia(db, "hero", hRef))).toEqual({ removed: false });

    // Marketing removes logo
    expect(await as(D, "marketing", (db) => removeSiteMedia(db, "logo", lRef))).toEqual({ removed: true });
    expect(await as(D, "marketing", (db) => removeSiteMedia(db, "logo", lRef))).toEqual({ removed: false });

    // Audit rows written once per removal
    const audits = (await h.admin.query(`select reason_code from audit_events where tenant_id = $1 and object_kind = 'public_site' and reason_code like 'public_site_%_removed' order by seq`, [D.tenantId])).rows.map((r) => r.reason_code);
    expect(audits).toEqual(["public_site_hero_removed", "public_site_logo_removed"]);

    // Published snapshot and public media stay intact until next publish; other clinic untouched
    const pubSite = await resolvePublicSiteBySlug("media-delta", app);
    expect(pubSite.state === "published" && [pubSite.dto.heroPhoto, pubSite.dto.logo]).toEqual([hRef, lRef]);
    expect((await readPublicMedia(app, "media-delta", `${sha(dHero)}.png`, null))?.bytes).toEqual(dHero);
    expect((await readPublicMedia(app, "media-delta", `${sha(dLogo)}.png`, null))?.bytes).toEqual(dLogo);
    const aRow = (await h.admin.query(`select hero_photo, logo from public_sites where tenant_id = $1`, [A.tenantId])).rows[0];
    expect(aRow.hero_photo).toBeTruthy();
    expect(aRow.logo).toBeTruthy();
  });
});

