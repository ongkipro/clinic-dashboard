// Tutup Bulan (0286, GAPS N10 point 4): what is open for a month that is over carries the same figures as the pages behind it; an open shift and a waiting posting
// stop the lock (provisional), everything else warns; a double click locks once; wrong role, one branch only, another clinic. Synthetic data (MIG-2).
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { bankCompare, saveBankAccount, saveBankBalance, settlementDesk } from "../../src/modules/accounting/cash/bank";
import { countPettyCash } from "../../src/modules/accounting/cash/cash";
import { closeCheck } from "../../src/modules/accounting/close/close";
import { handoverExceptions, lockPeriod, postManual } from "../../src/modules/accounting/ledger/ledger";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { recordGatewaySettlement } from "../../src/modules/accounting/subledgers/subledgers";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { listShifts, openShift, submitShiftCount } from "../../src/modules/cashier/shifts/shifts";
import { publish } from "../../src/modules/catalog/catalog";
import { listBatches, openBatch } from "../../src/modules/commission/commission";
import { saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { payableOverview } from "../../src/modules/purchasing/payables/payables";
import { receiveFromSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { recordExpense, saveExpenseCategory } from "../../src/modules/expenses/expenses";
import { runOutboxBatch } from "../../src/workers/outbox";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay } from "../support/dates";

process.env.DEPLOY_ENV = "local";
let h: Harness; let app: pg.Pool; let owner: pg.Pool; let worker: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "auditor", "purchasing"];
const key = () => crypto.randomUUID();
const today = wibDay(0);
const START = `${today.slice(0, 8)}01`; // the first day of this month
const LAST = new Date(Date.parse(`${START}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10); // the last day of the month to close
const M = LAST.slice(0, 7);
const FROM = `${M}-01`;
const mid = `${M}-15T05:00:00Z`; // a noon in every zone of the clinic

async function tenant(name: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = async (c: string, tz: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, $3) returning id`, [tenantId, c, tz])).rows[0].id as string;
  return { tenantId, b1: await br("TB1", "Asia/Jakarta"), b2: await br("TB2", "Asia/Jayapura") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`mc${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Tutup ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${(e as Error).message}`));
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "n104", limit: 200, leaseSeconds: 5 });
    expect(r.failed).toBe(0);
    if (r.done + r.skipped + r.failed === 0) return;
  }
}
// As if it happened then: only the dates of the row are moved.
async function move(table: string, col: string, at: string, id: string) {
  await h.admin.query(`alter table ${table} disable trigger user`);
  try { await h.admin.query(`update ${table} set ${col} = $1 where id = $2`, [at, id]); } finally { await h.admin.query(`alter table ${table} enable trigger user`); }
}
const check = (p: P = FIN, period = M) => as(p, (db) => closeCheck(db, period));

let A: T; let B: T; let C: T;
let OWN: P; let FIN: P; let AUD: P; let MGR: P; let FO: P; let FO2: P; let FOB2: P; let PUR: P; let PH: P; let BFIN: P; let CFIN: P;
let serum: string; let material: string; let supplier: string;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT Tutup Sintetis"); B = await tenant("PT Tutup Lain"); C = await tenant("PT Tutup Kosong");
  OWN = await person(A, "owner"); FIN = await person(A, "finance"); AUD = await person(A, "auditor"); PUR = await person(A, "purchasing"); PH = await person(A, "pharmacist");
  MGR = await person(A, "manager"); FO = await person(A, "fo_cashier"); FO2 = await person(A, "fo_cashier"); FOB2 = await person(A, "fo_cashier", A.b2);
  BFIN = await person(B, "finance"); CFIN = await person(C, "finance");
  serum = (await as(OWN, (db) => publish(db, { kind: "product", code: "TB-SRM" }, { name: "Serum Tutup", tax_category: "non_object", tax_basis: "Barang", normal_price: 10_000 } as never, "Produk"))).itemId;
  await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: serum, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  const mat = (await as(OWN, (db) => publish(db, { kind: "material", code: "TB-KPS" }, { name: "Kapas Tutup", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
  material = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: mat, unit: "pak", storage: "ruang", highValue: false, active: true }))).itemId;
  supplier = (await as(PUR, (db) => saveSupplier(db, key(), null, { name: "PT Pemasok Tutup" }))).supplierId;
}, 300_000);
afterAll(async () => {
  await app?.end(); await worker?.end(); await owner?.end(); await h?.close();
});

