// Migration 0647, DEC-368: the staff's sign-in pages in the look of the clinic. Who may set it, what the key opens before a sign-in and what it does not, another clinic and the
// default untouched, the picture checks, the link and the cookie of a device, and what the pages draw. Synthetic data only.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type pg from "pg";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import type { Harness } from "../rls/harness";

const io = vi.hoisted(() => ({ rc: null as unknown, jar: new Map<string, string>(), set: [] as { name: string; value: string; options: Record<string, unknown> }[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (io.jar.has(name) ? { name, value: io.jar.get(name)! } : undefined),
    set: (name: string, value: string, options: Record<string, unknown>) => { io.jar.set(name, value); io.set.push({ name, value, options }); },
    delete: (name: string) => { io.jar.delete(name); },
  }),
}));

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("../../src/modules/org/context/store", async (orig) => ({ ...(await orig<object>()), requestContext: async () => io.rc }));

const { renewLinkAction, saveLookAction } = await import("../../src/app/(app)/pengaturan/halaman-masuk/actions");
const { APP_GROUP_ROLE, VENDOR_GROUP_ROLE, withTenantContext } = await import("../../src/db/rls/context");
const { openAppPool } = await import("../../src/db/rls/pool");
const { APP_ICONS } = await import("../../src/lib/icons");
const { assignRole, assignBranch, createMembership } = await import("../../src/modules/org/identity");
const device = await import("../../src/modules/org/sign-in-look/device");
const L = await import("../../src/modules/org/sign-in-look/look");
const { changeSetting } = await import("../../src/modules/settings/settings");
const { hashToken } = await import("../../src/modules/org/staff/staff");
const { GET: openLink } = await import("../../src/app/(auth)/masuk/klinik/[kunci]/route");
const { GET: openFile } = await import("../../src/app/(auth)/masuk/klinik/[kunci]/[berkas]/route");
const { ClinicFrame } = await import("../../src/app/(auth)/clinic-frame");
const { EntryFrame } = await import("../../src/app/(auth)/entry-frame");
const { createHarness, testPool } = await import("../rls/harness");
const { pngOf } = await import("../support/whole-png");

let h: Harness;
let app: pg.Pool;
let vendor: pg.Pool;
let ownerPool: pg.Pool;
let n = 0;
type Rig = { t: string; b: string; staff: Record<string, string> };
let A: Rig;
let B: Rig;
const reason = (p: Promise<unknown>) => p.then(() => "ok", (e: { reason?: string }) => e.reason);
const why = (p: Promise<unknown>) => p.then(() => "ok", (e: Error & { code?: string }) => (e.code?.startsWith("ERR_") ? e.code : e.message));
const as = <R>(r: Rig, role: Role, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, { tenantId: r.t, staffId: r.staff[role], roles: [role], allowedBranchIds: role === "manager" ? [r.b] : "*", ...(role === "manager" && { activeBranchId: r.b }) } as never, fn);
async function rig(): Promise<Rig> {
  const k = ++n;
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [t, `PT Klinik Pintu ${k}`]);
  const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [t, `PINTU${k}`])).rows[0].id as string;
  const staff: Rig["staff"] = {};
  for (const role of ["owner", "admin_pusat", "marketing", "manager"] as Role[]) {
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ($1, $2, true) returning id`, [role, `${role}.pintu${k}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: acc, displayName: `${role} ${k}` });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role === "manager") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
    staff[role] = staffId;
  }
  return { t, b, staff };
}
const icons = (seed: number) => ([512, 192, 48] as const).map((side) => pngOf(side, side, [seed, 40, 90]));
const nameOf = (b: Buffer) => `${createHash("sha256").update(b).digest("hex")}.png`;
/** Saves on top of what is there. */
const save = (r: Rig, v: Partial<Parameters<typeof L.saveSignInLook>[1]> & { logoFile?: Buffer; iconFiles?: Buffer[] } = {}) => as(r, "owner", async (db) => {
  const { logoFile, iconFiles, ...rest } = v;
  const logo = logoFile ? { logo: await L.putSignInLogo(db, logoFile, null) } : {};
  const ic = iconFiles ? { icons: await L.putSignInIcons(db, iconFiles, null) } : {};
  return L.saveSignInLook(db, { seen: (await L.signInLook(db)).version, enabled: true, ...logo, ...ic, ...rest });
});
const file = async (key: string, berkas: string) => openFile(new Request("http://x/"), { params: Promise.resolve({ kunci: key, berkas }) } as never);
const frame = async () => renderToStaticMarkup(await ClinicFrame({ scene: null, title: "Masuk", children: null }));

