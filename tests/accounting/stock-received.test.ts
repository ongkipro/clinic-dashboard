// HYG-AUDIT-7 (PR-46, BILL-34, DEC-118; drizzle/0150): a stock receipt outside the purchase-order path posts to the GL, so GL
// `inventory` equals the stock valuation (Σ stock_costs.value) per branch in absolute terms after receipts of every kind (no
// supplier stok_awal / penerimaan, costed and uncosted, a direct supplier receipt, a PO goods receipt), consumption, room waste,
// a pharmacy disposal and a supplier return. A replayed event posts nothing; a receipt made before 0150 (its event never reached
// ledger.posting) is posted by the 0150 backfill through the same rule, but only in the ledger era: a receipt and its consumption
// from before the ledger existed stay unposted, symmetric (review F1). A PO line and other receipts in one batch post once each
// (review F4). Review W4-ledger R1: a stok_awal receipt made after 0123 but before any other ledger-era event (the database's first
// ledger-era activity) is still backfilled. 0171: a supplier-less penerimaan is refused (HYG-AUDIT-20) and a stock-count variance
// posts (HYG-AUDIT-21), so GL inventory still ties after an opname. Synthetic data on a local database (MIG-2).
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { publish } from "../../src/modules/catalog/catalog";
import { receiveCosted } from "../../src/modules/inventory/costing/costing";
import { createDepot } from "../../src/modules/inventory/depots/depots";
import { consumeMaterials, issueMaterials, requestMaterials, wasteMaterials } from "../../src/modules/inventory/materials/materials";
import { disposeBatch, getCount, receiveStock, recordCount, saveItem, startCount, submitCount } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { receiveGoods, recordInvoice } from "../../src/modules/purchasing/payables/payables";
import { receiveFromSupplier, returnToSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { runOutboxBatch } from "../../src/workers/outbox";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay as day } from "../support/dates";
import { explain } from "../inventory/explain";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let worker: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
type Row = [account: string, debit: number, credit: number];
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Terima Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("R1"), b2: await br("R2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`trm${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Terima ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const key = () => crypto.randomUUID();
async function visit(t: T): Promise<string> {
  const pid = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Terima', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam',
             'Karyawan', 's1', 'kawin', $2, (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t.tenantId, t.b1])).rows[0].id as string;
  return (await h.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1)) returning id`,
    [t.tenantId, t.b1, pid])).rows[0].id as string;
}
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "hygaudit7", limit: 200, leaseSeconds: 5 });
    if (r.done + r.skipped + r.failed === 0) return;
  }
}
async function journal(postingKey: string): Promise<Row[]> {
  const r = await h.admin.query(`select a.key, l.debit::bigint d, l.credit::bigint c from journal_entries e join journal_lines l on l.entry_id = e.id
     join ledger_accounts a on a.id = l.account_id where e.posting_key = $1 order by a.key, l.debit desc, l.credit desc`, [postingKey]);
  return r.rows.map((x) => [x.key as string, Number(x.d), Number(x.c)]);
}
const stockValue = async (t: T, branch: string) =>
  Number((await h.admin.query(`select coalesce(sum(value), 0) v from stock_costs where tenant_id = $1 and branch_id = $2`, [t.tenantId, branch])).rows[0].v);
const glInventory = async (t: T, branch: string) => Number((await h.admin.query(
  `select coalesce(sum(l.debit - l.credit), 0) s from journal_lines l join ledger_accounts a on a.id = l.account_id
    where a.tenant_id = $1 and a.key = 'inventory' and l.branch_id = $2`, [t.tenantId, branch])).rows[0].s);
const entryCount = async (t: T) => Number((await h.admin.query(`select count(*)::int c from journal_entries where tenant_id = $1`, [t.tenantId])).rows[0].c);
const sourceOf = async (batch: string) =>
  (await h.admin.query(`select source_id from stock_movements where batch_id = $1 and kind = 'receive' order by seq`, [batch])).rows.map((r) => r.source_id as string);
// The 0150 backfill statement, run as written (the migration ran on an empty database here).
const BACKFILL = (() => {
  const s = readFileSync(new URL("../../drizzle/0150_audit_ledger_receipts.sql", import.meta.url), "utf8");
  return s.slice(s.indexOf("INSERT INTO public.event_receipts")).trim();
})();

let A: T; let B: T; let C: T;
let OWN: P; let PH: P; let PHB2: P; let PU: P; let NUR: P; let BPH: P;
let gauze: string; let gel: string; let serum: string; let fresh: string; let ROOM: string; let G1: string; let SUP: string;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); PH = await person(A, "pharmacist", A.b1); PHB2 = await person(A, "pharmacist", A.b2);
  PU = await person(A, "purchasing"); NUR = await person(A, "nurse", A.b1); BPH = await person(B, "pharmacist", B.b1);
  const BOWN = await person(B, "owner");
  C = await tenant();
  const item = async (o: P, ph: P, c: string, name: string, unit: string) => {
    const cat = (await as(o, (db) => publish(db, { kind: "material", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
    return (await as(ph, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit, storage: "ruang", highValue: false, active: true }))).itemId;
  };
  gauze = await item(OWN, PH, "TRM-KAS", "Kasa Terima", "pcs");
  gel = await item(OWN, PH, "TRM-GEL", "Gel Terima", "ml");
  serum = await item(OWN, PH, "TRM-SRM", "Serum Terima", "vial");
  fresh = await item(OWN, PH, "TRM-NEW", "Bahan Tanpa Biaya", "pcs");
  await item(BOWN, BPH, "TRM-B", "Bahan B", "pcs");
  SUP = (await as(PU, (db) => saveSupplier(db, key(), null, { name: "PT Pemasok Terima" }))).supplierId;
  G1 = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [A.b1])).rows[0].id as string;
  ROOM = (await as(PH, (db) => createDepot(db, key(), { branchId: null, name: "Ruang Terima", kind: "ruang" }))).depotId;
}, 300_000);
afterAll(async () => {
  await worker?.end();
  await app?.end();
  await owner?.end();
  await h?.close();
});

// 0217 (STOCK-30): opening stock of a product only until its first other movement, so a case that needs it takes a product of its own.
const unmoved = async (code: string) => {
  const cat = (await as(OWN, (db) => publish(db, { kind: "material", code }, { name: `Bahan ${code}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
  return (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId;
};

