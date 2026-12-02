// HYG-AUDIT-2 E2-04 (19 §2.9 Pemusnahan, CD-21, SET-43, PR-46) and E2-08 (item class as its own command). The pharmacist
// disposes of an unfit batch with a witness: `waste` movements (source stock_disposal) at moving-average value, idempotent,
// witness ≠ requester, CD-21 levels (none → posted; second / owner → one `disposal` approval whose decision posts it),
// roles, cross-tenant and cross-branch refusals, never deleted. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { publish } from "../../src/modules/catalog/catalog";
import { receiveCosted } from "../../src/modules/inventory/costing/costing";
import { setItemClass } from "../../src/modules/inventory/materials/materials";
import { disposalView, disposeBatch, holdBatch, receiveStock, saveItem } from "../../src/modules/inventory/stock";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { runOutboxBatch } from "../../src/workers/outbox";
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

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Musnah Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("M1"), b2: await br("M2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`msn${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Musnah ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const reason = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e as { reason?: string }).reason ?? (e as Error).message);
const key = () => crypto.randomUUID();
const qtyOf = async (batch: string) => Number((await h.admin.query(`select quantity from stock_batches where id = $1`, [batch])).rows[0].quantity);
const wastes = async (batch: string) =>
  (await h.admin.query(`select m.quantity::text q, m.source_kind, mv.value from stock_movements m join stock_movement_values mv on mv.tenant_id = m.tenant_id and mv.movement_id = m.id
                         where m.batch_id = $1 and m.kind = 'waste' order by m.seq`, [batch])).rows;

let A: T; let B: T;
let OWN: P; let MGR: P; let PH: P; let PH2: P; let PHB2: P; let PU: P; let NUR: P; let BPH: P; let BNUR: P;
let gauze: string; let laser: string;

const costed = (itemId: string, batchNo: string, quantity: string, unitCost: number) =>
  as(PH, (db) => receiveCosted(db, key(), null, { itemId, batchNo, expiry: wibDay(200), quantity, reason: "penerimaan", unitCost })).then((r) => r.batchId);
// An expired batch: the clock cannot move, so the fixture rewrites the expiry with the batch guard off (as tests/inventory/depots).
async function expire(batch: string) {
  await h.admin.query(`alter table stock_batches disable trigger stock_batches_guard`);
  await h.admin.query(`update stock_batches set expiry = current_date - 1 where id = $1`, [batch]);
  await h.admin.query(`alter table stock_batches enable always trigger stock_batches_guard`);
}

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); MGR = await person(A, "manager", A.b1); PH = await person(A, "pharmacist", A.b1); PH2 = await person(A, "pharmacist", A.b1);
  PHB2 = await person(A, "pharmacist", A.b2); PU = await person(A, "purchasing"); NUR = await person(A, "nurse", A.b1);
  BPH = await person(B, "pharmacist", B.b1); BNUR = await person(B, "nurse", B.b1);
  const pub = async (c: string, name: string) =>
    (await as(OWN, (db) => publish(db, { kind: "material", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
  const kas = await pub("MSN-KAS", "Kasa Steril");
  const tip = await pub("MSN-TIP", "Tip Laser");
  gauze = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: kas, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId;
  laser = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: tip, unit: "pcs", storage: "ruang", highValue: true, active: true }))).itemId;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("Pemusnahan (E2-04)", () => {
  it("an expired batch under the thresholds is posted at once: a waste movement at moving-average value; the same key replays; another body conflicts", async () => {
    const b = await costed(gauze, "KAS-EXP", "10", 100);
    await expire(b);
    const k = key();
    const body = { batchId: b, quantity: "4", witnessId: NUR.staffId, reason: "Kedaluwarsa, berita acara 01" };
    const one = await as(PH, (db) => disposeBatch(db, k, body));
    expect([one.state, one.level, one.replayed]).toEqual(["posted", "none", false]);
    const two = await as(PH, (db) => disposeBatch(db, k, body));
    expect([two.id, two.replayed]).toEqual([one.id, true]);
    expect(await code(as(PH, (db) => disposeBatch(db, k, { ...body, quantity: "5" })))).toBe("ERR_IDEMPOTENCY_CONFLICT");
    expect(await qtyOf(b)).toBe(6);
    expect(await wastes(b)).toEqual([{ q: "-4", source_kind: "stock_disposal", value: "-400" }]);
    const row = (await h.admin.query(`select value_rupiah::int v, cause, state, approval_id from stock_disposals where id = $1`, [one.id])).rows[0];
    expect(row).toEqual({ v: 400, cause: "expired", state: "posted", approval_id: null });
    const ev = (await h.admin.query(`select payload from domain_events where type = 'StockDisposed' and aggregate_id = $1`, [one.id])).rows;
    expect(ev).toEqual([{ payload: { disposal_id: one.id, batch_id: b } }]); // ids only
    const view = await as(PH, (db) => disposalView(db, null));
    expect(view.disposals.map((x) => [x.id, x.state, x.witness_name])).toEqual([[one.id, "posted", expect.stringMatching(/^Staf Musnah/)]]);
    expect(view.witnesses.map((w) => w.id)).not.toContain(PH.staffId);
  });

  it("refusals: the witness is not the requester, a staff member of the branch (not another branch or tenant); a fit batch; more than the batch; roles", async () => {
    const b = await costed(gauze, "KAS-EXP2", "3", 100);
    await expire(b);
    const d = (p: Partial<{ quantity: string; witnessId: string; batchId: string }>) => ({ batchId: b, quantity: "1", witnessId: NUR.staffId, reason: "Kedaluwarsa", ...p });
    expect(await reason(as(PH, (db) => disposeBatch(db, key(), d({ witnessId: PH.staffId }))))).toBe("the witness is the requester");
    expect(await reason(as(PH, (db) => disposeBatch(db, key(), d({ witnessId: PHB2.staffId }))))).toBe("witness not found"); // branch 2 only
    expect(await reason(as(PH, (db) => disposeBatch(db, key(), d({ witnessId: BNUR.staffId }))))).toBe("witness not found"); // another tenant
    expect(await code(as(PH, (db) => disposeBatch(db, key(), d({ quantity: "4" }))))).toBe("ERR_STOCK_INSUFFICIENT");
    const fit = await costed(gauze, "KAS-FIT", "3", 100);
    expect(await reason(as(PH, (db) => disposeBatch(db, key(), d({ batchId: fit }))))).toBe("the batch is fit");
    for (const p of [MGR, OWN, PU, NUR]) expect(await code(as(p, (db) => disposeBatch(db, key(), d({ witnessId: PH2.staffId }))))).toBe("ERR_FORBIDDEN");
    expect(await qtyOf(b)).toBe(3);
  });

  it("cross-tenant and cross-branch: another tenant's pharmacist and another branch's pharmacist get not-found; readers see only their branch and tenant", async () => {
    const b = await costed(gauze, "KAS-X", "2", 100);
    await expire(b);
    expect(await code(as(BPH, (db) => disposeBatch(db, key(), { batchId: b, quantity: "1", witnessId: BNUR.staffId, reason: "Kedaluwarsa" })))).toBe("ERR_NOT_FOUND");
    expect(await code(as(PHB2, (db) => disposeBatch(db, key(), { batchId: b, quantity: "1", witnessId: OWN.staffId, reason: "Kedaluwarsa" })))).toBe("ERR_NOT_FOUND");
    expect((await as(BPH, (db) => disposalView(db, null))).disposals).toEqual([]);
    expect((await as(BPH, (db) => db.query(`select id from stock_disposals`))).rowCount).toBe(0);
    expect(await code(as(BPH, (db) => disposalView(db, A.b1)))).not.toBe("ok"); // a branch role reads only its own branch
    expect((await as(PHB2, (db) => disposalView(db, null))).disposals).toEqual([]);
    expect(await qtyOf(b)).toBe(2);
  });

  it("a non-expiry cause needs a second approval: pending until decided; one pending per batch; the witness cannot approve; the decision posts it", async () => {
    const b = await costed(gauze, "KAS-Q", "5", 100);
    await as(PH, (db) => holdBatch(db, key(), b, "quarantined", "Kemasan rusak"));
    const r = await as(PH, (db) => disposeBatch(db, key(), { batchId: b, quantity: "5", witnessId: MGR.staffId, reason: "Kemasan rusak, dimusnahkan" }));
    expect([r.state, r.level]).toEqual(["pending_approval", "second"]);
    expect(await qtyOf(b)).toBe(5);
    expect(await code(as(PH, (db) => disposeBatch(db, key(), { batchId: b, quantity: "1", witnessId: NUR.staffId, reason: "Lagi" })))).toBe("ERR_VERSION_CONFLICT");
    const ap = (await h.admin.query(`select approval_id from stock_disposals where id = $1`, [r.id])).rows[0].approval_id as string;
    expect((await h.admin.query(`select type, subject_kind, amount_rupiah::int a from approvals where id = $1`, [ap])).rows[0]).toEqual({ type: "disposal", subject_kind: "stock_disposal", a: 500 });
    expect(await code(as(PH, (db) => decideApproval(db, ap, true)))).toBe("ERR_APPROVER_IS_REQUESTER");
    expect(await code(as(MGR, (db) => decideApproval(db, ap, true)))).toBe("ERR_FORBIDDEN"); // the manager was the witness
    expect(await as(OWN, (db) => decideApproval(db, ap, true))).toBe("approved");
    expect((await h.admin.query(`select state from stock_disposals where id = $1`, [r.id])).rows[0].state).toBe("posted");
    expect(await qtyOf(b)).toBe(0);
    expect((await wastes(b)).map((x) => x.q)).toEqual(["-5"]);
  });

  it("from SET-43 musnah_owner only the owner approves; a rejection closes it without a stock change", async () => {
    const b = await costed(laser, "TIP-1", "4", 3_000_000);
    await expire(b);
    const r = await as(PH, (db) => disposeBatch(db, key(), { batchId: b, quantity: "4", witnessId: NUR.staffId, reason: "Kedaluwarsa, nilai tinggi" }));
    expect([r.state, r.level]).toEqual(["pending_approval", "owner"]);
    const ap = (await h.admin.query(`select approval_id from stock_disposals where id = $1`, [r.id])).rows[0].approval_id as string;
    expect(await code(as(MGR, (db) => decideApproval(db, ap, true)))).toBe("ERR_FORBIDDEN");
    expect((await h.admin.query(`select state from approvals where id = $1`, [ap])).rows[0].state).toBe("pending"); // failed closed
    expect(await as(OWN, (db) => decideApproval(db, ap, false, "Periksa ulang"))).toBe("rejected");
    expect((await h.admin.query(`select state from stock_disposals where id = $1`, [r.id])).rows[0].state).toBe("rejected");
    expect(await qtyOf(b)).toBe(4);
    const again = await as(PH, (db) => disposeBatch(db, key(), { batchId: b, quantity: "4", witnessId: NUR.staffId, reason: "Kedaluwarsa, diajukan ulang" }));
    const ap2 = (await h.admin.query(`select approval_id from stock_disposals where id = $1`, [again.id])).rows[0].approval_id as string;
    expect(await as(OWN, (db) => decideApproval(db, ap2, true))).toBe("approved");
    expect(await qtyOf(b)).toBe(0);
  });

  // Review M1: a disposal reaches the GL. GL inventory moves by exactly what the stock valuation (stock_costs.value)
  // moves: Dr waste_expense / Cr inventory at the disposal's waste value, posted once by the real consumer path.
  it("GL: a posted disposal credits inventory by the stock valuation drop (Dr waste_expense), once", async () => {
    const worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
    const drain = async () => {
      for (let i = 0; i < 20; i++) {
        const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "e204", limit: 200, leaseSeconds: 5 });
        if (r.done + r.skipped + r.failed === 0) return;
      }
    };
    const stockValue = async () => Number((await h.admin.query(`select coalesce(sum(value), 0) v from stock_costs where tenant_id = $1 and branch_id = $2`, [A.tenantId, A.b1])).rows[0].v);
    const glInventory = async () => Number((await h.admin.query(
      `select coalesce(sum(l.debit - l.credit), 0) s from journal_lines l join ledger_accounts a on a.id = l.account_id
        where a.tenant_id = $1 and a.key = 'inventory' and l.branch_id = $2`, [A.tenantId, A.b1])).rows[0].s);
    try {
      const b = await costed(gauze, "KAS-GL", "6", 250);
      await expire(b);
      await drain();
      const [v0, g0] = [await stockValue(), await glInventory()];
      const r = await as(PH, (db) => disposeBatch(db, key(), { batchId: b, quantity: "2", witnessId: NUR.staffId, reason: "Kedaluwarsa, uji buku besar" }));
      // Earlier cases fill this month's SET-43 sum, so it may wait for a second approval: the owner's decision posts it.
      if (r.state === "pending_approval") {
        const ap = (await h.admin.query(`select approval_id from stock_disposals where id = $1`, [r.id])).rows[0].approval_id as string;
        expect(await as(OWN, (db) => decideApproval(db, ap, true))).toBe("approved");
      }
      expect((await h.admin.query(`select state from stock_disposals where id = $1`, [r.id])).rows[0].state).toBe("posted");
      await drain();
      await drain(); // a second pass posts nothing more
      const [v1, g1] = [await stockValue(), await glInventory()];
      // Moving average across the item's batches (earlier cases received it at 100, this batch at 250), so the value is not 2 × 250.
      const dropped = v0 - v1;
      expect(dropped).toBeGreaterThan(0);
      expect(Number.isInteger(dropped)).toBe(true);
      expect(g0 - g1).toBe(dropped);
      const lines = (await h.admin.query(`select a.key, l.debit::bigint d, l.credit::bigint c from journal_entries e join journal_lines l on l.entry_id = e.id
           join ledger_accounts a on a.id = l.account_id where e.posting_key = $1 order by a.key`, [`stock_waste:${r.id}`])).rows.map((x) => [x.key, Number(x.d), Number(x.c)]);
      expect(lines).toEqual([["inventory", 0, dropped], ["waste_expense", dropped, 0]]);
    } finally {
      await worker.end();
    }
  });

  it("review m1/m2: an uncosted item never skips approval; an owner cannot witness an owner-level disposal", async () => {
    const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: "MSN-NC" }, { name: "Bahan Tanpa Biaya", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
    const item = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId;
    const nc = (await as(PH, (db) => receiveStock(db, key(), null, { itemId: item, batchNo: "NC-1", expiry: wibDay(200), quantity: "3", reason: "penerimaan" }))).batchId;
    await expire(nc);
    const r = await as(PH, (db) => disposeBatch(db, key(), { batchId: nc, quantity: "1", witnessId: NUR.staffId, reason: "Kedaluwarsa, tanpa biaya" }));
    expect([r.state, r.level]).toEqual(["pending_approval", "second"]);
    expect(await qtyOf(nc)).toBe(3);
    const hi = await costed(laser, "TIP-W", "4", 3_000_000);
    await expire(hi);
    expect(await reason(as(PH, (db) => disposeBatch(db, key(), { batchId: hi, quantity: "4", witnessId: OWN.staffId, reason: "Kedaluwarsa, nilai tinggi" })))).toBe("the witness cannot approve this disposal");
    expect(await qtyOf(hi)).toBe(4);
  });

  it("nothing is deleted or rewritten: the app has no write grant; the guard refuses delete and any change but the one state move", async () => {
    const id = (await h.admin.query(`select id from stock_disposals where tenant_id = $1 and state = 'posted' limit 1`, [A.tenantId])).rows[0].id as string;
    expect(await code(as(PH, (db) => db.query(`delete from stock_disposals where id = $1`, [id])))).toBe("raw:42501");
    expect(await code(h.admin.query(`delete from stock_disposals where id = $1`, [id]))).toBe("raw:42501");
    expect(await code(h.admin.query(`update stock_disposals set reason = 'diubah' where id = $1`, [id]))).toBe("raw:42501");
    expect(await code(h.admin.query(`update stock_movements set quantity = -1 where source_kind = 'stock_disposal'`))).toBe("raw:42501");
  });
});

