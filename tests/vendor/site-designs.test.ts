// Custom designs of the public clinic site and the flag writer (drizzle/0429, CLINIC-SITE.md 6.4) on real PostgreSQL: only the platform owner with a fresh
// second factor writes, a design is live only after its preview was opened, the flag off or one step gives the default, history stays, clinics never mix.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_GROUP_ROLE, VENDOR_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { assignRole, createMembership } from "../../src/modules/org/identity";
import { backToDefault, currentDesign, designOpened, siteDesign } from "../../src/modules/public-site/design";
import { isFeatureFlagOn, listFeatureFlags } from "../../src/modules/vendor/console/console";
import { listSiteDesigns, setFeatureFlag, stepSiteDesign } from "../../src/modules/vendor/site-designs/site-designs";
import { bootstrapVendor, createVendorStaff } from "../../src/modules/vendor/staff/staff";
import { CUSTOM_DESIGNS, type CustomDesign } from "../../src/site-designs/_registry";
import { createHarness, type Harness, testPool } from "../rls/harness";

const IP = "203.0.113.10", KEY = "site_custom_design";
let h: Harness, app: pg.Pool, desk: pg.Pool, owner: pg.Pool;
let n = 0;
type Clinic = { tenantId: string; owner: string; admin_pusat: string; marketing: string; finance: string; slug: string };
type Role = "owner" | "admin_pusat" | "marketing" | "finance";
type Person = { token: string; ip: string };
let A: Clinic, B: Clinic, po: Person, sup: Person, old: Person;

async function clinic(): Promise<Clinic> {
  const k = ++n;
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, `PT Klinik Desain ${k}`]);
  const staff: Record<string, string> = {};
  for (const role of ["owner", "admin_pusat", "marketing", "finance"] as const) {
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ($1, $2, true) returning id`, [role, `${role}-des-${++n}@klinik-sintetis.test`])).rows[0].id;
    const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: `${role} ${k}` });
    await assignRole(h.admin, { tenantId, staffId, role });
    staff[role] = staffId;
  }
  const slug = `klinik-desain-${k}`;
  await h.admin.query(`insert into public_sites (tenant_id, slug, state, first_published_at, brand_name, updated_by) values ($1, $2, 'unpublished', now(), 'Klinik Desain', $3)`, [tenantId, slug, staff.owner]);
  return { tenantId, slug, ...staff } as Clinic;
}
async function person(name: string, roles?: ("support")[], mfaAgo = "0 minutes", acc?: string): Promise<Person & { acc: string }> {
  acc ??= (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ($1, $2, true) returning id`, [name, `v-des-${++n}@vendor-sintetis.test`])).rows[0].id as string;
  if (roles) {
    const c = await owner.connect();
    try { await createVendorStaff(c, { accountId: first, ip: IP, mfaAt: new Date() }, acc, name, roles); } finally { c.release(); }
  }
  const token = `des${++n}${randomBytes(12).toString("hex")}`;
  await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', 'vendor', now() - $3::interval)`, [acc, token, mfaAgo]);
  return { token, ip: IP, acc };
}
let first = "";
const as = <R,>(c: Clinic, role: Role, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, { tenantId: c.tenantId, staffId: c[role], roles: [role], allowedBranchIds: "*" }, fn);
const flag = (c: Clinic, on: boolean, p: Person = po, o: { decision?: string; reason?: string; key?: string } = {}) =>
  setFeatureFlag(desk, p, { tenant: c.tenantId, key: o.key ?? KEY, on, decision: o.decision ?? "DEC-240", reason: o.reason ?? "Kontrak desain khusus" });
const step = (c: Clinic, s: string, o: { p?: Person; design?: string | null; contract?: number | null; decision?: string; reason?: string } = {}) =>
  desk.query(`select vendor_console_site_design_step($1, $2, $3, $4, $5, $6, $7, $8) as r`,
    [(o.p ?? po).token, IP, c.tenantId, s, o.design === undefined ? "contoh-studio" : o.design, o.contract === undefined ? 1 : o.contract, o.decision ?? "", o.reason ?? ""]).then((r) => r.rows[0].r as { ok: boolean; reason?: string; code?: string });
const GO = { decision: "dec-241", reason: "Klinik setuju dengan pratinjaunya" };
const rows = async (c: Clinic) => (await h.admin.query(`select state, design_key from tenant_site_designs where tenant_id = $1 order by created_at, id`, [c.tenantId])).rows.map((r) => `${r.design_key} ${r.state}`);

beforeAll(async () => {
  h = await createHarness();
  owner = testPool({ connectionString: h.ownerUrl(), max: 3 });
  desk = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 6 }, VENDOR_GROUP_ROLE);
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  const one = await person("Pemilik Platform");
  first = one.acc;
  const c = await owner.connect();
  try { await bootstrapVendor(c, first, "Pemilik Platform", "203.0.113.0/24", "Kantor vendor"); } finally { c.release(); }
  po = one;
  old = await person("Pemilik Platform", undefined, "11 minutes", first);
  sup = await person("Dukungan", ["support"]);
  A = await clinic();
  B = await clinic();
}, 300_000);
afterAll(async () => {
  await app?.end();
  await desk?.end();
  await owner?.end();
  await h?.close();
});

