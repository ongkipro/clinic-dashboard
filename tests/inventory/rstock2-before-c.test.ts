// HYG-AUDIT-2 E2-04 (19 §2.9 Pemusnahan, CD-21, SET-43, PR-46) and E2-08 (item class as its own command). The pharmacist
// disposes of an unfit batch with a witness: `waste` movements (source stock_disposal) at moving-average value, idempotent,
// witness ≠ requester, CD-21 levels (none → posted; second / owner → one `disposal` approval whose decision posts it),
// roles, cross-tenant and cross-branch refusals, never deleted. Synthetic data (MIG-2).
import { runMigrations } from "../../src/db/migrate";
import { migrationsUpTo } from "../db/migrations-up-to";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { inboxDetail, listInbox } from "../../src/modules/approvals/inbox";
import { publish } from "../../src/modules/catalog/catalog";
import { setItemClass } from "../../src/modules/inventory/materials/materials";
import { setProfile } from "../../src/modules/inventory/groups";
import { disposalView, disposeBatch, disposeVial, holdBatch, receiveStock, saveItem } from "../../src/modules/inventory/stock";
import { createDepot, openVialIn, transferBetweenDepots } from "../../src/modules/inventory/depots/depots";
import { receiveFromSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { runOutboxBatch } from "../../src/workers/outbox";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { shownSubject } from "../support/approval-subject";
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
// Whether the manager's queue lists it, and what its detail says about who decides.
const managerSees = (id: string) => as(MGR, async (db) => {
  const d = await inboxDetail(db, { staffId: MGR.staffId, role: "manager" }, id);
  return [(await listInbox(db, "manager")).rows.some((x) => x.id === id), d?.blocked, d?.approverRoles];
});
const wastes = async (batch: string) =>
  (await h.admin.query(`select m.quantity::text q, m.source_kind, mv.value from stock_movements m join stock_movement_values mv on mv.tenant_id = m.tenant_id and mv.movement_id = m.id
                         where m.batch_id = $1 and m.kind = 'waste' order by m.seq`, [batch])).rows;

let A: T; let B: T;
let OWN: P; let MGR: P; let PH: P; let PH2: P; let PHB2: P; let PU: P; let NUR: P; let BPH: P; let BNUR: P;
let gauze: string; let laser: string;

// A supplier receipt: opening stock is closed for an item once it moved (0217).
const suppliers = new Map<string, Promise<string>>();
const supplierOf = (tenantId: string) => {
  if (!suppliers.has(tenantId)) suppliers.set(tenantId, person({ tenantId, b1: "", b2: "" } as T, "purchasing").then((p) => as(p, (db) => saveSupplier(db, key(), null, { name: "PT Pemasok Musnah" }))).then((x) => x.supplierId));
  return suppliers.get(tenantId)!;
};
const bought = async (who: P, itemId: string, batchNo: string, quantity: string, unitCost: number) => {
  const supplierId = await supplierOf(who.tenantId);
  const { receiptId } = await as(who, (db) => receiveFromSupplier(db, key(), null, { supplierId, itemId, batchNo, expiry: wibDay(200), quantity, unitCost, reason: "penerimaan" }));
  return (await h.admin.query(`select batch_id from supplier_receipts where id = $1`, [receiptId])).rows[0].batch_id as string;
};
const costed = (itemId: string, batchNo: string, quantity: string, unitCost: number) => bought(PH, itemId, batchNo, quantity, unitCost);
// An expired batch: the clock cannot move, so the fixture rewrites the expiry with the batch guard off (as tests/inventory/depots).
async function expire(batch: string) {
  await h.admin.query(`alter table stock_batches disable trigger stock_batches_guard`);
  await h.admin.query(`update stock_batches set expiry = current_date - 1 where id = $1`, [batch]);
  await h.admin.query(`alter table stock_batches enable always trigger stock_batches_guard`);
}

beforeAll(async () => {
  h = await createHarness({ migrate: (u) => runMigrations(u, { folder: migrationsUpTo("0313_supplier_debt_after_refund") }) });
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
    expect(await managerSees(ap)).toEqual([false, "not-approver", ["owner"]]); // so it is not offered to them either (0196)
    // 0196: item, batch, quantity, what remains; the owner opens Pemusnahan, the manager the item
    const shown = await as(OWN, (db) => shownSubject(db, "owner", ap));
    expect(shown?.facts.map((f) => f.label)).toEqual(expect.arrayContaining(["Item", "Batch", "Jumlah dimusnahkan", "Sebab", "Saksi"]));
    expect([shown?.facts.find((f) => f.label === "Batch")?.value, shown?.changes[0]]).toEqual([expect.stringContaining("KAS-Q"), { label: "Sisa stok batch ini", before: expect.stringMatching(/^5 /), after: expect.stringMatching(/^0 /) }]);
    expect(shown?.link?.href).toBe(`/stok/pemusnahan?cabang=${A.b1}`);
    expect((await as(MGR, (db) => shownSubject(db, "manager", ap)))?.link?.href).toBe(`/stok/item/${gauze}`);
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
    expect(await managerSees(ap)).toEqual([false, "not-approver", ["owner"]]); // 0196: not in the manager's queue; the detail names the Owner
    expect((await as(OWN, (db) => listInbox(db, "owner"))).rows.map((x) => x.id)).toContain(ap);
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
    const nc = (await as(PH, (db) => receiveStock(db, key(), null, { itemId: item, batchNo: "NC-1", expiry: wibDay(200), quantity: "3", reason: "stok_awal" }))).batchId;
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

// HYG-AUDIT-45 (PR-18): Buang Sisa Vial. The pharmacist asks to waste an opened vial's remainder in its own depot (a room depot here)
// with a witness and a reason. Over the DEC-157 tier (0167: a lapsed leftover over a SET-43 threshold, or any other cause) it waits for
// the `disposal` approval; the vial and the stock stay unchanged until the decision posts it once; a rejection leaves them unchanged.
// Branch 2. The lighter tier itself: "Buang Sisa Vial lighter tier (DEC-157)" below.
describe("Buang Sisa Vial (HYG-AUDIT-45)", () => {
  let vialItem: string; let room: string; let gudang2: string; let n2 = 0;
  let WIT: P; let MGRB2: P;
  const openRoomVial = async (unitCost: number) => {
    const b = await bought(PHB2, vialItem, `VB-${++n2}`, "300", unitCost);
    await as(PHB2, (db) => transferBetweenDepots(db, key(), { fromDepotId: gudang2, toDepotId: room, lines: [{ batchId: b, quantity: "200" }] }));
    const vial = (await as(PHB2, (db) => openVialIn(db, key(), b, room))).vialId;
    return { b, vial };
  };
  const lapse = async (vial: string) => {
    await h.admin.query(`alter table opened_vials disable trigger opened_vials_guard`);
    await h.admin.query(`update opened_vials set opened_at = now() - interval '2 days', use_by = now() - interval '1 day' where id = $1`, [vial]);
    await h.admin.query(`alter table opened_vials enable always trigger opened_vials_guard`);
  };
  const vialRow = async (vial: string) => (await h.admin.query(`select state, remaining::text r from opened_vials where id = $1`, [vial])).rows[0];
  const held = async (batch: string, depot: string) => Number((await h.admin.query(`select quantity from batch_holdings where batch_id = $1 and depot_id = $2`, [batch, depot])).rows[0]?.quantity ?? 0);
  const wasteRows = async (batch: string) => (await h.admin.query(`select m.quantity::text q, m.depot_id from stock_movements m where m.batch_id = $1 and m.kind = 'waste'`, [batch])).rows;
  const approvalOf = async (id: string) => (await h.admin.query(`select approval_id from stock_disposals where id = $1`, [id])).rows[0].approval_id as string;

  beforeAll(async () => {
    WIT = await person(A, "nurse", A.b2);
    MGRB2 = await person(A, "manager", A.b2);
    const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: "MSN-VIAL" }, { name: "Toksin Vial", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
    vialItem = (await as(PHB2, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "U", vialSize: "100", openedUseHours: 24, storage: "dingin", highValue: true, active: true }))).itemId;
    room = (await as(PHB2, (db) => createDepot(db, key(), { branchId: null, name: "Ruang Tindakan V", kind: "ruang" }))).depotId;
    gudang2 = (await h.admin.query(`select id from depots where tenant_id = $1 and branch_id = $2 and is_default`, [A.tenantId, A.b2])).rows[0].id as string;
  });

  it("0314: a vial held only for a missing number is not destroyed once the number is known", async () => {
    const { b, vial } = await openRoomVial(10_000);
    await as(PHB2, (db) => setProfile(db, key(), vialItem, { group: "prescription", noPackNumber: true }));
    const save = (registrationNo: string | null) => as(PHB2, (db) => saveItem(db, key(), vialItem, { unit: "U", vialSize: "100", openedUseHours: 24, storage: "dingin", highValue: true, active: true, registrationNo } as never));
    const d = await as(PHB2, (db) => disposeVial(db, key(), { vialId: vial, witnessId: WIT.staffId, reason: "Tanpa nomor izin" } as never)) as unknown as { id: string };
    await save("DKL1234567890A1");
    expect(await reason(as(MGRB2, async (db) => decideApproval(db, await approvalOf(d.id), true)))).toBe("the batch is fit again");
    expect([await vialRow(vial), await wasteRows(b)]).toEqual([{ state: "open", r: "100" }, []]);
    await as(MGRB2, async (db) => decideApproval(db, await approvalOf(d.id), false, "Nomornya sudah ada"));
    await as(PHB2, (db) => setProfile(db, key(), vialItem, { group: "prescription", noPackNumber: false }));
    await save(null);
  });

  it("a lapsed vial over the per-event threshold waits for a second approval; nothing moves; the key replays; approval posts it once", async () => {
    const { b, vial } = await openRoomVial(10_000); // 100 U × Rp10.000 = Rp1.000.000 ≥ SET-43 musnah_kedua_kejadian
    await lapse(vial);
    // HYG-AUDIT-47 (0166): Buka Vial over the lapsed vial is refused (never closes it with its remainder still counted)
    expect(await reason(as(PHB2, (db) => openVialIn(db, key(), b, room)))).toBe("a lapsed vial is open");
    expect(await vialRow(vial)).toEqual({ state: "open", r: "100" });
    const k = key();
    const body = { vialId: vial, witnessId: WIT.staffId, reason: "Lewat batas pakai setelah dibuka" };
    const one = await as(PHB2, (db) => disposeVial(db, k, body));
    expect([one.state, one.level, one.replayed]).toEqual(["pending_approval", "second", false]);
    const two = await as(PHB2, (db) => disposeVial(db, k, body));
    expect([two.id, two.replayed]).toEqual([one.id, true]);
    expect(await code(as(PHB2, (db) => disposeVial(db, k, { ...body, reason: "Alasan lain sekali" })))).toBe("ERR_IDEMPOTENCY_CONFLICT");
    expect(await reason(as(PHB2, (db) => disposeVial(db, key(), body)))).toBe("a disposal of this batch is waiting for approval");
    // pending: the vial and the stock are unchanged, and the vial is unfit (review M1) — shown as lapsed anyway here
    expect(await vialRow(vial)).toEqual({ state: "open", r: "100" });
    expect([await qtyOf(b), await held(b, room), await wasteRows(b)]).toEqual([300, 200, []]);
    const row = (await h.admin.query(`select cause, witness_id, vial_id, depot_id, state from stock_disposals where id = $1`, [one.id])).rows[0];
    expect(row).toEqual({ cause: "vial_lapsed", witness_id: WIT.staffId, vial_id: vial, depot_id: room, state: "pending_approval" });
    const ap = await approvalOf(one.id);
    expect(await code(as(PHB2, (db) => decideApproval(db, ap, true)))).toBe("ERR_APPROVER_IS_REQUESTER");
    expect(await as(OWN, (db) => decideApproval(db, ap, true))).toBe("approved");
    expect(await vialRow(vial)).toEqual({ state: "lapsed", r: "100" });
    expect([await qtyOf(b), await held(b, room), await held(b, gudang2)]).toEqual([200, 100, 100]);
    expect(await wasteRows(b)).toEqual([{ q: "-100", depot_id: room }]); // posted once
    // HYG-AUDIT-47: once wasted (approved), Buka Vial in that depot works: a new vial from the room's remaining 100
    const reopened = (await as(PHB2, (db) => openVialIn(db, key(), b, room))).vialId;
    expect(await vialRow(reopened)).toEqual({ state: "open", r: "100" });
    expect((await h.admin.query(`select payload from domain_events where type = 'StockDisposed' and aggregate_id = $1`, [one.id])).rows)
      .toEqual([{ payload: { disposal_id: one.id, batch_id: b } }]);
    expect((await as(PHB2, (db) => disposeVial(db, k, body))).replayed).toBe(true); // a late retry replays, never posts again
    expect(await wasteRows(b)).toHaveLength(1);
    const view = await as(PHB2, (db) => disposalView(db, null));
    expect(view.disposals.find((x) => x.id === one.id)).toMatchObject({ vial: true, depot_name: "Ruang Tindakan V", state: "posted", witness_name: expect.stringMatching(/^Staf Musnah/) });
    expect(await reason(as(PHB2, (db) => disposeVial(db, key(), body)))).toBe("the vial is closed");
  });

  it("a rejection closes the request with the vial and stock unchanged; it may be asked again", async () => {
    const { b, vial } = await openRoomVial(1);
    const r = await as(PHB2, (db) => disposeVial(db, key(), { vialId: vial, witnessId: WIT.staffId, reason: "Tidak dipakai lagi, terkontaminasi" }));
    expect((await h.admin.query(`select cause from stock_disposals where id = $1`, [r.id])).rows[0].cause).toBe("vial_unwanted");
    const ap = await approvalOf(r.id);
    expect(await as(OWN, (db) => decideApproval(db, ap, false, "Masih bisa dipakai"))).toBe("rejected");
    expect((await h.admin.query(`select state from stock_disposals where id = $1`, [r.id])).rows[0].state).toBe("rejected");
    expect(await vialRow(vial)).toEqual({ state: "open", r: "100" });
    expect([await qtyOf(b), await wasteRows(b)]).toEqual([300, []]);
    const again = await as(PHB2, (db) => disposeVial(db, key(), { vialId: vial, witnessId: WIT.staffId, reason: "Diajukan ulang" }));
    expect(again.state).toBe("pending_approval");
    expect(await code(h.admin.query(`delete from stock_disposals where id = $1`, [r.id]))).toBe("raw:42501");
  });

  // Review M1: an in-date vial waiting for its decision is never drawn (FEFO, assert-fit, consumption take, a new opening), and is
  // usable again after a rejection.
  it("M1: a pending in-date vial is unfit: FEFO and assert-fit use only sealed stock, consumption cannot run it down, no new vial over it", async () => {
    const { b, vial } = await openRoomVial(1); // room: 200 held, vial 100 open, 100 sealed
    const r = await as(PHB2, (db) => disposeVial(db, key(), { vialId: vial, witnessId: WIT.staffId, reason: "Terkontaminasi, jangan dipakai" }));
    expect(r.state).toBe("pending_approval");
    // FEFO over everything the room holds of the item never names this vial; this batch gives at most its sealed 100
    const all = Number((await h.admin.query(`select (select sum(quantity) from batch_holdings where depot_id = $1 and item_id = $2)
        - (select coalesce(sum(v.remaining), 0) from opened_vials v where v.depot_id = $1 and v.state = 'open' and stock_vial_unfit(v) is not null) q`, [room, vialItem])).rows[0].q);
    const fefo = (await h.admin.query(`select batch_id, vial_id, take::text t from stock_fefo_depot($1, $2, $3, $4)`, [A.tenantId, room, vialItem, all])).rows;
    expect(fefo.some((x) => x.vial_id === vial)).toBe(false);
    expect(fefo.filter((x) => x.batch_id === b)).toEqual([{ batch_id: b, vial_id: null, t: "100" }]);
    expect(await code(h.admin.query(`select stock_fefo_depot($1, $2, $3, $4)`, [A.tenantId, room, vialItem, all + 1]))).toBe("raw:P0422");
    expect(await code(h.admin.query(`select stock_assert_fit_depot($1, $2, $3, 150)`, [A.tenantId, b, room]))).toBe("raw:P0422");
    const m1 = await h.admin.query(`select stock_assert_fit_depot($1, $2, $3, 150)`, [A.tenantId, b, room]).catch((e: Error) => e.message);
    expect(m1).toMatch(/vial_lapsed/);
    expect(await h.admin.query(`select material_vial_take($1, $2, $3, 150)`, [A.tenantId, b, room]).catch((e: Error) => e.message)).toMatch(/vial_disposal_pending/);
    await h.admin.query(`select material_vial_take($1, $2, $3, 50)`, [A.tenantId, b, room]); // from sealed stock: the vial is not run down
    expect(await vialRow(vial)).toEqual({ state: "open", r: "100" });
    expect(await reason(as(PHB2, (db) => openVialIn(db, key(), b, room)))).toBe("the vial waits for its disposal decision");
    const apR = await approvalOf(r.id);
    expect(await as(OWN, (db) => decideApproval(db, apR, false, "Masih layak"))).toBe("rejected");
    expect(await h.admin.query(`select stock_assert_fit_depot($1, $2, $3, 150)`, [A.tenantId, b, room]).then(() => "ok")).toBe("ok"); // usable again
  });

  it("M1: a vial that changed anyway (count clamp) fails the approval with a stock refusal, stays pending for a rejection, and no longer blocks the batch", async () => {
    const { b, vial } = await openRoomVial(1);
    const r = await as(PHB2, (db) => disposeVial(db, key(), { vialId: vial, witnessId: WIT.staffId, reason: "Sisa tidak dipakai" }));
    await h.admin.query(`update opened_vials set remaining = 60 where id = $1`, [vial]); // the guard lets remaining only fall
    const ap = await approvalOf(r.id);
    expect(await reason(as(OWN, (db) => decideApproval(db, ap, true)))).toMatch(/the vial changed since the request|ERR_STOCK_INSUFFICIENT/);
    expect(await code(as(OWN, (db) => decideApproval(db, ap, true)))).not.toBe("ERR_VERSION_CONFLICT");
    expect((await h.admin.query(`select a.state ap, d.state ds from approvals a join stock_disposals d on d.approval_id = a.id where a.id = $1`, [ap])).rows[0]).toEqual({ ap: "pending", ds: "pending_approval" });
    expect(await wasteRows(b)).toEqual([]);
    const again = await as(PHB2, (db) => disposeVial(db, key(), { vialId: vial, witnessId: WIT.staffId, reason: "Diajukan ulang dengan isi baru" }));
    expect(again.state).toBe("pending_approval"); // the stale request does not block the batch
    expect(await as(OWN, (db) => decideApproval(db, ap, false, "Isi vial berubah"))).toBe("rejected");
    const ap2 = await approvalOf(again.id);
    expect(await as(OWN, (db) => decideApproval(db, ap2, true))).toBe("approved");
    expect(await wasteRows(b)).toEqual([{ q: "-60", depot_id: room }]);
  });

  it("owner tier: from SET-43 musnah_owner only the owner approves; the owner cannot witness it; a witness never approves; two approves post once", async () => {
    const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: "MSN-VIAL2" }, { name: "Filler Vial", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
    const hi = (await as(PHB2, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "U", vialSize: "100", openedUseHours: 24, storage: "dingin", highValue: true, active: true }))).itemId;
    const b = await bought(PHB2, hi, "FV-1", "300", 200_000);
    const vial = (await as(PHB2, (db) => openVialIn(db, key(), b, gudang2))).vialId; // 100 U × Rp200.000 = Rp20.000.000
    expect(await reason(as(PHB2, (db) => disposeVial(db, key(), { vialId: vial, witnessId: OWN.staffId, reason: "Nilai tinggi" })))).toBe("the witness cannot approve this disposal");
    const r = await as(PHB2, (db) => disposeVial(db, key(), { vialId: vial, witnessId: MGRB2.staffId, reason: "Nilai tinggi, terkontaminasi" }));
    expect([r.state, r.level]).toEqual(["pending_approval", "owner"]);
    const ap = await approvalOf(r.id);
    expect(await code(as(MGRB2, (db) => decideApproval(db, ap, true)))).toBe("ERR_FORBIDDEN"); // the witness, and not the owner
    expect((await h.admin.query(`select state from approvals where id = $1`, [ap])).rows[0].state).toBe("pending");
    const both = await Promise.all([as(OWN, (db) => decideApproval(db, ap, true)), as(OWN, (db) => decideApproval(db, ap, true))].map((x) => x.then((v) => v, (e) => (e as { code?: string }).code)));
    expect(both.filter((x) => x === "approved")).toHaveLength(1);
    expect(await wasteRows(b)).toEqual([{ q: "-100", depot_id: gudang2 }]);
    expect(await vialRow(vial)).toEqual({ state: "finished", r: "100" });
    expect((await h.admin.query(`select count(*)::int n from domain_events where type = 'StockDisposed' and aggregate_id = $1`, [r.id])).rows[0].n).toBe(1);
  });

  // a second-level vial disposal witnessed by a manager: that manager cannot approve it
  it("the witness of a second-level vial disposal cannot approve it", async () => {
    const { vial } = await openRoomVial(1);
    const r = await as(PHB2, (db) => disposeVial(db, key(), { vialId: vial, witnessId: MGRB2.staffId, reason: "Sisa tidak dipakai" }));
    expect(r.level).toBe("second");
    const ap = await approvalOf(r.id);
    expect(await code(as(MGRB2, (db) => decideApproval(db, ap, true)))).toBe("ERR_FORBIDDEN");
    expect(await as(OWN, (db) => decideApproval(db, ap, false, "Uji saksi"))).toBe("rejected");
  });

  it("the witness is required under the Pemusnahan rules; other roles, branches and tenants are refused; nothing moves", async () => {
    const { b, vial } = await openRoomVial(1);
    const body = (w: string) => ({ vialId: vial, witnessId: w, reason: "Sisa tidak dipakai" });
    expect(await reason(as(PHB2, (db) => disposeVial(db, key(), body(PHB2.staffId))))).toBe("the witness is the requester");
    expect(await reason(as(PHB2, (db) => disposeVial(db, key(), body(NUR.staffId))))).toBe("witness not found"); // branch 1 only
    expect(await reason(as(PHB2, (db) => disposeVial(db, key(), body(BNUR.staffId))))).toBe("witness not found"); // another tenant
    for (const p of [OWN, MGR, PU, NUR, WIT]) expect(await code(as(p, (db) => disposeVial(db, key(), body(PH2.staffId))))).toBe("ERR_FORBIDDEN");
    expect(await code(as(PH, (db) => disposeVial(db, key(), body(NUR.staffId))))).toBe("ERR_NOT_FOUND"); // branch 1 pharmacist
    expect(await code(as(BPH, (db) => disposeVial(db, key(), body(BNUR.staffId))))).toBe("ERR_NOT_FOUND"); // another tenant
    expect((await as(BPH, (db) => db.query(`select id from stock_disposals where vial_id = $1`, [vial]))).rowCount).toBe(0);
    expect(await code(as(PHB2, (db) => disposeVial(db, key(), { ...body(WIT.staffId), reason: "x" })))).toBe("ERR_INVALID_INPUT");
    expect((await h.admin.query(`select count(*)::int n from stock_disposals where vial_id = $1`, [vial])).rows[0].n).toBe(0);
    expect(await vialRow(vial)).toEqual({ state: "open", r: "100" });
    expect(await qtyOf(b)).toBe(300);
  });
});

