// P12 (0256): what the ledger books since rulebook 19, 81, 82, 88 and 96 — the supplier write-off with the owner's approval, the supplier credit note
// and money back from the supplier, a product handed over without a bill, the supplier's VAT. Each command: wrong role, another clinic, a double click.
// Synthetic data (MIG-2).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { MIGRATIONS_FOLDER } from "../../src/db/migrate";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { CommandError } from "../../src/lib/command";
import { handoverExceptions, handoverList, settleHandover } from "../../src/modules/accounting/ledger/ledger";
import { readRecon } from "../../src/modules/accounting/recon/report";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { recordVatInputCredit } from "../../src/modules/accounting/subledgers/subledgers";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { topUpBalance } from "../../src/modules/packages/packages";
import { publish } from "../../src/modules/catalog/catalog";
import { createDepot, transferBetweenDepots } from "../../src/modules/inventory/depots/depots";
import { saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { CHECKS, type Check, confirmSelection, handOver, prepareDispensing } from "../../src/modules/pharmacy/pharmacy";
import { applyCredit, payableOverview, recordCreditNote, recordCreditRefund, recordInvoice, requestWriteOff, reversePayable } from "../../src/modules/purchasing/payables/payables";
import { getPayable } from "../../src/modules/purchasing/rules/rules";
import { receiveFromSupplier, returnToSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { setTaxProfile } from "../../src/modules/tax/tax";
import { runOutboxBatch } from "../../src/workers/outbox";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay } from "../support/dates";
import { signGate } from "../support/gate";
import { queuedBeforeGate } from "../support/product-gate";

process.env.DEPLOY_ENV = "local";
let h: Harness;
let app: pg.Pool; let owner: pg.Pool; let worker: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "auditor", "purchasing"];
const key = () => crypto.randomUUID();
const day = wibDay;

async function tenant(name: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("PB1"), b2: await br("PB2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`lp${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Posting ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${(e as Error).message}`));
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "p12", limit: 200, leaseSeconds: 5 });
    expect(r.failed).toBe(0);
    if (r.done + r.skipped + r.failed === 0) return;
  }
}
const journal = async (k: string) => (await h.admin.query(`select a.key, l.debit::bigint d, l.credit::bigint c from journal_entries e join journal_lines l on l.entry_id = e.id
    join ledger_accounts a on a.id = l.account_id where e.posting_key = $1 order by a.key`, [k])).rows.map((x) => [x.key as string, Number(x.d), Number(x.c)]);
const balance = async (t: T, k: string) =>
  Number((await h.admin.query(`select coalesce(sum(l.debit - l.credit), 0) s from journal_lines l join ledger_accounts a on a.id = l.account_id where a.tenant_id = $1 and a.key = $2`, [t.tenantId, k])).rows[0].s);

let A: T; let B: T;
let OWN: P; let FIN: P; let FIN2: P; let PUR: P; let AUD: P; let MGR: P; let PH: P; let FO: P; let BC: P; let BFIN: P; let BOWN: P;
let item: string; let SUP: string;
beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT Posting Sintetis"); B = await tenant("PT Posting Lain");
  OWN = await person(A, "owner"); FIN = await person(A, "finance"); FIN2 = await person(A, "finance"); PUR = await person(A, "purchasing"); AUD = await person(A, "auditor"); MGR = await person(A, "manager");
  PH = await person(A, "pharmacist"); FO = await person(A, "fo_cashier"); BC = await person(A, "bc"); BFIN = await person(B, "finance"); BOWN = await person(B, "owner");
  const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: "LP-SRM" }, { name: "Serum Posting", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
  item = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "btl", storage: "ruang", highValue: false, active: true }))).itemId;
  SUP = (await as(PUR, (db) => saveSupplier(db, key(), null, { name: "PT Pemasok Posting" }))).supplierId;
}, 300_000);
afterAll(async () => {
  setKekRingForTests(undefined);
  await app?.end(); await worker?.end(); await owner?.end(); await h?.close();
});

const received = async (q: string, unitCost: number) => {
  const { receiptId } = await as(PUR, (db) => receiveFromSupplier(db, key(), A.b1, { supplierId: SUP, itemId: item, batchNo: `LP-${++n}`, expiry: day(300), quantity: q, unitCost, reason: "penerimaan" }));
  return { receiptId, batchId: (await h.admin.query(`select batch_id from supplier_receipts where id = $1`, [receiptId])).rows[0].batch_id as string };
};
// Goods worth 100.000 sent back: the supplier owes 100.000.
const returned = async () => {
  const { batchId } = await received("10", 10_000);
  return (await as(PUR, (db) => returnToSupplier(db, key(), A.b1, { supplierId: SUP, batchId, quantity: "10", reason: "damaged", note: "Retur uji posting" }))).returnId;
};
const note = (x: { amount: number; returnId?: string; invoiceId?: string }, p = FIN) => as(p, (db) => recordCreditNote(db, key(), A.b1, { supplierId: SUP, number: `NK-${++n}`, issuedOn: day(0), ...x }));
const expectation = async (r: string) => (await h.admin.query(`select id, state from supplier_credit_expectations where return_id = $1`, [r])).rows[0] as { id: string; state: string };

