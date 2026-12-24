// P13 (rulebook 38, 85, 86) with N10 points 2, 3 and 6: a shift's difference is booked once and only when approved; the counted cash is divided over the next
// float, the bank and petty cash with the receiver's name; the next shift starts from what was left; cash costs come from petty cash from the start date;
// petty cash per branch (fill, count, balance); money on its way to the bank until the slip; month-end bank balances; payouts; the stock file.
// Each command: wrong role, wrong branch, another clinic, a double click. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { bankCompare, closeBankAccount, saveBankAccount, saveBankBalance, settlementDesk } from "../../src/modules/accounting/cash/bank";
import { countPettyCash, floatWaiting, handOver, moveReceipt, pettyCash, recordMove, reverseMove, shiftCash, undivided } from "../../src/modules/accounting/cash/cash";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { exportRows, recordGatewaySettlement } from "../../src/modules/accounting/subledgers/subledgers";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { inboxDetail, listInbox } from "../../src/modules/approvals/inbox";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { getShift, listShifts, openShift, submitShiftCount } from "../../src/modules/cashier/shifts/shifts";
import { publish } from "../../src/modules/catalog/catalog";
import { recordExpense, reverseExpense, saveExpenseCategory } from "../../src/modules/expenses/expenses";
import { saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { recordPayment } from "../../src/modules/purchasing/payables/payables";
import { receiveFromSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { runOutboxBatch } from "../../src/workers/outbox";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay } from "../support/dates";
import { shownSubject } from "../support/approval-subject";

process.env.DEPLOY_ENV = "local";
let h: Harness; let app: pg.Pool; let owner: pg.Pool; let worker: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "auditor", "purchasing"];
const key = () => crypto.randomUUID();
const today = () => wibDay(0);
const SLIP = { fileName: "slip.png", content: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from("IHDR"), Buffer.alloc(64, 1)]) };

async function tenant(name: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("KS1"), b2: await br("KS2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`cd${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Kas ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${(e as Error).message}`));
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "p13", limit: 200, leaseSeconds: 5 });
    expect(r.failed).toBe(0);
    if (r.done + r.skipped + r.failed === 0) return;
  }
}
const journal = async (k: string) => (await h.admin.query(`select a.key, l.debit::bigint d, l.credit::bigint c from journal_entries e join journal_lines l on l.entry_id = e.id
    join ledger_accounts a on a.id = l.account_id where e.posting_key = $1 order by a.key`, [k])).rows.map((x) => [x.key as string, Number(x.d), Number(x.c)]);
// every cash place: what the journals say is what the detailed list says, per branch
async function agrees(t: T) {
  await drain();
  const books = (await h.admin.query(`select a.key || ':' || l.branch_id k, sum(l.debit - l.credit)::bigint v from journal_lines l join ledger_accounts a on a.id = l.account_id
     where l.tenant_id = $1 and a.key in ('cash_shift','petty_cash','cash_transit','bank') group by 1 having sum(l.debit - l.credit) <> 0`, [t.tenantId])).rows;
  const list = (await h.admin.query(`select case m.dim when 'cash' then 'cash_shift' when 'transit' then 'cash_transit' else m.dim end || ':' || m.branch_id k, sum(m.amount)::bigint v
      from subledger_movements($1, array['cash_bank']) m where m.ledger = 'cash_bank' group by 1 having sum(m.amount) <> 0`, [t.tenantId])).rows;
  const flat = (r: { k: string; v: string }[]) => Object.fromEntries(r.map((x) => [x.k, Number(x.v)]).sort());
  expect(flat(list)).toEqual(flat(books));
}

let A: T; let B: T;
let OWN: P; let FIN: P; let MGR: P; let MGR2: P; let MGRB2: P; let FO: P; let FO2: P; let FO3: P; let FOB2: P; let AUD: P; let BC: P; let PH: P; let PUR: P; let BFIN: P; let BOWN: P; let BMGR: P;
let serum: string; let cat: string; let stockItem: string; let batch: string;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT Kas Sintetis"); B = await tenant("PT Kas Lain");
  OWN = await person(A, "owner"); FIN = await person(A, "finance"); AUD = await person(A, "auditor"); PUR = await person(A, "purchasing");
  MGR = await person(A, "manager"); MGR2 = await person(A, "manager"); MGRB2 = await person(A, "manager", A.b2);
  FO = await person(A, "fo_cashier"); FO2 = await person(A, "fo_cashier"); FO3 = await person(A, "fo_cashier"); FOB2 = await person(A, "fo_cashier", A.b2);
  BC = await person(A, "bc"); PH = await person(A, "pharmacist", A.b1, A.b2);
  BFIN = await person(B, "finance"); BOWN = await person(B, "owner"); BMGR = await person(B, "manager");
  serum = (await as(OWN, (db) => publish(db, { kind: "product", code: "KS-SRM" }, { name: "Serum Kas", tax_category: "non_object", tax_basis: "Barang", normal_price: 10_000 } as never, "Produk"))).itemId;
  await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: serum, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  const mat = (await as(OWN, (db) => publish(db, { kind: "material", code: "KS-KPS" }, { name: "Kapas Steril", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
  stockItem = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: mat, unit: "pak", storage: "ruang", highValue: false, active: true }))).itemId;
  const sup = (await as(PUR, (db) => saveSupplier(db, key(), null, { name: "PT Pemasok Kas" }))).supplierId;
  await as(PUR, (db) => receiveFromSupplier(db, key(), A.b1, { supplierId: sup, itemId: stockItem, batchNo: "KPS-01", expiry: wibDay(300), quantity: "10", unitCost: 5_000, reason: "penerimaan" }));
  batch = (await h.admin.query(`select id from stock_batches where batch_no = 'KPS-01'`)).rows[0].id as string;
  cat = (await as(FIN, (db) => saveExpenseCategory(db, key(), null, { name: "Kebersihan" }))).categoryId;
}, 300_000);
afterAll(async () => {
  await app?.end(); await worker?.end(); await owner?.end(); await h?.close();
});

async function sell(by: P, amount: number, method: "cash" | "edc" = "cash") {
  const { invoiceId } = await as(by, (db) => openKasirInvoice(db, key(), { counter: true }));
  await as(by, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum, quantity: amount / 10_000 }]));
  const tender = method === "cash" ? { method, amount, cashTendered: amount } : { method, amount, details: { card_type: "debit", bank: "BCA", trace: `T${++n}`, approval_code: "A1B2C3" } };
  await as(by, (db) => receivePayment(db, key(), invoiceId, [tender as never]));
}
const approvalOf = async (countId: string) => (await h.admin.query(`select approval_id from cash_shift_counts where id = $1`, [countId])).rows[0].approval_id as string;
// A shift with `sales` in cash on a float of `float`, counted `off` rupiah from what should be there.
async function counted(by: P, o: { float?: number; sales: number; off?: number; reason?: string }) {
  const { shiftId } = await as(by, (db) => openShift(db, key(), { openingFloat: o.float ?? 0 }));
  if (o.sales) await sell(by, o.sales);
  const cash = (o.float ?? 0) + o.sales + (o.off ?? 0);
  const { countId } = await as(by, (db) => submitShiftCount(db, key(), shiftId, { countedCash: cash, reason: o.off ? o.reason ?? "Kembalian salah hitung" : null }));
  return { shiftId, countId, cash, approval: await approvalOf(countId) };
}