beforeAll(async () => {
  h = await createHarness();
  ownerPool = testPool({ connectionString: h.ownerUrl(), max: 4 });
  const login = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  app = await openAppPool({ connectionString: login, max: 4 }, APP_GROUP_ROLE);
  vendor = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 2 }, VENDOR_GROUP_ROLE);
  process.env.APP_DATABASE_URL = login;
  process.env.APP_URL = "https://app.klinik-sintetis.test";
  A = await rig();
  B = await rig();
}, 240_000);
afterAll(async () => {
  await (await (await import("../../src/modules/org/context/store")).appPool()).end();
  await Promise.all([app, vendor, ownerPool].map((p) => p?.end()));
  await h?.close();
});
beforeEach(() => { io.jar.clear(); io.set.length = 0; });

describe("who may set it", () => {
  it("only the Owner sees, uploads and saves", async () => {
    for (const role of ["admin_pusat", "marketing", "manager"] as Role[]) {
      expect(await why(as(A, role, (db) => L.signInLook(db)))).toBe("ERR_FORBIDDEN");
      expect(await why(as(A, role, (db) => L.putSignInLogo(db, pngOf(9, 9, [1, 2, 3]), null)))).toBe("ERR_FORBIDDEN");
      expect(await why(as(A, role, (db) => L.putSignInIcons(db, icons(1), null)))).toBe("ERR_FORBIDDEN");
      expect(await why(as(A, role, (db) => L.saveSignInLook(db, { seen: 0, enabled: true })))).toBe("ERR_FORBIDDEN");
    }
    expect((await as(A, "owner", (db) => L.signInLook(db))).version).toBe(0);
  });
  it("no table right for anybody, no function for the console, history never changes", async () => {
    await save(A);
    for (const p of [app, vendor]) expect(await why(p.query(`select 1 from sign_in_looks`))).toMatch(/permission denied/);
    const rights = (await h.admin.query(`select p.proname as f, has_function_privilege($1, p.oid, 'execute') as app, has_function_privilege($2, p.oid, 'execute') as vendor
       from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'sign\\_in\\_%' order by 1`, [APP_GROUP_ROLE, VENDOR_GROUP_ROLE])).rows;
    expect(rights.map((r) => r.f)).toEqual(["sign_in_file", "sign_in_key_for", "sign_in_look_by_key", "sign_in_look_of", "sign_in_look_save", "sign_in_look_view", "sign_in_looks_guard", "sign_in_picture_by_key", "sign_in_picture_put"]);
    expect(rights.filter((r) => r.vendor)).toEqual([]);
    expect(rights.filter((r) => !r.app).map((r) => r.f)).toEqual(["sign_in_file", "sign_in_look_of", "sign_in_looks_guard"]);
    for (const q of [`sign_in_look_view()`, `sign_in_key_for(null)`, `sign_in_look_save(0, true, null, null, false)`, `sign_in_picture_put('icon', repeat('0', 64), 'image/png', 1, null)`])
      expect(await why(app.query(`select ${q}`)), q).toMatch(/ERR_FORBIDDEN/); // nobody bound
    expect(await why(h.admin.query(`update sign_in_looks set enabled = false where tenant_id = $1`, [A.t]))).toMatch(/ERR_IMMUTABLE/);
    expect(await why(h.admin.query(`delete from sign_in_looks where tenant_id = $1`, [A.t]))).toMatch(/ERR_IMMUTABLE/);
  });
  it("a save on an older version is refused, and every save leaves an audit event", async () => {
    const before = (await as(A, "owner", (db) => L.signInLook(db))).version;
    await save(A);
    expect(await why(as(A, "owner", (db) => L.saveSignInLook(db, { seen: before, enabled: false })))).toBe("ERR_VERSION_CONFLICT");
    expect((await h.admin.query(`select count(*)::int as n from audit_events where tenant_id = $1 and reason_code = 'sign_in_look_set'`, [A.t])).rows[0].n).toBeGreaterThanOrEqual(2);
  });
});

