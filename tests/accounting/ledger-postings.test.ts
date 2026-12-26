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
import { cancelPayment } from "../../src/modules/cashier/corrections/corrections";
import { issueKasirInvoice, openKasirInvoice, receivePayment, requestVoid } from "../../src/modules/cashier/kasir/kasir";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { topUpBalance } from "../../src/modules/packages/packages";
import { publish } from "../../src/modules/catalog/catalog";
import { createDepot, transferBetweenDepots } from "../../src/modules/inventory/depots/depots";
import { saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { CHECKS, type Check, confirmSelection, prepareDispensing } from "../../src/modules/pharmacy/pharmacy";
import { handOver } from "../support/hand-over";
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
  const handed = async (quantity = "1", times = 1, give = true) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    const pid = (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Posting Rahasia', '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2, $5, 'fo_cashier') returning id`,
      [A.tenantId, A.b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), FO.staffId])).rows[0].id as string;
    const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [A.tenantId, A.b1, pid, FO.staffId])).rows[0].id as string;
    await as(BC, (db) => confirmSelection(db, key(), v, { items: Array.from({ length: times }, () => ({ catalogVersionId: serum.versionId, quantity })) }));
    const x = (await h.admin.query(`select si.id, d.id d from selection_items si join dispensings d on d.selection_item_id = si.id where si.visit_id = $1`, [v])).rows[0] as { id: string; d: string };
    if (!give) return { pid, v, selection: x.id, d: x.d };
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
  // 0639: K2, the journal and the reconciliation of one hand-over
  const seen = async (d: string) => {
    await drain();
    const [k2, revenue] = await Promise.all([
      h.admin.query(`select amount::int n from kpi_k2_facts($1) where source_id = $2`, [A.tenantId, d]),
      h.admin.query(`select l.credit::int - l.debit::int n from journal_entries e join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id where e.tenant_id = $1 and e.source_id = $2 and a.key = 'revenue_product'`, [A.tenantId, d])]);
    return [k2.rows.map((x) => x.n), revenue.rows.map((x) => x.n), (await as(FIN, (db) => readRecon(db, period()))).items.filter((i) => i.ref.id === d).map((i) => [i.kind, i.difference])];
  };
  it("billed without its link: no sale is guessed; when finance names the line the sale follows, once, on the day of the hand-over", async () => {
    const s = await handed();
    expect(await seen(s.d)).toEqual([[], [], []]);
    const line = await bill(s);
    expect(await seen(s.d), "paid work the books do not have yet").toEqual([[300_000], [], [["missing", 300_000]]]);
    const { settlementId } = await settle(s.d, "billed_unlinked", line);
    const waits = (await as(FIN, (db) => readRecon(db, period()))).items.filter((i) => i.ref.id === s.d).map((i) => i.kind);
    expect(waits).toEqual(["queued"]);
    expect(await seen(s.d)).toEqual([[300_000], [300_000], []]);
    expect(await journal(`product_handed:${s.d}:${line}`)).toEqual([["liability_paid_not_delivered", 300_000, 0], ["revenue_product", 0, 300_000]]);
    expect(await journal(`handover_settled:${settlementId}`)).toEqual([["cogs", 100_000, 0], ["inventory", 0, 100_000]]);
    // told again (as 0639 does for the settlements of before): nothing twice
    await h.admin.query(`insert into domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, payload) values ($1, $2, 'HandoverSettled', 'handover_settlement', $3::uuid, jsonb_build_object('settlement_id', $3::uuid))`, [A.tenantId, A.b1, settlementId]);
    expect(await seen(s.d)).toEqual([[300_000], [300_000], []]);
  });
  // the outside review of 0639: which bill line one hand-over earns
  it("settled on a line and billed again on a linked line: one bottle is one sale, in the books and in K2", async () => {
    const s = await handed();
    const first = await bill(s);
    await settle(s.d, "billed_unlinked", first);
    await drain();
    await bill(s, s.selection);
    expect(await seen(s.d)).toEqual([[300_000], [300_000], []]);
    // the linked bill first: finance is refused, and it stays one sale
    const t = await handed();
    const loose = await bill(t); await bill(t, t.selection);
    expect(await why(settle(t.d, "billed_unlinked", loose))).toBe("ERR_VERSION_CONFLICT:already_billed");
    expect(await seen(t.d)).toEqual([[300_000], [300_000], []]);
  });
  // 0639: [day from today, amount] of K2, of the sale in the journal and of the stock cost in the journal
  const perDay = async (d: string) => {
    await drain();
    const today = `(now() at time zone 'Asia/Jakarta')::date`;
    const days = async (sql: string) => (await h.admin.query(sql, [A.tenantId, d])).rows.map((x) => [x.d, x.n]);
    const booked = (account: string) => days(`select e.business_date - ${today} d, sum(l.credit - l.debit)::int n from journal_entries e left join journal_entries o on o.id = e.reverses_entry_id join journal_lines l on l.entry_id = e.id
      join ledger_accounts a on a.id = l.account_id where e.tenant_id = $1 and coalesce(o.source_id, e.source_id) = $2 and a.key = '${account}' group by 1 having sum(l.credit - l.debit) <> 0 order by 1`);
    return { k2: await days(`select day - ${today} d, sum(amount)::int n from kpi_k2_facts($1) where source_id = $2 group by 1 having sum(amount) <> 0 order by 1`), sale: await booked("revenue_product"), cost: await booked("cogs") };
  };
  const eachDay = async (d: string) => {
    for (const [from, to] of [[-1, -1], [0, 0], [-1, 0]]) expect((await as(FIN, (db) => readRecon(db, { from: day(from), to: day(to) }))).items.filter((i) => i.ref.id === d).map((i) => [i.kind, i.difference]), `${from}..${to}`).toEqual([]);
  };
  // the hand-over and its entries one day back
  const back = async (d: string) => {
    const c = await owner.connect();
    try {
      await c.query("begin");
      await c.query("alter table dispensings disable trigger dispensings_guard"); await c.query("alter table journal_entries disable trigger journal_entries_append_only");
      await c.query("update dispensings set handed_at = handed_at - interval '1 day' where id = $1", [d]);
      await c.query("update journal_entries set business_date = business_date - 1 where tenant_id = $1 and source_id = $2", [A.tenantId, d]);
      await c.query("set constraints all immediate");
      await c.query("alter table journal_entries enable always trigger journal_entries_append_only"); await c.query("alter table dispensings enable always trigger dispensings_guard");
      await c.query("commit");
    } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
  };
  const voidBill = async (line: string) => {
    const inv = (await h.admin.query(`select invoice_id i from invoice_lines where id = $1`, [line])).rows[0].i as string;
    await as(FO, (db) => requestVoid(db, key(), inv, "Salah tagih"));
    const a = (await h.admin.query(`select id from approvals where type = 'invoice_void' and subject_id = $1 and state = 'pending'`, [inv])).rows[0].id as string;
    await as(OWN, (db) => decideApproval(db, a, true));
  };
  it("a product bill voided after the hand-over, on the same day and on a later one, by its link or by the line finance named: each day as the journal has it; billed again, one sale and one cost remain", async () => {
    for (const later of [false, true]) for (const named of [false, true]) {
      const s = await handed();
      const line = await bill(s, named ? undefined : s.selection);
      if (named) await settle(s.d, "billed_unlinked", line);
      await drain();
      if (later) await back(s.d);
      const [d0, one] = [later ? -1 : 0, 300_000];
      const cost = named ? [[d0, -100_000]] : [];
      expect(await perDay(s.d)).toEqual({ k2: [[d0, one]], sale: [[d0, one]], cost: [[d0, -100_000]] });
      await voidBill(line);
      const after = later ? [[-1, one], [0, -one]] : [];
      expect(await perDay(s.d), `later ${later}, named ${named}`).toEqual({ k2: after, sale: after, cost: named ? cost : later ? [[-1, -100_000], [0, 100_000]] : [] });
      await eachDay(s.d);
      await bill(s, s.selection);
      const again = later ? [[-1, 2 * one], [0, -one]] : [[0, one]];
      expect(await perDay(s.d)).toEqual({ k2: again, sale: again, cost: named ? cost : later ? [[-1, -200_000], [0, 100_000]] : [[0, -100_000]] });
      await eachDay(s.d);
    }
  });
  it("the bill finance named is voided before the settlement was posted: the sale is booked and taken back, each on its day", async () => {
    const s = await handed();
    const line = await bill(s);
    await drain();
    await back(s.d);
    await settle(s.d, "billed_unlinked", line);
    await voidBill(line);
    expect(await perDay(s.d)).toMatchObject({ k2: [[-1, 300_000], [0, -300_000]], sale: [[-1, 300_000], [0, -300_000]] });
    await eachDay(s.d);
  });
  it("a line finance named is voided while a linked bill beside it stands: the sale goes on under that bill, the cost stays one", async () => {
    const s = await handed();
    const first = await bill(s);
    await settle(s.d, "billed_unlinked", first);
    await drain(); await back(s.d);
    await bill(s, s.selection);
    await drain(); // told while the named line still holds the sale
    await voidBill(first);
    const days = [[-1, 600_000], [0, -300_000]];
    expect(await perDay(s.d)).toEqual({ k2: days, sale: days, cost: [[-1, -100_000]] });
    await eachDay(s.d);
  });
  it("the linked bill beside it is voided while the named line holds the sale: nothing is booked for it", async () => {
    const s = await handed();
    await settle(s.d, "billed_unlinked", await bill(s));
    await drain(); await back(s.d);
    const extra = await bill(s, s.selection);
    await drain();
    await voidBill(extra);
    expect(await perDay(s.d)).toEqual({ k2: [[-1, 300_000]], sale: [[-1, 300_000]], cost: [[-1, -100_000]] });
    await eachDay(s.d);
  });
  // the closing review: a hand-over of today (billed by hand, paid, then given) and finance names a free line of the same product that stands on another bill of the patient
  it.each([["of another visit", true], ["without a visit", false]] as const)("finance names a line on a bill %s: the cost only, in the books and in K2, also when that bill is voided on a later day; its own visit cannot be billed for it again", async (_, visit) => {
    const s = await handed("1", 1, false);
    const paid = await bill(s);
    const invoiceId = (await h.admin.query(`select invoice_id i from invoice_lines where id = $1`, [paid])).rows[0].i as string;
    await as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 300_000, cashTendered: 300_000 }]));
    await as(PH, (db) => prepareDispensing(db, key(), s.d, depot));
    await as(PH, (db) => handOver(db, key(), s.d, { checks: all }));
    if (visit) await close(s.v);
    const v = visit ? (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [A.tenantId, A.b1, s.pid, FO.staffId])).rows[0].id as string : undefined;
    const other = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: s.pid, visitId: v }));
    await as(FO, (db) => issueKasirInvoice(db, key(), other.invoiceId, [{ itemId: serum.itemId, quantity: 1 }]));
    const line = (await h.admin.query(`select id from invoice_lines where invoice_id = $1`, [other.invoiceId])).rows[0].id as string;
    await settle(s.d, "billed_unlinked", line);
    expect(await perDay(s.d)).toEqual({ k2: [], sale: [], cost: [[0, -100_000]] });
    await back(s.d);
    expect(await why(bill(s, s.selection))).toBe(`ERR_VERSION_CONFLICT:${visit ? "visit_closed" : "product_already_invoiced"}`); // so a named line and a linked one never hold one hand-over together
    await voidBill(line);
    expect(await perDay(s.d)).toEqual({ k2: [], sale: [], cost: [[-1, -100_000]] });
    await eachDay(s.d);
  });
  it("a counter bill without a visit: once its product was handed over its money is not cancelled and it is not voided", async () => {
    const counter = async () => {
      const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { counter: true }));
      await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum.itemId, quantity: 1 }]));
      await as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 300_000, cashTendered: 300_000 }]));
      const receiptId = (await h.admin.query(`select receipt_id r from payments where invoice_id = $1`, [invoiceId])).rows[0].r as string;
      const d = (await h.admin.query(`select d.id, d.selection_item_id s, d.visit_id v from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [invoiceId])).rows[0] as { id: string; s: null; v: null };
      expect([d.s, d.v]).toEqual([null, null]);
      return { invoiceId, receiptId, d: d.id };
    };
    const given = await counter();
    await as(PH, (db) => prepareDispensing(db, key(), given.d, depot));
    await as(PH, (db) => handOver(db, key(), given.d, { checks: all }));
    expect(await why(as(FO, (db) => cancelPayment(db, key(), given.receiptId, "Masuk ke tagihan yang salah")))).toBe("ERR_VERSION_CONFLICT:goods_handed");
    expect(await why(as(FO, (db) => requestVoid(db, key(), given.invoiceId, "Salah tagih")))).toBe("ERR_VERSION_CONFLICT:invoice_paid");
    expect(await perDay(given.d)).toEqual({ k2: [[0, 300_000]], sale: [[0, 300_000]], cost: [[0, -100_000]] });
    // one hand-over hangs on one thing: its own bill line, or the choice of a visit, never on both
    await expect(h.admin.query(`update dispensings set selection_item_id = (select id from selection_items limit 1) where id = $1`, [given.d])).rejects.toMatchObject({ code: "42501" }); // and dispensings_check allows one of the two
  });
  // no repair was needed here: a bill given back after the hand-over keeps that hand-over, and what is billed next is another bottle
  it("a hand-over whose bill was refunded in full and then billed again: one sale, one cost, the refund takes the sale back; the next bill is a new hand-over with its own", async () => {
    for (const how of ["returned", "goodwill"] as const) {
      const s = await handed("1", 1, false);
      const pay = (inv: string) => as(FO, (db) => receivePayment(db, key(), inv, [{ method: "cash", amount: 300_000, cashTendered: 300_000 }]));
      const give = async (d: string) => { await as(PH, (db) => prepareDispensing(db, key(), d, depot)); await as(PH, (db) => handOver(db, key(), d, { checks: all })); };
      const line = await bill(s, s.selection);
      await pay((await h.admin.query(`select invoice_id i from invoice_lines where id = $1`, [line])).rows[0].i as string);
      await give(s.d);
      await drain(); await back(s.d);
      const r = await as(FO, (db) => requestRefund(db, key(), line, { amount: 300_000, reason: "Tidak cocok", ...(how === "returned" ? { returnedQuantity: 1 } : {}) })) as { refund_id: string; state: string; approval_id: string };
      if (r.state !== "paid") await as(OWN, (db) => decideApproval(db, r.approval_id, true));
      const one = { k2: [[-1, 300_000]], sale: [[-1, 300_000]], cost: [[-1, -100_000]] };
      expect(await perDay(s.d), how).toEqual(one);
      // the refund takes the revenue back on its own day, through the balance (no K2 fact, 0129)
      expect((await h.admin.query(`select sum(l.debit - l.credit)::int n, bool_and(e.business_date = (now() at time zone 'Asia/Jakarta')::date) today from journal_entries e join journal_lines l on l.entry_id = e.id
        join ledger_accounts a on a.id = l.account_id join balance_entries b on b.id = e.source_id where b.source_id = $1 and a.key = 'revenue_product'`, [r.refund_id])).rows).toEqual([{ n: 300_000, today: true }]);
      const by = async (x: object) => {
        const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: s.pid, visitId: s.v }));
        await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum.itemId, quantity: 1, ...x }]));
        return invoiceId as string;
      };
      expect(await why(by({ selectionItemId: s.selection }))).toBe("ERR_VERSION_CONFLICT:selection_already_invoiced");
      expect(await why(by({ dispensingId: s.d }))).toBe("ERR_VERSION_CONFLICT:product_already_invoiced");
      const again = await by({});
      await pay(again);
      expect(await perDay(s.d), "the second bill does not touch the first hand-over").toEqual(one);
      const next = (await h.admin.query(`select d.id from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [again])).rows as { id: string }[];
      expect(next).toHaveLength(1);
      await give(next[0].id);
      expect(await perDay(next[0].id)).toEqual({ k2: [[0, 300_000]], sale: [[0, 300_000]], cost: [[0, -100_000]] });
      await eachDay(s.d); await eachDay(next[0].id);
    }
  });
  it("a hand-over that waits under the product gate: a line billed by hand holds it, a linked bill beside it is refused", async () => {
    const s = await handed("1", 1, false);
    await bill(s);
    expect(await why(bill(s, s.selection))).toBe("ERR_VERSION_CONFLICT:product_already_invoiced");
  });
  it("settled without a line and billed on a linked line later: that bill is the sale, its cost is not booked again", async () => {
    const s = await handed();
    const { approvalId } = await settle(s.d, "free_or_lost");
    await as(OWN, (db) => decideApproval(db, approvalId!, true));
    expect(await seen(s.d)).toEqual([[], [], []]);
    await bill(s, s.selection);
    expect(await seen(s.d)).toEqual([[300_000], [300_000], []]);
  });
  // two hand-overs of one product on one visit
  const twice = async () => {
    const s = await handed("1", 2);
    const d = (await h.admin.query(`select id from dispensings where visit_id = $1 and id <> $2`, [s.v, s.d])).rows[0].id as string;
    await queuedBeforeGate(h.admin, d);
    await as(PH, (db) => prepareDispensing(db, key(), d, depot));
    await as(PH, (db) => handOver(db, key(), d, { checks: all }));
    return { ...s, second: d };
  };
  it("one bill line and two hand-overs: the line is one sale, before finance names the hand-over it paid and after", async () => {
    const s = await twice();
    const line = await bill(s);
    expect([(await seen(s.d))[0], (await seen(s.second))[0]]).toEqual([[300_000], []]);
    await settle(s.second, "billed_unlinked", line);
    expect([await seen(s.d), await seen(s.second)]).toEqual([[[], [], []], [[300_000], [300_000], []]]);
    // the line is taken: by a second settlement, and below it by the index
    expect(await why(settle(s.d, "billed_unlinked", line))).toBe("ERR_INVALID_INPUT:bill_line");
    for (const [d, l, index] of [[s.d, line, "handover_settlements_line_key"], [s.second, null, "handover_settlements_live_key"]])
      await expect(h.admin.query(`insert into handover_settlements (tenant_id, branch_id, dispensing_id, cause, note, invoice_line_id, cost, state, command_key, requested_by, closed_at)
        values ($1, $2, $3, $4, 'Dicatat langsung di basis data', $5, 0, 'posted', $6, $7, now())`, [A.tenantId, A.b1, d, l ? "billed_unlinked" : "never_billed", l, key(), FIN.staffId])).rejects.toMatchObject({ constraint: index });
  });
  it("two units handed over and one billed: the sale is the one unit that was billed", async () => {
    const s = await handed("2");
    const line = await bill(s);
    expect((await seen(s.d))[0]).toEqual([300_000]);
    await settle(s.d, "billed_unlinked", line);
    expect(await seen(s.d)).toEqual([[300_000], [300_000], []]);
  });
  it("finance may name only a free line of the same product: not a linked one, not another product, not a treatment", async () => {
    const s = await twice();
    const linked = await bill(s, s.selection);
    const other = await as(OWN, (db) => publish(db, { kind: "product", code: `LP-LAIN` }, { name: "Produk Lain", tax_category: "exempt_medical", tax_basis: "Barang", normal_price: 70_000 } as never, "Produk"));
    await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: other.itemId, unit: "pcs", storage: "ruang", highValue: false, active: true }));
    const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: s.pid, visitId: s.v }));
    await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: other.itemId, quantity: 1 }]));
    const wrong = (await h.admin.query(`select id from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0].id as string;
    for (const l of [linked, wrong]) expect(await why(settle(s.second, "billed_unlinked", l))).toBe("ERR_INVALID_INPUT:bill_line");
  });
  it("settled without a bill line it is no sale: K2 and the books both leave it out, though the visit has a bill for the same product", async () => {
    const s = await handed();
    await bill(s); await close(s.v);
    await settle(s.d, "never_billed");
    expect(await seen(s.d)).toEqual([[], [], []]);
    const free = await handed();
    await bill(free);
    const { approvalId } = await settle(free.d, "free_or_lost");
    await as(OWN, (db) => decideApproval(db, approvalId!, true));
    expect(await seen(free.d)).toEqual([[], [], []]);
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