describe("the difference of a shift (rulebook 85, 38)", () => {
  it("a shortage is a branch cost on the closing day, only when approved, and once after a recount; the cashier owes nothing", async () => {
    const s = await counted(FO, { float: 500_000, sales: 100_000, off: -20_000 });
    await drain();
    expect(await journal(`cash_difference:${s.shiftId}`)).toEqual([]);
    await as(MGR, (db) => decideApproval(db, s.approval, false, "Hitung sekali lagi"));
    await drain();
    expect(await journal(`cash_difference:${s.shiftId}`)).toEqual([]);
    const again = await as(FO, (db) => submitShiftCount(db, key(), s.shiftId, { countedCash: 590_000, reason: "Sudah dihitung ulang, kurang sepuluh ribu" }));
    await as(MGR, (db) => approvalOf(again.countId).then((a) => decideApproval(db, a, true)));
    await drain();
    expect(await journal(`cash_difference:${s.shiftId}`)).toEqual([["branch_expense", 10_000, 0], ["cash_shift", 0, 10_000]]);
    expect((await h.admin.query(`select count(*)::int c, min(business_date)::text d from journal_entries where source_id = $1 and event = 'CashDifferenceApproved'`, [again.countId])).rows[0]).toEqual({ c: 1, d: today() });
    expect((await h.admin.query(`select count(*)::int c from journal_lines l join ledger_accounts a on a.id = l.account_id where a.key = 'staff_receivable' and l.tenant_id = $1`, [A.tenantId])).rows[0].c).toBe(0);
    await agrees(A);
  });
  it("a surplus is other income; a count that was wrong at first but right in the end books nothing", async () => {
    const s = await counted(FO, { sales: 100_000, off: 15_000, reason: "Uang lebih, pemilik tidak diketahui" });
    await as(MGR, (db) => decideApproval(db, s.approval, true));
    const { shiftId } = await as(FO, (db) => openShift(db, key(), { openingFloat: 0 }));
    await sell(FO, 50_000);
    await as(FO, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 45_000, first: true }));
    const right = await as(FO, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 50_000, reason: "Lima ribu terselip di laci" }));
    await as(MGR, async (db) => decideApproval(db, await approvalOf(right.countId), true));
    await drain();
    expect(await journal(`cash_difference:${s.shiftId}`)).toEqual([["cash_shift", 15_000, 0], ["other_income", 0, 15_000]]);
    expect(await journal(`cash_difference:${shiftId}`)).toEqual([]);
    await agrees(A);
  });
  it("a shift closed before the start date books no difference when it is approved later", async () => {
    const s = await counted(FO, { sales: 40_000, off: -10_000 });
    await h.admin.query(`alter table cash_shifts disable trigger cash_shifts_guard`);
    await h.admin.query(`update cash_shifts set opened_at = '2026-12-20 02:00+00', closed_at = '2026-12-20 10:00+00' where id = $1`, [s.shiftId]);
    await h.admin.query(`alter table cash_shifts enable always trigger cash_shifts_guard`);
    await as(MGR, (db) => decideApproval(db, s.approval, true));
    await drain();
    expect(await journal(`cash_difference:${s.shiftId}`)).toEqual([]);
  });
});

