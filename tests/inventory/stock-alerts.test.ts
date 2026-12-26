// PLAN rank 26: stock alerts and stock over the branches. One alert per batch per threshold (the thresholds are SET-26, SET-27 and the opened
// vial's use-by only); the owner's total equals the sum of the branches, checked against the costing reader and the base tables. Plus: two scans
// at once, recovery, a changed setting, one failing clinic, roles, branches and tenants. Synthetic data on a local database (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { publish } from "../../src/modules/catalog/catalog";
import { runStockAlertScan, stockAlerts, stockOverview, type StockFigures } from "../../src/modules/inventory/alerts/alerts";
import { listCosts, receiveCosted } from "../../src/modules/inventory/costing/costing";
import { openVialIn } from "../../src/modules/inventory/depots/depots";
import { disposeVial, holdBatch, receiveStock, saveItem, setLevel, stockContext } from "../../src/modules/inventory/stock";
import { list as notifications } from "../../src/modules/notifications/notifications";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay } from "../support/dates";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

async function tenant(state = "live"): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Stok Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("M1"), b2: await br("M2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`stokalert${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Stok ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();
const day = wibDay; // HYG-018: the Asia/Jakarta calendar date (the branch-local day the writers compare with)
const gudang = async (branch: string) => (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [branch])).rows[0].id as string;

let A: T; let B: T;
let OWN: P; let PU: P; let FIN: P; let AP: P; let AU: P; let MGR: P; let MGR2: P; let PH: P; let PH2: P; let NUR: P; let BOWN: P; let BPH: P;
let gel: string; let serum: string; let toxin: string; let bgel: string;