describe("a supplier credit that never came (rulebook 81)", () => {
  it("finance asks, nothing is written off until the owner approves; then the loss is booked once at the returning branch", async () => {
    const r = await returned();
    const k = key();
    const first = await as(FIN, (db) => requestWriteOff(db, k, r, "Pemasok sudah tutup, tidak bisa ditagih"));
    expect(first.state).toBe("pending");
    expect(await as(FIN, (db) => requestWriteOff(db, k, r, "Pemasok sudah tutup, tidak bisa ditagih"))).toEqual({ ...first, replayed: true });
    expect(await why(as(FIN, (db) => requestWriteOff(db, key(), r, "Pemasok sudah tutup, sekali lagi")))).toBe("ERR_VERSION_CONFLICT:write_off_pending");
    expect((await expectation(r)).state).toBe("expected");
    expect((await as(FIN, (db) => payableOverview(db, A.b1))).expected_credits.find((x) => x.return_id === r)?.write_off_waiting).toBe(true);
    // finance alone never writes off: not by deciding, and not with the command of before 0256
    expect(await why(as(FIN, (db) => decideApproval(db, first.approvalId, true)))).toMatch(/^ERR_APPROVER_IS_REQUESTER/);
    expect(await why(as(FIN2, (db) => decideApproval(db, first.approvalId, true)))).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
    await expect(as(FIN, (db) => db.query(`select supplier_credit_expectation_write_off($1, 'Alasan yang cukup panjang')`, [r]))).rejects.toThrow("ERR_FORBIDDEN: owner_approval_needed");
    await as(OWN, (db) => decideApproval(db, first.approvalId, true));
    await drain();
    const e = await expectation(r);
    expect(e.state).toBe("written_off");
    expect(await journal(`supplier_credit_written_off:${e.id}`)).toEqual([["bad_debt_expense", 100_000, 0], ["supplier_receivable", 0, 100_000]]);
    expect((await as(FIN, (db) => payableOverview(db, A.b1))).written_off.map((x) => x.return_id)).toContain(r);
    expect(await why(as(FIN, (db) => requestWriteOff(db, key(), r, "Pemasok sudah tutup, sekali lagi")))).toBe("ERR_VERSION_CONFLICT:expectation written_off");
  });
  it("rejected: the debt stays and can be asked again; the owner writes off alone, with a reason", async () => {
    const r = await returned();
    const { approvalId } = await as(FIN, (db) => requestWriteOff(db, key(), r, "Pemasok belum menjawab sejak lama"));
    await as(OWN, (db) => decideApproval(db, approvalId, false, "Tagih sekali lagi"));
    expect((await expectation(r)).state).toBe("expected");
    expect(await why(as(OWN, (db) => requestWriteOff(db, key(), r, "pendek")))).toBe("ERR_INVALID_INPUT:reason");
    expect((await as(OWN, (db) => requestWriteOff(db, key(), r, "Nilai kecil, tidak ditagih lagi"))).state).toBe("approved");
    await drain();
    const e = await expectation(r);
    expect(e.state).toBe("written_off");
    expect((await journal(`supplier_credit_written_off:${e.id}`)).length).toBe(2);
  });
  it("a credit note that came while the request waited stops the approval", async () => {
    const r = await returned();
    const { approvalId } = await as(FIN, (db) => requestWriteOff(db, key(), r, "Pemasok belum menjawab sejak lama"));
    await note({ amount: 100_000, returnId: r }, PUR);
    expect(await why(as(OWN, (db) => decideApproval(db, approvalId, true)))).toBe("ERR_VERSION_CONFLICT:expectation received");
    await as(OWN, (db) => decideApproval(db, approvalId, false, "Nota kredit sudah datang"));
    expect((await expectation(r)).state).toBe("received");
  });
  it("other roles and another clinic are refused", async () => {
    const r = await returned();
    for (const p of [PUR, MGR, AUD, FO]) expect(await why(as(p, (db) => requestWriteOff(db, key(), r, "Alasan yang cukup panjang"))), p.role).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [BFIN, BOWN]) expect(await why(as(p, (db) => requestWriteOff(db, key(), r, "Alasan yang cukup panjang"))), p.role).toMatch(/^ERR_NOT_FOUND/);
    expect((await as(BFIN, (db) => db.query(`select 1 from supplier_write_off_requests`))).rowCount).toBe(0);
    expect((await as(FO, (db) => db.query(`select 1 from supplier_write_off_requests`))).rowCount).toBe(0);
  });
});