async function edc(amount: number, at?: string) {
  const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { counter: true }));
  await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum, quantity: amount / 10_000 }]));
  await as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "edc", amount, details: { card_type: "debit", bank: "BCA", trace: `M${++n}`, approval_code: "A1B2C3" } } as never]));
  const id = (await h.admin.query(`select id from payments where tenant_id = $1 order by received_at desc, id desc limit 1`, [A.tenantId])).rows[0].id as string;
  if (at) await move("payments", "received_at", at, id);
}

describe("what is open for the month", () => {
  it("the running month is looked at and never locked (0585)", async () => {
    expect(await check(CFIN, today.slice(0, 7))).toMatchObject({ period: today.slice(0, 7), running: true, today, locked: null, waiting: 0 });
    expect((await check(CFIN)).running).toBe(false);
    expect(await why(as(CFIN, (db) => lockPeriod(db, key(), today.slice(0, 7))))).toBe("ERR_VERSION_CONFLICT:period_open");
    expect(await why(check(AUD, today.slice(0, 7)))).toMatch(/^ERR_FORBIDDEN/);
  });

  it("a clinic with nothing open says so, for a month that has begun", async () => {
    expect(await check(CFIN)).toMatchObject({ role: "finance", period: M, locked: null, before_start: false, waiting: 0, import_waiting: false, shifts: [], petty: [], payouts: [], receipts: [], batches: [], unbatched: 0, handovers: 0,
      bank: { accounts: 0, missing: 0 }, blockers: ["open_shifts", "postings_waiting"], status: { activated: false } });
    for (const p of ["2999-01", "2026-13", "bulan", ""]) expect(await why(check(CFIN, p)), p).toBe("ERR_INVALID_INPUT:period");
  });

  it("shifts: the open ones of the month by the day of their branch, not those of this month; the page lists the same", async () => {
    const mine = (await as(FO, (db) => openShift(db, key(), { openingFloat: 0 }))).shiftId;
    const far = (await as(FOB2, (db) => openShift(db, key(), { openingFloat: 0 }))).shiftId;
    expect((await check()).shifts).toEqual([]); // both began this month
    await move("cash_shifts", "opened_at", `${LAST}T16:30:00Z`, mine); // 23.30 WIB on the last day
    await move("cash_shifts", "opened_at", `${LAST}T16:30:00Z`, far); //  01.30 WIT on the first day of the next month
    const c = await check();
    expect(c.shifts).toMatchObject([{ id: mine, branch: "TB1", state: "open" }]);
    expect((await as(FIN, (db) => listShifts(db, { state: "open" }))).rows.map((r) => r.id).sort()).toEqual([mine, far].sort());
    expect(await check(OWN)).toMatchObject({ role: "owner", shifts: c.shifts });
  });

  it("an open shift stops the lock, a difference that waits does not; each says its state", async () => {
    await drain();
    expect(await why(as(FIN, (db) => lockPeriod(db, key(), M)))).toBe("ERR_VERSION_CONFLICT:shifts_open");
    const mine = (await check()).shifts[0].id;
    const { countId } = await as(FO, (db) => submitShiftCount(db, key(), mine, { countedCash: 5_000, reason: "Uang lebih lima ribu" }));
    // the difference is booked on the closing day, which is today
    expect((await check()).shifts).toEqual([]);
    await move("cash_shifts", "closed_at", `${LAST}T16:45:00Z`, mine);
    expect((await check()).shifts).toMatchObject([{ id: mine, state: "pending_approval" }]);
    const approval = (await h.admin.query(`select approval_id from cash_shift_counts where id = $1`, [countId])).rows[0].approval_id as string;
    await as(MGR, (db) => decideApproval(db, approval, false, "Hitung sekali lagi"));
    expect((await check()).shifts).toMatchObject([{ id: mine, state: "recount" }]);
  });

  it("a petty-cash difference that waits", async () => {
    await as(MGR, (db) => countPettyCash(db, key(), null, { counted: 100_000, start: true }));
    const { countId, state } = await as(MGR, (db) => countPettyCash(db, key(), null, { counted: 90_000, reason: "Kurang sepuluh ribu" }));
    expect(state).toBe("pending");
    expect((await check()).petty).toEqual([]);
    await move("petty_cash_counts", "counted_at", mid, countId);
    expect((await check()).petty).toMatchObject([{ branch_id: A.b1, branch: "TB1" }]);
  });

  it("payouts: what the month still waits for beside what Mutasi shows; the oldest money is paid first", async () => {
    await edc(200_000, mid);
    await edc(50_000);
    const listed = async () => (await as(FIN, (db) => settlementDesk(db, { from: FROM, to: LAST, branchId: null }))).open.map((o) => o.amount);
    expect((await check()).payouts).toEqual([{ branch: "TB1", method: "edc", amount: 200_000, listed: 250_000 }]);
    expect(await listed()).toEqual([250_000]);
    const pay = (gross: number, reference: string, settledOn = today) => as(FIN, (db) => recordGatewaySettlement(db, key(), { branchId: A.b1, method: "edc", settledOn, gross, received: gross, reference }));
    await pay(150_000, "TB-EDC-1");
    expect((await check()).payouts).toEqual([{ branch: "TB1", method: "edc", amount: 50_000, listed: 100_000 }]);
    expect((await check()).waiting).toBe(0);
    await pay(50_000, "TB-EDC-2", LAST);
    expect((await check()).waiting).toBe(1); // recorded today, booked on the last day of the month
    expect((await check()).payouts).toEqual([]);
    expect(await listed()).toEqual([50_000]); // this month's own
  });

  it("goods without a supplier invoice, per branch, beside what Utang Pemasok shows", async () => {
    const receive = (batchNo: string) => as(PUR, (db) => receiveFromSupplier(db, key(), A.b1, { supplierId: supplier, itemId: material, batchNo, expiry: wibDay(300), quantity: "10", unitCost: 5_000, reason: "penerimaan" }));
    await receive("TB-01"); await receive("TB-02");
    const old = (await h.admin.query(`select r.id from supplier_receipts r join stock_batches b on b.id = r.batch_id where b.batch_no = 'TB-01'`)).rows[0].id as string;
    expect((await check()).receipts).toEqual([]);
    await move("supplier_receipts", "received_at", mid, old);
    const page = (await as(FIN, (db) => payableOverview(db, A.b1))).uninvoiced;
    expect((await check()).receipts).toEqual([{ branch_id: A.b1, branch: "TB1", count: 1, amount: Number(page.find((u) => u.receipt_id === old)!.grni), listed: page.length }]);
    expect(page).toHaveLength(2);
  });

  it("commission batches not paid, hand-overs without a bill and bank balances are what their pages show", async () => {
    expect((await check()).batches).toEqual([]);
    const { batchId } = await as(FIN, (db) => openBatch(db, key(), M));
    const c = await check();
    const list = await as(FIN, listBatches);
    expect(c.batches).toEqual(list.batches.filter((b) => b.state !== "paid" && b.period <= M).map((b) => ({ id: b.id, period: b.period, state: b.state, net_payable: Number(b.net_payable), pay_on: b.pay_on })));
    expect(c.batches[0]).toMatchObject({ id: batchId, state: "draft" });
    expect(c.unbatched).toBe(0); // the month has its batch
    const hx = await as(FIN, (db) => handoverExceptions(db, { from: FROM, to: LAST }));
    expect(c.handovers).toBe(hx.fractional + hx.unlinked);
    const { accountId } = await as(FIN, (db) => saveBankAccount(db, key(), { name: "Bank Uji", last4: "1234" }));
    expect((await check()).bank).toEqual({ accounts: 1, missing: 1, difference: null });
    await as(FIN, (db) => saveBankBalance(db, key(), { accountId, month: M, balance: 75_000 }));
    expect((await check()).bank).toEqual({ accounts: 1, missing: 0, difference: (await as(FIN, (db) => bankCompare(db, M))).difference });
  });
});