// Runs first: the ledger-era boundary is the earliest event ledger.posting ever received, database-wide.
describe("review F1: receipts from before the ledger era are not backfilled", () => {
  it("a pre-ledger receipt and its pre-ledger consumption both stay unposted; a ledger-era opening receipt made before any other ledger event (R1) and a later receipt into the same batch post; GL = ledger-era movements", async () => {
    expect((await h.admin.query(`select count(*)::int c from event_receipts where consumer = 'ledger.posting'`)).rows[0].c).toBe(0);
    const COWN = await person(C, "owner"); const CPH = await person(C, "pharmacist", C.b1); const CNUR = await person(C, "nurse", C.b1);
    const cat = (await as(COWN, (db) => publish(db, { kind: "material", code: "PRE-GEL" }, { name: "Gel Pra-Buku", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
    const it = (await as(CPH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "ml", storage: "ruang", highValue: false, active: true }))).itemId;
    const cg = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [C.b1])).rows[0].id as string;
    const room = (await as(CPH, (db) => createDepot(db, key(), { branchId: null, name: "Ruang Pra-Buku", kind: "ruang" }))).depotId;
    const expiry = day(200);
    const consumeQty = async (q: string) => {
      const { requestId } = await as(CNUR, async (db) => requestMaterials(db, key(), { visitId: await visit(C), roomDepotId: room, lines: [{ itemId: it, quantity: q }] }));
      await as(CPH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: cg }));
      return (await as(CNUR, (db) => consumeMaterials(db, key(), requestId, [{ itemId: it, quantity: q }]))).consumptionId;
    };
    // The pre-0123 state: ledger.posting received nothing.
    const types = (await h.admin.query(`select event_types from event_consumers where name = 'ledger.posting'`)).rows[0].event_types as string[];
    await h.admin.query(`update event_consumers set event_types = '{PreLedgerNothing}' where name = 'ledger.posting'`);
    let b: string; let preUse: string;
    try {
      b = (await as(CPH, (db) => receiveCosted(db, key(), null, { itemId: it, batchNo: "PRE-1", expiry, quantity: "10", reason: "stok_awal", unitCost: 1_000 }))).batchId;
      preUse = await consumeQty("4");
    } finally {
      await h.admin.query(`update event_consumers set event_types = $1::text[] where name = 'ledger.posting'`, [types]);
    }
    // R1: the ledger era before 0150 (every 0123 type subscribed, StockReceived not): its first activity is opening stock, so no
    // ledger.posting receipt exists yet when it is made. Bounded by "the first event ledger.posting received" it would be skipped.
    await h.admin.query(`update event_consumers set event_types = array_remove(event_types, 'StockReceived') where name = 'ledger.posting'`);
    const cat2 = (await as(COWN, (db) => publish(db, { kind: "material", code: "ERA-KAS" }, { name: "Kasa Era Buku", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
    const it2 = (await as(CPH, (db) => saveItem(db, key(), null, { catalogItemId: cat2, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId;
    let opening: string;
    try {
      opening = (await as(CPH, (db) => receiveCosted(db, key(), null, { itemId: it2, batchNo: "ERA-1", expiry, quantity: "2", reason: "stok_awal", unitCost: 500 }))).batchId;
    } finally {
      await h.admin.query(`update event_consumers set event_types = $1::text[] where name = 'ledger.posting'`, [types]);
    }
    expect((await h.admin.query(`select count(*)::int c from event_receipts where consumer = 'ledger.posting'`)).rows[0].c).toBe(0);
    // The ledger era goes on: a consumption, then a receipt into the pre-ledger batch.
    const postUse = await consumeQty("1");
    // uncosted: valued at the average (1,000); a costed opening receipt of a product that already moved is refused since 0217 (STOCK-30)
    const again = (await as(CPH, (db) => receiveStock(db, key(), null, { itemId: it, batchNo: "PRE-1", expiry, quantity: "5", reason: "stok_awal" }))).batchId;
    expect(again).toBe(b);
    expect((await h.admin.query(BACKFILL)).rowCount).toBe(1); // only the opening receipt: the pre-ledger one is outside the era
    await drain();
    const [preSrc, postSrc] = await sourceOf(b);
    const [openSrc] = await sourceOf(opening);
    expect(await journal(`stock_receive:${openSrc}`)).toEqual([["inventory", 1_000, 0], ["opening_balance_equity", 0, 1_000]]);
    expect(await journal(`stock_receive:${preSrc}`)).toEqual([]);
    expect(await journal(`stock_consume:${preUse}`)).toEqual([]);
    expect(await journal(`stock_receive:${postSrc}`)).toEqual([["inventory", 5_000, 0], ["opening_balance_equity", 0, 5_000]]);
    expect(await journal(`stock_consume:${postUse}`)).toEqual([["inventory", 0, 1_000], ["materials_cost", 1_000, 0]]);
    // valuation 10,000 − 4,000 + 1,000 + 5,000 − 1,000 = 11,000; the ledger covers only its era (+1,000 + 5,000 − 1,000), not the
    // 6,000 pre-ledger net
    expect(await stockValue(C, C.b1)).toBe(11_000);
    expect(await glInventory(C, C.b1)).toBe(5_000);
  });
});

describe("HYG-AUDIT-7: StockReceived reaches the GL", () => {
  it("each receipt kind posts Dr inventory / Cr its counter-account at the movement value; the PO path posts once (GoodsReceived); a zero receipt posts nothing", async () => {
    // no supplier, costed, stok_awal → opening balance equity
    const b1 = (await as(PH, (db) => receiveCosted(db, key(), null, { itemId: gauze, batchNo: "TRM-K1", expiry: day(200), quantity: "10", reason: "stok_awal", unitCost: 100 }))).batchId;
    // no supplier, uncosted, stok_awal → valued at the last average (100) → opening equity (0171: a supplier-less penerimaan is refused)
    const b2 = (await as(PH, (db) => receiveStock(db, key(), null, { itemId: gauze, batchNo: "TRM-K2", expiry: day(200), quantity: "5", reason: "stok_awal" }))).batchId;
    // a direct supplier receipt → GRNI, cleared exactly by its supplier invoice
    const r3 = (await as(PU, (db) => receiveFromSupplier(db, key(), A.b1, { supplierId: SUP, itemId: gel, batchNo: "TRM-G1", expiry: day(200), quantity: "40", unitCost: 1_500, reason: "penerimaan" }))).receiptId;
    // the PO path: GoodsReceived only
    const g = await as(PU, (db) => receiveGoods(db, key(), A.b1, { supplierId: SUP, lines: [{ itemId: serum, batchNo: "TRM-S1", expiry: day(200), quantity: "3", unitCost: 20_000 }] }));
    // a brand-new item received without cost: valued 0, nothing to post
    const b5 = (await as(PH, (db) => receiveStock(db, key(), null, { itemId: fresh, batchNo: "TRM-N1", expiry: day(200), quantity: "7", reason: "stok_awal" }))).batchId;
    // the other branch, costed stok_awal
    const b6 = (await as(PHB2, (db) => receiveCosted(db, key(), null, { itemId: gauze, batchNo: "TRM-K6", expiry: day(200), quantity: "7", reason: "stok_awal", unitCost: 300 }))).batchId;
    await drain();

    const [s1] = await sourceOf(b1); const [s2] = await sourceOf(b2); const [s5] = await sourceOf(b5); const [s6] = await sourceOf(b6);
    expect(await journal(`stock_receive:${s1}`)).toEqual([["inventory", 1_000, 0], ["opening_balance_equity", 0, 1_000]]);
    expect(await journal(`stock_receive:${s2}`)).toEqual([["inventory", 500, 0], ["opening_balance_equity", 0, 500]]);
    expect(await journal(`stock_receive:${r3}`)).toEqual([["grni", 0, 60_000], ["inventory", 60_000, 0]]);
    expect(await journal(`stock_receive:${s5}`)).toEqual([]);
    expect(await journal(`stock_receive:${s6}`)).toEqual([["inventory", 2_100, 0], ["opening_balance_equity", 0, 2_100]]);
    expect(await journal(`goods_received:${g.receiptId}`)).toEqual([["grni", 0, 60_000], ["inventory", 60_000, 0]]);
    const poRcpt = (await h.admin.query(`select id from supplier_receipts where source_kind = 'goods_receipt' and source_id = $1`, [g.receiptId])).rows[0].id as string;
    expect(await journal(`stock_receive:${poRcpt}`)).toEqual([]); // never twice
    const lines = (await h.admin.query(`select l.branch_id from journal_entries e join journal_lines l on l.entry_id = e.id where e.posting_key = $1`, [`stock_receive:${s6}`])).rows;
    expect(lines.map((x) => x.branch_id)).toEqual([A.b2, A.b2]);

    // the direct receipt's supplier invoice debits GRNI by the same amount: the receipt's GRNI nets to 0
    const inv = await as(PU, (db) => recordInvoice(db, key(), A.b1, { supplierId: SUP, number: "INV-TRM-1", invoiceDate: day(0), lines: [{ receiptId: r3 }] }));
    await drain();
    expect(await journal(`supplier_invoice:${inv.invoiceId}`)).toEqual([["accounts_payable", 0, 60_000], ["grni", 60_000, 0]]);
  });

  it("after receipts, consumption, room waste, disposal and a supplier return, GL inventory equals the stock valuation per branch (absolute)", async () => {
    const gb = (await as(PU, (db) => receiveFromSupplier(db, key(), A.b1, { supplierId: SUP, itemId: gel, batchNo: "TRM-G2", expiry: day(200), quantity: "100", unitCost: 1_200, reason: "penerimaan" }))).receiptId;
    const gelBatch = (await h.admin.query(`select batch_id from supplier_receipts where id = $1`, [gb])).rows[0].batch_id as string;
    // consumption and waste of an issued request (standard item: a consume movement)
    const v = await visit(A);
    const { requestId } = await as(NUR, (db) => requestMaterials(db, key(), { visitId: v, roomDepotId: ROOM, lines: [{ itemId: gel, quantity: "30" }] }));
    await as(PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: G1 }));
    const { consumptionId } = await as(NUR, (db) => consumeMaterials(db, key(), requestId, [{ itemId: gel, quantity: "20" }]));
    const { wasteId } = await as(NUR, (db) => wasteMaterials(db, key(), requestId, { reason: "Tumpah saat tindakan", lines: [{ itemId: gel, quantity: "4" }] }));
    // a disposal of an expired batch (fixture rewrites the expiry with the batch guard off, as tests/inventory/disposal)
    const exp = (await as(PH, (db) => receiveCosted(db, key(), null, { itemId: gauze, batchNo: "TRM-EXP", expiry: day(200), quantity: "6", reason: "stok_awal", unitCost: 250 }))).batchId;
    await h.admin.query(`alter table stock_batches disable trigger stock_batches_guard`);
    await h.admin.query(`update stock_batches set expiry = current_date - 1 where id = $1`, [exp]);
    await h.admin.query(`alter table stock_batches enable always trigger stock_batches_guard`);
    const d = await as(PH, (db) => disposeBatch(db, key(), { batchId: exp, quantity: "2", witnessId: NUR.staffId, reason: "Kedaluwarsa, uji penerimaan" }));
    if (d.state === "pending_approval") {
      const ap = (await h.admin.query(`select approval_id from stock_disposals where id = $1`, [d.id])).rows[0].approval_id as string;
      expect(await as(OWN, (db) => decideApproval(db, ap, true))).toBe("approved");
    }
    // a supplier return of part of the direct receipt (the receipt's only reversal flow; there is no receipt void)
    const { returnId } = await as(PU, (db) => returnToSupplier(db, key(), A.b1, { supplierId: SUP, batchId: gelBatch, quantity: "10", reason: "damaged", note: "Kemasan rusak saat diterima" }));
    await drain();

    expect((await journal(`stock_consume:${consumptionId}`)).length).toBe(2);
    expect((await journal(`stock_waste:${wasteId}`)).length).toBe(2);
    expect((await journal(`stock_waste:${d.id}`)).length).toBe(2);
    expect((await journal(`supplier_returned:${returnId}`)).length).toBeGreaterThanOrEqual(2);
    for (const b of [A.b1, A.b2]) {
      const [v1, g1] = [await stockValue(A, b), await glInventory(A, b)];
      expect(v1).toBeGreaterThan(0);
      expect(g1).toBe(v1);
    }
  });

  it("review F4: a costed opening receipt, then a direct supplier receipt, then a PO line in ONE batch post once each; GL = valuation", async () => {
    // The direct receipt comes before the PO line, so its StockReceived (consumed after the PO line exists) visits the PO movement too: only the
    // receipt-row guard keeps the PO line out of this rule.
    const expiry = day(200);
    const mix = await unmoved("TRM-MIX");
    const c = (await as(PH, (db) => receiveCosted(db, key(), null, { itemId: mix, batchNo: "TRM-MIX", expiry, quantity: "2", reason: "stok_awal", unitCost: 900 }))).batchId;
    const r = (await as(PU, (db) => receiveFromSupplier(db, key(), A.b1, { supplierId: SUP, itemId: mix, batchNo: "TRM-MIX", expiry, quantity: "5", unitCost: 1_200, reason: "penerimaan" }))).receiptId;
    const g = await as(PU, (db) => receiveGoods(db, key(), A.b1, { supplierId: SUP, lines: [{ itemId: mix, batchNo: "TRM-MIX", expiry, quantity: "3", unitCost: 1_000 }] }));
    const po = (await h.admin.query(`select id, batch_id from supplier_receipts where source_kind = 'goods_receipt' and source_id = $1`, [g.receiptId])).rows[0];
    expect((await h.admin.query(`select batch_id from supplier_receipts where id = $1`, [r])).rows[0].batch_id).toBe(po.batch_id);
    expect(c).toBe(po.batch_id);
    await drain();
    await drain();
    const srcs = await sourceOf(c);
    expect(srcs).toEqual([expect.any(String), r, po.id]);
    expect(await journal(`stock_receive:${po.id}`)).toEqual([]); // the PO line posts only through GoodsReceived
    expect(await journal(`goods_received:${g.receiptId}`)).toEqual([["grni", 0, 3_000], ["inventory", 3_000, 0]]);
    expect(await journal(`stock_receive:${r}`)).toEqual([["grni", 0, 6_000], ["inventory", 6_000, 0]]);
    expect(await journal(`stock_receive:${srcs[0]}`)).toEqual([["inventory", 1_800, 0], ["opening_balance_equity", 0, 1_800]]);
    const n = (await h.admin.query(`select count(*)::int c from journal_entries where tenant_id = $1 and source_id = any($2)`, [A.tenantId, [g.receiptId, ...srcs]])).rows[0].c;
    expect(n).toBe(3);
    expect(await glInventory(A, A.b1)).toBe(await stockValue(A, A.b1));
  });

  it("a replayed StockReceived event posts nothing; another tenant's event is refused", async () => {
    const before = await entryCount(A);
    const evs = (await h.admin.query(`select id from domain_events where tenant_id = $1 and type = 'StockReceived'`, [A.tenantId])).rows.map((r) => r.id as string);
    expect(evs.length).toBeGreaterThan(5);
    for (const id of evs) expect((await as(OWN, (db) => db.query(`select ledger_post_event($1) as r`, [id]))).rows[0].r).toBeNull();
    await h.admin.query(`update event_receipts set done_at = null, attempts = 0, lease_until = '-infinity' where consumer = 'ledger.posting' and event_id = any($1)`, [evs]);
    await drain();
    expect(await entryCount(A)).toBe(before);
    const err = await as(BPH, (db) => db.query(`select ledger_post_event($1)`, [evs[0]])).then(() => "ok", (e) => e.message as string);
    expect(err).toMatch(/ERR_FORBIDDEN/);
  });

  it("0150 backfill: a receipt whose event never reached ledger.posting (before 0150) posts once through the same rule; re-running it posts nothing", async () => {
    const old = await unmoved("TRM-OLD");
    // Recreate the pre-0150 state: the consumer not subscribed to StockReceived while the receipt is made.
    await h.admin.query(`update event_consumers set event_types = array_remove(event_types, 'StockReceived') where name = 'ledger.posting'`);
    let b: string;
    try {
      b = (await as(PH, (db) => receiveCosted(db, key(), null, { itemId: old, batchNo: "TRM-OLD", expiry: day(200), quantity: "4", reason: "stok_awal", unitCost: 400 }))).batchId;
    } finally {
      await h.admin.query(`update event_consumers set event_types = array_append(event_types, 'StockReceived') where name = 'ledger.posting' and not ('StockReceived' = any(event_types))`);
    }
    const ev = (await h.admin.query(`select id from domain_events where type = 'StockReceived' and aggregate_id = $1`, [b])).rows[0].id as string;
    expect((await h.admin.query(`select count(*)::int c from event_receipts where consumer = 'ledger.posting' and event_id = $1`, [ev])).rows[0].c).toBe(0);
    await drain();
    expect(await glInventory(A, A.b1)).toBe((await stockValue(A, A.b1)) - 1_600); // the gap the task names
    const opened = await h.admin.query(BACKFILL);
    expect(opened.rowCount).toBe(1); // only the missing receipt; every other StockReceived already has one
    await drain();
    const [s] = await sourceOf(b);
    expect(await journal(`stock_receive:${s}`)).toEqual([["inventory", 1_600, 0], ["opening_balance_equity", 0, 1_600]]);
    expect((await h.admin.query(`select source_event_id from journal_entries where posting_key = $1`, [`stock_receive:${s}`])).rows[0].source_event_id).toBe(ev);
    expect(await glInventory(A, A.b1)).toBe(await stockValue(A, A.b1));
    const before = await entryCount(A);
    expect((await h.admin.query(BACKFILL)).rowCount).toBe(0);
    await drain();
    expect(await entryCount(A)).toBe(before);
  });
});

// HYG-AUDIT-20 (drizzle/0171, DEC-145 (4)): a receipt without a supplier is stok_awal only; a supplier-less penerimaan (which
// credited GRNI no supplier invoice could clear) is refused in SQL, not only on screen. Supplier receipts are unchanged (above).
describe("HYG-AUDIT-20: a supplier-less penerimaan is refused in SQL", () => {
  const err = (x: Promise<unknown>) => x.then(() => "ok", (e) => `${(e as { code?: string }).code}:${(e as { reason?: string }).reason ?? (e as Error).message}`);
  it("stock_receive and stock_receive_costed refuse reason penerimaan (also on a retry with the same key) and write nothing; stok_awal still receives", async () => {
    const before = await entryCount(A);
    const k = key();
    const r = { itemId: await unmoved("NOSUP"), batchNo: "NOSUP-SQL", expiry: day(200), quantity: "3", reason: "penerimaan" as const };
    expect(await err(as(PH, (db) => receiveStock(db, k, null, r)))).toBe("ERR_INVALID_INPUT:supplier_required");
    expect(await err(as(PH, (db) => receiveStock(db, k, null, r)))).toBe("ERR_INVALID_INPUT:supplier_required");
    expect(await err(as(PH, (db) => receiveCosted(db, key(), null, { ...r, unitCost: 1_000 })))).toBe("ERR_INVALID_INPUT:supplier_required");
    expect(await err(as(PU, (db) => receiveCosted(db, key(), A.b2, { ...r, unitCost: 1_000 })))).toBe("ERR_INVALID_INPUT:supplier_required");
    expect((await h.admin.query(`select count(*)::int c from stock_batches where tenant_id = $1 and batch_no = 'NOSUP-SQL'`, [A.tenantId])).rows[0].c).toBe(0);
    const ok = (await as(PH, (db) => receiveCosted(db, key(), null, { ...r, reason: "stok_awal", unitCost: 1_000 }))).batchId;
    await drain();
    const [src] = await sourceOf(ok);
    expect(await journal(`stock_receive:${src}`)).toEqual([["inventory", 3_000, 0], ["opening_balance_equity", 0, 3_000]]);
    expect(await entryCount(A)).toBe(before + 1);
    expect(await glInventory(A, A.b1)).toBe(await stockValue(A, A.b1));
  });
});

// HYG-AUDIT-21 (drizzle/0171, W4-ledger review F7): a stock-count variance (StockAdjusted) posts to waste_expense (the account the
// waste rule uses: selisih/penyusutan persediaan), net per count: shortage Dr waste_expense / Cr inventory, surplus the reverse.
describe("HYG-AUDIT-21: StockAdjusted reaches the GL", () => {
  const BACKFILL_ADJ = (() => {
    const s = readFileSync(new URL("../../drizzle/0171_ledger_stock_rules.sql", import.meta.url), "utf8");
    return s.slice(s.indexOf("INSERT INTO public.event_receipts")).trim();
  })();
  let it2: string;
  // One opname of the item `item` in the actor's branch: every line counted at `counted(system)`; an above-threshold count is approved.
  const opname = async (who: P, item: string | string[], counted: (system: number, item: string) => number, approver: P = OWN) => {
    const { countId } = await as(who, (db) => startCount(db, key(), false, ([] as string[]).concat(item)));
    for (const l of (await as(who, (db) => getCount(db, countId))).lines) await as(who, (db) => recordCount(db, key(), countId, l.id, String(counted(Number(l.system_qty), l.item_id))));
    await as(who, (db) => explain(db, countId));
    if ((await as(who, (db) => submitCount(db, key(), countId, "Opname uji selisih"))).state === "pending_approval") {
      const ap = (await h.admin.query(`select approval_id from stock_counts where id = $1`, [countId])).rows[0].approval_id as string;
      expect(await as(approver, (db) => decideApproval(db, ap, true))).toBe("approved");
    }
    return countId;
  };
  beforeAll(async () => {
    const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: "ADJ-KAS" }, { name: "Kasa Opname", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
    it2 = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId;
    await as(PH, (db) => receiveCosted(db, key(), null, { itemId: it2, batchNo: "ADJ-1", expiry: day(200), quantity: "10", reason: "stok_awal", unitCost: 1_000 }));
    await as(PHB2, (db) => receiveCosted(db, key(), null, { itemId: it2, batchNo: "ADJ-2", expiry: day(200), quantity: "10", reason: "stok_awal", unitCost: 500 }));
    await drain();
  });

  it("a shortage posts Dr waste_expense / Cr inventory, a surplus the reverse, per branch at the movement value; GL inventory = valuation per branch", async () => {
    const short = await opname(PH, it2, (q) => q - 2);
    const surplus = await opname(PH, it2, (q) => q + 1);
    const b2 = await opname(PHB2, it2, (q) => q - 4);
    await drain();
    expect(await journal(`stock_adjust:${short}`)).toEqual([["inventory", 0, 2_000], ["waste_expense", 2_000, 0]]);
    expect(await journal(`stock_adjust:${surplus}`)).toEqual([["inventory", 1_000, 0], ["waste_expense", 0, 1_000]]);
    expect(await journal(`stock_adjust:${b2}`)).toEqual([["inventory", 0, 2_000], ["waste_expense", 2_000, 0]]);
    const br = (await h.admin.query(`select distinct l.branch_id from journal_entries e join journal_lines l on l.entry_id = e.id where e.posting_key = $1`, [`stock_adjust:${b2}`])).rows;
    expect(br.map((x) => x.branch_id)).toEqual([A.b2]);
    for (const b of [A.b1, A.b2]) expect(await glInventory(A, b)).toBe(await stockValue(A, b));
  });

  it("review M2: one count with a shortage on one item and a surplus on another posts one net entry; a net-zero count posts nothing", async () => {
    const mk = async (c: string, cost: number) => {
      const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: c }, { name: `Bahan ${c}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
      const id = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId;
      await as(PH, (db) => receiveCosted(db, key(), null, { itemId: id, batchNo: `${c}-1`, expiry: day(200), quantity: "10", reason: "stok_awal", unitCost: cost }));
      return id;
    };
    const x = await mk("ADJ-X", 1_000); const y = await mk("ADJ-Y", 500);
    await drain();
    const mixed = await opname(PH, [x, y], (q, item) => (item === x ? q - 2 : q + 1)); // −2,000 + 500
    const zero = await opname(PH, [x, y], (q, item) => (item === x ? q - 1 : q + 2)); // −1,000 + 1,000
    await drain();
    await drain();
    expect(await journal(`stock_adjust:${mixed}`)).toEqual([["inventory", 0, 1_500], ["waste_expense", 1_500, 0]]);
    expect((await h.admin.query(`select count(*)::int c from journal_entries where tenant_id = $1 and source_id = $2`, [A.tenantId, mixed])).rows[0].c).toBe(1);
    expect((await h.admin.query(`select count(*)::int c from stock_movements where source_id = $1 and kind = 'adjust'`, [zero])).rows[0].c).toBe(2);
    expect(await journal(`stock_adjust:${zero}`)).toEqual([]);
    expect(await glInventory(A, A.b1)).toBe(await stockValue(A, A.b1));
  });

  it("a replayed StockAdjusted event posts nothing; another tenant's event is refused", async () => {
    const before = await entryCount(A);
    const evs = (await h.admin.query(`select id from domain_events where tenant_id = $1 and type = 'StockAdjusted'`, [A.tenantId])).rows.map((r) => r.id as string);
    expect(evs.length).toBeGreaterThanOrEqual(3);
    for (const id of evs) expect((await as(OWN, (db) => db.query(`select ledger_post_event($1) as r`, [id]))).rows[0].r).toBeNull();
    await h.admin.query(`update event_receipts set done_at = null, attempts = 0, lease_until = '-infinity' where consumer = 'ledger.posting' and event_id = any($1)`, [evs]);
    await drain();
    expect(await entryCount(A)).toBe(before);
    const e = await as(BPH, (db) => db.query(`select ledger_post_event($1)`, [evs[0]])).then(() => "ok", (x) => x.message as string);
    expect(e).toMatch(/ERR_FORBIDDEN/);
  });

  it("0171 backfill: a count whose event never reached ledger.posting posts once through the same rule; re-running it posts nothing", async () => {
    await h.admin.query(`update event_consumers set event_types = array_remove(event_types, 'StockAdjusted') where name = 'ledger.posting'`);
    let c: string;
    try {
      c = await opname(PH, it2, (q) => q - 1);
    } finally {
      await h.admin.query(`update event_consumers set event_types = array_append(event_types, 'StockAdjusted') where name = 'ledger.posting' and not ('StockAdjusted' = any(event_types))`);
    }
    await drain();
    expect(await glInventory(A, A.b1)).toBe((await stockValue(A, A.b1)) + 1_000); // the gap the task names
    expect((await h.admin.query(BACKFILL_ADJ)).rowCount).toBe(1);
    await drain();
    expect(await journal(`stock_adjust:${c}`)).toEqual([["inventory", 0, 1_000], ["waste_expense", 1_000, 0]]);
    expect(await glInventory(A, A.b1)).toBe(await stockValue(A, A.b1));
    const before = await entryCount(A);
    expect((await h.admin.query(BACKFILL_ADJ)).rowCount).toBe(0);
    await drain();
    expect(await entryCount(A)).toBe(before);
  });

  it("review M3: a count posts into the first open period when its month is locked, keeping original_period", async () => {
    const D = await tenant();
    const DOWN = await person(D, "owner"); const DPH = await person(D, "pharmacist", D.b1);
    const cat = (await as(DOWN, (db) => publish(db, { kind: "material", code: "LCK-KAS" }, { name: "Kasa Periode", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
    const it = (await as(DPH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId;
    await as(DPH, (db) => receiveCosted(db, key(), null, { itemId: it, batchNo: "LCK-1", expiry: day(200), quantity: "10", reason: "stok_awal", unitCost: 700 }));
    await drain();
    const month = (await h.admin.query(`select to_char(tax_local_date($1, clock_timestamp(), $2), 'YYYY-MM') m`, [D.tenantId, D.b1])).rows[0].m as string;
    await h.admin.query(`insert into ledger_periods (tenant_id, period, locked_by, command_key) values ($1, $2, $3, $4)`, [D.tenantId, month, DOWN.staffId, `lock-${crypto.randomUUID()}`]);
    const c = await opname(DPH, it, (q) => q - 1, DOWN);
    await drain();
    const e = (await h.admin.query(`select period, original_period, to_char(business_date, 'YYYY-MM') bm from journal_entries where tenant_id = $1 and posting_key = $2`, [D.tenantId, `stock_adjust:${c}`])).rows;
    expect(e).toHaveLength(1);
    expect(e[0].original_period).toBe(month);
    expect(e[0].bm).toBe(month);
    expect(e[0].period).toBe((await h.admin.query(`select to_char(to_date($1, 'YYYY-MM') + interval '1 month', 'YYYY-MM') p`, [month])).rows[0].p);
    expect(await journal(`stock_adjust:${c}`)).toEqual([["inventory", 0, 700], ["waste_expense", 700, 0]]);
  });

  // Runs last in this file: it moves the database-wide ledger-era boundary forward (an unreceived StockConsumed after the count).
  it("review M3: a pre-ledger-era StockAdjusted is not opened by the 0171 backfill", async () => {
    const types = (await h.admin.query(`select event_types from event_consumers where name = 'ledger.posting'`)).rows[0].event_types as string[];
    await h.admin.query(`update event_consumers set event_types = '{PreLedgerNothing}' where name = 'ledger.posting'`);
    let c: string;
    try {
      c = await opname(PH, it2, (q) => q - 1);
      // A later event of a 0123 type that never reaches ledger.posting: the ledger era starts after it, so the count is pre-ledger.
      const { requestId } = await as(NUR, async (db) => requestMaterials(db, key(), { visitId: await visit(A), roomDepotId: ROOM, lines: [{ itemId: gel, quantity: "1" }] }));
      await as(PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: G1 }));
      await as(NUR, (db) => consumeMaterials(db, key(), requestId, [{ itemId: gel, quantity: "1" }]));
    } finally {
      await h.admin.query(`update event_consumers set event_types = $1::text[] where name = 'ledger.posting'`, [types]);
    }
    const ev = (await h.admin.query(`select id from domain_events where type = 'StockAdjusted' and aggregate_id = $1`, [c])).rows[0].id as string;
    expect((await h.admin.query(BACKFILL_ADJ)).rowCount).toBe(0);
    expect((await h.admin.query(`select count(*)::int c from event_receipts where consumer = 'ledger.posting' and event_id = $1`, [ev])).rows[0].c).toBe(0);
    await drain();
    expect(await journal(`stock_adjust:${c}`)).toEqual([]);
  });
});
