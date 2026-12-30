// b-stock-2 (GAPS-NEXT N09, RULES-BUILD P14; 0234). Done-when: a pharmacist sends stock to another branch by its name only; a wrong receipt is
// reversed to the state before it and refused once a unit was used; two batches save in one receipt; an invoice above its receipts shows the
// difference; a receipt without an order at or above SET-43 is recorded at once and not paid before the owner approved; purchasing cannot
// confirm medicine; 18 of 20 received leaves 18 payable; "Pembelian Tunai" never carries medicine; a special item is never bought; Ubah PO
// notices somebody else's save; one closed invoice is still read after 90 days. Wrong role, branch and clinic, and replays. Synthetic (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { inboxDetail, listInbox } from "../../src/modules/approvals/inbox";
import { publish } from "../../src/modules/catalog/catalog";
import { saveItem } from "../../src/modules/inventory/stock";
import { receiveTransfer, sendToBranch } from "../../src/modules/inventory/depots/depots";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { setStaffName } from "../../src/modules/org/staff/staff";
import { addSpecialItem } from "../../src/modules/pharmacy/pharmacy";
import {
  getPurchaseOrder, listReceipts, payableOverview, purchasingContext, receiveGoods, recordInvoice, recordPayment, savePurchaseOrder, sendPurchaseOrder,
} from "../../src/modules/purchasing/payables/payables";
import {
  addInvoicePaper, askReceiptReview, closeReceiptDraft, getPayable, invoicePayments, getReceipt, getReceiptDraft, getReturn, listDelegations, listReceiptDrafts, poFacts, purchasingPaper, receivingFacts, recordDelegation,
  recordLicence, revokeDelegation, reverseReceipt, setPurchasingRules, signPurchaseOrder, submitReceipt, supplierLicences, supplierWeeks,
} from "../../src/modules/purchasing/rules/rules";
import { receiveFromSupplier, returnToSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { shownSubject } from "../support/approval-subject";
import { wibDay as day } from "../support/dates";

process.env.DEPLOY_ENV = "local";

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string; name: string };
const WIDE = ["owner", "finance", "admin_pusat", "purchasing", "auditor"];
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Terima Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("R1"), b2: await br("R2") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`rcv${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const name = `Staf Terima ${n}`;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: name });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch, name };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code}:${e.message}`));
const key = () => crypto.randomUUID();
const PDF = Buffer.from("%PDF-1.4 sintetis");
const one = async (sql: string, args: unknown[] = []) => (await h.admin.query(sql, args)).rows[0];

let A: T; let B: T; // rules off in b1, on in b2
let OWN: P; let ADM: P; let FIN: P; let PUR: P; let PUR2: P; let PH: P; let PH2: P; let TTK2: P; let MGR: P; let AUD: P; let FO: P; let BOWN: P; let BPUR: P; let BPH: P;
let kasa: string; let kapas: string; let obat: string; let vaksin: string; let narko: string; let SUP: string; let PBF: string; let CASH: string; let BSUP: string;