describe("the counted cash is divided (rulebook 85)", () => {
  it("the float stays, the rest goes to the bank or petty cash with the receiver's name; books once; a double click changes nothing", async () => {
    const s = await counted(FO2, { float: 200_000, sales: 800_000 });
    const c = await as(FO2, (db) => shiftCash(db, s.shiftId));
    expect([c.can_hand_over, c.needs_second, c.handover, c.counted]).toEqual([true, false, null, 1_000_000]);
    expect(c.receivers.map((r) => r.id).sort()).toEqual([OWN, FIN, MGR, MGR2, FO, FO2, FO3].map((p) => p.staffId).sort());
    const k = key();
    const p = { toBank: 600_000, toPetty: 100_000, receivedBy: MGR.staffId, note: null };
    const first = await as(FO2, (db) => handOver(db, k, s.shiftId, p));
    expect(await as(FO2, (db) => handOver(db, k, s.shiftId, p))).toEqual({ ...first, replayed: true });
    expect(await why(as(FO2, (db) => handOver(db, key(), s.shiftId, p)))).toBe("ERR_VERSION_CONFLICT:handed_over");
    expect((await as(FO2, (db) => shiftCash(db, s.shiftId))).handover).toMatchObject({ float_left: 300_000, to_bank: 600_000, to_petty: 100_000, received_by: expect.stringContaining("Staf Kas") });
    await drain();
    const moves = (await h.admin.query(`select id, to_place from cash_moves where shift_id = $1 order by to_place`, [s.shiftId])).rows;
    expect(moves.map((m) => m.to_place)).toEqual(["petty_cash", "transit"]);
    expect(await journal(`cash_move:${moves[0].id}`)).toEqual([["cash_shift", 0, 100_000], ["petty_cash", 100_000, 0]]);
    expect(await journal(`cash_move:${moves[1].id}`)).toEqual([["cash_shift", 0, 600_000], ["cash_transit", 600_000, 0]]);
    await agrees(A);
  });
  it("the next shift starts from what was left: a payment takes it over, a different float is shown, nobody is booked for it", async () => {
    const s = await counted(FO3, { float: 100_000, sales: 50_000 });
    await as(FO3, (db) => handOver(db, key(), s.shiftId, { toBank: 0, toPetty: 0, receivedBy: null, note: null }));
    expect((await as(FO3, (db) => floatWaiting(db, null)))[0]).toMatchObject({ branch_id: A.b1, left: 150_000, added: 0 });
    await sell(FO3, 20_000); // opens the next shift by itself
    const next = (await h.admin.query(`select id, opening_float::int f, auto_opened a from cash_shifts where cashier_id = $1 and state = 'open'`, [FO3.staffId])).rows[0];
    expect([next.f, next.a]).toEqual([150_000, true]);
    const c1 = await as(FO3, (db) => submitShiftCount(db, key(), next.id, { countedCash: 170_000, first: true }));
    expect(await approvalOf(c1.countId)).toBeNull();
    await as(FO3, (db) => handOver(db, key(), next.id, { toBank: 0, toPetty: 20_000, receivedBy: MGR.staffId, note: null }));
    const { shiftId } = await as(FO3, (db) => openShift(db, key(), { openingFloat: 130_000 }));
    expect((await as(MGR, (db) => shiftCash(db, shiftId))).float).toMatchObject({ left: 150_000, added: 0, opening: 130_000, difference: -20_000, from_shift: next.id });
    await as(FO3, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 130_000, first: true }));
  });
  it("petty cash can fill the drawer for the next shift; a shift that opened by itself before the hand-over gets the float added", async () => {
    const s = await counted(FO3, { sales: 60_000 });
    await sell(FO3, 10_000); // a payment after the close, before the money was divided
    const open = (await h.admin.query(`select id, opening_float::int f from cash_shifts where cashier_id = $1 and state = 'open'`, [FO3.staffId])).rows[0];
    expect(open.f).toBe(0);
    await as(FO3, (db) => handOver(db, key(), s.shiftId, { toBank: 0, toPetty: 10_000, receivedBy: MGR.staffId, note: null }));
    expect((await as(FO3, (db) => shiftCash(db, open.id))).late_float).toBe(50_000);
    expect(await approvalOf((await as(FO3, (db) => submitShiftCount(db, key(), open.id, { countedCash: 60_000, first: true }))).countId)).toBeNull();
    await as(FO3, (db) => handOver(db, key(), open.id, { toBank: 60_000, toPetty: 0, receivedBy: MGR.staffId, note: null }));
    await as(MGR, (db) => recordMove(db, key(), null, { kind: "drawer", amount: 40_000, date: today(), drawerOf: FO3.staffId }));
    expect((await as(FO3, (db) => floatWaiting(db, null)))[0]).toMatchObject({ left: 0, added: 40_000 });
    const { shiftId } = await as(FO3, (db) => openShift(db, key(), { openingFloat: 40_000 }));
    expect((await as(FO3, (db) => shiftCash(db, shiftId))).float).toMatchObject({ left: 0, added: 40_000, difference: 0 });
    await as(FO3, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 40_000, first: true }));
    await agrees(A);
  });
  it("above the limit a second person counts first; the amounts must add up to the count", async () => {
    const s = await counted(FO, { sales: 200_000, off: -60_000, reason: "Kurang enam puluh ribu, belum ketemu" });
    const give = (x: object) => ({ toBank: 100_000, toPetty: 0, receivedBy: MGR.staffId, note: null, ...x });
    expect((await as(FO, (db) => shiftCash(db, s.shiftId))).needs_second).toBe(true);
    expect(await why(as(FO, (db) => handOver(db, key(), s.shiftId, give({}))))).toBe("ERR_FORBIDDEN:second_person");
    expect(await why(as(MGR, (db) => handOver(db, key(), s.shiftId, give({}))))).toBe("ERR_INVALID_INPUT:counted_again");
    expect(await why(as(MGR, (db) => handOver(db, key(), s.shiftId, give({ countedAgain: 150_000 }))))).toBe("ERR_VERSION_CONFLICT:second_count_differs");
    expect(await why(as(MGR, (db) => handOver(db, key(), s.shiftId, give({ toBank: 150_000, countedAgain: 140_000 }))))).toBe("ERR_INVALID_INPUT:above_count");
    expect(await why(as(MGR, (db) => handOver(db, key(), s.shiftId, give({ receivedBy: null, countedAgain: 140_000 }))))).toBe("ERR_INVALID_INPUT:received_by");
    expect(await why(as(MGR, (db) => handOver(db, key(), s.shiftId, give({ receivedBy: BC.staffId, countedAgain: 140_000 }))))).toBe("ERR_INVALID_INPUT:received_by");
    await as(MGR, (db) => handOver(db, key(), s.shiftId, give({ countedAgain: 140_000 })));
    // a rejection after the money was divided asks for an explanation, not another count (rulebook 38)
    await as(OWN, (db) => decideApproval(db, s.approval, false, "Jelaskan lebih lengkap"));
    expect((await as(FO, (db) => shiftCash(db, s.shiftId))).explain_only).toBe(140_000);
    expect(await why(as(FO, (db) => submitShiftCount(db, key(), s.shiftId, { countedCash: 200_000, reason: "Ternyata pas" })))).toBe("ERR_VERSION_CONFLICT:explain_only");
    const again = await as(FO, (db) => submitShiftCount(db, key(), s.shiftId, { countedCash: 140_000, reason: "Kembalian Rp60.000 kelebihan untuk pasien siang" }));
    await as(OWN, async (db) => decideApproval(db, await approvalOf(again.countId), true));
    await drain();
    expect(await journal(`cash_difference:${s.shiftId}`)).toEqual([["branch_expense", 60_000, 0], ["cash_shift", 0, 60_000]]);
  });
  it("a rejection after the next shift of that cashier opened asks for the same amount too", async () => {
    const s = await counted(FO, { sales: 30_000, off: -5_000 });
    await sell(FO, 10_000);
    await as(MGR, (db) => decideApproval(db, s.approval, false, "Tulis alasannya"));
    expect(await why(as(FO, (db) => submitShiftCount(db, key(), s.shiftId, { countedCash: 30_000, reason: "Ketemu di laci" })))).toBe("ERR_VERSION_CONFLICT:explain_only");
    await as(FO, (db) => submitShiftCount(db, key(), s.shiftId, { countedCash: 25_000, reason: "Kembalian lima ribu kelebihan" }));
    const open = (await h.admin.query(`select id from cash_shifts where cashier_id = $1 and state = 'open'`, [FO.staffId])).rows[0].id;
    await as(FO, (db) => submitShiftCount(db, key(), open, { countedCash: 10_000, first: true }));
  });
  it("other cashiers, other branches, other roles and another clinic are refused; an uncounted shift is not divided", async () => {
    const s = await counted(FO2, { sales: 10_000 });
    const p = { toBank: 10_000, toPetty: 0, receivedBy: MGR.staffId, note: null };
    for (const [who, e] of [[FO, "ERR_NOT_FOUND"], [FOB2, "ERR_NOT_FOUND"], [MGRB2, "ERR_NOT_FOUND"], [BOWN, "ERR_NOT_FOUND"], [AUD, "ERR_FORBIDDEN"], [BC, "ERR_FORBIDDEN"], [FIN, "ERR_FORBIDDEN"]] as [P, string][]) {
      expect(await why(as(who, (db) => handOver(db, key(), s.shiftId, p))), who.role).toMatch(new RegExp(`^${e}`));
    }
    for (const who of [FO, FOB2, MGRB2, BOWN, BFIN]) expect(await why(as(who, (db) => shiftCash(db, s.shiftId))), who.role).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(BC, (db) => shiftCash(db, s.shiftId)))).toMatch(/^ERR_FORBIDDEN/);
    expect((await as(AUD, (db) => shiftCash(db, s.shiftId))).can_hand_over).toBe(false);
    expect((await as(BFIN, (db) => db.query(`select 1 from cash_shift_handovers`))).rowCount).toBe(0);
    expect((await as(FOB2, (db) => db.query(`select 1 from cash_shift_handovers`))).rowCount).toBe(0);
    const { shiftId } = await as(FO2, (db) => openShift(db, key(), { openingFloat: 0 }));
    expect(await why(as(FO2, (db) => handOver(db, key(), shiftId, p)))).toBe("ERR_VERSION_CONFLICT:not_counted");
    await as(FO2, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 0, first: true }));
  });
});

describe("cash costs come from petty cash from the start date (rulebook 86)", () => {
  const expense = (funding: "cash" | "petty_cash", date = today(), amount = 25_000) =>
    as(MGR, (db) => recordExpense(db, key(), null, { categoryId: cat, businessDate: date, amount, funding, description: "Sabun dan tisu", receipt: SLIP }));
  it("an old 'Tunai' stays readable and counts as petty cash; one of before the start date keeps the drawer; taken back it returns where it came from", async () => {
    const now = await expense("cash"); const petty = await expense("petty_cash"); const old = await expense("cash", "2026-12-20");
    await drain();
    expect(await journal(`expense:${now.expenseId}`)).toEqual([["branch_expense", 25_000, 0], ["petty_cash", 0, 25_000]]);
    expect(await journal(`expense:${petty.expenseId}`)).toEqual([["branch_expense", 25_000, 0], ["petty_cash", 0, 25_000]]);
    expect(await journal(`expense:${old.expenseId}`)).toEqual([["branch_expense", 25_000, 0], ["cash_shift", 0, 25_000]]);
    await as(FIN, (db) => reverseExpense(db, key(), old.expenseId, "Salah catat"));
    await as(FIN, (db) => reverseExpense(db, key(), now.expenseId, "Salah catat"));
    await drain();
    expect(await journal(`expense_reversed:${old.expenseId}`)).toEqual([["branch_expense", 0, 25_000], ["cash_shift", 25_000, 0]]);
    expect(await journal(`expense_reversed:${now.expenseId}`)).toEqual([["branch_expense", 0, 25_000], ["petty_cash", 25_000, 0]]);
    await agrees(A);
  });
  it("drawer money spent on a purchase costs the clinic once: the approved shortage is the cost", async () => {
    const before = Number((await h.admin.query(`select coalesce(sum(l.debit - l.credit), 0) s from journal_lines l join ledger_accounts a on a.id = l.account_id where a.key = 'branch_expense' and l.tenant_id = $1`, [A.tenantId])).rows[0].s);
    const s = await counted(FO, { sales: 90_000, off: -30_000, reason: "Beli galon Rp30.000 dari laci, nota ada" });
    await as(MGR, (db) => decideApproval(db, s.approval, true));
    await agrees(A);
    const after = Number((await h.admin.query(`select sum(l.debit - l.credit) s from journal_lines l join ledger_accounts a on a.id = l.account_id where a.key = 'branch_expense' and l.tenant_id = $1`, [A.tenantId])).rows[0].s);
    expect(after - before).toBe(30_000);
  });
});