describe("before the sign-in", () => {
  it("the key opens this clinic's look and pictures; the other clinic and the default stay as they are", async () => {
    const logo = pngOf(60, 20, [200, 10, 90]);
    const pics = icons(11);
    const { key } = await save(A, { logoFile: logo, iconFiles: pics });
    const other = await save(B);
    expect(await L.lookByKey(app, key)).toEqual({ name: "PT Klinik Pintu 1", accent: "#0A6E86", logo: nameOf(logo), icon: nameOf(pics[0]), icon192: nameOf(pics[1]), icon48: nameOf(pics[2]) });
    expect(await L.lookByKey(app, other.key)).toMatchObject({ name: "PT Klinik Pintu 2", logo: null, icon: null });
    const served = await file(key, nameOf(logo));
    expect([served.status, served.headers.get("content-type"), Buffer.from(await served.arrayBuffer()).equals(logo)]).toEqual([200, "image/png", true]);
    for (const p of pics) {
      const r = await file(key, nameOf(p));
      expect([r.status, Buffer.from(await r.arrayBuffer()).equals(p)]).toEqual([200, true]);
    }
    for (const p of [logo, ...pics]) expect((await file(other.key, nameOf(p))).status).toBe(404); // A's pictures under B's key
    expect((await file(key, nameOf(logo).replace(".png", ".jpg"))).status).toBe(404);

    expect(await frame()).toContain("KlinikMu"); // a browser that knows no clinic
    expect(await frame()).not.toContain("Pintu");
    expect(await device.lookIcons()).toBe(APP_ICONS);
    io.jar.set(device.LOOK_COOKIE, key);
    const html = await frame();
    expect(html).toContain("PT Klinik Pintu 1");
    expect(html).toContain("memakai KlinikMu");
    expect(html).toContain(`/masuk/klinik/${key}/${nameOf(logo)}`);
    expect(html).toContain("--tint:#0A6E86");
    const meta = await device.lookIcons();
    expect(JSON.stringify(meta.icons)).toContain(nameOf(pics[2]));
    const manifest = await (await file(key, "manifest.webmanifest")).json();
    expect([manifest.name, manifest.icons.map((i: { sizes: string }) => i.sizes)]).toEqual(["PT Klinik Pintu 1", ["192x192", "512x512"]]);
    io.jar.set(device.LOOK_COOKIE, other.key);
    const second = await frame();
    expect(second).toContain("PT Klinik Pintu 2");
    expect(second).toContain(">P2<"); // no logo: the initials
    expect((await device.lookIcons()).icons).toBe(APP_ICONS.icons);
  });
  it("a wrong key, a renewed one, a look that is off and a closed clinic are one and the same answer", async () => {
    const { key } = await save(A);
    const nothing = [];
    nothing.push(await L.lookByKey(app, "0".repeat(32)), await L.lookByKey(app, "tidak-ada"), await L.lookByKey(app, A.t));
    const renewed = await save(A, { newLink: true });
    expect(renewed.key).not.toBe(key);
    for (const k of [key, renewed.key]) expect(k).toMatch(/^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/); // a random uuid: 122 bits
    nothing.push(await L.lookByKey(app, key));
    await save(A, { enabled: false });
    nothing.push(await L.lookByKey(app, renewed.key));
    expect((await file(renewed.key, "manifest.webmanifest")).status).toBe(404);
    await save(A);
    expect(await L.lookByKey(app, renewed.key)).not.toBeNull(); // on again with the same link
    const theirs = await save(B);
    expect(await L.lookByKey(app, theirs.key)).not.toBeNull();
    await h.admin.query(`update tenants_registry set lifecycle_state = 'closed' where id = $1`, [B.t]);
    nothing.push(await L.lookByKey(app, theirs.key));
    await h.admin.query(`update tenants_registry set lifecycle_state = 'live' where id = $1`, [B.t]);
    expect(nothing.every((x) => x === null)).toBe(true);
    io.jar.set(device.LOOK_COOKIE, key);
    expect(await frame()).not.toContain("Pintu");
  });
  it("the link gives every key the same answer and keeps it in a cookie scripts cannot read", async () => {
    const { key } = await save(A);
    const answers = [];
    for (const k of [key, "f".repeat(32)]) {
      const r = await openLink(new Request("http://x/"), { params: Promise.resolve({ kunci: k }) } as never);
      answers.push([r.status, [...r.headers]]);
      expect(io.jar.get(device.LOOK_COOKIE)).toBe(k);
    }
    expect(answers[0]).toEqual(answers[1]);
    expect(JSON.stringify(answers[0])).toMatch(/30[37].*"location","(https:\/\/app\.klinik-sintetis\.test)?\/masuk"/);
    expect(io.set[0].options).toMatchObject({ httpOnly: true, sameSite: "lax", secure: true, path: "/" });
    io.jar.clear();
    await openLink(new Request("http://x/"), { params: Promise.resolve({ kunci: "<script>" }) } as never);
    expect(io.jar.size).toBe(0);
  });
  it("the database being away never closes the sign-in page", async () => {
    io.jar.set(device.LOOK_COOKIE, (await save(A)).key);
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { appPool } = await import("../../src/modules/org/context/store");
    const pool = await appPool();
    const broken = vi.spyOn(pool, "query").mockImplementation((() => Promise.reject(new Error("away"))) as never);
    expect(await frame()).toContain("KlinikMu");
    broken.mockRestore();
    said.mockRestore();
  });
  it("the console never takes a clinic's look", async () => {
    io.jar.set(device.LOOK_COOKIE, (await save(A)).key);
    const html = renderToStaticMarkup(createElement(EntryFrame, { surface: "vendor", clinic: { name: "Klinik Pintu", accent: "#7A2E52", logo: "/x.png" }, scene: null, title: "Masuk" } as never));
    expect(html).toContain("Konsol Pengelola");
    expect(html).not.toContain("Pintu");
    expect(html).not.toContain("style=");
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
    const uses = (dir: string) => files(dir).filter((f) => /\.tsx?$/.test(f) && /sign-in-look|clinic-frame|clinic_look/.test(readFileSync(f, "utf8")));
    expect(uses("src/app/vendor")).toEqual([]);
    // Presentation only (R8): the sign-in itself, the session and the choice of a clinic never read what a device remembers; the one place that touches it writes it, after the change.
    expect([...uses("src/auth"), ...uses("src/modules").filter((f) => !f.startsWith("src/modules/org/sign-in-look/"))]).toEqual(["src/modules/org/context/actions.ts"]);
    expect(readFileSync("src/modules/org/context/actions.ts", "utf8").match(/sign-in-look.*|rememberClinic\(.*/g)).toHaveLength(2);
  });
});

describe("one source of name, colour and logo", () => {
  it("another link changes only the link: what Admin Pusat changed meanwhile still waits", async () => {
    const before = await save(B);
    const shown = await L.lookByKey(app, before.key);
    await as(B, "admin_pusat", (db) => changeSetting(db, { key: "SET-1", branchId: null, value: { nama: "Nama Orang Lain", aksen: "#8A3B5E" }, reason: "Uji tautan" }));
    const renewed = await save(B, { newLink: true });
    expect(await L.lookByKey(app, renewed.key)).toEqual(shown);
    expect((await as(B, "owner", (db) => L.signInLook(db))).now).toMatchObject({ name: "Nama Orang Lain", accent: "#8A3B5E" });
    expect(shown!.accent).not.toBe("#8A3B5E");
  });
  it("a change by Admin Pusat waits until the Owner saves", async () => {
    const { key } = await save(A);
    await as(A, "admin_pusat", (db) => changeSetting(db, { key: "SET-1", branchId: null, value: { nama: "Klinik Ayu Pintu", aksen: "#8A3B5E" }, reason: "Uji nama" }));
    expect((await L.lookByKey(app, key))!.name).toBe("PT Klinik Pintu 1");
    expect((await as(A, "owner", (db) => L.signInLook(db))).now).toMatchObject({ name: "Klinik Ayu Pintu", accent: "#8A3B5E" });
    await save(A);
    expect(await L.lookByKey(app, key)).toMatchObject({ name: "Klinik Ayu Pintu", accent: "#8A3B5E" });
  });
  it("a logo set here is the logo of Situs Klinik too; without a site it still works", async () => {
    await h.admin.query(`insert into public_sites (tenant_id, slug, state, brand_name, updated_by) values ($1, 'klinik-pintu', 'draft', 'Klinik Ayu Pintu', $2)`, [A.t, A.staff.owner]);
    const logo = pngOf(33, 11, [4, 5, 6]);
    await save(A, { logoFile: logo });
    const site = (await h.admin.query(`select slug, logo from public_sites where tenant_id = $1`, [A.t])).rows[0];
    expect(site.logo).toBe(`/media/public/${site.slug}/${nameOf(logo)}`);
    await save(B, { logoFile: pngOf(12, 12, [7, 7, 7]) });
    expect((await h.admin.query(`select count(*)::int as n from public_sites where tenant_id = $1`, [B.t])).rows[0].n).toBe(0);
  });
  it("taking the pictures away, and leaving them as they are", async () => {
    const { key } = await save(A, { logoFile: pngOf(31, 11, [4, 5, 6]), iconFiles: icons(50) });
    await save(A);
    expect(await L.lookByKey(app, key)).toMatchObject({ logo: expect.stringMatching(/png$/), icon: expect.stringMatching(/png$/) });
    await save(A, { logo: null, icons: null });
    expect(await L.lookByKey(app, key)).toMatchObject({ logo: null, icon: null, icon48: null });
    expect((await file(key, nameOf(pngOf(31, 11, [4, 5, 6])))).status).toBe(404); // a picture that was taken away
  });
  it("a logo Marketing puts on Situs Klinik waits too", async () => {
    const { key } = await save(A, { logoFile: pngOf(21, 9, [1, 1, 1]) });
    const { putSiteMedia } = await import("../../src/modules/public-site/media");
    await as(A, "marketing", (db) => putSiteMedia(db, "logo", pngOf(22, 9, [2, 2, 2]), null));
    expect((await L.lookByKey(app, key))!.logo).toBe(nameOf(pngOf(21, 9, [1, 1, 1])));
    expect((await as(A, "owner", (db) => L.signInLook(db))).now.logo).toBe(nameOf(pngOf(22, 9, [2, 2, 2])));
  });
});

describe("pictures", () => {
  it("refuses SVG, a wrong size and another clinic's picture", async () => {
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`);
    expect(await why(save(A, { logoFile: svg }))).toBe("ERR_INVALID_INPUT");
    expect(await why(save(A, { iconFiles: [svg, svg, svg] }))).toBe("ERR_INVALID_INPUT");
    expect(await why(save(A, { iconFiles: [...icons(3)].reverse() }))).toBe("ERR_INVALID_INPUT");
    const heavy = (side: number) => pngOf(side, side, [1, 2, 3], "x".repeat(1_048_576)); // whole pictures, only too large
    expect(await reason(save(A, { logoFile: heavy(9) }))).toBe("size");
    expect(await reason(save(A, { iconFiles: [heavy(512), ...icons(3).slice(1)] }))).toBe("size");
    expect(await why(save(A, { logoFile: pngOf(9, 9, [1, 2, 3], "x".repeat(1_000_000)) }))).toBe("ok");
    const theirs = pngOf(77, 7, [9, 9, 9]);
    await save(B, { logoFile: theirs });
    expect(await why(save(A, { logo: nameOf(theirs).slice(0, 64) }))).toBe("ERR_NOT_FOUND");
    await save(B, { iconFiles: icons(99) });
    expect(await why(save(A, { icons: icons(99).map((p) => nameOf(p).slice(0, 64)) }))).toBe("ERR_NOT_FOUND");
  });
});

describe("what a device remembers", () => {
  it("the clinic after a sign-in, nothing while its look is off, and the clinic of an open invitation", async () => {
    const { key } = await save(A);
    const ctx = (r: Rig) => ({ tenantId: r.t, staffId: r.staff.marketing, roles: ["marketing"], actingRole: "marketing", allowedBranchIds: "*" }) as never;
    await device.rememberClinic(ctx(A));
    expect(io.jar.get(device.LOOK_COOKIE)).toBe(key);
    await save(B, { enabled: false });
    await device.rememberClinic(ctx(B));
    expect(io.jar.has(device.LOOK_COOKIE)).toBe(false); // never the clinic of the person before
    await h.admin.query(`insert into staff_invitations (tenant_id, email, display_name, roles, branch_ids, token_hash, expires_at, invited_by) values ($1, 'baru@klinik-sintetis.test', 'Baru', '{marketing}', '{}', $2, now() + interval '1 day', $3)`, [A.t, hashToken("undangan-uji"), A.staff.owner]);
    await h.admin.query(`insert into staff_invitations (tenant_id, email, display_name, roles, branch_ids, token_hash, expires_at, invited_by) values ($1, 'baru@klinik-sintetis.test', 'Baru', '{marketing}', '{}', $2, now() + interval '1 day', $3)`, [B.t, hashToken("undangan-b"), B.staff.owner]);
    await device.rememberInvitation("undangan-lain");
    expect(io.jar.size).toBe(0);
    await device.rememberInvitation("undangan-uji");
    expect(io.jar.get(device.LOOK_COOKIE)).toBe(key);
    await device.rememberInvitation("undangan-b"); // a clinic without a look of its own: not the clinic before
    expect(io.jar.has(device.LOOK_COOKIE)).toBe(false);
  });
});

describe("the form of Pengaturan", () => {
  const send = async (r: Rig, role: Role, v: Record<string, string | Buffer>) => {
    const { now } = await as(r, "owner", (db) => L.signInLook(db));
    io.rc = { kind: "ok", active: { context: { tenantId: r.t, staffId: r.staff[role], roles: [role], actingRole: role, allowedBranchIds: "*" } } };
    const f = new FormData();
    for (const [k, x] of Object.entries({ ctx_t: r.t, ctx_r: role, ctx_b: "", tampil: "on", logo: "keep", ikon: "keep", nama_lama: now.name, aksen_lama: now.accent ?? "", nama: "Klinik Bunga", aksen: "#7A2E52", ...v })) f.set(k, typeof x === "string" ? x : new Blob([new Uint8Array(x)]));
    return saveLookAction({}, f);
  };
  const version = async (r: Rig) => String((await as(r, "owner", (db) => L.signInLook(db))).version);

  it("saves name, colour and pictures, and this device shows them", async () => {
    const [logo, pics] = [pngOf(40, 14, [70, 70, 1]), icons(71)];
    expect(await send(B, "owner", { seen: await version(B), logo: "new", logo_file: logo, ikon: "new", ikon_512: pics[0], ikon_192: pics[1], ikon_48: pics[2] })).toEqual({ ok: expect.stringContaining("Tersimpan") });
    const html = await frame();
    expect(html).toContain("Klinik Bunga");
    expect(html).toContain("--tint:#7A2E52");
    expect(html).toContain(nameOf(logo));
    expect(await as(B, "owner", (db) => db.query(`select setting_value_at('SET-1', null, clock_timestamp()) as v`)).then((r) => r.rows[0].v)).toEqual({ nama: "Klinik Bunga", aksen: "#7A2E52" });
  });
  it("refuses a colour nobody can read with the nearest one that can be read, an empty name, another role and a stale page", async () => {
    const seen = await version(B);
    expect((await send(B, "owner", { seen, aksen: "#FFC0CB" })).fields?.aksen).toMatch(/terlalu terang.*#[0-9A-F]{6}/);
    expect((await send(B, "owner", { seen, nama: " " })).fields?.nama).toBeTruthy();
    expect((await send(B, "admin_pusat", { seen })).error).toContain("Hanya Owner");
    expect((await send(B, "owner", { seen: "0" })).error).toContain("sudah diubah");
    expect((await send(B, "owner", { seen, ctx_t: A.t })).error).toBeTruthy();
    expect(await version(B)).toBe(seen);
    expect(await L.lookByKey(app, io.jar.get(device.LOOK_COOKIE) ?? "0")).toBeNull(); // nothing was remembered by a refusal
  });
  it("a chosen picture that did not arrive, a colour that is no colour and a site logo other than the one on the screen are refused; nothing is kept", async () => {
    const seen = await version(B);
    expect((await send(B, "owner", { seen, logo: "new" })).error).toContain("tidak terkirim utuh");
    expect((await send(B, "owner", { seen, ikon: "new", ikon_512: icons(5)[0] })).error).toContain("tidak terkirim utuh");
    expect((await send(B, "owner", { seen, logo: "new", logo_file: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>") })).error).toContain("SVG belum bisa");
    expect((await send(B, "owner", { seen, aksen: "red;}body{" })).fields?.aksen).toBeTruthy();
    expect((await send(B, "owner", { seen, logo: "site", logo_situs: "lain.png", nama: "Klinik Tidak Jadi" })).error).toContain("sudah diubah");
    expect((await send(B, "owner", { seen, nama_lama: "Nama Sebelum Diubah Orang" })).error).toContain("sudah diubah");
    const now = await as(B, "owner", (db) => L.signInLook(db));
    expect([String(now.version), now.now.name]).toEqual([seen, "Klinik Bunga"]);
    const better = (await send(B, "owner", { seen, aksen: "#FFC0CB" })).fields!.aksen.match(/#[0-9A-F]{6}/)![0];
    expect((await send(B, "owner", { seen, aksen: better })).ok).toBeTruthy(); // the colour it offers is accepted
    expect((await send(B, "owner", { seen: await version(B) })).ok).toBeTruthy();
  });
  it("the page draws the preview with the clinic's name and warns what waits", async () => {
    const { SignInLookPanel } = await import("../../src/app/(app)/pengaturan/halaman-masuk/form");
    const look = await as(B, "owner", (db) => L.signInLook(db));
    const html = renderToStaticMarkup(createElement(SignInLookPanel, { ctx: { t: B.t, r: "owner", b: "" } as never, look: { ...look, now: { ...look.now, name: "Klinik Baru" } }, link: "https://app.klinik-sintetis.test/masuk/klinik/x" }));
    expect(html).toContain("Pratinjau halaman masuk Klinik Baru");
    expect(html).toContain("Sudah berubah sejak terakhir disimpan di sini: nama.");
  });
  it("another link: the old one shows KlinikMu; another role, clinic or an old page is refused", async () => {
    const attempt = async (role: Role, v: Record<string, string>) => {
      io.rc = { kind: "ok", active: { context: { tenantId: B.t, staffId: B.staff[role], roles: [role], actingRole: role, allowedBranchIds: "*" } } };
      const g = new FormData();
      for (const [k, x] of Object.entries({ ctx_t: B.t, ctx_r: role, ctx_b: "", seen: await version(B), ...v })) g.set(k, x);
      return (await renewLinkAction({}, g)).error;
    };
    expect(await attempt("admin_pusat", {})).toContain("Hanya Owner");
    expect(await attempt("marketing", {})).toContain("Hanya Owner");
    expect(await attempt("owner", { ctx_t: A.t })).toBeTruthy();
    expect(await attempt("owner", { seen: "1" })).toContain("sudah diubah");
    const old = (await as(B, "owner", (db) => L.signInLook(db))).key!;
    io.rc = { kind: "ok", active: { context: { tenantId: B.t, staffId: B.staff.owner, roles: ["owner"], actingRole: "owner", allowedBranchIds: "*" } } };
    const f = new FormData();
    for (const [k, x] of Object.entries({ ctx_t: B.t, ctx_r: "owner", ctx_b: "", seen: await version(B) })) f.set(k, x);
    expect((await renewLinkAction({}, f)).ok).toBeTruthy();
    expect(await L.lookByKey(app, old)).toBeNull();
    expect(await L.lookByKey(app, io.jar.get(device.LOOK_COOKIE)!)).toMatchObject({ name: "Klinik Bunga" });
  });
});

describe("the staff app in the look of the clinic (loadShell)", () => {
  const shell = async (r: Rig, role: Role, branch: string | null = role === "manager" ? r.b : null) => {
    const { loadShell } = await import("../../src/components/shell/data");
    io.rc = { kind: "ok", accountId: "x", active: {
      context: { tenantId: r.t, staffId: r.staff[role], roles: [role], actingRole: role, allowedBranchIds: role === "manager" ? [r.b] : "*", ...(branch && { activeBranchId: branch }) },
      tenantWide: role !== "manager", roles: [role], branches: [], clinic: { name: "Klinik" }, clinics: [], staffName: role } };
    const s = await loadShell({ counts: true });
    if (s.kind !== "ok") throw new Error(s.kind);
    await s.context.menuCounts;
    return s.context;
  };
  const colour = (r: Rig, aksen: string) => as(r, "admin_pusat", (db) => changeSetting(db, { key: "SET-1", branchId: null, value: { nama: "Klinik Menu", aksen }, reason: "Uji menu" }));

  it("every role gets logo and colour of its own clinic; a colour taken back in SET-1 is gone, one from Situs Klinik shows", async () => {
    const C = await rig();
    const D = await rig();
    const pic = pngOf(40, 12, [90, 30, 60]);
    await colour(C, "#8A2E5C");
    await save(C, { logoFile: pic });
    const { key } = await as(C, "owner", (db) => L.signInLook(db));
    for (const role of ["owner", "marketing", "manager"] as Role[]) {
      expect(await shell(C, role), role).toMatchObject({ accent: "#8A2E5C", logo: `/masuk/klinik/${key}/${nameOf(pic)}`, clinicBranches: 1 });
      const other = await shell(D, role);
      expect([other.accent, other.logo, other.clinicBranches], role).toEqual([undefined, undefined, 1]);
    }
    const nowhere = await shell(C, "manager", null); // no branch chosen yet: the letters, and the rest of the frame
    expect([nowhere.accent, nowhere.logo, nowhere.clinicBranches]).toEqual(["#8A2E5C", undefined, 1]);
    await colour(C, "#0A6E86");
    const back = await shell(C, "owner");
    expect([back.accent, back.logo]).toEqual([undefined, `/masuk/klinik/${key}/${nameOf(pic)}`]);
    // SET-1 never held this one: it came from Situs Klinik when the Owner saved the look
    await h.admin.query(`insert into sign_in_looks (tenant_id, version, enabled, name, accent, link_key, set_by) select tenant_id, version + 1, true, name, '#1F4E79', link_key, set_by from sign_in_look_of($1)`, [C.t]);
    expect((await shell(C, "manager")).accent).toBe("#1F4E79");
  });
});