describe("a supplier credit note (rulebook 82)", () => {
  it("the difference from the goods returned goes to the price difference at once, both ways; the same value posts nothing", async () => {
    const [more, less, same] = [await returned(), await returned(), await returned()];
    const a = await note({ amount: 110_000, returnId: more }); const b = await note({ amount: 90_000, returnId: less }); const c = await note({ amount: 100_000, returnId: same });
    await drain();
    expect(await journal(`supplier_credit_noted:${a.creditNoteId}`)).toEqual([["purchase_price_variance", 0, 10_000], ["supplier_receivable", 10_000, 0]]);
    expect(await journal(`supplier_credit_noted:${b.creditNoteId}`)).toEqual([["purchase_price_variance", 10_000, 0], ["supplier_receivable", 0, 10_000]]);
    expect(await journal(`supplier_credit_noted:${c.creditNoteId}`)).toEqual([]);
  });
  it("a price correction without a return creates the debt first; taken back, its entry is mirrored", async () => {
    const { receiptId } = await received("5", 10_000);
    const { invoiceId } = await as(PUR, (db) => recordInvoice(db, key(), A.b1, { supplierId: SUP, number: `INV-${++n}`, invoiceDate: day(0), lines: [{ receiptId }] }));
    const { creditNoteId } = await note({ amount: 7_000, invoiceId });
    await drain();
    expect(await journal(`supplier_credit_noted:${creditNoteId}`)).toEqual([["purchase_price_variance", 0, 7_000], ["supplier_receivable", 7_000, 0]]);
    await as(FIN, (db) => reversePayable(db, key(), "credit_note", creditNoteId, "Nota salah nomor"));
    await drain();
    expect(await journal(`supplier_credit_note_reversed:${creditNoteId}`)).toEqual([["purchase_price_variance", 7_000, 0], ["supplier_receivable", 0, 7_000]]);
  });
  it("a late credit on a written-off return takes the loss back, up to what was written off; finance only", async () => {
    const r = await returned();
    await as(OWN, (db) => requestWriteOff(db, key(), r, "Nilai kecil, tidak ditagih lagi"));
    await drain();
    const loss = await balance(A, "bad_debt_expense");
    expect(await why(note({ amount: 120_000, returnId: r }, PUR))).toBe("ERR_FORBIDDEN:written_off_finance");
    const { creditNoteId } = await note({ amount: 120_000, returnId: r });
    await drain();
    expect(await journal(`supplier_credit_noted:${creditNoteId}`)).toEqual([["bad_debt_expense", 0, 100_000], ["purchase_price_variance", 0, 20_000], ["supplier_receivable", 120_000, 0]]);
    expect(await balance(A, "bad_debt_expense")).toBe(loss - 100_000);
    expect((await expectation(r)).state).toBe("written_off"); // the history stays
    expect(await why(note({ amount: 1_000, returnId: r }))).toBe("ERR_VERSION_CONFLICT:expectation received");
  });
  it("a note taken back frees its return for the right note", async () => {
    const r = await returned();
    const first = await note({ amount: 90_000, returnId: r });
    await as(FIN, (db) => reversePayable(db, key(), "credit_note", first.creditNoteId, "Nota salah nomor"));
    expect((await expectation(r)).state).toBe("expected");
    const second = await note({ amount: 100_000, returnId: r });
    await drain();
    expect(await journal(`supplier_credit_noted:${second.creditNoteId}`)).toEqual([]);
    expect(await journal(`supplier_credit_note_reversed:${first.creditNoteId}`)).toEqual([["purchase_price_variance", 0, 10_000], ["supplier_receivable", 10_000, 0]]);
  });
  it("a return given up before the write-off had a journal: a late note clears the goods still on the books, no gain is shown; after the official start the loss is in the opening and is taken back", async () => {
    const r = await returned();
    await drain();
    await h.admin.query(`update supplier_credit_expectations set state = 'written_off', closed_reason = 'Cara lama', closed_by = $2, closed_as = 'finance', closed_at = clock_timestamp() where return_id = $1`, [r, FIN.staffId]);
    const { creditNoteId } = await note({ amount: 120_000, returnId: r });
    const entry = `supplier_credit_noted:${creditNoteId}`;
    await h.admin.query("begin");
    try {
      const f = (await h.admin.query(`insert into ledger_opening_drafts (tenant_id, starts_on, lines, digest, source_note, command_key, prepared_by)
        values ($1, date_trunc('month', now())::date, '[]', repeat('a', 64), 'Saldo awal uji ulasan', 'opening-review-1', $2) returning id`, [A.tenantId, FIN.staffId])).rows[0].id;
      await h.admin.query(`insert into ledger_activations (tenant_id, map_version, starts_on, opening_draft_id, activated_by, command_key) values ($1, ledger_map_version(), date_trunc('month', now())::date, $2, $3, 'start-review-1')`, [A.tenantId, f, OWN.staffId]);
      await h.admin.query(`select ledger_rule_supplier_credit_note($1, $2, null)`, [A.tenantId, creditNoteId]);
      expect(await journal(entry)).toEqual([["bad_debt_expense", 0, 100_000], ["purchase_price_variance", 0, 20_000], ["supplier_receivable", 120_000, 0]]);
    } finally { await h.admin.query("rollback"); }
    await drain();
    expect(await journal(entry)).toEqual([["purchase_price_variance", 0, 20_000], ["supplier_receivable", 20_000, 0]]);
  });
  it("a note taken back before 0256 left its return closed: the repair opens it again, once, and touches no other return", async () => {
    const [r, live] = [await returned(), await returned()];
    const old = await note({ amount: 90_000, returnId: r });
    await note({ amount: 100_000, returnId: live });
    await as(FIN, (db) => reversePayable(db, key(), "credit_note", old.creditNoteId, "Nota salah nomor"));
    await h.admin.query("alter table supplier_credit_expectations disable trigger supplier_credit_expectations_guard");
    try { await h.admin.query(`update supplier_credit_expectations set state = 'received', credit_note_id = $2, closed_by = $3, closed_as = 'finance', closed_at = now() where return_id = $1`, [r, old.creditNoteId, FIN.staffId]); }
    finally { await h.admin.query("alter table supplier_credit_expectations enable always trigger supplier_credit_expectations_guard"); }
    expect(await why(note({ amount: 100_000, returnId: r }))).toBe("ERR_VERSION_CONFLICT:expectation received");
    const sql = readFileSync(join(MIGRATIONS_FOLDER, readdirSync(MIGRATIONS_FOLDER).find((f) => f.endsWith("_ledger_postings_repairs.sql"))!), "utf8");
    const repair = sql.split("--> statement-breakpoint").find((x) => x.includes("UPDATE public.supplier_credit_expectations"))!;
    expect((await h.admin.query(repair)).rowCount).toBe(1);
    expect((await h.admin.query(repair)).rowCount).toBe(0);
    expect([(await expectation(r)).state, (await expectation(live)).state]).toEqual(["expected", "received"]);
    await note({ amount: 100_000, returnId: r });
  });
  it("money back from the supplier is a bank receipt on the note: never above what is left, once, and can be taken back", async () => {
    const r = await returned();
    const { creditNoteId } = await note({ amount: 100_000, returnId: r });
    const back = (amount: number, k = key(), p = FIN) => as(p, (db) => recordCreditRefund(db, k, creditNoteId, { amount, receivedOn: day(0), reference: "TRF-77" }));
    const k = key();
    const debt = async () => { const x = (await as(FIN, (db) => payableOverview(db, A.b1))).balances.find((y) => y.supplier_id === SUP)!; return [x.applied_credits, x.open_payable, x.net_balance].map(Number); };
    const [applied, open, net] = await debt();
    const { refundId } = await back(60_000, k);
    expect(await back(60_000, k)).toEqual({ refundId, replayed: true });
    expect(await debt()).toEqual([applied, open, net]); // money back pays no invoice: what the clinic owes stays
    expect(await why(back(40_001))).toBe("ERR_VERSION_CONFLICT:above_available");
    for (const p of [PUR, OWN, AUD, FO]) expect(await why(back(1_000, key(), p)), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(back(1_000, key(), BFIN))).toMatch(/^ERR_NOT_FOUND/);
    await drain();
    expect(await journal(`supplier_credit_refunded:${refundId}`)).toEqual([["bank", 60_000, 0], ["supplier_receivable", 0, 60_000]]);
    expect(Number((await h.admin.query(`select sum(amount) s from subledger_movements($1) where source_id = $2`, [A.tenantId, refundId])).rows[0].s)).toBe(60_000);
    // the rest is deducted from an invoice, and nothing is left
    const { receiptId } = await received("4", 10_000);
    const { invoiceId } = await as(PUR, (db) => recordInvoice(db, key(), A.b1, { supplierId: SUP, number: `INV-${++n}`, invoiceDate: day(0), lines: [{ receiptId }] }));
    expect((await as(FIN, (db) => applyCredit(db, key(), creditNoteId, invoiceId))).applied).toBe(40_000);
    expect(await why(as(FIN, (db) => reversePayable(db, key(), "credit_note", creditNoteId, "Nota salah nomor")))).toBe("ERR_VERSION_CONFLICT:credit_refunded");
    await as(FIN, (db) => reversePayable(db, key(), "credit_refund", refundId, "Transfer dibatalkan bank"));
    expect(await why(as(FIN, (db) => reversePayable(db, key(), "credit_refund", refundId, "Lagi")))).toBe("ERR_VERSION_CONFLICT:refund reversed");
    await drain();
    expect(await journal(`supplier_credit_refund_reversed:${refundId}`)).toEqual([["bank", 0, 60_000], ["supplier_receivable", 60_000, 0]]);
    expect(Number((await h.admin.query(`select available_amount a from supplier_credit_notes where id = $1`, [creditNoteId])).rows[0].a)).toBe(60_000);
    expect(await debt()).toEqual([applied + 40_000, open, net]); // a new invoice of 40,000, paid by the 40,000 applied
  });
});