describe("petty cash per branch", () => {
  it("the first count sets the balance; filling, costs and a count follow; a difference waits for another person", async () => {
    const view = (p = MGR) => as(p, (db) => pettyCash(db, { branchId: null, from: today(), to: today() }));
    expect((await view()).branches[0]).toMatchObject({ id: A.b1, start: null, book: null });
    expect(await why(as(MGR, (db) => countPettyCash(db, key(), null, { counted: 10, reason: "belum mulai" })))).toBe("ERR_VERSION_CONFLICT:not_started");
    const k = key();
    const st = await as(MGR, (db) => countPettyCash(db, k, null, { counted: 500_000, start: true }));
    expect(await as(MGR, (db) => countPettyCash(db, k, null, { counted: 500_000, start: true }))).toEqual({ ...st, replayed: true });
    expect(await why(as(FIN, (db) => countPettyCash(db, key(), A.b1, { counted: 1, start: true })))).toBe("ERR_VERSION_CONFLICT:started");
    expect((await view()).branches[0].book).toBe(500_000);
    const fk = key();
    const f1 = await as(FIN, (db) => recordMove(db, fk, A.b1, { kind: "fill", amount: 300_000, date: today(), reference: "TRF-01" }));
    expect(await as(FIN, (db) => recordMove(db, fk, A.b1, { kind: "fill", amount: 300_000, date: today(), reference: "TRF-01" }))).toEqual({ ...f1, replayed: true });
    await as(MGR, (db) => recordExpense(db, key(), null, { categoryId: cat, businessDate: today(), amount: 120_000, funding: "petty_cash", description: "Air galon", receipt: SLIP }));
    const v = await view();
    expect(v.branches[0].book).toBe(680_000);
    expect(v.rows.slice(0, 2).map((r) => [r.term, r.amount])).toEqual([["expense", -120_000], ["cash_moved", 300_000]]);
    expect(v.rows[0].label).toContain("Kebersihan");
    // counted right: closed at once; counted wrong: a reason and another person
    expect((await as(MGR, (db) => countPettyCash(db, key(), null, { counted: 680_000 }))).state).toBe("matched");
    expect(await why(as(MGR, (db) => countPettyCash(db, key(), null, { counted: 650_000 })))).toBe("ERR_INVALID_INPUT:reason");
    const c = await as(MGR, (db) => countPettyCash(db, key(), null, { counted: 650_000, reason: "Nota parkir hilang" }));
    expect(c.state).toBe("pending");
    expect(await why(as(MGR, (db) => countPettyCash(db, key(), null, { counted: 650_000, reason: "Nota parkir hilang" })))).toBe("ERR_VERSION_CONFLICT:count_pending");
    expect(await why(as(MGR, (db) => decideApproval(db, c.approvalId!, true)))).toMatch(/^ERR_APPROVER_IS_REQUESTER/);
    expect((await as(MGR2, (db) => listInbox(db, "manager"))).rows.map((r) => r.id)).toContain(c.approvalId);
    expect(await as(MGR2, (db) => shownSubject(db, "manager", c.approvalId!))).toMatchObject({ changes: [{ before: "Rp680.000", after: "Rp650.000" }], link: { href: expect.stringContaining("/keuangan/kas-kecil") } });
    expect((await view()).branches[0].book).toBe(680_000);
    await as(MGR2, (db) => decideApproval(db, c.approvalId!, true));
    await agrees(A);
    expect(await journal(`petty_cash_difference:${c.countId}`)).toEqual([["branch_expense", 30_000, 0], ["petty_cash", 0, 30_000]]);
    expect((await view()).branches[0].book).toBe(650_000);
  });
  it("above SET-13 only the owner decides; rejected, nothing is booked and the count can be done again", async () => {
    const c = await as(MGR, (db) => countPettyCash(db, key(), null, { counted: 550_000, reason: "Kurang seratus ribu" }));
    expect((await as(MGR2, (db) => listInbox(db, "manager"))).rows.map((r) => r.id)).not.toContain(c.approvalId);
    expect((await as(MGR2, (db) => inboxDetail(db, { staffId: MGR2.staffId, role: "manager" }, c.approvalId!)))?.blocked).toBe("not-approver");
    expect(await why(as(MGR2, (db) => decideApproval(db, c.approvalId!, true)))).toMatch(/^ERR_FORBIDDEN/);
    await as(OWN, (db) => decideApproval(db, c.approvalId!, false, "Hitung ulang bersama"));
    await drain();
    expect(await journal(`petty_cash_difference:${c.countId}`)).toEqual([]);
    expect((await as(MGR, (db) => countPettyCash(db, key(), null, { counted: 650_000 }))).state).toBe("matched");
  });
  it("money for the bank stays on its way until the slip; not more than is on its way; a wrong entry is taken back once by a new one", async () => {
    const transit = async () => (await as(FIN, (db) => pettyCash(db, { branchId: A.b1, from: today(), to: today() }))).branches.find((b) => b.id === A.b1)!.transit;
    const open = await transit();
    expect(open).toBeGreaterThan(600_000);
    const dep = { kind: "deposit" as const, amount: 600_000, date: today(), reference: "SLIP-77" };
    expect(await why(as(MGR, (db) => recordMove(db, key(), null, dep)))).toBe("ERR_INVALID_INPUT:receipt");
    expect(await why(as(MGR, (db) => recordMove(db, key(), null, { ...dep, receipt: SLIP, reference: null })))).toBe("ERR_INVALID_INPUT:reference");
    expect(await why(as(MGR, (db) => recordMove(db, key(), null, { ...dep, receipt: SLIP, amount: open + 1 })))).toBe("ERR_INVALID_INPUT:above_transit");
    expect(await why(as(MGR, (db) => recordMove(db, key(), null, { ...dep, receipt: SLIP, date: wibDay(1) })))).toBe("ERR_INVALID_INPUT:date");
    const { moveId } = await as(MGR, (db) => recordMove(db, key(), null, { ...dep, receipt: SLIP }));
    expect(await transit()).toBe(open - 600_000);
    expect((await as(FIN, (db) => moveReceipt(db, moveId))).media_type).toBe("image/png");
    await drain();
    expect(await journal(`cash_move:${moveId}`)).toEqual([["bank", 600_000, 0], ["cash_transit", 0, 600_000]]);
    const k = key();
    const back = await as(FIN, (db) => reverseMove(db, k, moveId, "Salah jumlah"));
    expect(await as(FIN, (db) => reverseMove(db, k, moveId, "Salah jumlah"))).toEqual({ ...back, replayed: true });
    expect(await why(as(FIN, (db) => reverseMove(db, key(), moveId, "Salah jumlah")))).toBe("ERR_VERSION_CONFLICT:reversed");
    expect(await why(as(FIN, (db) => reverseMove(db, key(), back.moveId, "Salah jumlah")))).toBe("ERR_VERSION_CONFLICT:reversed");
    expect(await transit()).toBe(open);
    // the reversal of a move whose own event was not consumed yet: the move is posted first, and the reversal names it
    const late = await as(MGR, (db) => recordMove(db, key(), null, { ...dep, receipt: SLIP, amount: 10_000, reference: "SLIP-78" }));
    const undone = await as(FIN, (db) => reverseMove(db, key(), late.moveId, "Salah jumlah"));
    await h.admin.query(`select ledger_rule_cash_move($1, $2, null)`, [A.tenantId, undone.moveId]);
    expect((await h.admin.query(`select o.posting_key from journal_entries r join journal_entries o on o.id = r.reverses_entry_id where r.posting_key = $1`, [`cash_move:${undone.moveId}`])).rows)
      .toEqual([{ posting_key: `cash_move:${late.moveId}` }]);
    const handed = (await h.admin.query(`select id from cash_moves where shift_id is not null limit 1`)).rows[0].id;
    expect(await why(as(FIN, (db) => reverseMove(db, key(), handed, "Salah jumlah")))).toBe("ERR_VERSION_CONFLICT:of_a_shift");
    await as(MGR, (db) => recordMove(db, key(), null, { kind: "fill_transit", amount: 50_000, date: today() }));
    expect(await transit()).toBe(open - 50_000);
    await agrees(A);
  });
  it("wrong role, wrong branch and another clinic", async () => {
    const fill = { kind: "fill" as const, amount: 1_000, date: today() };
    const id = (await h.admin.query(`select id from cash_moves where from_place = 'transit' and to_place = 'bank' limit 1`)).rows[0].id;
    for (const p of [FO, BC, PH, PUR]) {
      expect(await why(as(p, (db) => pettyCash(db, { branchId: null, from: today(), to: today() }))), p.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(as(p, (db) => recordMove(db, key(), null, fill))), p.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(as(p, (db) => countPettyCash(db, key(), null, { counted: 1 }))), p.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(as(p, (db) => moveReceipt(db, id))), p.role).toMatch(/^ERR_FORBIDDEN/);
    }
    expect((await as(AUD, (db) => pettyCash(db, { branchId: A.b1, from: today(), to: today() }))).can_write).toBe(false);
    for (const x of [recordMove, (db: pg.PoolClient, k: string, b: string | null) => countPettyCash(db, k, b, { counted: 1 })] as ((db: pg.PoolClient, k: string, b: string | null, p: never) => Promise<unknown>)[]) {
      expect(await why(as(AUD, (db) => x(db, key(), A.b1, fill as never)))).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(as(MGR, (db) => x(db, key(), A.b2, fill as never)))).toMatch(/^ERR_NOT_FOUND/);
      expect(await why(as(FIN, (db) => x(db, key(), B.b1, fill as never)))).toMatch(/^ERR_NOT_FOUND/);
      expect(await why(as(FIN, (db) => x(db, key(), null, fill as never)))).toMatch(/^ERR_NOT_FOUND/);
    }
    for (const p of [MGRB2, BFIN, BMGR]) {
      expect(await why(as(p, (db) => moveReceipt(db, id))), p.role).toMatch(/^ERR_NOT_FOUND/);
      expect(await why(as(p, (db) => reverseMove(db, key(), id, "Bukan milik saya"))), p.role).toMatch(/^ERR_NOT_FOUND/);
      expect((await as(p, (db) => db.query(`select id from cash_moves where branch_id = $1`, [A.b1]))).rowCount).toBe(0);
      expect((await as(p, (db) => db.query(`select id from petty_cash_counts where branch_id = $1`, [A.b1]))).rowCount).toBe(0);
    }
    expect(await why(as(BFIN, (db) => pettyCash(db, { branchId: A.b1, from: today(), to: today() })))).toMatch(/^ERR_NOT_FOUND/);
    await expect(h.admin.query(`update cash_moves set amount = 1`)).rejects.toThrow(/append-only/);
    await expect(h.admin.query(`delete from petty_cash_counts`)).rejects.toThrow();
  });
});