describe("Fitur Khusus Klinik: the switch", () => {
  it("refuses another role, an old code, a missing decision or reason, an unknown feature and clinic; logs what it did", async () => {
    expect(await flag(A, true, sup)).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await flag(A, true, old)).toMatchObject({ ok: false, reason: "totp_not_verified" });
    expect(await flag(A, true, { token: "tidak-ada", ip: IP })).toMatchObject({ ok: false, reason: "no_session" });
    expect(await flag(A, true, po, { decision: "240" })).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    expect(await flag(A, true, po, { reason: " " })).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    expect(await flag(A, true, po, { key: "tidak_ada" })).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    expect(await flag({ ...A, tenantId: "0193a000-0000-7000-8000-0000000000ff" }, true)).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    expect(await flag(A, false)).toMatchObject({ ok: false, reason: "flag_moved" });
    const twice = await Promise.all([flag(A, true), flag(A, true)]);
    expect(twice.map((r) => r.ok).sort()).toEqual([false, true]);
    const log = (await h.admin.query(`select action from vendor_actions where action like 'flag_on%' and outcome = 'success' and tenant_id = $1`, [A.tenantId])).rows;
    expect(log).toEqual([{ action: "flag_on_site_custom_design" }]);
  });
  it("keeps the decision of every turn in the log, not only the last one", async () => {
    const c = await clinic();
    expect([(await flag(c, true, po, { decision: "DEC-301" })).ok, (await flag(c, false, po, { decision: "DEC-302" })).ok]).toEqual([true, true]);
    const log = (await h.admin.query(`select action, detail from vendor_actions where tenant_id = $1 and outcome = 'success' order by at`, [c.tenantId])).rows;
    expect(log).toEqual([{ action: "flag_on_site_custom_design", detail: "301" }, { action: "flag_off_site_custom_design", detail: "302" }]);
  });
  it("is on for that clinic only", async () => {
    expect(await as(A, "owner", (db) => isFeatureFlagOn(db, KEY))).toBe(true);
    expect(await as(B, "owner", (db) => isFeatureFlagOn(db, KEY))).toBe(false);
    const list = await listFeatureFlags(desk, po);
    expect(list.ok && list.data.assignments.filter((a) => a.enabled).map((a) => a.tenantId)).toEqual([A.tenantId]);
  });
});