describe("who reads and who locks", () => {
  it("finance and the owner read; the others, a manager of one branch too, do not; another clinic sees nothing of it", async () => {
    for (const p of [AUD, MGR, FO, PUR, PH]) expect(await why(check(p)), p.role).toMatch(/^ERR_FORBIDDEN/);
    const b = await check(BFIN);
    expect(b).toMatchObject({ shifts: [], petty: [], payouts: [], receipts: [], batches: [], bank: { accounts: 0 } });
    expect(JSON.stringify(b)).not.toContain("TB1");
  });

  it("a waiting posting stops the lock; without one it locks with the warnings still open, once for a double click, and only for finance", async () => {
    // a payment of the month that the worker has not posted yet
    const { invoiceId } = await as(FO2, (db) => openKasirInvoice(db, key(), { counter: true }));
    await as(FO2, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum, quantity: 1 }]));
    await as(FO2, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 10_000, cashTendered: 10_000 } as never]));
    const events = (await h.admin.query(`select r.event_id id from event_receipts r where r.tenant_id = $1 and r.consumer = 'ledger.posting' and r.done_at is null`, [A.tenantId])).rows as { id: string }[];
    expect(events.length).toBeGreaterThan(0);
    for (const e of events) await move("domain_events", "occurred_at", mid, e.id);
    expect((await check()).waiting).toBe(events.length);
    expect(await why(as(FIN, (db) => lockPeriod(db, key(), M)))).toBe("ERR_POSTING_INCOMPLETE:postings_waiting");
    await drain();
    for (const p of [OWN, AUD, MGR, FO]) expect(await why(as(p, (db) => lockPeriod(db, key(), M))), p.role).toMatch(/^ERR_FORBIDDEN/);

    const c = await check();
    expect(c).toMatchObject({ waiting: 0, locked: null });
    expect(c.shifts.every((s) => s.state !== "open")).toBe(true);
    expect(c.shifts.length + c.petty.length + c.receipts.length + c.batches.length).toBeGreaterThanOrEqual(4); // warnings, no blockers
    const k = key();
    const [one, two] = await Promise.all([as(FIN, (db) => lockPeriod(db, k, M)), as(FIN, (db) => lockPeriod(db, k, M))]);
    expect(two.periodId).toBe(one.periodId);
    expect([one.replayed, two.replayed].sort()).toEqual([false, true]);
    expect(await why(as(FIN, (db) => lockPeriod(db, key(), M)))).toBe("ERR_VERSION_CONFLICT:period_locked");
    expect((await h.admin.query(`select count(*)::int c from ledger_periods where tenant_id = $1`, [A.tenantId])).rows[0].c).toBe(1);
    expect((await check(OWN)).locked).toMatchObject({ by: expect.stringContaining("Staf Tutup") });
    expect((await check(BFIN)).locked).toBeNull();
    expect(await why(as(FIN, (db) => postManual(db, key(), { date: LAST, memo: "Terlambat satu hari", lines: [{ account: "bank", debit: 1 }, { account: "cash_shift", credit: 1 }] })))).toMatch(/^ERR_PERIOD_LOCKED/);
  });

  it("an open shift of another clinic does not stop this one", async () => {
    const f = await person(C, "fo_cashier");
    const { shiftId } = await as(f, (db) => openShift(db, key(), { openingFloat: 0 }));
    await move("cash_shifts", "opened_at", mid, shiftId);
    expect(await why(as(CFIN, (db) => lockPeriod(db, key(), M)))).toBe("ERR_VERSION_CONFLICT:shifts_open");
    expect(await why(as(BFIN, (db) => lockPeriod(db, key(), M)))).toBe("ok");
  });
});

