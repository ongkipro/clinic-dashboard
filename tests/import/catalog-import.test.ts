// GAP-07 (HYG-AUDIT-63, R3): catalog & branch price import from a spreadsheet, against a real database. New items are published,
// changed items get a new version carrying every field the file does not name (clinical text and commercial terms stay, nothing
// goes to review), branch prices go through branch_price_set (Owner only), nothing is deleted. One keyed command: a replay writes
// nothing, a refused row rolls the whole file back and names its row. Through the server actions for roles, the stale context
// and the key; only the request layer is replaced (requestContext, appPool). Another tenant's codes and branches are unknown.
// Synthetic data (MIG-2).
import { AsyncResource } from "node:async_hooks";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import type { ActingContext } from "../../src/modules/org/identity";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));

const { APP_GROUP_ROLE, withTenantContext } = await import("../../src/db/rls/context");
const { openAppPool } = await import("../../src/db/rls/pool");
const { decideApproval } = await import("../../src/modules/approvals/approvals");
const { itemVersions, publish } = await import("../../src/modules/catalog/catalog");
const { effectivePrice, priceRows } = await import("../../src/modules/catalog/prices/prices");
const { applyCatalogImport, readCatalogSheet } = await import("../../src/modules/import/catalog-import");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const { renderedContext, STALE_CONTEXT } = await import("../../src/modules/org/context/context");
const { createHarness, testPool } = await import("../rls/harness");
const act = await import("../../src/app/(app)/katalog/impor/actions");

process.env.DEPLOY_ENV = "local";

type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "admin_pusat"];
let h: Awaited<ReturnType<typeof createHarness>>;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
let A: T; let B: T;
let OWN: P; let AP: P; let MGR: P; let FH: P; let BOWN: P;