// HYG-AUDIT-52 DEC-157 (0167, CD-21 vial-leftover tier). Own tenant so the branch's vial month sum is known. SET-43 defaults: second
// approval from Rp1.000.000 per event or Rp5.000.000 per month, owner from Rp10.000.000. Each leftover is a 100 U vial of its own batch
// in the default gudang; the value is at the item's moving-average cost, so each unit cost (or none) has its own item: 100 × the cost.
describe("Buang Sisa Vial lighter tier (DEC-157)", () => {
  let C: T; let OWNC: P; let MGRC: P; let PHC: P; let WC: P; let NURC: P;
  let gudang: string; let m = 0;
  // Branch 2 of the same tenant, for the shared month total (round 2) with its own month sum.
  type Site = { ph: P; wit: P; depot: string; branch: string };
  let S1: Site; let S2: Site;
  const items = new Map<string, Promise<string>>();
  const itemFor = (cost: number | null) => {
    const k = String(cost);
    if (!items.has(k)) items.set(k, (async () => {
      const cat = (await as(OWNC, (db) => publish(db, { kind: "material", code: `LV-${k}` }, { name: `Toksin Sisa ${k}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
      return (await as(PHC, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "U", vialSize: "100", openedUseHours: 24, storage: "dingin", highValue: true, active: true }))).itemId;
    })());
    return items.get(k) as Promise<string>;
  };
  const vialOf = async (unitCost: number | null, lapsed = true, s = S1) => {
    const r = { itemId: await itemFor(unitCost), batchNo: `LV-${++m}`, expiry: wibDay(200), quantity: "100", reason: "stok_awal" as const };
    const b = unitCost === null ? (await as(s.ph, (db) => receiveStock(db, key(), null, r))).batchId
      : await bought(s.ph, r.itemId, r.batchNo, "100", unitCost);
    const vial = (await as(s.ph, (db) => openVialIn(db, key(), b, s.depot))).vialId;
    if (lapsed) {
      await h.admin.query(`alter table opened_vials disable trigger opened_vials_guard`);
      await h.admin.query(`update opened_vials set opened_at = now() - interval '2 days', use_by = now() - interval '1 day' where id = $1`, [vial]);
      await h.admin.query(`alter table opened_vials enable always trigger opened_vials_guard`);
    }
    return { b, vial };
  };
  const dispose = (vial: string, k = key(), witness?: string, why = "Lewat batas pakai setelah dibuka", s = S1) =>
    as(s.ph, (db) => disposeVial(db, k, { vialId: vial, witnessId: witness ?? s.wit.staffId, reason: why }));
  const vialState = async (vial: string) => (await h.admin.query(`select state from opened_vials where id = $1`, [vial])).rows[0].state as string;
  const wasteOf = async (batch: string) => (await h.admin.query(`select quantity::text q from stock_movements where batch_id = $1 and kind = 'waste'`, [batch])).rows.map((x) => x.q);
  // Round 2: one shared per-branch total (vial leftovers and batches), this local month.
  const monthSum = async (s = S1) => Number((await h.admin.query(`select coalesce(sum(value_rupiah), 0) s from stock_disposals where tenant_id = $1 and branch_id = $2
      and state in ('posted','pending_approval') and date_trunc('month', requested_at at time zone 'Asia/Jakarta') = date_trunc('month', now() at time zone 'Asia/Jakarta')`,
    [C.tenantId, s.branch])).rows[0].s);
  const reject = async (id: string) => {
    const ap = (await h.admin.query(`select approval_id from stock_disposals where id = $1`, [id])).rows[0].approval_id as string;
    expect(await as(OWNC, (db) => decideApproval(db, ap, false, "Uji ambang"))).toBe("rejected");
  };

  beforeAll(async () => {
    C = await tenant();
    OWNC = await person(C, "owner"); MGRC = await person(C, "manager", C.b1); PHC = await person(C, "pharmacist", C.b1);
    WC = await person(C, "nurse", C.b1); NURC = await person(C, "therapist", C.b1);
    gudang = (await h.admin.query(`select id from depots where tenant_id = $1 and branch_id = $2 and is_default`, [C.tenantId, C.b1])).rows[0].id as string;
    S1 = { ph: PHC, wit: WC, depot: gudang, branch: C.b1 };
    const g2 = (await h.admin.query(`select id from depots where tenant_id = $1 and branch_id = $2 and is_default`, [C.tenantId, C.b2])).rows[0].id as string;
    S2 = { ph: await person(C, "pharmacist", C.b2), wit: await person(C, "nurse", C.b2), depot: g2, branch: C.b2 };
  });

  it("a lapsed leftover under both thresholds posts at once: one waste movement, the vial closed, the berita-acara data kept; the key replays", async () => {
    const { b, vial } = await vialOf(5_000); // Rp500.000
    const k = key();
    const one = await dispose(vial, k);
    expect([one.state, one.level, one.replayed]).toEqual(["posted", "none", false]);
    expect(await vialState(vial)).toBe("lapsed");
    expect(await wasteOf(b)).toEqual(["-100"]);
    const row = (await h.admin.query(`select requested_by, witness_id, reason, quantity::text q, batch_id, depot_id, cause, value_rupiah::int v, approval_id, closed_at is not null closed
        from stock_disposals where id = $1`, [one.id])).rows[0];
    expect(row).toEqual({ requested_by: PHC.staffId, witness_id: WC.staffId, reason: "Lewat batas pakai setelah dibuka", q: "100", batch_id: b, depot_id: gudang,
      cause: "vial_lapsed", v: 500_000, approval_id: null, closed: true });
    expect((await h.admin.query(`select count(*)::int n from domain_events where type = 'StockDisposed' and aggregate_id = $1`, [one.id])).rows[0].n).toBe(1);
    // the same key replays the answer, never a second movement; another body on that key conflicts
    const two = await dispose(vial, k);
    expect([two.id, two.state, two.replayed]).toEqual([one.id, "posted", true]);
    expect(await code(dispose(vial, k, WC.staffId, "Alasan lain sekali"))).toBe("ERR_IDEMPOTENCY_CONFLICT");
    expect(await wasteOf(b)).toEqual(["-100"]);
    const view = await as(PHC, (db) => disposalView(db, null));
    expect(view.disposals.find((x) => x.id === one.id)).toMatchObject({ vial: true, state: "posted", level: "none", witness_name: expect.stringMatching(/^Staf Musnah/) });
  });

  it("over the per-event threshold, a non-lapsed reason, or an uncosted item → pending; the vial unchanged and unfit", async () => {
    const over = await vialOf(10_000); // Rp1.000.000 = musnah_kedua_kejadian
    const r1 = await dispose(over.vial);
    expect([r1.state, r1.level]).toEqual(["pending_approval", "second"]);
    const fresh = await vialOf(1, false); // in date: vial_unwanted
    const r2 = await dispose(fresh.vial, key(), WC.staffId, "Terkontaminasi saat rekonstitusi");
    expect([r2.state, r2.level]).toEqual(["pending_approval", "second"]);
    expect((await h.admin.query(`select cause from stock_disposals where id = $1`, [r2.id])).rows[0].cause).toBe("vial_unwanted");
    const nc = await vialOf(null); // no last_unit_cost: value unknown, never "below"
    const r3 = await dispose(nc.vial);
    expect([r3.state, r3.level]).toEqual(["pending_approval", "second"]);
    for (const x of [over, fresh, nc]) {
      expect(await vialState(x.vial)).toBe("open");
      expect(await wasteOf(x.b)).toEqual([]);
      expect((await h.admin.query(`select stock_vial_unfit(v) u from opened_vials v where id = $1`, [x.vial])).rows[0].u).toBe("vial_lapsed");
    }
    for (const r of [r1, r2, r3]) await reject(r.id); // rejected rows leave the month sum
    expect(await vialState(fresh.vial)).toBe("open");
  });

  it("the month total: concurrent under-threshold leftovers cannot slip past the per-month limit; the crossing one waits", async () => {
    expect(await monthSum()).toBe(500_000);
    for (let i = 0; i < 3; i++) expect((await dispose((await vialOf(9_000)).vial)).state).toBe("posted"); // +Rp900.000 each
    expect(await monthSum()).toBe(3_200_000);
    // three at once, each Rp900.000: only one fits under Rp5.000.000 (3.2 + 0.9 = 4.1; a second would reach 5.0)
    // The fixtures run one after another: vialOf toggles opened_vials_guard with separate ALTER TABLE statements, and three in parallel
    // interleave (one call's enable lands before another's backdate, so the guard refuses it). Only the disposals race.
    const vials = [];
    for (let i = 0; i < 3; i++) vials.push(await vialOf(9_000));
    const out = await Promise.all(vials.map((v) => dispose(v.vial)));
    expect(out.map((x) => x.state).sort()).toEqual(["pending_approval", "pending_approval", "posted"]);
    expect(await monthSum()).toBe(3_200_000 + 2_700_000); // the pending ones count until decided
    for (const x of out.filter((y) => y.state === "pending_approval")) await reject(x.id);
    expect(await monthSum()).toBe(4_100_000);
    // sequential crossing: 4.1 + 0.9 = 5.0 ≥ musnah_kedua_bulan → pending; a smaller one still fits (4.1 + 0.8 = 4.9)
    const cross = await dispose((await vialOf(9_000)).vial);
    expect([cross.state, cross.level]).toEqual(["pending_approval", "second"]);
    await reject(cross.id);
    expect((await dispose((await vialOf(8_000)).vial)).state).toBe("posted");
  });

  it("owner tier from SET-43 musnah_owner; the owner cannot witness it", async () => {
    const { vial } = await vialOf(100_000); // Rp10.000.000
    expect(await reason(dispose(vial, key(), OWNC.staffId))).toBe("the witness cannot approve this disposal");
    const r = await dispose(vial, key(), MGRC.staffId);
    expect([r.state, r.level]).toEqual(["pending_approval", "owner"]);
    const ap = (await h.admin.query(`select approval_id from stock_disposals where id = $1`, [r.id])).rows[0].approval_id as string;
    expect(await code(as(MGRC, (db) => decideApproval(db, ap, true)))).toBe("ERR_FORBIDDEN");
    await reject(r.id);
  });

  it("other roles and tenants are refused; nothing moves", async () => {
    const { b, vial } = await vialOf(1_000);
    for (const p of [OWNC, MGRC, WC, NURC]) expect(await code(as(p, (db) => disposeVial(db, key(), { vialId: vial, witnessId: WC.staffId, reason: "Lewat batas pakai" })))).toBe("ERR_FORBIDDEN");
    expect(await code(as(BPH, (db) => disposeVial(db, key(), { vialId: vial, witnessId: BNUR.staffId, reason: "Lewat batas pakai" })))).toBe("ERR_NOT_FOUND");
    expect(await code(as(PH, (db) => disposeVial(db, key(), { vialId: vial, witnessId: NUR.staffId, reason: "Lewat batas pakai" })))).toBe("ERR_NOT_FOUND"); // another tenant's pharmacist
    expect(await code(dispose(vial, key(), BNUR.staffId))).toBe("ERR_NOT_FOUND"); // a witness of another tenant
    expect((await h.admin.query(`select count(*)::int n from stock_disposals where vial_id = $1`, [vial])).rows[0].n).toBe(0);
    expect([await vialState(vial), await wasteOf(b)]).toEqual(["open", []]);
  });

  // Round 2 (REVIEW-W14 m1, integrator): one shared per-branch-month total with Pemusnahan. Branch 2.
  it("round 2: batch Pemusnahan earlier in the month pushes a small lapsed leftover to pending; the previous month does not count", async () => {
    const cat = (await as(OWNC, (db) => publish(db, { kind: "material", code: "LV-KAS" }, { name: "Kasa Sisa", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
    const kasa = (await as(S2.ph, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId;
    for (let i = 0; i < 5; i++) { // five expired batches of Rp900.000: each posted at once by stock_dispose (4.5 jt < 5 jt)
      const b = await bought(S2.ph, kasa, `KS-${i}`, "100", 9_000);
      await expire(b);
      const r = await as(S2.ph, (db) => disposeBatch(db, key(), { batchId: b, quantity: "100", witnessId: S2.wit.staffId, reason: "Kedaluwarsa, berita acara" }));
      expect([r.state, r.level]).toEqual(["posted", "none"]);
    }
    expect(await monthSum(S2)).toBe(4_500_000);
    // a lapsed leftover of Rp600.000 is under the per-event line, but 4.5 + 0.6 ≥ 5 jt with the batches → pending
    const big = await vialOf(6_000, true, S2);
    const r1 = await dispose(big.vial, key(), undefined, undefined, S2);
    expect([r1.state, r1.level]).toEqual(["pending_approval", "second"]);
    expect([await vialState(big.vial), await wasteOf(big.b)]).toEqual(["open", []]);
    await reject(r1.id);
    // Rp400.000 still fits (4.9 jt)
    const small = await vialOf(4_000, true, S2);
    expect((await dispose(small.vial, key(), undefined, undefined, S2)).state).toBe("posted");
    expect(await monthSum(S2)).toBe(4_900_000);
    // the same rows moved to the previous local month (fixture, guard off) no longer count: the Rp600.000 leftover posts at once
    await h.admin.query(`alter table stock_disposals disable trigger stock_disposals_guard`);
    await h.admin.query(`update stock_disposals set requested_at = ((date_trunc('month', now() at time zone 'Asia/Jakarta') - interval '1 day') at time zone 'Asia/Jakarta')
                          where tenant_id = $1 and branch_id = $2`, [C.tenantId, C.b2]);
    await h.admin.query(`alter table stock_disposals enable always trigger stock_disposals_guard`);
    expect(await monthSum(S2)).toBe(0);
    const again = await dispose(big.vial, key(), undefined, undefined, S2);
    expect([again.state, again.level]).toEqual(["posted", "none"]);
    // the other direction (vial leftovers count against Pemusnahan) is stock_dispose's sum, unchanged since 0147
  });

  it("round 2: an expired batch whose vial is past use-by posts with cause expired; a recalled or quarantined one waits", async () => {
    const ex = await vialOf(1_000, true, S2);
    await expire(ex.b); // the batch expired after the vial was opened
    const r = await dispose(ex.vial, key(), undefined, undefined, S2);
    expect([r.state, r.level]).toEqual(["posted", "none"]);
    expect((await h.admin.query(`select cause from stock_disposals where id = $1`, [r.id])).rows[0].cause).toBe("expired");
    for (const state of ["recalled", "quarantined"] as const) {
      const v = await vialOf(1_000, true, S2);
      await as(S2.ph, (db) => holdBatch(db, key(), v.b, state, "Uji status batch"));
      const d = await dispose(v.vial, key(), undefined, undefined, S2);
      expect([d.state, d.level]).toEqual(["pending_approval", "second"]);
      expect((await h.admin.query(`select cause from stock_disposals where id = $1`, [d.id])).rows[0].cause).toBe(state);
      expect([await vialState(v.vial), await wasteOf(v.b)]).toEqual(["open", []]);
      await reject(d.id);
    }
    // an expired batch whose vial is still in its use-by is not a lapse of the vial: it waits
    const inDate = await vialOf(1_000, false, S2);
    await expire(inDate.b);
    const w = await dispose(inDate.vial, key(), undefined, "Batch kedaluwarsa", S2);
    expect([w.state, w.level]).toEqual(["pending_approval", "second"]);
    await reject(w.id);
  });

  it("the table refuses a level-none vial row for a non-lapse cause (second line under the function)", async () => {
    const id = (await h.admin.query(`select id from stock_disposals where tenant_id = $1 and vial_id is not null and level = 'none' limit 1`, [C.tenantId])).rows[0].id as string;
    const copy = (cause: string, k: string) => h.admin.query(`insert into stock_disposals select (jsonb_populate_record(null::stock_disposals, to_jsonb(d)
        || jsonb_build_object('id', uuid_generate_v7(), 'command_key', $2::text, 'cause', $3::text))).* from stock_disposals d where d.id = $1`, [id, k, cause]);
    for (const c of ["vial_unwanted", "recalled", "quarantined", "temperature_excursion"]) expect(await code(copy(c, `chk-${c}`.slice(0, 40)))).toBe("raw:23514");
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