describe("the bank statement beside the books (owner question 23)", () => {
  const month = wibDay(-40).slice(0, 7);
  it("finance types a balance per account and month; a correction is a new line with a note; the difference shows when every account is typed", async () => {
    const k = key();
    const a1 = await as(FIN, (db) => saveBankAccount(db, k, { name: "BCA Operasional", last4: "1234" }));
    expect(await as(FIN, (db) => saveBankAccount(db, k, { name: "BCA Operasional", last4: "1234" }))).toEqual({ ...a1, replayed: true });
    const a2 = await as(FIN, (db) => saveBankAccount(db, key(), { name: "Mandiri", last4: "9876" }));
    expect(await why(as(FIN, (db) => saveBankAccount(db, key(), { name: "Mandiri lagi", last4: "98 76" })))).toBe("ERR_INVALID_INPUT:account");
    expect((await as(OWN, (db) => bankCompare(db, month)))).toMatchObject({ typed: null, difference: null, accounts: [{ balance: null }, { balance: null }] });
    const bk = key();
    const b1 = await as(FIN, (db) => saveBankBalance(db, bk, { accountId: a1.accountId, month, balance: 700_000 }));
    expect(await as(FIN, (db) => saveBankBalance(db, bk, { accountId: a1.accountId, month, balance: 700_000 }))).toEqual({ ...b1, replayed: true });
    expect((await as(FIN, (db) => bankCompare(db, month))).difference).toBeNull();
    await as(FIN, (db) => saveBankBalance(db, key(), { accountId: a2.accountId, month, balance: 0 }));
    expect(await why(as(FIN, (db) => saveBankBalance(db, key(), { accountId: a1.accountId, month, balance: 650_000 })))).toBe("ERR_INVALID_INPUT:note");
    await as(FIN, (db) => saveBankBalance(db, key(), { accountId: a1.accountId, month, balance: 650_000, note: "Salah ketik" }));
    const c = await as(AUD, (db) => bankCompare(db, month));
    expect([c.typed, c.book, c.difference, c.accounts.find((x) => x.id === a1.accountId)?.versions]).toEqual([650_000, 0, 650_000, 2]);
    expect(await why(as(FIN, (db) => saveBankBalance(db, key(), { accountId: a1.accountId, month: today().slice(0, 7), balance: 1 })))).toBe("ERR_INVALID_INPUT:month");
    await as(FIN, (db) => closeBankAccount(db, key(), a2.accountId));
    await as(FIN, (db) => saveBankBalance(db, key(), { accountId: a2.accountId, month, balance: 1, note: "Setelah ditutup" })); // still open on the last day of that month
    await as(FIN, (db) => saveBankBalance(db, key(), { accountId: a2.accountId, month, balance: 0, note: "Kembali nol" }));
  });
  it("an account closed during a month is not asked for that month, and its balance of the month before still counts in the change", async () => {
    const prev = new Date(Date.parse(`${month}-01T00:00:00Z`) - 86_400_000).toISOString().slice(0, 7);
    const [a1, a2] = (await h.admin.query(`select id from bank_accounts where tenant_id = $1 order by created_at`, [A.tenantId])).rows.map((r) => r.id as string);
    const a3 = (await as(FIN, (db) => saveBankAccount(db, key(), { name: "BRI Lama", last4: "5555" }))).accountId;
    for (const [accountId, balance] of [[a1, 500_000], [a2, 0], [a3, 150_000]] as const) await as(FIN, (db) => saveBankBalance(db, key(), { accountId, month: prev, balance }));
    await as(FIN, (db) => closeBankAccount(db, key(), a3));
    await h.admin.query("alter table bank_accounts disable trigger bank_accounts_guard");
    try { await h.admin.query(`update bank_accounts set closed_at = $2 where id = $1`, [a3, `${month}-10T05:00:00Z`]); }
    finally { await h.admin.query("alter table bank_accounts enable always trigger bank_accounts_guard"); }
    expect(await why(as(FIN, (db) => saveBankBalance(db, key(), { accountId: a3, month, balance: 1 })))).toBe("ERR_VERSION_CONFLICT:account_closed");
    const c = await as(FIN, (db) => bankCompare(db, month));
    expect(c.accounts.map((x) => x.id).sort()).toEqual([a1, a2].sort());
    expect([c.typed, c.typed_change]).toEqual([650_000, 0]); // 500,000 + 0 + 150,000 the month before
  });
  it("only finance writes; the owner and the auditor read; other roles and another clinic get nothing", async () => {
    const id = (await h.admin.query(`select id from bank_accounts limit 1`)).rows[0].id;
    for (const p of [OWN, AUD, MGR, FO]) expect(await why(as(p, (db) => saveBankAccount(db, key(), { name: "X Bank", last4: "0000" }))), p.role).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [MGR, FO, BC]) expect(await why(as(p, (db) => bankCompare(db, month))), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(BFIN, (db) => saveBankBalance(db, key(), { accountId: id, month, balance: 1 })))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(BFIN, (db) => closeBankAccount(db, key(), id)))).toMatch(/^ERR_NOT_FOUND/);
    expect((await as(BFIN, (db) => bankCompare(db, month))).accounts).toEqual([]);
    expect((await as(MGR, (db) => db.query(`select 1 from bank_statement_balances`))).rowCount).toBe(0);
  });
});