async function tenant(prefix: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Impor Katalog Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br(`${prefix}1`), b2: await br(`${prefix}2`) };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`impk${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Impor ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : t.b1 };
}
const ctxOf = async (p: P): Promise<ActingContext> => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await ctxOf(p), fn);
async function form(p: P, fields: Record<string, string>, stale = false) {
  io.rc = { kind: "ok", active: { context: await ctxOf(p) } };
  const c = renderedContext(await ctxOf(p));
  const f = new FormData();
  f.append("ctx_t", c.t); f.append("ctx_r", stale ? "doctor" : c.r); f.append("ctx_b", c.b);
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
}
const dry = async (p: P, sheet: string) => act.dryRunCatalogAction({}, await form(p, { sheet }));
// The apply form carries the counts its dry run showed (review m6); by default this file's own dry run as `p`.
const ZERO = { create: 0, update: 0, unchanged: 0, prices: 0 };
const counts = async (p: P, sheet: string) => (await dry(p, sheet)).catalog?.counts ?? ZERO;
const apply = async (p: P, sheet: string, key = crypto.randomUUID(), seen?: typeof ZERO) =>
  act.applyCatalogAction({}, await form(p, { sheet, key, synthetic: "on", expect: JSON.stringify(seen ?? (await counts(p, sheet))) }));
const HEAD = "jenis,kode,nama,kategori_pajak,dasar_pajak,harga_normal,kode_cabang,harga_cabang";
const csv = (...rows: string[]) => [HEAD, ...rows].join("\n");
const versionsOf = async (code: string) => (await h.admin.query(`select v.version, v.state, v.name, v.normal_price::int p from catalog_versions v join catalog_items i on i.id = v.item_id
  where i.tenant_id = $1 and i.code = $2 order by v.version`, [A.tenantId, code])).rows;
const itemCount = async (t: T) => (await h.admin.query(`select count(*)::int c from catalog_items where tenant_id = $1`, [t.tenantId])).rows[0].c as number;

let facial: string;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  A = await tenant("KA");
  B = await tenant("KB");
  OWN = await person(A, "owner");
  AP = await person(A, "admin_pusat");
  MGR = await person(A, "manager");
  FH = await person(A, "facility_head");
  BOWN = await person(B, "owner");
  // An approved service with clinical text, commercial terms and a booking DP: an import changing its price must keep all of it.
  const v1 = await as(MGR, (db) => publish(db, { kind: "service", code: "FAC-IMP" }, {
    name: "Facial Impor", tax_category: "exempt_medical", tax_basis: "Jasa pelayanan kesehatan medis", normal_price: 500_000, control_count: 1,
    control_validity_days: 14, commission_scope: ["performer"], booking_dp_enabled: true, booking_dp_amount: 100_000,
    indications: "Kulit kusam", contraindications: "Luka terbuka", consent_template: "Saya setuju.", delegation: "Perawat terlatih",
  }, "Layanan baru"));
  await as(FH, (db) => decideApproval(db, v1.approvalId!, true));
  facial = v1.itemId;
  await as(BOWN, (db) => publish(db, { kind: "product", code: "B-RAHASIA" }, { name: "Produk Rahasia B", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 9_000 }, "Produk B"));
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("GAP-07 catalog import: dry run, then one keyed apply", () => {
  const FILE = csv(
    "layanan,FAC-IMP,Facial Impor,,,550.000,KA2,525000",
    "produk,SRM-IMP,Serum Impor,barang kena pajak,Penyerahan barang kena pajak,185000,,",
    "bahan,BHP-IMP,Gel Impor,barang kena pajak,Bahan habis pakai,0,,",
  );

  it("the dry run plans without writing: a new version, two new items, one branch price", async () => {
    const before = await itemCount(A);
    const r = await dry(OWN, FILE);
    expect(r.error).toBeUndefined();
    expect(r.catalog!.counts).toEqual({ create: 2, update: 1, unchanged: 0, prices: 1 });
    expect(r.catalog!.rows.find((x) => x.code === "FAC-IMP")).toMatchObject({ action: "update", currentPrice: 500_000, normalPrice: 550_000,
      prices: [{ rowNo: 2, branchCode: "KA2", price: 525_000, currentPrice: 550_000, action: "set" }] });
    expect(await itemCount(A)).toBe(before);
  });

  it("apply: new items active, the service's new version carries its clinical and commercial fields (no review), the price is set", async () => {
    const key = crypto.randomUUID();
    const seen = await counts(OWN, FILE);
    const r = await apply(OWN, FILE, key, seen);
    expect(r).toMatchObject({ ok: expect.stringMatching(/^Impor diterapkan: 2 item baru, 1 item diperbarui/) });
    expect(await versionsOf("SRM-IMP")).toEqual([{ version: 1, state: "active", name: "Serum Impor", p: 185_000 }]);
    expect((await versionsOf("BHP-IMP"))[0]).toMatchObject({ state: "active", p: 0 });
    const v = await as(OWN, (db) => itemVersions(db, facial));
    expect(v.map((x) => [x.version, x.state])).toEqual([[2, "active"], [1, "superseded"]]);
    expect(v[0]).toMatchObject({ normalPrice: 550_000, indications: "Kulit kusam", contraindications: "Luka terbuka", consentTemplate: "Saya setuju.",
      delegation: "Perawat terlatih", controlCount: 1, controlValidityDays: 14, commissionScope: ["performer"], bookingDpEnabled: true, bookingDpAmount: 100_000,
      taxCategory: "exempt_medical", approvalId: null });
    expect(await as(OWN, (db) => effectivePrice(db, facial, A.b2))).toBe(525_000);
    expect(await as(OWN, (db) => effectivePrice(db, facial, A.b1))).toBe(550_000);
    // A replay of the same key (e.g. after a lost answer) returns the stored counts and writes nothing.
    expect(await apply(OWN, FILE, key, seen)).toMatchObject({ ok: expect.stringMatching(/^Impor ini sudah diterapkan sebelumnya/) });
    expect((await as(OWN, (db) => itemVersions(db, facial))).length).toBe(2);
    expect((await as(OWN, (db) => priceRows(db, facial))).length).toBe(1);
    // The same key with another file is refused and keeps the key (unknown first outcome); nothing written.
    expect(await apply(OWN, csv("produk,SRM-IMP2,Serum Dua,barang kena pajak,Barang,1000,,"), key, seen)).toMatchObject({ error: expect.stringMatching(/berbeda/), keep: true });
    expect(await versionsOf("SRM-IMP2")).toEqual([]);
  });

  it("AU-goods-11: after new services the answer leads to those without a category; without a service it does not", async () => {
    const r = await apply(OWN, csv("layanan,LYN-BARU,Layanan Tanpa Kategori,jasa kena pajak,Jasa kecantikan,200000,,"));
    expect(r.error).toBeUndefined();
    expect(r.link).toEqual({ label: "Lengkapi Layanan", href: "/layanan?kategori=none" });
    const p = await apply(OWN, csv("produk,PRD-BARU,Produk Impor Saja,barang kena pajak,Barang,10000,,"));
    expect(p.error).toBeUndefined();
    expect(p.link).toBeUndefined();
  });

  it("the same file again under a new key changes nothing (no new versions, no new price rows)", async () => {
    const d = await dry(OWN, FILE);
    expect(d.catalog!.counts).toEqual({ create: 0, update: 0, unchanged: 3, prices: 0 });
    expect(await apply(OWN, FILE)).toMatchObject({ ok: expect.stringMatching(/0 item baru, 0 item diperbarui, 0 harga cabang diubah; 3 item tetap/) });
    expect((await as(OWN, (db) => itemVersions(db, facial))).length).toBe(2);
    expect((await as(OWN, (db) => priceRows(db, facial))).length).toBe(1);
  });

  it("all rows or none: a refused row rolls back the rows before it and names its spreadsheet row", async () => {
    // Row 3 lowers the normal price below the item's booking DP (catalog_versions check): refused by the database at apply.
    const r = await apply(OWN, csv("produk,SRM-ROLL,Serum Rollback,barang kena pajak,Barang,1000,,", "layanan,FAC-IMP,Facial Impor,,,50000,,"));
    expect(r).toMatchObject({ error: expect.stringMatching(/^Baris 3: .*Tidak ada yang diimpor\./) });
    expect(await versionsOf("SRM-ROLL")).toEqual([]);
    expect((await as(OWN, (db) => itemVersions(db, facial)))[0].normalPrice).toBe(550_000);
  });

  it("updates several items at once: each new version follows its own item's last one and keeps that item's other fields", async () => {
    const make = (code: string, over: object) => as(OWN, (db) => publish(db, { kind: "product", code }, { name: `Produk ${code}`, tax_category: "taxable_goods", tax_basis: `Dasar ${code}`, normal_price: 1_000, ...over }, "Produk baru"));
    const ids = [(await make("MANY-1", { min_dp_pct: null })).itemId, (await make("MANY-2", { commission_scope: ["performer"] })).itemId, (await make("MANY-3", {})).itemId];
    await as(OWN, (db) => publish(db, { itemId: ids[1] }, { name: "Produk MANY-2", tax_category: "taxable_goods", tax_basis: "Dasar MANY-2", normal_price: 1_500, commission_scope: ["performer"] }, "Harga"));
    const before = await Promise.all(ids.map((i) => as(OWN, (db) => itemVersions(db, i))));
    expect((await apply(OWN, csv("produk,MANY-3,Produk MANY-3,,,3300,,", "produk,MANY-1,Produk Satu Baru,,,1100,,", "produk,MANY-2,Produk MANY-2,,,2200,,"))).ok).toMatch(/3 item diperbarui/);
    const own = new Set(["id", "version", "state", "name", "normalPrice", "reason", "createdAt", "decidedAt", "referencedAt"]);
    const same = (v: object) => Object.fromEntries(Object.entries(v).filter(([k]) => !own.has(k)));
    for (const [n, i] of ids.entries()) {
      const now = await as(OWN, (db) => itemVersions(db, i));
      expect([now[0].version, now[0].state, now[0].name, now[0].normalPrice]).toEqual([before[n][0].version + 1, "active", ["Produk Satu Baru", "Produk MANY-2", "Produk MANY-3"][n], [1_100, 2_200, 3_300][n]]);
      expect(same(now[0])).toEqual(same(before[n][0]));
    }
  });

  it("an item somebody else changes right after the import read it is refused with everything else, also when it is not the first one", async () => {
    const make = (code: string) => as(OWN, (db) => publish(db, { kind: "product", code }, { name: `Produk ${code}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 }, "Produk baru"));
    const [one, two] = [(await make("RACE-1")).itemId, (await make("RACE-2")).itemId];
    const items = [["RACE-1", 2], ["RACE-2", 3]].map(([code, rowNo]) => ({ rowNo: rowNo as number, kind: "product" as const, code: code as string, name: `Produk ${code}`, taxCategory: null, taxBasis: null, normalPrice: 2_000, prices: [] }));
    let edited = 0;
    // another request, so outside the import's own context
    const edit = AsyncResource.bind(() => as(AP, (other) => publish(other, { itemId: two }, { name: "Produk RACE-2", tax_category: "taxable_goods", tax_basis: "Diubah orang lain", normal_price: 1_700 }, "Diubah saat impor")));
    const run = as(OWN, async (db) => {
      const query = db.query.bind(db) as (...a: unknown[]) => Promise<unknown>;
      db.query = (async (...a: unknown[]) => {
        const r = await query(...a);
        if (edited === 0 && typeof a[0] === "string" && a[0].includes("item_id = any($1")) {
          edited++;
          await edit();
        }
        return r;
      }) as never;
      try { return await applyCatalogImport(db, crypto.randomUUID(), items, true, { create: 0, update: 2, unchanged: 0, prices: 0 }); } finally { db.query = query as never; }
    });
    await expect(run).rejects.toMatchObject({ code: "ERR_VERSION_CONFLICT", rowNo: 3 });
    expect(edited).toBe(1);
    expect((await as(OWN, (db) => itemVersions(db, two))).map((v) => [v.version, v.normalPrice, v.taxBasis])).toEqual([[2, 1_700, "Diubah orang lain"], [1, 1_000, "Barang"]]);
    expect(await as(OWN, (db) => itemVersions(db, one))).toHaveLength(1);
  });

  it("dry-run refusals: unknown branch code (another tenant's too), kind mismatch, new item without tax, material branch price", async () => {
    const r = await dry(OWN, csv(
      "produk,P-X1,Produk X,barang kena pajak,Barang,1000,KB1,900", // B's branch code: unknown here
      "produk,FAC-IMP,Facial Impor,,,550000,,",
      "produk,P-X2,Produk Tanpa Pajak,,,1000,,",
      "bahan,P-X3,Bahan X,barang kena pajak,Bahan,1000,KA1,900",
    ));
    expect(r.issues!.map((i) => `${i.rowNo}:${i.code}`)).toEqual(["2:unknown_branch_code", "3:kind_mismatch", "4:missing_tax", "5:material_no_branch_price"]);
  });

  it("LEDGER-21: a new service without a tax category starts taxable and not reviewed; one of the two alone, and a PKP clinic, are refused", async () => {
    const one = csv("layanan,LAY-PJK,Layanan Tanpa Pajak,,,75000,,");
    expect((await dry(OWN, csv("layanan,LAY-PJ2,Layanan Bebas,jasa medis,,75000,,"))).issues!.map((i) => i.code)).toEqual(["missing_tax"]);
    // Only the fact matters here (tax_profile_set needs approved tax advice first): the guard is off for these two updates, as in m8-flow.test.ts.
    await h.admin.query("alter table tenants disable trigger tenants_tax_guard");
    try {
      await h.admin.query(`update tenants set is_pkp = true, pkp_effective_from = current_date + 30 where id = $1`, [OWN.tenantId]);
      expect((await dry(OWN, one)).issues!.map((i) => i.code)).toEqual(["missing_tax"]);
    } finally {
      await h.admin.query(`update tenants set is_pkp = false, pkp_effective_from = null where id = $1`, [OWN.tenantId]);
      await h.admin.query("alter table tenants enable always trigger tenants_tax_guard");
    }
    expect((await apply(OWN, one)).error).toBeUndefined();
    const v = (await h.admin.query(`select v.tax_category, v.tax_basis from catalog_versions v join catalog_items i on i.id = v.item_id where i.tenant_id = $1 and i.code = 'LAY-PJK'`, [OWN.tenantId])).rows;
    expect(v).toEqual([{ tax_category: "taxable_service", tax_basis: "Belum ditinjau bagian pajak klinik" }]);
  });
});