describe("Desain Situs Klinik", () => {
  it("shows a preview to nobody but the vendor, and switches it on only after it was opened", async () => {
    expect(await step(B, "preview")).toMatchObject({ ok: false, reason: "design_flag_off" });
    expect(await step(A, "preview", { p: sup })).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await step(A, "preview", { p: old })).toMatchObject({ ok: false, reason: "totp_not_verified" });
    for (const design of ["default", "../x", "", null]) expect(await step(A, "preview", { design })).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    expect(await step(A, "activate", GO)).toMatchObject({ ok: false, reason: "design_moved" });
    expect((await step(A, "preview")).ok).toBe(true);
    expect(await siteDesign(app, A.slug)).toBeNull();
    expect(await step(A, "activate", GO)).toMatchObject({ ok: false, reason: "design_not_opened" });
    await designOpened(app, A.slug, { key: "lain-lagi", contract: 1 });
    await designOpened(app, B.slug, { key: "contoh-studio", contract: 1 });
    expect(await step(A, "activate", GO)).toMatchObject({ ok: false, reason: "design_not_opened" });
    await designOpened(app, A.slug, { key: "contoh-studio", contract: 1 });
    expect(await step(A, "activate", { ...GO, reason: "" })).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    expect(await step(A, "activate", { ...GO, contract: 2 })).toMatchObject({ ok: false, reason: "design_moved" });
    const twice = await Promise.all([step(A, "activate", GO), step(A, "activate", GO)]);
    expect(twice.map((r) => r.ok).sort()).toEqual([false, true]);
    expect(await siteDesign(app, A.slug)).toEqual({ key: "contoh-studio", contract: 1 });
    expect(await siteDesign(app, B.slug)).toBeNull();
  });
  it("gives the default at once when the flag goes off, and the design back when it returns", async () => {
    expect((await flag(A, false)).ok).toBe(true);
    expect(await siteDesign(app, A.slug)).toBeNull();
    expect(await as(A, "owner", (db) => currentDesign(db))).toBeNull();
    expect((await flag(A, true)).ok).toBe(true);
    expect(await siteDesign(app, A.slug)).toEqual({ key: "contoh-studio", contract: 1 });
  });
  it("a new preview leaves the live design alone; switching it on ends the old one", async () => {
    expect((await step(A, "preview", { design: "studio-dua" })).ok).toBe(true);
    expect((await step(A, "preview", { design: "studio-tiga" })).ok).toBe(true);
    expect(await siteDesign(app, A.slug)).toEqual({ key: "contoh-studio", contract: 1 });
    await designOpened(app, A.slug, { key: "studio-tiga", contract: 1 });
    expect((await step(A, "activate", { ...GO, design: "studio-tiga" })).ok).toBe(true);
    expect(await rows(A)).toEqual(["contoh-studio ended", "studio-dua ended", "studio-tiga active"]);
    expect((await step(A, "preview")).ok).toBe(true);
    expect((await step(A, "cancel")).ok).toBe(true);
    expect(await step(A, "cancel")).toMatchObject({ ok: false, reason: "design_moved" });
  });
  it("the vendor takes the default back with a reason, also while the flag is off", async () => {
    expect(await step(A, "end")).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    await flag(A, false);
    expect((await step(A, "end", { reason: "Permintaan klinik" })).ok).toBe(true);
    expect(await step(A, "end", { reason: "Permintaan klinik" })).toMatchObject({ ok: false, reason: "design_moved" });
    await flag(A, true);
    expect(await siteDesign(app, A.slug)).toBeNull();
  });
  it("the Owner of the clinic takes the default back; no other role and no other clinic can", async () => {
    await step(A, "preview");
    await designOpened(app, A.slug, { key: "contoh-studio", contract: 1 });
    expect((await step(A, "activate", GO)).ok).toBe(true);
    expect((await as(A, "marketing", (db) => currentDesign(db)))?.key).toBe("contoh-studio");
    await expect(as(A, "finance", (db) => currentDesign(db))).rejects.toThrow("ERR_FORBIDDEN");
    for (const role of ["marketing", "admin_pusat", "finance"] as const) await expect(as(A, role, (db) => backToDefault(db))).rejects.toThrow("ERR_FORBIDDEN");
    expect(await as(B, "owner", (db) => backToDefault(db))).toBe(false);
    expect(await siteDesign(app, A.slug)).toEqual({ key: "contoh-studio", contract: 1 });
    expect(await as(A, "owner", (db) => backToDefault(db))).toBe(true);
    expect(await as(A, "owner", (db) => backToDefault(db))).toBe(false);
    expect(await siteDesign(app, A.slug)).toBeNull();
    const audit = await h.admin.query(`select reason_code from audit_events where tenant_id = $1 and staff_id = $2 and object_kind = 'site_design'`, [A.tenantId, A.owner]).catch((e: Error) => ({ rows: [e.message] }));
    expect(audit.rows).toHaveLength(1);
  });
  it("keeps the history and gives no role the table", async () => {
    await expect(h.admin.query(`delete from tenant_site_designs`)).rejects.toThrow("ERR_FORBIDDEN");
    await expect(h.admin.query(`update tenant_site_designs set end_reason = 'lain' where state = 'ended'`)).rejects.toThrow("ERR_FORBIDDEN");
    for (const pool of [app, desk]) await expect(pool.query(`select 1 from tenant_site_designs`)).rejects.toMatchObject({ code: "42501" });
    await expect(app.query(`select vendor_console_site_design_list('x', 'y')`)).rejects.toMatchObject({ code: "42501" });
    expect(await listSiteDesigns(desk, sup)).toMatchObject({ ok: false, reason: "role_not_held" });
    const list = await listSiteDesigns(desk, po);
    expect(list.ok && list.data.clinics.map((c) => c.id)).toEqual([A.tenantId]);
    expect(list.ok && list.data.rows.filter((r) => r.state !== "ended")).toEqual([]);
  });
  it("a design made for one clinic can be prepared for that clinic only", async () => {
    const [c, d] = [await clinic(), await clinic()];
    for (const x of [c, d]) expect((await flag(x, true)).ok).toBe(true);
    const own: CustomDesign = { ...CUSTOM_DESIGNS[0], key: "milik-satu", clinic: c.slug };
    (CUSTOM_DESIGNS as CustomDesign[]).push(own);
    try {
      const go = (x: Clinic, s: "preview" | "activate") => stepSiteDesign(desk, po, x.tenantId, s, { design: own.key, ...GO });
      expect(await go(d, "preview")).toMatchObject({ ok: false, reason: "design_unknown" });
      expect(await go(d, "activate")).toMatchObject({ ok: false, reason: "design_unknown" });
      expect((await go(c, "preview")).ok).toBe(true);
    } finally { (CUSTOM_DESIGNS as CustomDesign[]).pop(); }
  });
  it("offers only a design that is in the code", async () => {
    expect(await stepSiteDesign(desk, po, A.tenantId, "preview", { design: "tidak-ada", decision: "", reason: "" })).toMatchObject({ ok: false, reason: "design_unknown" });
  });
});