describe("payouts and the stock file (N10)", () => {
  it("a payout shows after saving, with what is still open per branch and method", async () => {
    await sell(FOB2, 300_000, "edc");
    const desk = (p = FIN, branchId: string | null = null) => as(p, (db) => settlementDesk(db, { from: today(), to: today(), branchId }));
    expect((await desk()).open).toEqual([{ branch_id: A.b2, method: "edc", amount: 300_000 }]);
    await as(FIN, (db) => recordGatewaySettlement(db, key(), { branchId: A.b2, method: "edc", settledOn: today(), gross: 100_000, received: 99_000, reference: "STL-P13" }));
    const d = await desk();
    expect(d.open).toEqual([{ branch_id: A.b2, method: "edc", amount: 200_000 }]);
    expect(d.rows).toMatchObject([{ branch_id: A.b2, method: "edc", gross: 100_000, received: 99_000, fee: 1_000, reference: "STL-P13" }]);
    expect((await desk(FIN, A.b1))).toMatchObject({ rows: [], open: [] });
    expect((await desk(BFIN))).toMatchObject({ rows: [], open: [] });
    expect(await why(desk(BFIN, A.b1))).toMatch(/^ERR_NOT_FOUND/);
    for (const p of [MGR, FO, BC]) expect(await why(desk(p)), p.role).toMatch(/^ERR_FORBIDDEN/);
  });
  it("the stock file opens with code, name, unit, batch, expiry and value; the long ids stand last", async () => {
    const rows = await as(FIN, (db) => exportRows(db, { kind: "stock", from: today(), to: today(), branchId: null, staffId: null }));
    expect(rows[0]).toEqual(["tanggal", "cabang", "kode_barang", "nama_barang", "satuan", "nomor_batch", "kedaluwarsa", "jenis", "jumlah", "nilai", "sisa_batch", "sumber", "id_barang", "id_batch", "id_sumber"]);
    const r = rows.find((x) => x[5] === "KPS-01")!;
    expect(r.slice(0, 12)).toEqual([today(), "KS1", "KS-KPS", "Kapas Steril", "pak", "KPS-01", wibDay(300), "Terima", "10", "50000", "10", "Penerimaan dari pemasok"]);
    expect(r.slice(12, 14)).toEqual([stockItem, batch]);
    expect((await as(BFIN, (db) => exportRows(db, { kind: "stock", from: today(), to: today(), branchId: null, staffId: null }))).length).toBe(1);
    expect(await why(as(BFIN, (db) => exportRows(db, { kind: "stock", from: today(), to: today(), branchId: A.b1, staffId: null })))).toMatch(/^ERR_NOT_FOUND/);
    for (const p of [MGR, AUD, FO]) expect(await why(as(p, (db) => exportRows(db, { kind: "stock", from: today(), to: today(), branchId: null, staffId: null }))), p.role).toMatch(/^ERR_FORBIDDEN/);
  });
  it("an open shift still reads as before", async () => {
    const { shiftId } = await as(FO, (db) => openShift(db, key(), { openingFloat: 5_000 }));
    expect((await as(OWN, (db) => getShift(db, shiftId))).expected).toMatchObject([{ method: "cash", expected: 5_000 }]);
  });
});