describe("GAP-07 catalog import: review round 2", () => {
  it("m6: an apply whose plan differs from the dry run the person confirmed is refused; nothing written", async () => {
    const f = csv("produk,M6-1,Produk M6,barang kena pajak,Barang,1000,,");
    expect(await apply(OWN, f, crypto.randomUUID(), { create: 0, update: 0, unchanged: 1, prices: 0 }))
      .toMatchObject({ error: "Data sudah berubah sejak uji coba. Jalankan uji coba lagi. Tidak ada yang diimpor." });
    expect(await versionsOf("M6-1")).toEqual([]);
    expect(await act.applyCatalogAction({}, await form(OWN, { sheet: f, key: crypto.randomUUID(), synthetic: "on" }))).toMatchObject({ error: /uji coba lagi/ });
  });

  it("m8: a scheduled branch price that stays is shown in the plan", async () => {
    const { setBranchPrice } = await import("../../src/modules/catalog/prices/prices");
    await as(OWN, (db) => setBranchPrice(db, { itemId: facial, branchId: A.b1, price: 400_000, effectiveFrom: new Date(Date.now() + 20 * 86_400_000), reason: "Promo terjadwal" }));
    const r = await dry(OWN, csv("layanan,FAC-IMP,Facial Impor,,,550000,KA1,520000"));
    expect(r.catalog!.rows[0].prices[0]).toMatchObject({ action: "set", scheduledFrom: expect.stringMatching(/^\d{4}-/) });
  });

  it("m7: a file that is not UTF-8 (U+FFFD) is refused as a whole", async () => {
    expect((await dry(OWN, csv("produk,ENC-1,Cr\uFFFDme,barang kena pajak,Barang,1000,,"))).issues).toEqual([{ rowNo: 0, code: "bad_encoding" }]);
  });
});

