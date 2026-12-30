// RULES-BUILD P24 and GAPS N13: the pages of this package and what a refused page says. The loaders run as in a request, with the request context
// and the pool stood in for; the database is real.
import { globSync, readFileSync } from "node:fs";
import type pg from "pg";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { mayOpen } from "../../src/lib/may-open";
import { NAV, ROLE_LABEL, SAYA } from "../../src/components/shell/nav";
import { PermissionState } from "../../src/components/ui/states";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { publish } from "../../src/modules/catalog/catalog";
import { setBranchPrice } from "../../src/modules/catalog/prices/prices";
import { saveItem } from "../../src/modules/inventory/stock";
import { setServices } from "../../src/modules/org/branches/branches";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { setPackageSale } from "../../src/modules/packages/on-sale";
import { REPORTS, type ReportId } from "../../src/modules/reporting/reports/dictionary";
import { createHarness, type Harness, testPool } from "../rls/harness";

vi.mock("server-only", () => ({}));
const gate = vi.hoisted(() => ({ pool: null as unknown, rc: null as unknown }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => gate.pool, requestContext: async () => gate.rc }));
const { loadPriceList } = await import("../../src/app/(app)/katalog/harga/data");
const { loadCatalog } = await import("../../src/app/(app)/katalog/data");
const { loadAccessCheck, loadPolicyHead, months } = await import("../../src/app/(app)/audit/pemeriksaan-akses/data");

const { KamusKpiView } = await import("../../src/app/(app)/laporan/kamus-kpi/view");

const APP = "src/app/(app)";
const PAGES = [...NAV.flatMap((g) => g.pages), ...SAYA];