async function items(t: T, own: P, ph: P) {
  const item = async (c: string, name: string, unit: string, vial?: string) => {
    const { itemId } = await as(own, (db) => publish(db, { kind: "material", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"));
    return (await as(ph, (db) => saveItem(db, key(), null, { catalogItemId: itemId, unit, ...(vial ? { vialSize: vial, openedUseHours: 24 } : {}), storage: "ruang", highValue: false, active: true }))).itemId;
  };
  return { gel: await item("AL-GEL", "Gel USG", "ml"), serum: await item("AL-SER", "Serum", "ml"), toxin: await item("AL-TOX", "Toksin", "U", "100") };
}
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); PU = await person(A, "purchasing"); FIN = await person(A, "finance"); AP = await person(A, "admin_pusat"); AU = await person(A, "auditor");
  MGR = await person(A, "manager", A.b1); MGR2 = await person(A, "manager", A.b2); PH = await person(A, "pharmacist", A.b1); PH2 = await person(A, "pharmacist", A.b2); NUR = await person(A, "nurse", A.b1);
  BOWN = await person(B, "owner"); BPH = await person(B, "pharmacist", B.b1);
  ({ gel, serum, toxin } = await items(A, OWN, PH));
  bgel = (await items(B, BOWN, BPH)).gel;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

const receive = (who: P, itemId: string, batchNo: string, quantity: string, expiry = day(200)) =>
  as(who, (db) => receiveStock(db, key(), null, { itemId, batchNo, expiry, quantity, reason: "stok_awal" })).then((r) => r.batchId);
const costed = (who: P, itemId: string, batchNo: string, quantity: string, unitCost: number, expiry = day(200)) =>
  as(who, (db) => receiveCosted(db, key(), null, { itemId, batchNo, expiry, quantity, reason: "stok_awal", unitCost })).then((r) => r.batchId);
const setDays = (t: T, branch: string | null, days: number, who: P) =>
  h.admin.query(`insert into setting_versions (tenant_id, branch_id, key, value, effective_from, state, changed_by, changed_as, changed_name, reason)
                 values ($1, $2, 'SET-27', $3::jsonb, clock_timestamp() - interval '1 second', 'active', $4, $5, 'Uji', 'Batas peringatan uji')`,
    [t.tenantId, branch, JSON.stringify({ nilai_tinggi: "mingguan", lainnya: "bulanan", kedaluwarsa: days }), who.staffId, who.role]);
type Alert = { id: string; kind: string; threshold_days: number | null; threshold_qty: number | null; resolved: boolean };
const alerts = async (column: "item_id" | "batch_id" | "vial_id", id: string, kind: string) =>
  (await h.admin.query<Alert>(`select id, kind, threshold_days, threshold_qty::float, resolved_at is not null as resolved from stock_alerts where ${column} = $1 and kind = $2 order by alerted_at, id`, [id, kind])).rows;
const notes = async (alertId: string) =>
  (await h.admin.query(`select type, recipient_role, branch_id from notifications where subject_kind = 'stock_alert' and subject_id = $1 order by recipient_role`, [alertId])).rows;

describe("one alert per batch per threshold", () => {
  it("near expiry: once however often the scan runs, two scans at once included; the pharmacist and the manager of the branch are told", async () => {
    const soon = await receive(PH, gel, "GEL-30", "10", day(180)); // the default of SET-27: 180 days (STOCK-08)
    const later = await receive(PH, gel, "GEL-31", "10", day(181));
    await Promise.all([runStockAlertScan(app), runStockAlertScan(app)]);
    await runStockAlertScan(app);
    const [a, ...more] = await alerts("batch_id", soon, "near_expiry");
    expect([a.threshold_days, more]).toEqual([180, []]);
    expect(await alerts("batch_id", later, "near_expiry")).toEqual([]);
    expect(await notes(a.id)).toEqual([
      { type: "stock_near_expiry", recipient_role: "manager", branch_id: A.b1 }, { type: "stock_near_expiry", recipient_role: "pharmacist", branch_id: A.b1 },
    ]);
    const bell = (await as(PH, (db) => notifications(db, { open: true, limit: 100 }))).filter((x) => x.subjectId === a.id);
    expect(bell.map((x) => [x.label, x.subjectKind])).toEqual([["Batch stok mendekati atau lewat kedaluwarsa", "stock_alert"]]);
    for (const p of [PH2, MGR2, NUR, BPH]) expect((await as(p, (db) => notifications(db, { open: true, limit: 100 }))).filter((x) => x.subjectId === a.id)).toEqual([]);
  });

  it("a changed SET-27: a longer term tells only the batches not told yet; below 90 days counts as 90; a batch is told again at 90 and at 30 days", async () => {
    const near = await receive(PH2, gel, "GEL-S20", "5", day(20));
    const far = await receive(PH2, gel, "GEL-S50", "5", day(170));
    await setDays(A, A.b2, 30, MGR2); // saved before 0217: raised to 90, the lowest allowed
    expect((await as(PH2, (db) => stockContext(db)))).toMatchObject({ near_expiry_days: 90, near_expiry_raised_from: 30 });
    expect((await as(PH, (db) => stockContext(db)))).toMatchObject({ near_expiry_days: 180, near_expiry_raised_from: null });
    await runStockAlertScan(app);
    expect([(await alerts("batch_id", near, "near_expiry")).map((x) => x.threshold_days), await alerts("batch_id", far, "near_expiry")]).toEqual([[30], []]);
    await setDays(A, A.b2, 175, MGR2);
    await runStockAlertScan(app);
    expect((await alerts("batch_id", near, "near_expiry")).map((x) => x.threshold_days)).toEqual([30]);
    expect((await alerts("batch_id", far, "near_expiry")).map((x) => x.threshold_days)).toEqual([175]);
    // The other branch keeps its own term.
    expect((await as(OWN, (db) => stockAlerts(db, null))).branches.map((b) => [b.name, b.near_expiry_days])).toEqual([["M1", 180], ["M2", 175]]);
    await setDays(A, A.b2, 90, MGR2);
    await runStockAlertScan(app);
    expect((await alerts("batch_id", far, "near_expiry")).length).toBe(1);
    for (const at of [80, 81, 140, 141]) await runStockAlertScan(app, `${day(at)}T05:00:00Z`); // twice at 90 and at 30 days before its expiry
    expect((await alerts("batch_id", far, "near_expiry")).map((x) => x.threshold_days)).toEqual([175, 90, 30]);
  });

  it("a shorter term above 90 days tells no batch twice (0230)", async () => {
    await setDays(A, A.b2, 180, MGR2);
    const b = await receive(PH2, gel, "GEL-S95", "5", day(120));
    await runStockAlertScan(app);
    await setDays(A, A.b2, 150, MGR2);
    await runStockAlertScan(app);
    await setDays(A, A.b2, 170, MGR2);
    await runStockAlertScan(app);
    expect((await alerts("batch_id", b, "near_expiry")).map((x) => x.threshold_days)).toEqual([180]);
    await setDays(A, A.b2, 90, MGR2);
  });

  it("the step changes at midnight WIB, not at midnight UTC", async () => {
    const b = await receive(PH, gel, "GEL-MID", "5", day(100));
    const steps = async () => (await alerts("batch_id", b, "near_expiry")).map((x) => x.threshold_days);
    await runStockAlertScan(app, `${day(9)}T16:59:00Z`); // 23.59 WIB, 91 days before the expiry
    expect(await steps()).toEqual([180]);
    await runStockAlertScan(app, `${day(9)}T17:01:00Z`); // 00.01 WIB, 90 days before
    expect(await steps()).toEqual([180, 90]);
  });

  it("below the minimum (SET-26): once while it lasts, again after it recovered; an item without a minimum never", async () => {
    await receive(PH, serum, "SER-1", "3");
    await runStockAlertScan(app);
    expect(await alerts("item_id", serum, "low")).toEqual([]);
    await as(PH, (db) => setLevel(db, key(), null, serum, "3", "10")); // exactly the minimum is not below it
    await runStockAlertScan(app);
    expect(await alerts("item_id", serum, "low")).toEqual([]);
    await as(PH, (db) => setLevel(db, key(), null, serum, "5", "10"));
    await Promise.all([runStockAlertScan(app), runStockAlertScan(app)]);
    await runStockAlertScan(app);
    const [a, ...more] = await alerts("item_id", serum, "low");
    expect([a.threshold_qty, a.resolved, more]).toEqual([5, false, []]);
    expect((await notes(a.id)).map((x) => x.recipient_role)).toEqual(["pharmacist", "purchasing"]);
    expect((await as(PU, (db) => notifications(db, { open: true, limit: 100 }))).some((x) => x.subjectId === a.id)).toBe(true);
    const b = await receive(PH, serum, "SER-2", "4"); // 7 >= 5
    await runStockAlertScan(app);
    expect((await alerts("item_id", serum, "low")).map((x) => x.resolved)).toEqual([true]);
    await as(PH, (db) => holdBatch(db, key(), b, "quarantined", "Kemasan rusak")); // 3 fit again
    await runStockAlertScan(app);
    expect((await alerts("item_id", serum, "low")).map((x) => x.resolved)).toEqual([true, false]);
  });

  it("an item that never had stock is below its minimum; an item set inactive is not told, and its open alert closes", async () => {
    const { itemId } = await as(OWN, (db) => publish(db, { kind: "material", code: "AL-NOL" }, { name: "Masker", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"));
    const save = (id: string | null, active: boolean) => as(PH, (db) => saveItem(db, key(), id, { ...(id ? {} : { catalogItemId: itemId }), unit: "pcs", storage: "ruang", highValue: false, active }));
    const mask = (await save(null, true)).itemId;
    await as(PH, (db) => setLevel(db, key(), null, mask, "5", "10"));
    await runStockAlertScan(app);
    expect((await alerts("item_id", mask, "low")).map((x) => x.resolved)).toEqual([false]);
    expect((await as(PH, (db) => stockAlerts(db, null))).alerts.find((x) => x.item_id === mask)).toMatchObject({ kind: "low", quantity: 0, min_qty: 5 });
    await save(mask, false);
    await runStockAlertScan(app);
    expect((await alerts("item_id", mask, "low")).map((x) => x.resolved)).toEqual([true]);
    expect((await as(PH, (db) => stockAlerts(db, null))).alerts.filter((x) => x.item_id === mask)).toEqual([]);
  });

  it("a scan that waited for another one looks at the stock after it: an alert is never closed before it was raised", async () => {
    const c = await tenant();
    const who = await person(c, "owner"); const ph = await person(c, "pharmacist", c.b1);
    const it2 = (await items(c, who, ph)).gel;
    await as(ph, (db) => setLevel(db, key(), null, it2, "5", "10"));
    const lock = await owner.connect();
    try {
      await lock.query(`begin`);
      await lock.query(`select pg_advisory_xact_lock(hashtextextended('staff_access:' || $1::text, 0))`, [c.tenantId]);
      const late = app.query(`select stock_alert_scan_tenant($1)`, [c.tenantId]);
      await new Promise((r) => setTimeout(r, 300));
      const free = (await lock.query(`select clock_timestamp() t`)).rows[0].t as Date;
      await lock.query(`commit`);
      await late;
      expect((await h.admin.query(`select alerted_at from stock_alerts where tenant_id = $1`, [c.tenantId])).rows.map((r) => (r.alerted_at as Date) >= free)).toEqual([true, true]); // low and, at zero, empty
    } finally {
      lock.release();
    }
  });

  it("an opened vial past its use-by: once, to the pharmacist; not before", async () => {
    const b = await receive(PH, toxin, "TOX-A1", "200");
    const { vialId } = await as(PH, async (db) => openVialIn(db, key(), b, await gudang(A.b1)));
    await runStockAlertScan(app);
    expect(await alerts("vial_id", vialId, "vial_lapsed")).toEqual([]);
    const after = new Date(Date.now() + 25 * 3_600_000).toISOString();
    await Promise.all([runStockAlertScan(app, after), runStockAlertScan(app, after)]);
    await runStockAlertScan(app, after);
    const [a, ...more] = await alerts("vial_id", vialId, "vial_lapsed");
    expect(more).toEqual([]);
    expect(await notes(a.id)).toEqual([{ type: "stock_vial_lapsed", recipient_role: "pharmacist", branch_id: A.b1 }]);
  });

  it("the rows: never deleted or changed; the app reads and writes nothing directly; the scan refuses a bound connection", async () => {
    const id = (await h.admin.query(`select id from stock_alerts limit 1`)).rows[0].id as string;
    for (const sql of [`delete from stock_alerts where id = '${id}'`, `update stock_alerts set alerted_at = now() where id = '${id}'`, `truncate stock_alerts`]) {
      expect(await h.admin.query(sql).then(() => "ok", (e) => e.code), sql).toBe("42501");
    }
    expect(await as(OWN, (db) => db.query(`select 1 from stock_alerts`)).then(() => "ok", (e) => e.code)).toBe("42501");
    expect(await as(OWN, (db) => db.query(`select * from stock_alert_tenants()`)).then(() => "ok", (e) => e.code)).toBe("42501");
    expect(await as(OWN, (db) => db.query(`select stock_alert_scan_tenant($1)`, [B.tenantId])).then(() => "ok", (e) => e.code)).toBe("42501");
  });

  it("one clinic that fails does not stop the others: the error names it, the clinics after it are scanned", async () => {
    await tenant();
    const all = (await app.query<{ id: string }>(`select t.id from stock_alert_tenants() as t(id)`)).rows.map((r) => r.id);
    const failing = all[0]; // the first one, so every other clinic comes after the failure
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const seen: string[] = [];
    const db = { query: async (sql: string, args?: unknown[]) => {
      if (sql.includes("stock_alert_scan_tenant")) {
        seen.push(args![0] as string);
        if (args![0] === failing) throw Object.assign(new Error("lock"), { code: "55P03" });
      }
      return app.query(sql, args);
    } } as never;
    await expect(runStockAlertScan(db)).rejects.toMatchObject({ code: "tenant_failed" });
    expect(all.length).toBeGreaterThan(2);
    expect(seen).toEqual(all);
    expect(log.mock.calls).toEqual([["worker: scan failed for one clinic", { job: "inventory.stock_alerts", scan: "stock_alert_scan_tenant", tenant: failing, code: "55P03" }]]);
    log.mockRestore();
  });
});

describe("the list and the overview", () => {
  it("Peringatan Stok shows what holds now, by role: the branch roles their branch, the clinic-wide roles all or one", async () => {
    await receive(PH, gel, "GEL-NEW", "7", day(5)); // came up after the last scan
    await receive(PH2, gel, "GEL-NEW2", "7", day(6));
    const mine = await as(PH, (db) => stockAlerts(db, null));
    expect(mine.branches.map((b) => b.id)).toEqual([A.b1]);
    const row = mine.alerts.find((x) => x.batch_no === "GEL-NEW")!;
    expect([row.kind, row.days_left, row.quantity, row.alerted_at]).toEqual(["near_expiry", 5, 7, null]);
    expect(mine.alerts.find((x) => x.batch_no === "GEL-30")!.alerted_at).not.toBeNull();
    expect(mine.alerts.find((x) => x.kind === "low")).toMatchObject({ item_id: serum, quantity: 3, min_qty: 5 });
    for (const p of [OWN, PU, FIN, AP, AU]) {
      const all = await as(p, (db) => stockAlerts(db, null));
      expect(new Set(all.alerts.map((x) => x.branch_id))).toEqual(new Set([A.b1, A.b2]));
      expect(new Set((await as(p, (db) => stockAlerts(db, A.b2))).alerts.map((x) => x.branch_id))).toEqual(new Set([A.b2]));
    }
    expect(await code(as(MGR, (db) => stockAlerts(db, A.b2)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(NUR, (db) => stockAlerts(db, null)))).toBe("ERR_FORBIDDEN");
    // Another clinic: its own rows only, and this clinic's branch is not found.
    await receive(BPH, bgel, "GEL-B", "1", day(3));
    expect((await as(BOWN, (db) => stockAlerts(db, null))).alerts.map((x) => x.batch_no)).toEqual(["GEL-B"]);
    expect(await code(as(BOWN, (db) => stockAlerts(db, A.b1)))).toBe("ERR_NOT_FOUND");
  });

  it("Nilai Stok: the owner's total equals the sum of the branches, for every figure, and agrees with the costing reader and the base tables", async () => {
    await costed(PH, gel, "GEL-C1", "100", 1_333, day(12));
    await costed(PH, gel, "GEL-C2", "33.3333", 977, day(300));
    await costed(PH2, gel, "GEL-C3", "70", 1_111, day(4));
    await costed(PH2, serum, "SER-C4", "9", 50_001, day(400));
    const old = await costed(PH2, serum, "SER-C5", "2.5", 40_000, day(1));
    await costed(PH2, serum, "SER-C6", "1", 40_000, day(2)); // becomes today's
    // An expired batch: the clock cannot move, so the fixture rewrites the expiry with the batch guard off (as tests/inventory/disposal).
    await h.admin.query(`alter table stock_batches disable trigger stock_batches_guard`);
    await h.admin.query(`update stock_batches set expiry = $2 where id = $1`, [old, day(-3)]);
    await h.admin.query(`update stock_batches set expiry = $1 where batch_no = 'SER-C6'`, [day(0)]);
    await h.admin.query(`alter table stock_batches enable always trigger stock_batches_guard`);
    // A vial past its use-by, now.
    const v1 = await receive(PH, toxin, "TOX-L1", "100");
    const { vialId } = await as(PH, async (db) => openVialIn(db, key(), v1, await gudang(A.b1)));
    await h.admin.query(`alter table opened_vials disable trigger opened_vials_guard`);
    await h.admin.query(`update opened_vials set opened_at = now() - interval '2 days', use_by = now() - interval '1 day' where id = $1`, [vialId]);
    await h.admin.query(`alter table opened_vials enable always trigger opened_vials_guard`);

    const o = await as(OWN, (db) => stockOverview(db));
    expect(o.branches.map((b) => b.name)).toEqual(["M1", "M2"]);
    for (const f of Object.keys(o.total) as (keyof StockFigures)[]) {
      expect(o.branches.reduce((n, b) => n + b[f], 0), f).toBe(o.total[f]);
      expect(Number.isSafeInteger(o.total[f]), f).toBe(true);
    }
    const parts = [await as(OWN, (db) => listCosts(db, A.b1)), await as(OWN, (db) => listCosts(db, A.b2))];
    expect(o.branches.map((b) => b.value)).toEqual(parts.map((p) => p.total_value));
    expect(o.total.value).toBe(Number((await h.admin.query(`select sum(value) v from stock_costs where tenant_id = $1`, [A.tenantId])).rows[0].v));
    expect(o.total.value).toBeGreaterThan(0);
    const [m1, m2] = o.branches;
    // M2: term 90 days: GEL-S20 (20 days), GEL-NEW2 (6) and GEL-C3 (4) are near; SER-C5 is past its date and SER-C6 has it today: both are valued apart.
    // The serum's average at M2: (9 x 50.001 + 2,5 x 40.000 + 1 x 40.000) / 12,5 = 47.200,72 per ml, so 118.002 and 47.201.
    expect([m2.near_batches, m2.expired_batches, m2.expired_value]).toEqual([3, 2, 118_002 + 47_201]);
    expect([m1.vials, m2.vials, o.total.vials]).toEqual([1, 0, 1]);
    // The estimate is the quantity x the item's last average cost (0147), rounded per batch; the counts agree with the list.
    const near = Number((await h.admin.query(`select sum(round(b.quantity * c.last_unit_cost)) v from stock_batches b join stock_costs c on c.branch_id = b.branch_id and c.item_id = b.item_id
      where b.branch_id = $1 and b.quantity > 0 and b.state = 'active' and b.expiry <= $2 and b.expiry > $3`, [A.b1, day(180), day(0)])).rows[0].v);
    expect(m1.near_value).toBe(near);
    const l = await as(OWN, (db) => stockAlerts(db, null));
    for (const b of o.branches) {
      const of = l.alerts.filter((x) => x.branch_id === b.id);
      expect([b.low, b.near_batches + b.expired_batches, b.vials], b.name).toEqual([of.filter((x) => x.kind === "low").length, of.filter((x) => x.kind === "near_expiry").length, of.filter((x) => x.kind === "vial_lapsed").length]);
    }
    expect(l.alerts.filter((x) => x.kind === "vial_lapsed")).toMatchObject([{ vial_id: vialId, batch_no: "TOX-L1", quantity: 100, depot: expect.any(String) }]);
    // Waiting for its disposal: already being handled, so no alert (no purchase price, so it needs an approval).
    expect((await as(PH, (db) => disposeVial(db, key(), { vialId, witnessId: MGR.staffId, reason: "Lewat batas pakai" }))).state).toBe("pending_approval");
    expect((await as(OWN, (db) => stockOverview(db))).total.vials).toBe(0);
    const uncosted = Number((await h.admin.query(`select count(*) n from stock_costs where branch_id = $1 and uncosted_quantity > 0`, [A.b1])).rows[0].n);
    expect([m1.unpriced_items, uncosted > 0]).toEqual([uncosted, true]); // opening stock without a cost is counted, never priced
  });

  it("a clinic without a branch yet reads zeros and empty lists", async () => {
    const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('onboarding') returning id`)).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Baru Sintetis', 'emkm')`, [tenantId]);
    const c = { tenantId, b1: "", b2: "" };
    const own = await person(c, "owner");
    const o = await as(own, (db) => stockOverview(db));
    expect([o.branches, new Set(Object.values(o.total))]).toEqual([[], new Set([0])]);
    expect(await as(own, (db) => stockAlerts(db, null))).toMatchObject({ branches: [], alerts: [] });
  });

  it("Nilai Stok by role: the manager only the own branch; the pharmacist and the nurse never; another clinic only itself", async () => {
    const mine = await as(MGR, (db) => stockOverview(db));
    expect(mine.branches.map((b) => b.id)).toEqual([A.b1]);
    expect(mine.total.value).toBe(mine.branches[0].value);
    for (const p of [PU, FIN, AP, AU]) expect((await as(p, (db) => stockOverview(db))).branches.length).toBe(2);
    for (const p of [PH, NUR]) expect(await code(as(p, (db) => stockOverview(db)))).toBe("ERR_FORBIDDEN");
    const other = await as(BOWN, (db) => stockOverview(db));
    expect([other.branches.map((b) => b.id).sort(), other.total.value]).toEqual([[B.b1, B.b2].sort(), 0]);
  });
});