describe("GAP-07 catalog import: roles (IAM-11) and tenant isolation", () => {
  it("Admin Pusat imports items but not branch prices; the manager and the facility head may not import", async () => {
    const withPrice = csv("produk,AP-1,Produk Admin,barang kena pajak,Barang,1000,KA1,900");
    expect((await dry(AP, withPrice)).issues!.map((i) => i.code)).toEqual(["price_owner_only"]);
    expect(await apply(AP, withPrice)).toMatchObject({ error: expect.stringMatching(/^Baris 2: Hanya Owner/) });
    expect(await apply(AP, csv("produk,AP-1,Produk Admin,barang kena pajak,Barang,1000,,"))).toMatchObject({ ok: expect.stringMatching(/1 item baru/) });
    for (const p of [MGR, FH]) {
      expect(await dry(p, withPrice)).toMatchObject({ error: expect.stringMatching(/^Hanya Owner atau Admin Pusat/) });
      expect(await apply(p, withPrice)).toMatchObject({ error: expect.stringMatching(/^Hanya Owner atau Admin Pusat/) });
    }
  });

  it("a form rendered in another context is refused; a key that is not a UUID is refused; non-production needs the synthetic declaration", async () => {
    const f = csv("produk,ST-1,Produk Stale,barang kena pajak,Barang,1000,,");
    expect(await act.applyCatalogAction({}, await form(OWN, { sheet: f, key: crypto.randomUUID(), synthetic: "on" }, true))).toMatchObject({ error: STALE_CONTEXT });
    expect(await act.applyCatalogAction({}, await form(OWN, { sheet: f, key: "bukan-kunci", synthetic: "on" }))).toMatchObject({ error: expect.stringMatching(/kedaluwarsa/) });
    expect(await act.applyCatalogAction({}, await form(OWN, { sheet: f, key: crypto.randomUUID() }))).toMatchObject({ error: expect.stringMatching(/data contoh/) });
    expect(await versionsOf("ST-1")).toEqual([]);
  });

  it("tenant B's code is a new item of A (never B's item); B's catalog is untouched", async () => {
    const bBefore = (await h.admin.query(`select count(*)::int c from catalog_versions where tenant_id = $1`, [B.tenantId])).rows[0].c;
    const d = await dry(OWN, csv("produk,B-RAHASIA,Produk A Sendiri,barang kena pajak,Barang,5000,,"));
    expect(d.catalog!.rows[0]).toMatchObject({ action: "create", currentName: null, itemId: null });
    expect(JSON.stringify(d)).not.toContain("Produk Rahasia B");
    await as(OWN, (db) => applyCatalogImport(db, crypto.randomUUID(), (readCatalogSheet(csv("produk,B-RAHASIA,Produk A Sendiri,barang kena pajak,Barang,5000,,")) as unknown as { items: never }).items, true,
      { create: 1, update: 0, unchanged: 0, prices: 0 }));
    expect((await h.admin.query(`select count(*)::int c from catalog_versions where tenant_id = $1`, [B.tenantId])).rows[0].c).toBe(bBefore);
    expect((await h.admin.query(`select tenant_id from catalog_items where code = 'B-RAHASIA' order by tenant_id = $1`, [A.tenantId])).rows.length).toBe(2);
  });
});