describe("the supplier's VAT (rulebook 96)", () => {
  const TAX = { number: "0100012600000001", date: day(0) };
  const invoiced = async (amount: number, tax: Parameters<typeof recordInvoice>[3]["tax"]) => {
    const { receiptId } = await received("10", amount / 10);
    return as(PUR, (db) => recordInvoice(db, key(), A.b1, { supplierId: SUP, number: `INV-${++n}`, invoiceDate: day(0), lines: [{ receiptId, amount }], tax }));
  };
  const detail = (id: string, p = FIN) => as(p, (db) => getPayable(db, id));
  it("VAT under the lines is owed to the supplier and is cost; VAT inside the prices changes no total; a number and date come together", async () => {
    const under = await invoiced(1_000_000, { amount: 110_000, included: false });
    const inside = await invoiced(1_110_000, { amount: 110_000, included: true, ...TAX });
    await drain();
    expect(await journal(`supplier_invoice:${under.invoiceId}`)).toEqual([["accounts_payable", 0, 1_110_000], ["grni", 1_000_000, 0], ["purchase_price_variance", 110_000, 0]]);
    expect(await journal(`supplier_invoice:${inside.invoiceId}`)).toEqual([["accounts_payable", 0, 1_110_000], ["grni", 1_110_000, 0]]);
    expect((await detail(under.invoiceId)).tax).toEqual({ amount: 110_000, included: false, number: null, date: null, credited: 0, can_credit: false });
    expect(await why(invoiced(1_000_000, { amount: 1_000_000, included: false }))).toBe("ERR_INVALID_INPUT:tax");
    expect(await why(invoiced(1_000_000, { amount: 110_000, included: false, number: TAX.number }))).toBe("ERR_INVALID_INPUT:tax");
    expect(await why(invoiced(1_000_000, { amount: 0, included: false }))).toBe("ERR_INVALID_INPUT:tax");
  });
  it("no credit before the registration as PKP; afterwards it moves from cost to input VAT, never above the invoice; the invoice cannot be reversed under it", async () => {
    const { invoiceId } = await invoiced(1_000_000, { amount: 110_000, included: false, ...TAX });
    const untaxed = await invoiced(1_000_000, { amount: 110_000, included: false });
    const credit = (amount: number, id = invoiceId, k = key(), p = FIN, reason?: string) =>
      as(p, (db) => recordVatInputCredit(db, k, { taxPeriod: day(0).slice(0, 7), amount, date: day(0), reference: TAX.number, supplierInvoiceId: id, reason }));
    expect(await why(credit(110_000))).toBe("ERR_NOT_AVAILABLE:not_pkp");
    await signGate(as, "tax_advice", FIN, OWN);
    await h.admin.query("alter table tax_profile_changes disable trigger tax_profile_changes_guard");
    await h.admin.query("alter table tenants disable trigger tenants_tax_guard");
    await as(OWN, (db) => setTaxProfile(db, key(), { isPkp: true, pkpEffectiveFrom: day(1), npwp: "012345678901234", reason: "PKP" }));
    await h.admin.query(`update tax_profile_changes set pkp_effective_from = $2, changed_at = now() - interval '2 days' where tenant_id = $1`, [A.tenantId, day(-1)]);
    await h.admin.query(`update tenants set pkp_effective_from = $2 where id = $1`, [A.tenantId, day(-1)]);
    await h.admin.query("alter table tax_profile_changes enable always trigger tax_profile_changes_guard");
    await h.admin.query("alter table tenants enable always trigger tenants_tax_guard");
    expect((await detail(invoiceId)).tax).toMatchObject({ credited: 0, can_credit: true });
    expect((await detail(invoiceId, PUR)).tax).toMatchObject({ can_credit: false });
    expect(await why(credit(110_000, untaxed.invoiceId))).toBe("ERR_INVALID_INPUT:no_tax_invoice");
    expect(await why(credit(110_001))).toBe("ERR_INVALID_INPUT:above_invoice_vat");
    for (const p of [PUR, OWN, AUD]) expect(await why(credit(110_000, invoiceId, key(), p)), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(credit(110_000, invoiceId, key(), BFIN))).toMatch(/^ERR_/);
    const k = key();
    const { id } = await credit(110_000, invoiceId, k);
    expect(await credit(110_000, invoiceId, k)).toEqual({ id, replayed: true });
    expect(await why(credit(1))).toBe("ERR_INVALID_INPUT:above_invoice_vat");
    await drain();
    expect(await journal(`vat_input:${id}`)).toEqual([["purchase_price_variance", 0, 110_000], ["vat_input", 110_000, 0]]);
    expect(await why(as(PUR, (db) => reversePayable(db, key(), "invoice", invoiceId, "Salah faktur")))).toBe("ERR_VERSION_CONFLICT:input_vat_credited");
    const back = await credit(-110_000, invoiceId, key(), FIN, "Faktur pajak dibatalkan pemasok");
    await drain();
    expect(await journal(`vat_input:${back.id}`)).toEqual([["purchase_price_variance", 110_000, 0], ["vat_input", 0, 110_000]]);
    await as(PUR, (db) => reversePayable(db, key(), "invoice", invoiceId, "Salah faktur"));
  });
});