// c-led-3 repairs: what a second look found.
describe("a fact recorded late, with a day of the month", () => {
  let D: T; let dFin: P; let dMgr: P; let dFo: P; let cat: string;
  const lock = (p: P = dFin) => why(as(p, (db) => lockPeriod(db, key(), M)));
  const expense = (businessDate: string) => as(dFin, (db) => recordExpense(db, key(), D.b1, { categoryId: cat, businessDate, amount: 20_000, funding: "bank", description: "Biaya uji" }));
  beforeAll(async () => {
    D = await tenant("PT Tutup Susulan");
    dFin = await person(D, "finance"); dMgr = await person(D, "manager"); dFo = await person(D, "fo_cashier");
    cat = (await as(await person(D, "owner"), (db) => saveExpenseCategory(db, key(), null, { name: "Listrik" }))).categoryId as string;
    await drain();
  });

  it("its posting waits for that month too: recorded today, it stops the lock until it is posted, and then it is in the month", async () => {
    await expense(LAST);
    expect((await check(dFin)).waiting).toBe(1);
    expect(await lock()).toBe("ERR_POSTING_INCOMPLETE:postings_waiting");
    await drain();
    expect((await check(dFin)).waiting).toBe(0);
    expect((await h.admin.query(`select period, original_period from journal_entries where tenant_id = $1 and event = 'ExpenseRecorded'`, [D.tenantId])).rows).toEqual([{ period: M, original_period: M }]);
  });

  it("a difference of a shift of the month, approved today, waits for the month too", async () => {
    const { shiftId } = await as(dFo, (db) => openShift(db, key(), { openingFloat: 0 }));
    const { countId } = await as(dFo, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 5_000, reason: "Uang lebih lima ribu" }));
    await drain();
    await move("cash_shifts", "opened_at", mid, shiftId);
    await move("cash_shifts", "closed_at", `${LAST}T10:00:00Z`, shiftId);
    const approval = (await h.admin.query(`select approval_id from cash_shift_counts where id = $1`, [countId])).rows[0].approval_id as string;
    await as(dMgr, (db) => decideApproval(db, approval, true, "Sudah dihitung ulang"));
    const c = await check(dFin);
    expect(c.shifts).toEqual([]);
    expect(c.waiting).toBeGreaterThan(0);
    expect(await lock()).toBe("ERR_POSTING_INCOMPLETE:postings_waiting");
    await drain();
    expect((await check(dFin)).waiting).toBe(0);
  });

  it("a bill issued today for a treatment of the month waits for the month; one for a treatment of today does not", async () => {
    const issued = async (finished: string) => {
      const visit = key(); const invoice = key(); const c = h.admin;
      try {
        await c.query(`begin`); // the rows the date is read from, and no more; taken back below
        await c.query(`set local session_replication_role = replica`);
        for (const x of ["treatment_executions", "invoices"]) await c.query(`alter table ${x} disable trigger user`);
        await c.query(`alter table invoices drop constraint invoices_check`); // no patient and no lines behind it
        await c.query(`insert into treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id, identity_confirmed, state, started_by, started_as, start_command_key, finished_at, finished_by, finished_as, finish_command_key, outcome)
          values ($1, $2, $3, gen_random_uuid(), $4, true, 'finished', $4, 'nurse', gen_random_uuid()::text, $5, $4, 'nurse', gen_random_uuid()::text, 'completed')`, [D.tenantId, D.b1, visit, dFo.staffId, finished]);
        await c.query(`insert into invoices (id, tenant_id, branch_id, sold_branch_id, visit_id, command_key, created_by, created_as) values ($1, $2, $3, $3, $4, gen_random_uuid()::text, $5, 'fo_cashier')`, [invoice, D.tenantId, D.b1, visit, dFo.staffId]);
        const e = (await c.query(`insert into domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, payload) values ($1, $2, 'InvoiceIssued', 'invoice', $3, jsonb_build_object('invoice_id', $3::uuid, 'branch_id', $2::uuid)) returning id`, [D.tenantId, D.b1, invoice])).rows[0].id as string;
        return (await c.query(`select ledger_event_day($1, $2)::text d`, [D.tenantId, e])).rows[0].d as string;
      } finally { await c.query(`rollback`); }
    };
    expect(await issued(`${LAST}T16:59:59Z`)).toBe(LAST); // 23.59 WIB
    expect(await issued(`${LAST}T17:00:00Z`)).toBe(START); // 00.00 WIB
  });

  it("commission of this month alone does not ask for a batch of the month that is over; the page behind it shows both", async () => {
    const earn = async (amount: number, at: string) => {
      const c = h.admin;
      try {
        await c.query(`set session_replication_role = replica`); // the row only: the bill behind it is not what is tested
        await c.query(`insert into commission_entitlements (tenant_id, branch_id, contribution_id, staff_id, amount, basis, fact_kind, fact_id, accrued_at) values ($1, $2, gen_random_uuid(), $3, $4, $4, 'allocation', gen_random_uuid(), $5)`, [D.tenantId, D.b1, dFo.staffId, amount, at]);
      } finally { await c.query(`set session_replication_role = origin`); }
    };
    await earn(40_000, `${LAST}T17:00:00Z`); // 00.00 WIB on the first day of this month
    expect(await check(dFin)).toMatchObject({ unbatched: 0 });
    await earn(25_000, `${LAST}T16:59:59Z`);
    expect(await check(dFin)).toMatchObject({ unbatched: 25_000, unbatched_listed: 65_000 });
    expect((await as(dFin, listBatches)).unbatched).toMatchObject({ gross: 65_000 });
  });

  it("a waiting posting of this month does not stop it, and two people at once lock it once", async () => {
    await expense(today);
    expect((await check(dFin)).waiting).toBe(0);
    const other = await person(D, "finance");
    expect((await Promise.all([lock(), lock(other)])).sort()).toEqual(["ERR_VERSION_CONFLICT:period_locked", "ok"]);
    await drain();
    expect((await h.admin.query(`select period from journal_entries where tenant_id = $1 and business_date = $2 and event = 'ExpenseRecorded'`, [D.tenantId, today])).rows).toEqual([{ period: today.slice(0, 7) }]);
  });
});

describe("the day of a shift", () => {
  it("is the day of its branch, also where it is not the day in Jakarta", async () => {
    const E = await tenant("PT Tutup Timur"); const fin = await person(E, "finance"); const fo = await person(E, "fo_cashier", E.b2);
    const { shiftId } = await as(fo, (db) => openShift(db, key(), { openingFloat: 0 }));
    await move("cash_shifts", "opened_at", new Date(Date.parse(`${FROM}T00:30:00+09:00`)).toISOString(), shiftId); // 22.30 WIB on the day before the month
    expect((await check(fin)).shifts).toMatchObject([{ id: shiftId, day: FROM }]);
  });
});