// Second pass (repairs): what went wrong around the drawer when things did not happen in the ideal order.
describe("the drawer when things happen in another order", () => {
  const fresh = (role: Role = "fo_cashier") => person(A, role);
  const all = (by: P, shiftId: string, left = 0, cash = 0) => as(by, (db) => handOver(db, key(), shiftId, { toBank: cash - left, toPetty: 0, receivedBy: cash - left > 0 ? MGR.staffId : null, note: null }));
  const openOf = async (p: P) => (await h.admin.query(`select id, opening_float::int f, float_from from cash_shifts where cashier_id = $1 and state = 'open'`, [p.staffId])).rows[0] as { id: string; f: number; float_from: string | null };
  const expected = async (id: string) => Number((await h.admin.query(`select expected e from cash_shift_expected($1, $2) where method = 'cash'`, [A.tenantId, id])).rows[0].e);

  it("a request taken back after the money was divided keeps the amount: a second count cannot make the shortage disappear", async () => {
    const F = await fresh();
    const s = await counted(F, { sales: 100_000, off: -40_000, reason: "Kurang empat puluh ribu" });
    await all(F, s.shiftId, 0, 60_000);
    await as(F, (db) => db.query(`select approval_cancel($1)`, [s.approval]));
    expect((await as(F, (db) => shiftCash(db, s.shiftId))).explain_only).toBe(60_000);
    expect(await why(as(F, (db) => submitShiftCount(db, key(), s.shiftId, { countedCash: 100_000, reason: null })))).toBe("ERR_VERSION_CONFLICT:explain_only");
    const again = await as(F, (db) => submitShiftCount(db, key(), s.shiftId, { countedCash: 60_000, reason: "Kembalian salah" }));
    await as(MGR, async (db) => decideApproval(db, await approvalOf(again.countId), true));
    await agrees(A);
  });
  it("change put into a drawer in use counts for that shift, for nobody else, and goes back with its take-back", async () => {
    const [F, G] = [await fresh(), await fresh()];
    const { shiftId } = await as(F, (db) => openShift(db, key(), { openingFloat: 100_000 }));
    const { shiftId: other } = await as(G, (db) => openShift(db, key(), { openingFloat: 0 }));
    expect(await why(as(MGR, (db) => recordMove(db, key(), null, { kind: "drawer", amount: 50_000, date: today() })))).toBe("ERR_INVALID_INPUT:drawer_of");
    for (const p of [BC, FOB2, BOWN]) expect(await why(as(MGR, (db) => recordMove(db, key(), null, { kind: "drawer", amount: 50_000, date: today(), drawerOf: p.staffId })))).toBe("ERR_INVALID_INPUT:drawer_of");
    const m = await as(MGR, (db) => recordMove(db, key(), null, { kind: "drawer", amount: 50_000, date: today(), drawerOf: F.staffId }));
    expect([await expected(shiftId), await expected(other)]).toEqual([150_000, 0]);
    expect((await as(F, (db) => shiftCash(db, shiftId))).filled).toBe(50_000);
    await as(MGR, (db) => reverseMove(db, key(), m.moveId, "Salah laci"));
    expect(await expected(shiftId)).toBe(100_000);
    const last = await as(MGR, (db) => recordMove(db, key(), null, { kind: "drawer", amount: 20_000, date: today(), drawerOf: F.staffId }));
    expect(await approvalOf((await as(F, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 120_000, first: true }))).countId)).toBeNull();
    expect((await as(F, (db) => getShift(db, shiftId))).shift.state).toBe("closed");
    expect(await why(as(MGR, (db) => reverseMove(db, key(), last.moveId, "Terlambat dibatalkan")))).toBe("ERR_VERSION_CONFLICT:drawer_counted");
    await as(G, (db) => submitShiftCount(db, key(), other, { countedCash: 0, first: true }));
    await agrees(A);
  });
  it("two cashiers who both left a float: change for one is not promised to the other", async () => {
    const [F, G] = [await fresh(), await fresh()];
    for (const p of [F, G]) { const s = await counted(p, { sales: 50_000 }); await all(p, s.shiftId, 50_000, 50_000); }
    await as(MGR, (db) => recordMove(db, key(), null, { kind: "drawer", amount: 30_000, date: today(), drawerOf: F.staffId }));
    await sell(F, 10_000); await sell(G, 10_000);
    expect([(await openOf(F)).f, (await openOf(G)).f]).toEqual([80_000, 50_000]);
    for (const [p, cash] of [[F, 90_000], [G, 60_000]] as [P, number][]) expect(await approvalOf((await as(p, async (db) => submitShiftCount(db, key(), (await openOf(p)).id, { countedCash: cash, first: true }))).countId)).toBeNull();
  });
  it("change for a drawer nobody left a float in is there when a payment opens the shift", async () => {
    const F = await fresh();
    await as(MGR, (db) => recordMove(db, key(), null, { kind: "drawer", amount: 30_000, date: today(), drawerOf: F.staffId }));
    expect((await as(F, (db) => floatWaiting(db, null)))[0]).toMatchObject({ left: 0, added: 30_000, from_cashier: null });
    await sell(F, 10_000);
    expect(await expected((await openOf(F)).id)).toBe(40_000);
  });
  it("a float that is not what was left becomes the difference of that shift, so somebody decides it and the books follow", async () => {
    const F = await fresh();
    const s = await counted(F, { sales: 150_000 });
    await all(F, s.shiftId, 150_000, 150_000);
    const { shiftId } = await as(F, (db) => openShift(db, key(), { openingFloat: 130_000 }));
    const c = await as(F, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 130_000, first: true }));
    expect((await as(F, (db) => getShift(db, shiftId))).shift.state).toBe("recount");
    expect(await approvalOf(c.countId)).toBeNull();
    const c2 = await as(F, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 130_000, reason: "Sudah kurang saat dibuka" }));
    await as(MGR, async (db) => decideApproval(db, await approvalOf(c2.countId), true));
    await drain();
    expect(await journal(`cash_difference:${shiftId}`)).toEqual([["branch_expense", 20_000, 0], ["cash_shift", 0, 20_000]]);
    await agrees(A);
  });
  it("the float of a cashier is not taken by a manager who only receives one payment, nor by a colleague who opens with Rp0", async () => {
    // a branch of its own: one float waits there
    const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KS3', 'KS3', 'Asia/Jakarta') returning id`, [A.tenantId])).rows[0].id as string;
    const [F, G, H, M] = [await person(A, "fo_cashier", b), await person(A, "fo_cashier", b), await person(A, "fo_cashier", b), await person(A, "manager", b)];
    const s = await counted(F, { sales: 50_000 });
    await as(F, (db) => handOver(db, key(), s.shiftId, { toBank: 0, toPetty: 0, receivedBy: null, note: null }));
    await sell(M, 10_000);
    expect(await openOf(M)).toMatchObject({ f: 0, float_from: null });
    await as(G, (db) => openShift(db, key(), { openingFloat: 0 }));
    expect((await openOf(G)).float_from).toBeNull();
    await sell(H, 10_000); // the next cashier at the desk takes it over
    expect((await openOf(H)).f).toBe(50_000);
    const h2 = await openOf(H);
    await as(H, (db) => submitShiftCount(db, key(), h2.id, { countedCash: 60_000, first: true }));
    await as(H, (db) => handOver(db, key(), h2.id, { toBank: 0, toPetty: 0, receivedBy: null, note: null }));
    const g = await openOf(G);
    await as(G, (db) => submitShiftCount(db, key(), g.id, { countedCash: 0, first: true }));
    expect((await as(G, (db) => floatWaiting(db, null)))[0]).toMatchObject({ left: 60_000, own: false });
    await as(G, (db) => openShift(db, key(), { openingFloat: 60_000, takeOver: true }));
    expect((await openOf(G)).float_from).not.toBeNull();
    expect(await as(H, (db) => floatWaiting(db, null))).toEqual([]);
  });
  it("yesterday's money divided after today's shift began: what left the drawer leaves today's expectation too, also when today was already counted once", async () => {
    const F = await fresh();
    const s = await counted(F, { sales: 100_000 });
    const { shiftId } = await as(F, (db) => openShift(db, key(), { openingFloat: 100_000 })); // everything still lay in the drawer
    await all(F, s.shiftId, 30_000, 100_000);
    expect(await expected(shiftId)).toBe(30_000);
    expect(await approvalOf((await as(F, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 30_000, first: true }))).countId)).toBeNull();
    const G = await fresh();
    const t = await counted(G, { sales: 100_000 });
    await sell(G, 10_000);
    const now = await openOf(G);
    await as(G, (db) => submitShiftCount(db, key(), now.id, { countedCash: 110_000, first: true })); // a surplus that is yesterday's money
    await all(G, t.shiftId, 100_000, 100_000);
    expect(await expected(now.id)).toBe(110_000);
  });
  it("money that already went into the next, closed count cannot be divided a second time", async () => {
    const F = await fresh();
    const s = await counted(F, { sales: 100_000 });
    const { shiftId } = await as(F, (db) => openShift(db, key(), { openingFloat: 70_000 }));
    await as(F, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 70_000, first: true }));
    expect(await why(all(F, s.shiftId, 0, 100_000))).toBe("ERR_INVALID_INPUT:next_counted");
    await all(F, s.shiftId, 70_000, 100_000); // the Rp30.000 that was taken out before that shift began
  });
  it("a shift closed before the start date is not divided any more, at the second of midnight WIB", async () => {
    const F = await fresh();
    const s = await counted(F, { sales: 40_000, off: -10_000 });
    const closeAt = async (at: string) => {
      await h.admin.query(`alter table cash_shifts disable trigger cash_shifts_guard`);
      await h.admin.query(`update cash_shifts set opened_at = '2026-12-23 02:00+00', closed_at = $2 where id = $1`, [s.shiftId, at]);
      await h.admin.query(`alter table cash_shifts enable always trigger cash_shifts_guard`);
    };
    await closeAt("2026-12-23 16:59:59+00");
    expect((await as(F, (db) => shiftCash(db, s.shiftId))).can_hand_over).toBe(false);
    expect(await why(all(F, s.shiftId, 0, 30_000))).toBe("ERR_VERSION_CONFLICT:before_start");
    await closeAt("2026-12-23 17:00:00+00");
    expect((await as(F, (db) => shiftCash(db, s.shiftId))).can_hand_over).toBe(true);
    await all(F, s.shiftId, 0, 30_000);
    await as(MGR, (db) => decideApproval(db, s.approval, true));
    await drain();
    expect((await h.admin.query(`select business_date::text d from journal_entries where posting_key = $1`, [`cash_difference:${s.shiftId}`])).rows).toEqual([{ d: "2026-12-24" }]);
  });
  it("counted money that nobody divided is named to who can divide it, and to nobody else", async () => {
    const F = await fresh();
    const s = await counted(F, { sales: 80_000 });
    const list = (p: P) => as(p, (db) => undivided(db, null)).then((r) => r.map((x) => x.id));
    for (const p of [F, MGR, OWN]) expect(await list(p), p.role).toContain(s.shiftId);
    for (const p of [FO2, MGRB2, BOWN, FIN, AUD]) expect(await list(p), p.role).not.toContain(s.shiftId);
    expect(await why(as(BC, (db) => undivided(db, null)))).toMatch(/^ERR_FORBIDDEN/);
    await all(F, s.shiftId, 0, 80_000);
    expect(await list(F)).not.toContain(s.shiftId);
  });
  it("more than the box holds does not leave petty cash; the largest amount is refused, not booked", async () => {
    const book = (await as(MGR, (db) => pettyCash(db, { branchId: null, from: today(), to: today() }))).branches[0].book!;
    for (const amount of [book + 1, 999_999_999_999]) {
      expect(await why(as(MGR, (db) => recordMove(db, key(), null, { kind: "drawer", amount, date: today(), drawerOf: FO.staffId })))).toBe("ERR_INVALID_INPUT:above_petty");
      expect(await why(as(MGR, (db) => recordMove(db, key(), null, { kind: "return", amount, date: today(), reference: "SLIP-9", receipt: SLIP })))).toBe("ERR_INVALID_INPUT:above_petty");
    }
    for (const amount of [0, -5, 1.5]) expect(await why(as(MGR, (db) => recordMove(db, key(), null, { kind: "fill", amount, date: today() })))).toBe("ERR_INVALID_INPUT:amount");
  });
  it("a cost and a supplier payment in cash cannot take more than the box holds; a repeat is not refused, a branch that has not started is not either (0290)", async () => {
    const book = async () => (await as(MGR, (db) => pettyCash(db, { branchId: null, from: today(), to: today() }))).branches[0].book!;
    const cost = (p: P, k: string, amount: number, funding: "petty_cash" | "bank" = "petty_cash") =>
      why(as(p, (db) => recordExpense(db, k, p.role === "finance" ? A.b1 : null, { categoryId: cat, businessDate: today(), amount, funding, description: "Belanja kecil", receipt: SLIP })));
    await as(FIN, (db) => recordMove(db, key(), A.b1, { kind: "fill", amount: 40_000, date: today() }));
    const had = await book();
    for (const p of [MGR, FIN]) expect(await cost(p, key(), had + 1), p.role).toBe("ERR_INVALID_INPUT:above_petty");
    expect(await cost(FIN, key(), had + 1, "bank")).toBe("ok");
    const { supplierId } = await as(PUR, (db) => saveSupplier(db, key(), null, { name: `Pemasok Tunai ${++n}` }));
    const pay = (amount: number, method: "cash") => why(as(FIN, (db) => recordPayment(db, key(), A.b1, { supplierId, amount, method, paidOn: today() })));
    expect(await pay(had + 1, "cash")).toBe("ERR_INVALID_INPUT:above_petty");
    expect(await book()).toBe(had);
    // two at once for the whole box: one of them
    const k = key();
    expect((await Promise.all([cost(MGR, k, had), cost(FIN, key(), had)])).sort()).toEqual(["ERR_INVALID_INPUT:above_petty", "ok"]);
    expect(await book()).toBe(0);
    if ((await h.admin.query(`select 1 from expenses where command_key = $1`, [k])).rowCount) expect(await cost(MGR, k, had)).toBe("ok");
    expect(await why(as(MGRB2, (db) => recordExpense(db, key(), null, { categoryId: cat, businessDate: today(), amount: 5_000, funding: "petty_cash", description: "Belum mulai", receipt: SLIP })))).toBe("ok");
    await as(FIN, (db) => recordMove(db, key(), A.b1, { kind: "fill", amount: 500_000, date: today() }));
  });
  it("the shift list names the difference to owner, finance and auditor once counted, never to the till or the manager (0290)", async () => {
    const F = await fresh();
    const s = await counted(F, { sales: 80_000 });
    const of = async (p: P) => (await as(p, (db) => listShifts(db, { branchId: null }))).rows.find((r) => r.id === s.shiftId)?.difference;
    for (const p of [OWN, FIN, AUD]) expect(await of(p), p.role).toBe(0);
    for (const p of [F, MGR]) expect(await of(p), p.role).toBeNull();
    const G = await fresh();
    const open = await as(G, (db) => openShift(db, key(), { openingFloat: 0 }));
    expect((await as(OWN, (db) => listShifts(db))).rows.find((r) => r.id === open.shiftId)?.difference).toBeNull();
    expect((await as(BOWN, (db) => listShifts(db))).rows.map((r) => r.id)).not.toContain(s.shiftId);
  });
  it("two people at once, and the same press twice at once: one row", async () => {
    const F = await fresh();
    const s = await counted(F, { sales: 60_000 });
    const p = { toBank: 60_000, toPetty: 0, receivedBy: MGR.staffId, note: null };
    const k = key();
    const r = await Promise.all([why(as(F, (db) => handOver(db, k, s.shiftId, p))), why(as(F, (db) => handOver(db, k, s.shiftId, p))), why(as(MGR, (db) => handOver(db, key(), s.shiftId, p)))]);
    expect(r.filter((x) => x === "ok").length).toBeLessThanOrEqual(2);
    expect(r.every((x) => ["ok", "ERR_VERSION_CONFLICT:handed_over"].includes(x)), r.join()).toBe(true);
    expect((await h.admin.query(`select count(*)::int c from cash_moves where shift_id = $1`, [s.shiftId])).rows[0].c).toBe(1);
    const fk = key();
    const fill = () => why(as(MGR, (db) => recordMove(db, fk, null, { kind: "fill", amount: 7_000, date: today() })));
    expect(await Promise.all([fill(), fill(), fill()])).toEqual(["ok", "ok", "ok"]);
    expect((await h.admin.query(`select count(*)::int c from cash_moves where command_key = $1`, [fk])).rows[0].c).toBe(1);
    const open = (await as(FIN, (db) => pettyCash(db, { branchId: A.b1, from: today(), to: today() }))).branches.find((b) => b.id === A.b1)!.transit;
    const dep = () => why(as(MGR, (db) => recordMove(db, key(), null, { kind: "deposit", amount: open, date: today(), reference: "SLIP-88", receipt: SLIP })));
    expect((await Promise.all([dep(), dep()])).sort()).toEqual(["ERR_INVALID_INPUT:above_transit", "ok"]);
  });
  it("a locked month: the move and the difference are posted in the next open month and keep their own", async () => {
    const F = await fresh();
    const s = await counted(F, { sales: 40_000, off: -4_000 });
    await as(MGR, (db) => decideApproval(db, s.approval, true));
    const { moveId } = await as(MGR, (db) => recordMove(db, key(), null, { kind: "fill", amount: 3_000, date: today() }));
    await h.admin.query(`insert into ledger_periods (tenant_id, period, locked_by, command_key) values ($1, $2, $3, $4)`, [A.tenantId, today().slice(0, 7), FIN.staffId, `lock-${key()}`]);
    await drain();
    for (const k of [`cash_move:${moveId}`, `cash_difference:${s.shiftId}`]) {
      const e = (await h.admin.query(`select period, original_period o from journal_entries where posting_key = $1`, [k])).rows[0];
      expect(e.o).toBe(today().slice(0, 7));
      expect(e.period > e.o).toBe(true);
    }
    await agrees(A);
  });
});