async function sipa(p: P, branch: string, until = "2099-12-31") {
  const id = (await one(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
    values ($1, $2, 'sipa', $3, 'Dinas Kesehatan', 'apoteker', $4, '2024-01-01', $5, $6) returning id`, [p.tenantId, p.staffId, `SIPA-${++n}`, branch, until, ADM.staffId])).id as string;
  await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, OWN.staffId]);
}
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); ADM = await person(A, "admin_pusat"); FIN = await person(A, "finance"); PUR = await person(A, "purchasing"); PUR2 = await person(A, "purchasing");
  PH = await person(A, "pharmacist"); PH2 = await person(A, "pharmacist", A.b2); TTK2 = await person(A, "pharmacist", A.b2); MGR = await person(A, "manager"); AUD = await person(A, "auditor");
  FO = await person(A, "fo_cashier"); BOWN = await person(B, "owner"); BPUR = await person(B, "purchasing"); BPH = await person(B, "pharmacist");
  const stock = async (c: string, name: string, x: { storage?: string; registrationNo?: string } = {}) => {
    const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
    return { cat, id: (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "btl", storage: "ruang", highValue: false, active: true, ...x } as never))).itemId };
  };
  kasa = (await stock("RC-KSA", "Kasa Uji")).id; kapas = (await stock("RC-KPS", "Kapas Uji")).id;
  obat = (await stock("RC-OBT", "Salep Uji", { registrationNo: "DKL1234567890A1" })).id;
  vaksin = (await stock("RC-VKS", "Injeksi Dingin Uji", { registrationNo: "DKI9876543210A1", storage: "dingin" })).id;
  const nk = await stock("RC-NRK", "Zat Khusus Uji"); narko = nk.id;
  await as(PH, (db) => addSpecialItem(db, key(), nk.cat, "Daftar khusus uji"));
  const sup = async (p: P, name: string) => (await as(p, (db) => saveSupplier(db, key(), null, { name }))).supplierId;
  SUP = await sup(PUR, "PT Umum Uji"); PBF = await sup(PUR, "PT Distributor Uji"); CASH = await sup(PUR, "Pembelian Tunai"); BSUP = await sup(BPUR, "PT Lain Uji");
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

type L = { itemId: string; batchNo: string; expiry: string; quantity: string; unitCost?: number };
const ln = (itemId: string, q: string, unitCost?: number, batchNo = `L${++n}`): L => ({ itemId, batchNo, expiry: day(400), quantity: q, ...(unitCost === undefined ? {} : { unitCost }) });
const direct = (lines: L[], by = PUR, branch: string | null = by.branch ? null : A.b1, supplierId = SUP, extra = {}, k = key()) => as(by, (db) => submitReceipt(db, k, branch, { supplierId, lines, ...extra }));
const order = async (lines: { itemId: string; quantity: string; unitPrice: number }[], x: { by?: P; branch?: string; supplier?: string; send?: boolean } = {}) => {
  const po = (await as(x.by ?? PUR, (db) => savePurchaseOrder(db, key(), null, { supplierId: x.supplier ?? SUP, branchId: x.branch ?? A.b1, lines }))).poId;
  if (x.send !== false) await as(x.by ?? PUR, (db) => sendPurchaseOrder(db, key(), po));
  return po;
};
const batches = async (receipt: string) => (await h.admin.query(`select r.batch_id b, r.id from supplier_receipts r where r.source_id = $1 order by r.id`, [receipt])).rows as { b: string; id: string }[];
const invoice = async (receipt: string, number = `F-${++n}`, amount?: number) => {
  const lines = (await batches(receipt)).map((r) => ({ receiptId: r.id, ...(amount == null ? {} : { amount }) }));
  return (await as(PUR, (db) => recordInvoice(db, key(), A.b1, { supplierId: SUP, number, invoiceDate: day(0), lines }))).invoiceId;
};
const pay = (invoiceId: string, amount: number) => as(FIN, (db) => recordPayment(db, key(), A.b1, { supplierId: SUP, amount, method: "bank_transfer", paidOn: day(0), allocations: [{ invoiceId }] }));
const snapshot = async (items: string[]) => ({
  depots: (await h.admin.query(`select b.item_id, coalesce(sum(b.quantity), 0)::text q from stock_batches b where b.item_id = any($1) and b.branch_id = $2 and b.quantity <> 0 group by 1 order by 1`, [items, A.b1])).rows,
  cost: (await h.admin.query(`select item_id, quantity::text, value::text, uncosted_quantity::text from stock_costs where item_id = any($1) and branch_id = $2 and quantity <> 0 order by 1`, [items, A.b1])).rows,
  owed: (await as(FIN, (db) => payableOverview(db, A.b1))).uninvoiced.reduce((s, r) => s + r.grni, 0),
});

describe("N09: destinations, batches, reversal", () => {
  it("a pharmacist sees the names of the other branches only, sends there, and neither side opens the other's stock", async () => {
    const c = await as(PH, (db) => purchasingContext(db));
    expect(c.branches.map((b) => b.id)).toEqual([A.b1]);
    expect(c.destinations).toEqual([{ id: A.b1, name: "R1" }, { id: A.b2, name: "R2" }]);
    expect((await as(FO, (db) => purchasingContext(db)).catch(() => ({ destinations: [] }))).destinations).toEqual([]);
    const r = await direct([ln(kasa, "10", 1_000)], PH);
    const [{ b }] = await batches(r.receiptId!);
    const depot = (await one(`select id from depots where branch_id = $1 and is_default`, [A.b1])).id as string;
    const t = await as(PH, (db) => sendToBranch(db, key(), { fromDepotId: depot, toBranchId: A.b2, lines: [{ batchId: b, quantity: "4" }] }));
    expect(await why(as(PH, (db) => reverseReceipt(db, key(), r.receiptId!, "Terlambat")))).toBe("ERR_VERSION_CONFLICT:receipt_used");
    expect(await why(as(PH2, (db) => receiveTransfer(db, key(), t.transferId, null)))).toBe("ok");
    expect(await why(as(PH, (db) => listReceipts(db, A.b2)))).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
    expect(await why(as(PH2, (db) => getReceipt(db, r.receiptId!)))).toBe("ERR_NOT_FOUND:receipt not found");
  });

  it("two batches of one item save in one receipt; a double click books it once", async () => {
    const k = key();
    const lines = [ln(kasa, "5", 2_000), ln(kasa, "7", 2_000)];
    const [x, y] = await Promise.all([direct(lines, PUR, A.b1, SUP, { deliveryNote: "SJ-1", check: { mismatch: "Satu dus penyok" } }, k), direct(lines, PUR, A.b1, SUP, { deliveryNote: "SJ-1", check: { mismatch: "Satu dus penyok" } }, k)]);
    expect(x.receiptId).toBe(y.receiptId);
    const d = await as(PH, (db) => getReceipt(db, x.receiptId!));
    expect(d.lines.map((l) => l.quantity).sort()).toEqual([5, 7]);
    expect(d).toMatchObject({ delivery_note: "SJ-1", blocker: null, reversed: null, review: null, received_by: PUR.name, checks: { mismatch: "Satu dus penyok" } });
    expect(d.lines[0].grni).toBeNull(); // the pharmacist sees no prices
  });

  it("a reversed receipt gives back stock, value, debt and the order as they were; a replay changes nothing; it is not invoiced", async () => {
    await direct([ln(kasa, "3", 3_333)]);
    const po = await order([{ itemId: kasa, quantity: "20", unitPrice: 5_000 }, { itemId: kapas, quantity: "2", unitPrice: 700 }]);
    const first = await as(PUR, (db) => submitReceipt(db, key(), A.b1, { supplierId: SUP, poId: po, lines: [ln(kasa, "2")] }));
    const before = await snapshot([kasa, kapas]);
    const wrong = await as(PUR, (db) => submitReceipt(db, key(), A.b1, { supplierId: SUP, poId: po, lines: [ln(kasa, "18"), ln(kapas, "2")] }));
    expect((await as(PUR, (db) => getPurchaseOrder(db, po))).state).toBe("received");
    for (const [p, want] of [[MGR, "ERR_FORBIDDEN"], [FIN, "ERR_FORBIDDEN"], [PH2, "ERR_NOT_FOUND"], [BPUR, "ERR_NOT_FOUND"]] as const)
      expect(await why(as(p, (db) => reverseReceipt(db, key(), wrong.receiptId!, "Salah hitung"))), p.role).toMatch(new RegExp(`^${want}`));
    expect(await why(as(PUR, (db) => reverseReceipt(db, key(), wrong.receiptId!, " ")))).toBe("ERR_INVALID_INPUT:reason");
    const k = key();
    const [r1, r2] = await Promise.all([1, 2].map(() => as(PUR, (db) => reverseReceipt(db, k, wrong.receiptId!, "Salah hitung"))));
    expect(r1.reversalId).toBe(r2.reversalId);
    expect(await snapshot([kasa, kapas])).toEqual(before);
    const now = await as(PUR, (db) => getPurchaseOrder(db, po));
    expect([now.state, ...now.lines.map((l) => l.received).sort()]).toEqual(["partially_received", 0, 2]);
    expect(await why(as(PUR, (db) => reverseReceipt(db, key(), wrong.receiptId!, "Dua kali")))).toBe("ERR_VERSION_CONFLICT:receipt_reversed");
    expect(await why(invoice(wrong.receiptId!))).toBe("ERR_VERSION_CONFLICT:receipt_reversed");
    expect((await as(PH, (db) => getReceipt(db, wrong.receiptId!))).reversed).toMatchObject({ reason: "Salah hitung", by: PUR.name });
    // the right receipt follows; then the first one goes back too and the order is open again
    await as(PUR, (db) => submitReceipt(db, key(), A.b1, { supplierId: SUP, poId: po, lines: [ln(kasa, "18"), ln(kapas, "2")] }));
    expect((await as(PUR, (db) => getPurchaseOrder(db, po))).state).toBe("received");
    await as(PH, (db) => reverseReceipt(db, key(), first.receiptId!, "Bukan barang kami"));
    expect((await as(PUR, (db) => getPurchaseOrder(db, po))).state).toBe("partially_received");
    // nobody lowers an order line by hand
    expect(await h.admin.query(`update purchase_order_lines set received_qty = received_qty - 1 where po_id = $1 and received_qty > 0`, [po]).then(() => "ok", (e) => e.message as string)).not.toBe("ok");
  });

  it("it is refused after one unit was used, moved or invoiced", async () => {
    const used = await direct([ln(kapas, "6", 900)]);
    const [{ b }] = await batches(used.receiptId!);
    await as(PUR, (db) => returnToSupplier(db, key(), A.b1, { supplierId: SUP, batchId: b, quantity: "1", reason: "damaged", note: "Penyok" } as never));
    expect((await as(PUR, (db) => getReceipt(db, used.receiptId!))).blocker).toBe("receipt_used");
    expect(await why(as(PUR, (db) => reverseReceipt(db, key(), used.receiptId!, "Terlambat")))).toBe("ERR_VERSION_CONFLICT:receipt_used");
    const billed = await direct([ln(kapas, "6", 900)]);
    await invoice(billed.receiptId!);
    expect(await why(as(PUR, (db) => reverseReceipt(db, key(), billed.receiptId!, "Terlambat")))).toBe("ERR_VERSION_CONFLICT:receipt_invoiced");
  });
});

describe("N09: the invoice", () => {
  it("Rp100.000 above the receipts is kept as the difference; its paper is read by cost readers of the clinic only", async () => {
    const r = await direct([ln(kasa, "10", 50_000)]);
    const inv = await invoice(r.receiptId!, "F-LEBIH", 600_000);
    const d = await as(FIN, (db) => getPayable(db, inv));
    expect(d.invoice).toMatchObject({ total: 600_000, variance: 100_000, blocked: null });
    expect(d.lines[0]).toMatchObject({ grni: 500_000, amount: 600_000, goods_receipt_id: r.receiptId });
    const k = key();
    const [p1, p2] = await Promise.all([1, 2].map(() => as(PUR, (db) => addInvoicePaper(db, k, inv, "faktur/satu.pdf", PDF))));
    expect(p1.paperId).toBe(p2.paperId);
    expect((await as(FIN, (db) => getPayable(db, inv))).papers.map((x) => x.file_name)).toEqual(["faktur_satu.pdf"]);
    expect((await as(MGR, (db) => purchasingPaper(db, "invoice", p1.paperId))).content.equals(PDF)).toBe(true);
    for (const p of [PH, BPUR, BOWN]) expect(await why(as(p, (db) => purchasingPaper(db, "invoice", p1.paperId)))).toBe("ERR_NOT_FOUND:file not found");
    expect(await why(as(PUR, (db) => addInvoicePaper(db, key(), inv, "a.exe", Buffer.from("MZ bukan dokumen"))))).toBe("ERR_INVALID_INPUT:file_type");
    expect(await why(as(MGR, (db) => addInvoicePaper(db, key(), inv, "a.pdf", PDF)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(BPUR, (db) => addInvoicePaper(db, key(), inv, "a.pdf", PDF)))).toMatch(/^ERR_(NOT_FOUND|FORBIDDEN|INVALID_INPUT)/);
  });

  it("an invoice paid long ago is still read by its own reader", async () => {
    const r = await direct([ln(kasa, "1", 10_000)]);
    const inv = await invoice(r.receiptId!);
    await pay(inv, 10_000);
    await h.admin.query(`alter table supplier_invoices disable trigger supplier_invoices_guard; alter table supplier_invoices disable trigger supplier_invoices_total_check; update supplier_invoices set invoice_date = '2025-01-02', due_date = '2025-02-01', recorded_at = '2025-01-02' where id = '${inv}'; alter table supplier_invoices enable always trigger supplier_invoices_guard; alter table supplier_invoices enable always trigger supplier_invoices_total_check`);
    expect((await as(FIN, (db) => payableOverview(db, A.b1))).invoices.some((i) => i.id === inv)).toBe(false);
    expect((await as(FIN, (db) => getPayable(db, inv))).invoice).toMatchObject({ state: "paid", outstanding: 0, invoice_date: "2025-01-02" });
    // the payments of the invoice, on its own page (d-money)
    expect(await as(FIN, (db) => invoicePayments(db, inv))).toMatchObject([{ amount: 10_000, reversed: false }]);
    for (const p of [FO, BOWN]) expect(await as(p, (db) => invoicePayments(db, inv))).toEqual([]);
    for (const p of [PH, FO, BOWN]) expect(await why(as(p, (db) => getPayable(db, inv)))).toMatch(/^ERR_(NOT_FOUND|FORBIDDEN)/);
  });
});

describe("BILLING-PO-BYPASS: a receipt without an order", () => {
  it("at the limit it is in stock at once, the owner sees it, and finance pays only after the approval", async () => {
    const below = await direct([ln(kapas, "1", 9_999_999)]);
    expect((await as(PUR, (db) => getReceipt(db, below.receiptId!))).review).toBeNull();
    const r = await direct([ln(kasa, "100", 100_000)], PH, null, SUP, { deliveryNote: "SJ-BESAR" });
    const d = await as(PH, (db) => getReceipt(db, r.receiptId!));
    expect(d.review).toMatchObject({ state: "pending" });
    expect(Number((await one(`select quantity q from stock_batches where id = $1`, [(await batches(r.receiptId!))[0].b])).q)).toBe(100);
    const inv = await invoice(r.receiptId!);
    expect((await as(FIN, (db) => getPayable(db, inv))).invoice.blocked).toBe("owner_review_pending");
    expect(await why(pay(inv, 10_000_000))).toBe("ERR_FORBIDDEN:owner_review_pending");
    expect(await why(as(FIN, (db) => recordPayment(db, key(), A.b1, { supplierId: SUP, amount: 990_000_000, method: "bank_transfer", paidOn: day(0) })))).toBe("ERR_FORBIDDEN:owner_review_pending"); // not in advance either
    const id = d.review!.approval_id;
    expect((await as(OWN, (db) => listInbox(db, "owner", { type: "goods_receipt" }))).rows.find((x) => x.id === id)).toMatchObject({ typeLabel: "Penerimaan tanpa PO", amountRupiah: 10_000_000, requesterName: PH.name });
    const shown = await as(OWN, (db) => shownSubject(db, "owner", id));
    expect(JSON.stringify(shown)).toMatch(/PT Umum Uji/);
    expect(JSON.stringify(shown)).toMatch(/7 hari/);
    for (const p of [PUR, FIN, PH, MGR, BOWN]) expect(await why(as(p, (db) => decideApproval(db, id, true))), p.role).not.toBe("ok");
    expect(await as(OWN, (db) => decideApproval(db, id, true))).toBe("approved");
    expect(await why(pay(inv, 10_000_000))).toBe("ok");
    expect(await as(OWN, (db) => inboxDetail(db, OWN, id))).toBeTruthy();
  });

  it("refused goods stay unpaid, can be asked again, or go back; a reversal withdraws a waiting request", async () => {
    const r = await direct([ln(kasa, "100", 200_000)]);
    const a = (await as(PUR, (db) => getReceipt(db, r.receiptId!))).review!.approval_id;
    await as(OWN, (db) => decideApproval(db, a, false, "Tidak pernah diminta"));
    const inv = await invoice(r.receiptId!);
    expect(await why(pay(inv, 1))).toBe("ERR_FORBIDDEN:owner_review_refused");
    expect(await why(as(PUR, (db) => askReceiptReview(db, key(), r.receiptId!, "")))).toBe("ERR_INVALID_INPUT:reason");
    for (const p of [PH2, BPUR]) expect(await why(as(p, (db) => askReceiptReview(db, key(), r.receiptId!, "Coba")))).toBe("ERR_NOT_FOUND:receipt not found");
    const k = key();
    const [x, y] = await Promise.all([1, 2].map(() => as(PUR, (db) => askReceiptReview(db, k, r.receiptId!, "Sudah terpakai separuh"))));
    expect(x.approvalId).toBe(y.approvalId);
    expect(await why(as(PUR, (db) => askReceiptReview(db, key(), r.receiptId!, "Lagi")))).toBe("ERR_VERSION_CONFLICT:review_pending");
    await as(OWN, (db) => decideApproval(db, x.approvalId, true));
    expect(await why(pay(inv, 1))).toBe("ok");
    const undo = await direct([ln(kasa, "100", 200_000)]);
    const waiting = (await as(PUR, (db) => getReceipt(db, undo.receiptId!))).review!.approval_id;
    await as(PUR, (db) => reverseReceipt(db, key(), undo.receiptId!, "Salah pemasok"));
    expect((await one(`select a.state, v.state vs from approvals a join goods_receipt_reviews v on v.approval_id = a.id where a.id = $1`, [waiting]))).toEqual({ state: "cancelled", vs: "cancelled" });
  });

  it("the single receipt of a supplier asks too, whatever its reason (0244); the owner sees the 7-day total of split purchases", async () => {
    const S2 = (await as(PUR, (db) => saveSupplier(db, key(), null, { name: "PT Pecah Uji" }))).supplierId;
    const rec = (reason: "penerimaan" | "stok_awal", unitCost: number) => as(PUR, (db) => receiveFromSupplier(db, key(), A.b1, { supplierId: S2, itemId: kasa, batchNo: `S${++n}`, expiry: day(300), quantity: "1", unitCost, reason }));
    const count = async () => Number((await one(`select count(*) c from goods_receipt_reviews where supplier_id = $1`, [S2])).c);
    await rec("stok_awal", 20_000_000); expect(await count()).toBe(1);
    await rec("penerimaan", 10_000_000); expect(await count()).toBe(2);
    const S3 = (await as(PUR, (db) => saveSupplier(db, key(), null, { name: "PT Cicil Uji" }))).supplierId;
    await direct([ln(kasa, "1", 6_000_000)], PUR, A.b1, S3); await order([{ itemId: kasa, quantity: "1", unitPrice: 6_000_000 }], { supplier: S3 });
    expect((await as(OWN, (db) => supplierWeeks(db, A.b1))).find((w) => w.supplier_id === S3)).toEqual({ supplier_id: S3, supplier_name: "PT Cicil Uji", total: 12_000_000, entries: 2 });
    for (const p of [PH, BOWN]) expect(await why(as(p, (db) => supplierWeeks(db, A.b1)))).toMatch(/^ERR_/);
  });
});

describe("always: special items and cash", () => {
  it("a special-list item is refused on an order, a receipt and as opening stock, and is not offered", async () => {
    expect((await as(PUR, (db) => purchasingContext(db))).items.some((i) => i.id === narko)).toBe(false);
    expect(await why(order([{ itemId: narko, quantity: "1", unitPrice: 1 }]))).toBe("ERR_STOCK_UNFIT:special_item");
    expect(await why(direct([ln(narko, "1", 1)]))).toBe("ERR_STOCK_UNFIT:special_item");
    expect(await why(as(PUR, (db) => receiveFromSupplier(db, key(), A.b1, { supplierId: SUP, itemId: narko, batchNo: "N1", expiry: day(300), quantity: "1", unitCost: 1, reason: "stok_awal" })))).toBe("ERR_STOCK_UNFIT:special_item");
  });
  it("Pembelian Tunai carries no medicine, other goods it does", async () => {
    expect(await why(direct([ln(obat, "1", 1_000)], PH, null, CASH))).toBe("ERR_FORBIDDEN:cash_medicine");
    expect(await why(direct([ln(kapas, "1", 1_000)], PUR, A.b1, CASH))).toBe("ok");
    expect(await why(order([{ itemId: obat, quantity: "1", unitPrice: 1_000 }], { supplier: CASH }))).toBe("ERR_FORBIDDEN:cash_medicine");
  });
});

describe("Ubah PO", () => {
  it("a save over somebody else's newer save is refused; without a change it goes through", async () => {
    const po = await order([{ itemId: kasa, quantity: "1", unitPrice: 1_000 }], { send: false });
    const v = (await as(PUR, (db) => poFacts(db, po))).version;
    const save = (q: string, version: string) => as(PUR2, (db) => savePurchaseOrder(db, key(), po, { supplierId: SUP, branchId: A.b1, version, lines: [{ itemId: kasa, quantity: q, unitPrice: 1_000 }] }));
    expect(await why(save("2", v))).toBe("ok");
    expect(await why(save("3", v))).toBe("ERR_VERSION_CONFLICT:po_changed");
    expect(Number((await as(PUR, (db) => getPurchaseOrder(db, po))).lines[0].ordered)).toBe(2);
    expect(await why(save("3", (await as(PUR, (db) => poFacts(db, po))).version))).toBe("ok");
    for (const p of [PH2, BPUR]) expect(await why(as(p, (db) => poFacts(db, po)))).toBe("ERR_NOT_FOUND:purchase order not found");
  });
});

describe("STOCK-29 and STOCK-33: from the start date of a branch", () => {
  it("before the start nothing is asked: purchasing receives medicine as before", async () => {
    expect((await as(PH, (db) => receivingFacts(db, null)))).toMatchObject({ rules_on: false, next: null });
    expect((await direct([ln(obat, "1", 1_000)])).receiptId).toBeTruthy();
  });

  it("the pharmacist of the branch or the owner sets the date, never backwards; only the owner ends it", async () => {
    const set = (p: P, br: string, d: string, on = true, k = key()) => as(p, (db) => setPurchasingRules(db, k, br, d, on));
    expect(await why(set(PUR, A.b2, day(0)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(set(PH, A.b2, day(0)))).toMatch(/^ERR_/);
    expect(await why(set(BOWN, A.b2, day(0)))).toMatch(/^ERR_/);
    expect(await why(set(OWN, A.b2, day(-1)))).toBe("ERR_INVALID_INPUT:starts_on");
    await set(OWN, A.b1, day(30));
    expect(await as(PH, (db) => receivingFacts(db, null))).toMatchObject({ rules_on: false, next: { starts_on: day(30), active: true } });
    const k = key();
    const [x, y] = await Promise.all([1, 2].map(() => set(PH2, A.b2, day(0), true, k)));
    expect(x.startId).toBe(y.startId);
    expect(await why(set(PH2, A.b2, day(0), false))).toMatch(/^ERR_FORBIDDEN/);
    expect((await as(PH2, (db) => receivingFacts(db, null))).rules_on).toBe(true);
  });

  let po: string;
  it("a medicine order needs a licensed supplier and the signature of a pharmacist with SIPA; an edit ends the signature", async () => {
    po = await order([{ itemId: obat, quantity: "20", unitPrice: 10_000 }], { branch: A.b2, supplier: PBF, send: false });
    const send = () => why(as(PUR, (db) => sendPurchaseOrder(db, key(), po)));
    const f = async () => as(PH2, (db) => poFacts(db, po));
    const sign = async (p: P, k = key(), v?: string) => { const version = v ?? (await f()).version; return as(p, (db) => signPurchaseOrder(db, k, po, version)); };
    expect(await send()).toBe("ERR_FORBIDDEN:supplier_unlicensed");
    const lic = { kind: "distributor" as const, licenceNo: "PBF-001", certificateNo: "CDOB-001", certificateUntil: day(300) };
    for (const p of [FIN, MGR, BPUR]) expect(await why(as(p, (db) => recordLicence(db, key(), PBF, lic))), p.role).toMatch(/^ERR_/);
    expect(await why(as(PUR, (db) => recordLicence(db, key(), CASH, lic)))).toBe("ERR_FORBIDDEN:cash_licence");
    await as(PUR, (db) => recordLicence(db, key(), PBF, { ...lic, certificateUntil: day(-1) }));
    expect((await as(PUR, (db) => supplierLicences(db, PBF))).licensed).toBe(false); // expired = none
    const lk = key();
    const [l1, l2] = await Promise.all([1, 2].map(() => as(PUR, (db) => recordLicence(db, lk, PBF, lic))));
    expect(l1.licenceId).toBe(l2.licenceId);
    expect((await as(PUR, (db) => supplierLicences(db, PBF)))).toMatchObject({ licensed: true, records: [{ licence_no: "PBF-001", recorded_by: PUR.name }, {}] });
    expect(await why(as(BPUR, (db) => supplierLicences(db, PBF)))).toBe("ERR_NOT_FOUND:supplier not found");
    expect(await send()).toBe("ERR_FORBIDDEN:pharmacist_signature");
    expect(await why(sign(PH2))).toBe("ERR_FORBIDDEN:sipa_missing");
    await sipa(PH2, A.b2);
    for (const p of [PUR, OWN, PH, BPH]) expect(await why(sign(p)), p.role).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
    expect(await why(sign(PH2, key(), "0".repeat(32)))).toBe("ERR_VERSION_CONFLICT:po_changed");
    const k = key();
    const [s1, s2] = await Promise.all([sign(PH2, k), sign(PH2, k)]);
    expect(s1.signatureId).toBe(s2.signatureId);
    await as(PUR, (db) => savePurchaseOrder(db, key(), po, { supplierId: PBF, branchId: A.b2, lines: [{ itemId: obat, quantity: "20", unitPrice: 11_000 }] }));
    expect((await f()).signature?.current).toBe(false);
    expect(await send()).toBe("ERR_FORBIDDEN:pharmacist_signature");
    await sign(PH2);
    expect((await f()).signature).toMatchObject({ name: PH2.name, current: true });
    expect(await send()).toBe("ok");
  });

  let receipt: string;
  it("purchasing prepares, cannot confirm; the pharmacist confirms 18 of 20 with the check, and only 18 are payable", async () => {
    const lines = [ln(obat, "20", 11_000, "OBT-1")];
    expect(await why(as(PUR, (db) => receiveGoods(db, key(), A.b2, { supplierId: PBF, poId: po, lines })))).toBe("ERR_FORBIDDEN:pharmacist_confirms"); // the old command too
    const k = key();
    const [d1, d2] = await Promise.all([1, 2].map(() => as(PUR, (db) => submitReceipt(db, k, A.b2, { supplierId: PBF, poId: po, deliveryNote: "SJ-20", lines }))));
    expect([d1.receiptId, d1.draftId === d2.draftId]).toEqual([null, true]);
    expect((await one(`select count(*)::int c from supplier_receipts r join stock_batches b on b.id = r.batch_id where b.batch_no = 'OBT-1'`)).c).toBe(0);
    expect(await why(as(PUR2, (db) => submitReceipt(db, key(), A.b2, { supplierId: PBF, poId: po, lines })))).toBe("ERR_VERSION_CONFLICT:draft_waiting");
    for (const p of [PH, BPH]) expect(await why(as(p, (db) => getReceiptDraft(db, d1.draftId!)))).toBe("ERR_NOT_FOUND:prepared receipt not found");
    const drafts = await as(PH2, (db) => listReceiptDrafts(db, null));
    const draft = drafts.find((d) => d.id === d1.draftId);
    expect(draft).toMatchObject({ po_id: po, state: "waiting", delivery_note: "SJ-20" });
    expect(draft?.lines).toEqual([{ item_id: obat, name: "Salep Uji", unit: "btl", batch_no: "OBT-1", expiry: lines[0].expiry, quantity: 20, bonus: false }]);
    // Match the cost as a value, not digits inside an id or the preparation timestamp.
    expect(JSON.stringify(drafts)).not.toMatch(/:"?11000(?:\.0+)?"?[,}\]]|unit_cost|unitCost/);
    const confirm = (p: P, check = {}, key_ = key()) => as(p, (db) => submitReceipt(db, key_, p.branch ? null : A.b2, { supplierId: PBF, poId: po, draftId: d1.draftId, deliveryNote: "SJ-20", check, lines: [{ ...lines[0], unitCost: undefined, quantity: "18" }] }));
    expect(await why(confirm(PH2))).toBe("ERR_INVALID_INPUT:goods_unchecked");
    expect(await why(confirm(TTK2, { checked: true }))).toBe("ERR_FORBIDDEN:confirmer_paper"); // no SIPA, no delegation
    const c = key();
    const [r1, r2] = await Promise.all([1, 2].map(() => confirm(PH2, { checked: true, mismatch: "Datang 18 dari 20" }, c)));
    expect(r1.receiptId).toBe(r2.receiptId);
    receipt = r1.receiptId!;
    expect(await as(PH2, (db) => getReceipt(db, receipt))).toMatchObject({ held: false, checks: { checked: true, mismatch: "Datang 18 dari 20" }, lines: [{ quantity: 18 }] });
    expect((await as(FIN, (db) => payableOverview(db, A.b2))).uninvoiced.map((u) => [u.quantity, u.grni])).toEqual([[18, 198_000]]);
    expect((await as(PH2, (db) => getReceiptDraft(db, d1.draftId!))).state).toBe("confirmed");
    expect(await why(as(PUR, (db) => closeReceiptDraft(db, key(), d1.draftId!, "Batal saja")))).toBe("ERR_VERSION_CONFLICT:draft_closed");
    expect(await why(as(PUR, (db) => reverseReceipt(db, key(), receipt, "Salah")))).toBe("ERR_FORBIDDEN:pharmacist_confirms");
  });

  it("a written delegation lets the pharmacy worker confirm until it is ended; refrigerated goods need the temperature; no order letter = held", async () => {
    const del = { staffId: TTK2.staffId, validFrom: day(0), validUntil: day(30), paperRef: "SPD/01", fileName: "surat.pdf", content: PDF };
    for (const p of [PUR, OWN, PH, TTK2, BPH]) expect(await why(as(p, (db) => recordDelegation(db, key(), null, del))), p.role).toMatch(/^ERR_/);
    const k = key();
    const [a, b] = await Promise.all([1, 2].map(() => as(PH2, (db) => recordDelegation(db, k, null, del))));
    expect(a.delegationId).toBe(b.delegationId);
    expect((await as(TTK2, (db) => listDelegations(db, null))).rows).toMatchObject([{ staff: TTK2.name, own: true, revoked_at: null }]);
    for (const p of [PUR, FO, BOWN]) expect(await why(as(p, (db) => listDelegations(db, A.b2))), p.role).toMatch(/^ERR_/);
    expect((await as(OWN, (db) => purchasingPaper(db, "delegation", a.delegationId))).content.equals(PDF)).toBe(true);
    expect(await why(as(PH, (db) => purchasingPaper(db, "delegation", a.delegationId)))).toBe("ERR_NOT_FOUND:file not found");
    const cold = (check: object) => as(TTK2, (db) => submitReceipt(db, key(), null, { supplierId: PBF, check, lines: [ln(vaksin, "2", 5_000)] }));
    expect(await why(cold({ checked: true }))).toBe("ERR_INVALID_INPUT:arrival_temperature");
    const r = await cold({ checked: true, temperature: "4.5" });
    expect(await as(TTK2, (db) => getReceipt(db, r.receiptId!))).toMatchObject({ held: true, checks: { temperature: 4.5 } });
    expect((await one(`select state from stock_batches where id = $1`, [(await batches(r.receiptId!))[0].b])).state).toBe("quarantined");
    expect(await why(as(TTK2, (db) => revokeDelegation(db, key(), a.delegationId, "Sendiri")))).toMatch(/^ERR_NOT_FOUND/);
    await as(PH2, (db) => revokeDelegation(db, key(), a.delegationId, "Selesai cuti"));
    expect(await why(cold({ checked: true, temperature: "4.5" }))).toBe("ERR_FORBIDDEN:confirmer_paper");
  });

  it("other goods: who ordered does not receive, a colleague does; a prepared receipt is sent back with a reason", async () => {
    const own = await order([{ itemId: kasa, quantity: "3", unitPrice: 1_000 }], { branch: A.b2 });
    const rec = (p: P) => as(p, (db) => submitReceipt(db, key(), A.b2, { supplierId: SUP, poId: own, lines: [ln(kasa, "3")] }));
    const d = await rec(PUR);
    expect(d.receiptId).toBeNull();
    for (const p of [PH, BPUR]) expect(await why(as(p, (db) => closeReceiptDraft(db, key(), d.draftId!, "Bukan milik kami")))).toBe("ERR_NOT_FOUND:prepared receipt not found");
    await as(PH2, (db) => closeReceiptDraft(db, key(), d.draftId!, "Jumlahnya beda dengan surat jalan"));
    expect((await as(PUR, (db) => listReceiptDrafts(db, A.b2))).find((x) => x.id === d.draftId)).toMatchObject({ state: "returned", close_reason: "Jumlahnya beda dengan surat jalan" });
    expect((await rec(PUR2)).receiptId).toBeTruthy();
  });
});

describe("print and tables", () => {
  it("a return to the supplier is read for printing by its branch only", async () => {
    const r = await direct([ln(kapas, "4", 900)]);
    const [{ b }] = await batches(r.receiptId!);
    const ret = (await as(PH, (db) => returnToSupplier(db, key(), null, { supplierId: SUP, batchId: b, quantity: "2", reason: "damaged", note: "Pecah" } as never))).returnId;
    expect(await as(PH, (db) => getReturn(db, ret))).toMatchObject({ letterhead: { clinic: "PT Terima Sintetis", branch: "R1" }, supplier: { name: "PT Umum Uji" }, returned_by: PH.name });
    expect((await as(PH, (db) => getReturn(db, ret))).value).toBeUndefined();
    for (const p of [PH2, BPUR]) expect(await why(as(p, (db) => getReturn(db, ret)))).toBe("ERR_NOT_FOUND:return not found");
    expect(await why(as(AUD, (db) => getReturn(db, ret)))).toBe("ok");
    expect(await why(as(ADM, (db) => getReturn(db, ret)))).toBe("ok");
  });
  it("the new tables are closed to the app role and keep their rows", async () => {
    for (const t of ["purchasing_rule_starts", "supplier_licences", "purchase_order_signatures", "receiving_delegations", "goods_receipt_drafts", "goods_receipt_checks", "goods_receipt_reversals", "goods_receipt_reviews", "supplier_invoice_papers"]) {
      expect(await why(as(OWN, (db) => db.query(`select 1 from ${t}`))), t).toMatch(/^raw:42501/);
      expect(await h.admin.query(`delete from ${t}`).then((r) => `deleted ${r.rowCount}`, (e) => e.code as string), t).toBe("42501"); // every table has rows by now
    }
  });
  it("0665: poFacts keeps the signer's name of the signing day while printed_by uses the current name", async () => {
    const phSig = await person(A, "pharmacist", A.b2);
    await sipa(phSig, A.b2);
    const po1 = await order([{ itemId: obat, quantity: "2", unitPrice: 10_000 }], { branch: A.b2, supplier: PBF, send: false });
    const v1 = (await as(phSig, (db) => poFacts(db, po1))).version;
    await as(phSig, (db) => signPurchaseOrder(db, key(), po1, v1));
    await as(OWN, (db) => setStaffName(db, phSig.staffId, { seen: phSig.name, name: "apt. Nama Baru PO", reason: "Perbaikan nama apoteker" }));
    const f1 = await as(phSig, (db) => poFacts(db, po1));
    expect(f1.signature?.name).toBe(phSig.name);
    expect(f1.printed_by).toBe("apt. Nama Baru PO");
    const po2 = await order([{ itemId: obat, quantity: "2", unitPrice: 10_000 }], { branch: A.b2, supplier: PBF, send: false });
    const v2 = (await as(phSig, (db) => poFacts(db, po2))).version;
    await as(phSig, (db) => signPurchaseOrder(db, key(), po2, v2));
    expect((await as(phSig, (db) => poFacts(db, po2))).signature?.name).toBe("apt. Nama Baru PO");
  });
  void BSUP;
});