describe("Kelas bahan (E2-08)", () => {
  it("setItemClass is its own command with its own key: a replay keeps the class, another class on the same key conflicts, Simpan Item never touches it", async () => {
    const cls = async () => (await h.admin.query(`select material_class from stock_items where id = $1`, [gauze])).rows[0].material_class as string;
    const k = key();
    expect((await as(PH, (db) => setItemClass(db, k, gauze, "precise"))).replayed).toBe(false);
    expect((await as(PH, (db) => setItemClass(db, k, gauze, "precise"))).replayed).toBe(true);
    expect(await code(as(PH, (db) => setItemClass(db, k, gauze, "bulk")))).toBe("ERR_IDEMPOTENCY_CONFLICT");
    expect(await cls()).toBe("precise");
    await as(PH, (db) => saveItem(db, key(), gauze, { unit: "pcs", storage: "sejuk", highValue: false, active: true }));
    expect(await cls()).toBe("precise");
    for (const p of [MGR, OWN, NUR]) expect(await code(as(p, (db) => setItemClass(db, key(), gauze, "bulk")))).toBe("ERR_FORBIDDEN");
    expect(await code(as(BPH, (db) => setItemClass(db, key(), gauze, "bulk")))).toBe("ERR_NOT_FOUND");
  });
});