describe("a product handed over without a bill (rulebook 88)", () => {
  let serum: { itemId: string; versionId: string }; let depot: string;
  const all = Object.fromEntries(CHECKS.map((c) => [c, true])) as Record<Check, boolean>;
  const period = () => ({ from: `${day(0).slice(0, 8)}01`, to: day(0) });
  beforeAll(async () => {
    serum = await as(OWN, (db) => publish(db, { kind: "product", code: "LP-JUAL" }, { name: "Serum Jual Posting", tax_category: "exempt_medical", tax_basis: "Barang", normal_price: 300_000 } as never, "Produk"));
    const st = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: serum.itemId, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId;
    const r = await as(PUR, (db) => receiveFromSupplier(db, key(), A.b1, { supplierId: SUP, itemId: st, batchNo: "LP-J1", expiry: "2030-01-01", quantity: "50", unitCost: 100_000, reason: "penerimaan" }));
    const batchId = (await h.admin.query(`select batch_id from supplier_receipts where id = $1`, [r.receiptId])).rows[0].batch_id as string;
    depot = (await as(PH, (db) => createDepot(db, key(), { branchId: null, name: "Apotek Posting", kind: "apotek" }))).depotId;
    const from = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [A.b1])).rows[0].id as string;
    await as(PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: from, toDepotId: depot, lines: [{ batchId, quantity: "50" }] }));
  }, 120_000);
  const handed = async (quantity = "1") => {
    const id = crypto.randomUUID().replace(/-/g, "");
    const pid = (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Posting Rahasia', '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2, $5, 'fo_cashier') returning id`,
      [A.tenantId, A.b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), FO.staffId])).rows[0].id as string;
    const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [A.tenantId, A.b1, pid, FO.staffId])).rows[0].id as string;
    await as(BC, (db) => confirmSelection(db, key(), v, { items: [{ catalogVersionId: serum.versionId, quantity }] }));
    const x = (await h.admin.query(`select si.id, d.id d from selection_items si join dispensings d on d.selection_item_id = si.id where si.visit_id = $1`, [v])).rows[0] as { id: string; d: string };
    await queuedBeforeGate(h.admin, x.d);
    await as(PH, (db) => prepareDispensing(db, key(), x.d, depot));
    await as(PH, (db) => handOver(db, key(), x.d, { checks: all }));
    return { pid, v, selection: x.id, d: x.d };
  };
  const close = (v: string) => h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by, payment = 'done', dispensing = 'done' where id = $1`, [v]);
  const list = (p = FIN) => as(p, (db) => handoverList(db, period()));
  const settle = (dispensingId: string, cause: Parameters<typeof settleHandover>[2]["cause"], lineId: string | null = null, k = key(), p = FIN) =>
    as(p, (db) => settleHandover(db, k, { dispensingId, cause, note: "Diperiksa dari nota tangan kasir", lineId }));
  const bill = async (s: { pid: string; v: string }, selectionItemId?: string) => {
    const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: s.pid, visitId: s.v }));
    await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum.itemId, quantity: 1, selectionItemId }]));
    return (await h.admin.query(`select id from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0].id as string;
  };

  it("billed without its link: attached to the unused line of the same patient and product; one cost entry tied to the hand-over; off the open list, kept in the history", async () => {
    const s = await handed(); const other = await handed();
    const line = await bill(s); const wrong = await bill(other);
    const before = await as(FIN, (db) => handoverExceptions(db, period()));
    const row = (await list()).open.find((x) => x.dispensing_id === s.d)!;
    expect(row).toMatchObject({ name: "Serum Jual Posting", cost: 100_000, visit_open: true, waiting: false });
    expect(row.lines.map((l) => l.line_id)).toEqual([line]);
    expect(JSON.stringify(await list())).not.toContain("Rahasia");
    expect(await why(settle(s.d, "billed_unlinked", wrong))).toBe("ERR_INVALID_INPUT:bill_line");
    expect(await why(settle(s.d, "billed_unlinked"))).toBe("ERR_INVALID_INPUT:settlement");
    const k = key();
    const done = await settle(s.d, "billed_unlinked", line, k);
    expect(done.state).toBe("posted");
    expect(await settle(s.d, "billed_unlinked", line, k)).toEqual({ ...done, replayed: true });
    expect(await why(settle(s.d, "billed_unlinked", line))).toBe("ERR_VERSION_CONFLICT:already_settled");
    await drain();
    expect(await journal(`handover_settled:${done.settlementId}`)).toEqual([["cogs", 100_000, 0], ["inventory", 0, 100_000]]);
    expect((await as(FIN, (db) => handoverExceptions(db, period()))).unlinked).toBe(before.unlinked - 1);
    const recon = (await as(FIN, (db) => readRecon(db, period()))).exceptions.reduce((x, e) => x + e.unlinked + e.fractional, 0);
    expect(recon, "Rekonsiliasi counts what Produk Belum Ditagih still lists").toBe((await list()).open.length);
    const after = await list(AUD);
    expect(after.can_settle).toBe(false);
    expect(after.open.map((x) => x.dispensing_id)).not.toContain(s.d);
    expect(after.settled.find((x) => x.dispensing_id === s.d)).toMatchObject({ cause: "billed_unlinked", cost: 100_000 });
  });
  it("never billed: refused while the visit is open (bill it), then booked as cost; billed later, the cost is not booked again", async () => {
    const s = await handed();
    expect(await why(settle(s.d, "never_billed"))).toBe("ERR_VERSION_CONFLICT:visit_open");
    await close(s.v);
    await settle(s.d, "never_billed");
    await drain();
    expect(Number((await h.admin.query(`select count(*) c from journal_entries where source_id = $1 and event = 'HandoverSettled'`, [s.d])).rows[0].c)).toBe(1);
  });
  it("a part of a unit: only a broken quantity", async () => {
    const [whole, part] = [await handed("1"), await handed("0.5")];
    expect(await why(settle(whole.d, "partial_unit"))).toBe("ERR_INVALID_INPUT:whole_units");
    const { settlementId } = await settle(part.d, "partial_unit");
    await drain();
    expect(await journal(`handover_settled:${settlementId}`)).toEqual([["cogs", 50_000, 0], ["inventory", 0, 50_000]]);
  });
  it("given free or lost needs a second person: the owner decides, then it is waste; billed in between, the approval is refused", async () => {
    const [free, late] = [await handed(), await handed()];
    const asked = await settle(free.d, "free_or_lost");
    expect(asked.state).toBe("pending");
    expect((await list()).open.find((x) => x.dispensing_id === free.d)?.waiting).toBe(true);
    expect(await why(as(FIN, (db) => decideApproval(db, asked.approvalId!, true)))).toMatch(/^ERR_APPROVER_IS_REQUESTER/);
    expect(await why(as(FIN2, (db) => decideApproval(db, asked.approvalId!, true)))).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
    await as(OWN, (db) => decideApproval(db, asked.approvalId!, true));
    await drain();
    expect(await journal(`handover_settled:${asked.settlementId}`)).toEqual([["inventory", 0, 100_000], ["waste_expense", 100_000, 0]]);
    const second = await settle(late.d, "free_or_lost");
    await bill(late, late.selection);
    expect(await why(as(OWN, (db) => decideApproval(db, second.approvalId!, true)))).toBe("ERR_VERSION_CONFLICT:already_billed");
    await as(OWN, (db) => decideApproval(db, second.approvalId!, false, "Sudah ditagih"));
    expect(await why(settle(late.d, "never_billed"))).toBe("ERR_VERSION_CONFLICT:already_billed");
  });
  it("other roles and another clinic are refused", async () => {
    const s = await handed();
    for (const p of [OWN, AUD, PUR, MGR, FO, PH]) expect(await why(settle(s.d, "free_or_lost", null, key(), p)), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(settle(s.d, "free_or_lost", null, key(), BFIN))).toMatch(/^ERR_NOT_FOUND/);
    for (const p of [PUR, MGR, FO, PH]) expect(await why(list(p)), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await list(BFIN)).toMatchObject({ open: [], settled: [] });
    expect(await why(as(FIN, (db) => handoverList(db, { ...period(), branchId: B.b1 })))).toMatch(/^ERR_NOT_FOUND/);
  });
});

describe("the lists the opening entry is held against (0261)", () => {
  it("after everything above, stock and supplier journals equal their detailed lists", async () => {
    await drain();
    expect((await h.admin.query(`select * from ledger_opening_differences($1)`, [A.tenantId])).rows).toEqual([]);
  });
});

describe("a balance paid in at one branch and used at another (rulebook 75)", () => {
  it("passes through money between branches, oldest money first, per branch as the lists say; at its own branch nothing crosses", async () => {
    const C = await tenant("PT Posting Saldo");
    const [own, ph, fo1, fo2] = [await person(C, "owner"), await person(C, "pharmacist"), await person(C, "fo_cashier"), await person(C, "fo_cashier", C.b2)];
    const serum = await as(own, (db) => publish(db, { kind: "product", code: "LP-SLD" }, { name: "Serum Saldo", tax_category: "exempt_medical", tax_basis: "Barang", normal_price: 100_000 } as never, "Produk"));
    await as(ph, (db) => saveItem(db, key(), null, { catalogItemId: serum.itemId, unit: "btl", storage: "ruang", highValue: false, active: true }));
    const id = key().replace(/-/g, "");
    const pid = (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Saldo Sintetis', '1990-01-01', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`,
      [C.tenantId, C.b1, fo1.staffId, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
    const fill = (p: P, amount: number) => as(p, (db) => topUpBalance(db, key(), pid, null, { method: "cash", amount, cashTendered: amount }));
    const use = async (p: P, quantity: number) => {
      const { invoiceId } = await as(p, (db) => openKasirInvoice(db, key(), { patientId: pid }));
      await as(p, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum.itemId, quantity }]));
      await as(p, (db) => receivePayment(db, key(), invoiceId, [{ method: "balance", amount: quantity * 100_000 }]));
      await drain();
      return (await h.admin.query(`select 'balance_crossed:' || b.id k from balance_entries b join payments y on y.id = b.payment_id where y.invoice_id = $1`, [invoiceId])).rows[0].k as string;
    };
    await fill(fo1, 150_000); await fill(fo2, 250_000);
    // 200.000 at branch 2: 150.000 was paid in at branch 1, 50.000 at branch 2 itself
    const first = await use(fo2, 2);
    expect((await journal(first)).sort()).toEqual([["inter_branch_clearing", 0, 150_000], ["inter_branch_clearing", 150_000, 0], ["liability_patient_balance", 0, 150_000], ["liability_patient_balance", 150_000, 0]]);
    // 100.000 at branch 2, all of it branch 2's own money
    expect(await journal(await use(fo2, 1))).toEqual([]);
    // 100.000 at branch 1, paid in at branch 2
    expect(await journal(await use(fo1, 1))).toHaveLength(4);
    const books = (await h.admin.query(`select a.key, l.branch_id b, sum(l.credit - l.debit)::int s from journal_lines l join ledger_accounts a on a.id = l.account_id
      where a.tenant_id = $1 and a.key in ('liability_patient_balance', 'inter_branch_clearing') group by 1, 2 having sum(l.credit - l.debit) <> 0 order by 1, 2`, [C.tenantId])).rows;
    const lists = (await h.admin.query(`select case ledger when 'patient_balance' then 'liability_patient_balance' else 'inter_branch_clearing' end key, branch_id b, sum(amount)::int s from subledger_movements($1)
      where ledger in ('patient_balance', 'inter_branch') group by 1, 2 having sum(amount) <> 0 order by 1, 2`, [C.tenantId])).rows;
    expect(books).toEqual(lists);
    expect(Object.fromEntries(books.map((x) => [`${x.key} ${x.b === C.b1 ? "b1" : "b2"}`, x.s]))).toEqual({ "inter_branch_clearing b1": 50_000, "inter_branch_clearing b2": -50_000 }); // two ids of one millisecond have no fixed order
    expect((await h.admin.query(`select e.id from journal_entries e join journal_lines l on l.entry_id = e.id where e.tenant_id = $1 group by e.id, l.branch_id having sum(l.debit) <> sum(l.credit)`, [C.tenantId])).rows).toEqual([]);
  });
});