describe("ACCESS-28: a refused page names the roles and who gives access", () => {
  it("every address a refusal names is a menu address with roles", () => {
    const named = globSync(`${APP}/**/*.tsx`).flatMap((f) => [...readFileSync(f, "utf8").matchAll(/(?:object[:=][^\n]*?\bpage(?:: |=)|<RefusedPage[^\n]*?page=)"([^"]+)"/g)].map((m) => m[1]));
    expect(named.length).toBeGreaterThan(60);
    expect([...new Set(named)].filter((p) => !PAGES.some((x) => x.href === p && x.roles.length > 0))).toEqual([]);
  });

  it("the text: the roles from the menu or from the page, and Owner or Admin Pusat; nobody is sent to themselves", () => {
    const html = (el: React.ReactElement) => renderToStaticMarkup(el);
    const menu = html(PermissionState({ object: "jurnal", page: "/keuangan/buku-besar", role: "nurse" }));
    for (const t of ["Keuangan", "Owner", "Auditor Internal", "Hubungi Owner atau Admin Pusat"]) expect(menu).toContain(t);
    expect(html(PermissionState({ object: "impor stok awal", roles: ["pharmacist", "purchasing"], role: "nurse" }))).toContain("Apoteker atau Pembelian");
    expect(html(PermissionState({ object: "jurnal", page: "/keuangan/buku-besar", role: "admin_pusat" }))).not.toContain("atau Admin Pusat");
    expect(html(PermissionState({ object: "x", roles: ["doctor"], role: "owner" }))).not.toContain("Hubungi");
    // IAM-13: Admin Pusat reads which duty is missing; nobody else sees that line
    const officer = (role: string) => html(PermissionState({ object: "register privasi", roles: ["owner", "admin_pusat"], duty: "Pelindungan data", role }));
    expect(officer("admin_pusat")).toContain("hanya dengan tugas Pelindungan data");
    expect(officer("nurse")).not.toContain("hanya dengan tugas");
  });
});

describe("links lead to pages the reader may open", () => {
  const kamus = PAGES.find((p) => p.href === "/laporan/kamus-kpi")!.roles;
  it.each([...kamus])("Kamus KPI, %s: every link is one of the role's own pages, also with a report picked", (role) => {
    for (const report of [undefined, ...(Object.keys(REPORTS) as ReportId[])]) {
      const hrefs = [...renderToStaticMarkup(KamusKpiView({ state: { kind: "ok", role, report } }) as React.ReactElement).matchAll(/href="(\/[^"]*)"/g)].map((m) => m[1].replaceAll("&amp;", "&"));
      expect(hrefs.filter((h) => !mayOpen(role, h))).toEqual([]);
    }
  });
  it("Pemeriksaan Akses is in the menu of the facility head and of nobody else, and the policy belongs to it", () => {
    for (const p of ["/audit/pemeriksaan-akses", "/audit/kebijakan-akses"]) expect((Object.keys(ROLE_LABEL) as Role[]).filter((r) => mayOpen(r, p))).toEqual(["facility_head"]);
  });
});

describe("pages on a real database", () => {
  let h: Harness;
  let app: pg.Pool;
  type T = { tenantId: string; b1: string; b2: string };
  type P = { account: string; tenantId: string; role: Role; branch?: string };
  let A: T;
  let B: T;
  let owner: pg.Pool;
  let n = 0;
  const WIDE = ["owner", "finance", "admin_pusat", "marketing", "central_cs", "purchasing", "auditor"];

  async function tenant(name: string): Promise<T> {
    const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
    const br = async (c: string, x: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, 'Asia/Jakarta') returning id`, [tenantId, c, `${name} ${x}`])).rows[0].id as string;
    return { tenantId, b1: await br("HG1", "Satu"), b2: await br("HG2", "Dua") };
  }
  async function person(t: T, role: Role, branch = t.b1): Promise<P> {
    const account = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`hg${++n}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: account, displayName: `Staf ${role}` });
    const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
    const branchId = WIDE.includes(role) ? undefined : branch;
    if (branchId) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId });
    return { account, tenantId: t.tenantId, role, branch: branchId };
  }
  const ctx = (p: P) => resolveContext(app, p.account, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
  async function at<R>(p: P, fn: () => Promise<R>): Promise<R> {
    gate.rc = { kind: "ok", accountId: p.account, active: { context: await ctx(p) } };
    return fn();
  }

  beforeAll(async () => {
    process.env.DEPLOY_ENV = "local";
    h = await createHarness();
    app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
    owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
    gate.pool = app;
    [A, B] = [await tenant("Klinik Harga A"), await tenant("Klinik Harga B")];
    for (const [t, name, price] of [[A, "Serum A", 200_000], [B, "Serum B", 300_000]] as const) {
      const own = await ctx(await person(t, "owner"));
      const { itemId } = await withTenantContext(app, own, (db) => publish(db, { kind: "product", code: "SR-1" }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: price }, "Produk uji"));
      await withTenantContext(app, own, (db) => publish(db, { kind: "material", code: "BH-1" }, { name: `Bahan ${name}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan uji"));
      await withTenantContext(app, own, (db) => setBranchPrice(db, { itemId, branchId: t.b2, price: price - 50_000, effectiveFrom: null, reason: "Harga cabang dua" }));
    }
  }, 300_000);
  afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

  it("Daftar Harga: the price at the reader's branch, no material and nothing of another clinic; a branch of another clinic is ignored", async () => {
    for (const role of ["fo_cashier", "bc", "central_cs"] as Role[]) {
      const p = await person(A, role);
      const own = await at(p, () => loadPriceList(undefined));
      // Central CS works at every branch and has none active: it is asked which one, the first is never shown as if it were all.
      const asked = role === "central_cs";
      if (asked) expect(own).toMatchObject({ kind: "choose", branches: [{ id: A.b2 }, { id: A.b1 }] });
      else expect(own).toMatchObject({ kind: "ok", branch: { id: A.b1 }, rows: [{ name: "Serum A", normalPrice: 200_000, price: { now: 200_000 } }] });
      expect(await at(p, () => loadPriceList(A.b1))).toMatchObject({ branch: { id: A.b1 }, rows: [{ price: { now: 200_000 } }] });
      expect(await at(p, () => loadPriceList(A.b2))).toMatchObject({ branch: { id: A.b2 }, rows: [{ price: { now: 150_000 } }] });
      expect(await at(p, () => loadPriceList(B.b2))).toMatchObject(asked ? { kind: "choose" } : { branch: { id: A.b1 } }); // the branch of another clinic
      expect(JSON.stringify(own)).not.toMatch(/Bahan|Serum B|commission|material/i);
    }
  });
  it("Daftar Harga omits products with an inactive stock item and stopped packages; loadCatalog marks them stopped and reactivation restores them", async () => {
    const T = await tenant("Klinik Stop Harga");
    const own = await ctx(await person(T, "owner"));
    const ph = await ctx(await person(T, "pharmacist"));
    const fo = await person(T, "fo_cashier");
    const mkProd = (code: string, name: string) =>
      withTenantContext(app, own, (db) => publish(db, { kind: "product", code }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 150_000 }, "Produk uji"));
    const offProd = (await mkProd("P-OFF", "Serum Nonaktif")).itemId;
    const onProd = (await mkProd("P-ON", "Serum Aktif")).itemId;
    const plainProd = (await mkProd("P-PLN", "Serum Tanpa Stok")).itemId;
    const offMat = (await withTenantContext(app, own, (db) =>
      publish(db, { kind: "material", code: "M-OFF" }, { name: "Bahan Nonaktif", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan uji"))).itemId;
    const offPkg = (await withTenantContext(app, own, (db) =>
      publish(db, { kind: "package", code: "PK-OFF" }, { name: "Paket Dihentikan", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 900_000, installments_allowed: true } as never, "Paket uji"))).itemId;
    const { itemId: offStockId } = await withTenantContext(app, ph, (db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId: offProd, unit: "btl", storage: "ruang", highValue: false, active: false }));
    await withTenantContext(app, ph, (db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId: onProd, unit: "btl", storage: "ruang", highValue: false, active: true }));
    await withTenantContext(app, ph, (db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId: offMat, unit: "pcs", storage: "ruang", highValue: false, active: false }));
    await withTenantContext(app, own, (db) => setPackageSale(db, crypto.randomUUID(), offPkg, false, "Tidak dijual lagi"));
    const list = await at(fo, () => loadPriceList(T.b1));
    expect(list.kind).toBe("ok");
    if (list.kind === "ok") expect(list.rows.map((r) => r.code).sort()).toEqual(["P-ON", "P-PLN"]);
    const cat = await at(fo, loadCatalog);
    expect(cat.kind).toBe("ok");
    if (cat.kind === "ok") {
      expect(cat.stopped.has(offProd)).toBe(true);
      expect(cat.stopped.has(offMat)).toBe(true);
      expect(cat.stopped.has(offPkg)).toBe(true);
      expect(cat.stopped.has(onProd)).toBe(false);
      expect(cat.stopped.has(plainProd)).toBe(false);
    }
    await withTenantContext(app, ph, (db) => saveItem(db, crypto.randomUUID(), offStockId, { unit: "btl", storage: "ruang", highValue: false, active: true }));
    const after = await at(fo, () => loadPriceList(T.b1));
    expect(after.kind).toBe("ok");
    if (after.kind === "ok") expect(after.rows.map((r) => r.code).sort()).toEqual(["P-OFF", "P-ON", "P-PLN"]);
  });
  it("Daftar Harga marks a service the branch does not offer; a branch without a list of its own marks nothing", async () => {
    const T = await tenant("Klinik Layanan");
    const own = await ctx(await person(T, "owner"));
    const service = (code: string) => withTenantContext(app, own, (db) => publish(db, { kind: "service", code }, {
      name: `Facial ${code}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 100_000, category: "facial", treatment_min: 30, indications: "-", consent_template: "Templat.", delegation: "-", aftercare_text: "-",
      eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Uji"));
    const fh = await ctx(await person(T, "facility_head"));
    const ids: string[] = [];
    for (const c of ["L1", "L2"]) {
      const s = await service(c);
      if (s.approvalId) await withTenantContext(app, fh, (db) => decideApproval(db, s.approvalId!, true));
      ids.push(s.itemId);
    }
    const bc = await person(T, "bc");
    const offered = async (branch: string) => { const r = await at(bc, () => loadPriceList(branch)); return r.kind === "ok" ? Object.fromEntries(r.rows.map((x) => [x.code, x.offered])) : r.kind; };
    expect(await offered(T.b1)).toEqual({ L1: true, L2: true });
    await withTenantContext(app, own, (db) => setServices(db, T.b1, [ids[0]]));
    expect(await offered(T.b1)).toEqual({ L1: true, L2: false });
    expect(await offered(T.b2)).toEqual({ L1: true, L2: true });
  });
  it("Daftar Harga refuses a role without the row before any read", async () => {
    for (const role of ["nurse", "finance", "auditor"] as Role[]) expect(await at(await person(A, role), () => loadPriceList(undefined))).toEqual({ kind: "forbidden", role });
  });

  it("Pemeriksaan Akses and Kebijakan Akses open for the facility head at the active branch only", async () => {
    const fh = await person(A, "facility_head");
    expect(await at(fh, () => loadAccessCheck("2020-01"))).toMatchObject({ kind: "ok", month: months("Asia/Jakarta", undefined).month, newer: null, head: { branch: "Klinik Harga A Satu" }, sample: { rows: [], checks: [] } });
    expect(await at(fh, loadPolicyHead)).toMatchObject({ kind: "ok", head: { clinic: "Klinik Harga A", by: "Staf facility_head" } });
    for (const role of ["owner", "doctor", "records_officer", "auditor"] as Role[]) {
      const p = await person(A, role);
      expect(await at(p, () => loadAccessCheck(undefined))).toEqual({ kind: "forbidden", role });
      expect(await at(p, loadPolicyHead)).toEqual({ kind: "forbidden", role });
    }
  });

  it("offers the last twelve finished months, across the turn of a year and in the branch's own zone", () => {
    const now = new Date("2026-12-31T18:00:00Z"); // 1 January 2027 01.00 WIB
    expect(months("Asia/Jakarta", undefined, now)).toEqual({ month: "2026-12", older: "2026-11", newer: null });
    expect(months("UTC", undefined, now)).toMatchObject({ month: "2026-11" });
    expect(months("Asia/Jakarta", "2026-01", now)).toEqual({ month: "2026-01", older: null, newer: "2026-02" });
    for (const bad of ["2027-01", "2025-12", "x"]) expect(months("Asia/Jakarta", bad, now).month).toBe("2026-12");
  });
});
