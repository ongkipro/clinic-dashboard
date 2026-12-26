// Purchase orders, goods receipts and supplier payables (PR-90, PR-17, BILL-34, DATA-64; T-067, DEC-077). Every call
// runs inside withTenantContext; the database decides authority (POs: purchasing, admin pusat, owner, manager;
// receipts: pharmacist, purchasing; invoices and credit notes: purchasing, finance; payments, allocations, credit
// applications, supplier refunds and payment / credit reversals: finance; a write-off: finance with the owner's approval). Commands go through runCommand with the caller's
// key (production needs the go-live gate first); database errors are mapped outside it. Money is integer rupiah.
import type pg from "pg";
import { CommandError, type Json } from "../../../lib/command";
import type { INVOICE_STATES, LEDGER_STATES, PAYMENT_METHODS, PO_REQUEST_STATES, PO_STATES } from "../schema";
import { refusals } from "../../refusals";

const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT",
  "ERR_STOCK_UNFIT", "ERR_STOCK_INSUFFICIENT"]);

export class PayablesError extends CommandError {}
const { call, command } = refusals(PayablesError, KNOWN);
export { command };
// Quantities are validated by the definers (po_save bounds and scale; goods_receipt_record pattern and bounds before
// any PO line counts, review 2665ab81 P3), so the module passes them through.
const rupiah = (n: number) => {
  if (!Number.isSafeInteger(n) || n < 0) throw new PayablesError("ERR_INVALID_INPUT", "amount");
  return n;
};

export type PoState = (typeof PO_STATES)[number];
export type InvoiceState = (typeof INVOICE_STATES)[number];
export type LedgerState = (typeof LEDGER_STATES)[number];
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

// ── Purchase orders ────────────────────────────────────────────────────────────────────────────────────
// version: what the editor saw (poFacts); a save over somebody else's newer save is refused (0234)
export type PoInput = { supplierId: string; branchId?: string | null; version?: string | null; expectedDate?: string | null; note?: string | null;
  // unitPrice is the price before the discount of the line; the database works out the net price (0527)
  lines: { itemId: string; quantity: string; unitPrice: number; discountPct?: string; discountRp?: number }[] };
export async function savePurchaseOrder(db: pg.ClientBase, key: string, poId: string | null, i: PoInput) {
  const p: Record<string, Json> = { supplier_id: i.supplierId,
    lines: i.lines.map((l) => ({ item_id: l.itemId.toLowerCase(), quantity: l.quantity, unit_price: rupiah(l.unitPrice),
      ...(l.discountPct ? { discount_pct: l.discountPct } : {}), ...(l.discountRp != null ? { discount_rp: rupiah(l.discountRp) } : {}) })) }; // po_save compares ids as text
  if (i.branchId) p.branch_id = i.branchId;
  if (i.version) p.version = i.version;
  if (i.expectedDate) p.expected_date = i.expectedDate;
  if (i.note) p.note = i.note;
  const out = await command<string>(db, "po_save", key, { po_id: poId, po: p }, `select po_save($1, $2, $3::jsonb) as r`, [key, poId, JSON.stringify(p)]);
  return { poId: out.result, replayed: out.replayed };
}
export async function sendPurchaseOrder(db: pg.ClientBase, key: string, poId: string) {
  const out = await command(db, "po_transition", key, { po_id: poId, action: "send" }, `select po_transition($1, 'send', null) as r`, [poId]);
  return { replayed: out.replayed };
}
export async function cancelPurchaseOrder(db: pg.ClientBase, key: string, poId: string, reason: string) {
  const out = await command(db, "po_transition", key, { po_id: poId, action: "cancel", reason }, `select po_transition($1, 'cancel', $2) as r`, [poId, reason]);
  return { replayed: out.replayed };
}
/** Tutup PO (0294): the supplier will not send the rest of a partly received order. */
export async function closePurchaseOrder(db: pg.ClientBase, key: string, poId: string, reason: string) {
  const out = await command(db, "po_transition", key, { po_id: poId, action: "close", reason }, `select po_transition($1, 'close', $2) as r`, [poId, reason]);
  return { replayed: out.replayed };
}

// 0196 (SET-43 "PO perlu owner mulai"): a PO at or above the limit is sent only after the owner approved this very order. Purchasing,
// admin pusat and the branch's manager ask; the owner decides in Persetujuan; changing the draft ends the request or the approval.
export async function requestPurchaseOrderApproval(db: pg.ClientBase, key: string, poId: string, note: string | null = null) {
  const out = await command<{ request_id: string; approval_id: string }>(db, "po_request_approval", key, { po_id: poId, note }, `select po_request_approval($1, $2, $3) as r`, [key, poId, note]);
  return { requestId: out.result.request_id, approvalId: out.result.approval_id, replayed: out.replayed };
}

// ── Goods receipts ─────────────────────────────────────────────────────────────────────────────────────
// bonus (0527): free with the PO, no price, not counted as ordered; its item need not be on the PO
export type ReceiptLine = { itemId: string; batchNo: string; expiry: string; quantity: string; unitCost?: number | null; bonus?: boolean };
export async function receiveGoods(db: pg.ClientBase, key: string, branchId: string | null,
  r: { supplierId: string; poId?: string | null; depotId?: string | null; deliveryNote?: string | null; lines: ReceiptLine[] }) {
  const p: Record<string, Json> = { supplier_id: r.supplierId, lines: r.lines.map((l) => {
    const x: Record<string, Json> = { item_id: l.itemId, batch_no: l.batchNo, expiry: l.expiry, quantity: l.quantity };
    if (l.unitCost != null) x.unit_cost = rupiah(l.unitCost);
    if (l.bonus) x.bonus = true;
    return x;
  }) };
  if (r.poId) p.po_id = r.poId;
  if (r.depotId) p.depot_id = r.depotId;
  if (r.deliveryNote) p.delivery_note = r.deliveryNote;
  const out = await command<string>(db, "goods_receipt_record", key, { branch_id: branchId, receipt: p }, `select goods_receipt_record($1, $2, $3::jsonb) as r`,
    [key, branchId, JSON.stringify(p)]);
  return { receiptId: out.result, replayed: out.replayed };
}

// ── Invoices, payments, credit notes ───────────────────────────────────────────────────────────────────
// 0256: the VAT the supplier charged; `included` when the line prices contain it, otherwise it is added under them. number and date: its tax invoice.
export type InvoiceTax = { amount: number; included: boolean; number?: string | null; date?: string | null };
export async function recordInvoice(db: pg.ClientBase, key: string, branchId: string | null,
  i: { supplierId: string; number: string; invoiceDate: string; dueDate?: string | null; lines: { receiptId: string; amount?: number | null }[]; tax?: InvoiceTax | null }) {
  const p: Record<string, Json> = { supplier_id: i.supplierId, number: i.number, invoice_date: i.invoiceDate,
    lines: i.lines.map((l): Json => (l.amount != null ? { receipt_id: l.receiptId, amount: rupiah(l.amount) } : { receipt_id: l.receiptId })) };
  if (i.dueDate) p.due_date = i.dueDate;
  if (i.tax) p.tax = { amount: rupiah(i.tax.amount), included: i.tax.included, ...(i.tax.number || i.tax.date ? { number: i.tax.number ?? "", date: i.tax.date ?? "" } : {}) };
  const out = await command<string>(db, "supplier_invoice_record", key, { branch_id: branchId, invoice: p }, `select supplier_invoice_record($1, $2, $3::jsonb) as r`,
    [key, branchId, JSON.stringify(p)]);
  return { invoiceId: out.result, replayed: out.replayed };
}
export type Allocation = { invoiceId: string; amount?: number | null };
const allocations = (xs: Allocation[]): Json[] => xs.map((a): Json => (a.amount != null ? { invoice_id: a.invoiceId, amount: rupiah(a.amount) } : { invoice_id: a.invoiceId }));
export async function recordPayment(db: pg.ClientBase, key: string, branchId: string | null,
  // exact (0536): each invoice takes exactly its amount, or nothing is paid. poId: Bayar di Muka, for goods of this order that did not come yet.
  pm: { supplierId: string; amount: number; method: PaymentMethod; paidOn: string; reference?: string | null; allocations?: Allocation[]; exact?: boolean; poId?: string }) {
  const p: Record<string, Json> = { supplier_id: pm.supplierId, amount: rupiah(pm.amount), method: pm.method, paid_on: pm.paidOn };
  if (pm.reference) p.reference = pm.reference;
  if (pm.allocations) p.allocations = allocations(pm.allocations);
  if (pm.exact) p.exact = true;
  if (pm.poId) p.po_id = pm.poId;
  const out = await command<string>(db, "supplier_payment_record", key, { branch_id: branchId, payment: p }, `select supplier_payment_record($1, $2, $3::jsonb) as r`,
    [key, branchId, JSON.stringify(p)]);
  return { paymentId: out.result, replayed: out.replayed };
}
/** What one payment settled of one invoice. Read under RLS (the roles that see cost). */
export const settledBy = async (db: pg.ClientBase, paymentId: string, invoiceId: string) => (await db.query<{ n: number }>(
  `select coalesce(sum(amount), 0)::float8 as n from supplier_payment_allocations where payment_id = $1 and invoice_id = $2 and not reversed`, [paymentId, invoiceId])).rows[0].n;
export async function allocatePayment(db: pg.ClientBase, key: string, paymentId: string, targets: Allocation[] | null) {
  const t = targets ? allocations(targets) : null;
  const out = await command<number>(db, "supplier_payment_allocate", key, { payment_id: paymentId, allocations: t }, `select supplier_payment_allocate($1, $2, $3::jsonb) as r`,
    [key, paymentId, t ? JSON.stringify(t) : null]);
  return { allocated: Number(out.result), replayed: out.replayed };
}
export async function recordCreditNote(db: pg.ClientBase, key: string, branchId: string | null,
  c: { supplierId: string; number: string; amount: number; taxAmount?: number; issuedOn: string; returnId?: string | null; invoiceId?: string | null }) {
  const p: Record<string, Json> = { supplier_id: c.supplierId, number: c.number, amount: rupiah(c.amount), issued_on: c.issuedOn };
  if (c.taxAmount != null) p.tax_amount = rupiah(c.taxAmount);
  if (c.returnId) p.return_id = c.returnId;
  if (c.invoiceId) p.invoice_id = c.invoiceId;
  const out = await command<string>(db, "supplier_credit_note_record", key, { branch_id: branchId, credit_note: p }, `select supplier_credit_note_record($1, $2, $3::jsonb) as r`,
    [key, branchId, JSON.stringify(p)]);
  return { creditNoteId: out.result, replayed: out.replayed };
}
export async function applyCredit(db: pg.ClientBase, key: string, creditNoteId: string, invoiceId: string, amount: number | null = null) {
  const out = await command<number>(db, "supplier_credit_apply", key, { credit_note_id: creditNoteId, invoice_id: invoiceId, amount },
    `select supplier_credit_apply($1, $2, $3, $4) as r`, [key, creditNoteId, invoiceId, amount == null ? null : rupiah(amount)]);
  return { applied: Number(out.result), replayed: out.replayed };
}
// 0256 (rulebook 81): finance asks and the owner decides every one in Persetujuan; an owner writes off at once, with a reason.
export async function requestWriteOff(db: pg.ClientBase, key: string, returnId: string, reason: string) {
  const out = await command<{ request_id: string; approval_id: string; state: "pending" | "approved" }>(db, "supplier_write_off_request", key, { return_id: returnId, reason },
    `select supplier_write_off_request($1, $2, $3) as r`, [key, returnId, reason]);
  return { requestId: out.result.request_id, approvalId: out.result.approval_id, state: out.result.state, replayed: out.replayed };
}
// 0256 (rulebook 82): the supplier pays a credit note back by bank instead of deducting it. Finance.
export async function recordCreditRefund(db: pg.ClientBase, key: string, creditNoteId: string, r: { amount: number; receivedOn: string; reference: string }) {
  const p: Record<string, Json> = { amount: rupiah(r.amount), received_on: r.receivedOn, reference: r.reference };
  const out = await command<string>(db, "supplier_credit_refund_record", key, { credit_note_id: creditNoteId, refund: p }, `select supplier_credit_refund_record($1, $2, $3::jsonb) as r`,
    [key, creditNoteId, JSON.stringify(p)]);
  return { refundId: out.result, replayed: out.replayed };
}
export async function reversePayable(db: pg.ClientBase, key: string, kind: "invoice" | "payment" | "credit_note" | "credit_refund", id: string, reason: string) {
  const out = await command(db, "supplier_payable_reverse", key, { kind, id, reason }, `select supplier_payable_reverse($1, $2, $3) as r`, [kind, id, reason]);
  return { replayed: out.replayed };
}

// ── Readers ─────────────────────────────────────────────────────────────────────────────────────────────
export type PurchasingContext = {
  role: string; active_branch_id: string | null; branches: { id: string; name: string }[]; destinations: { id: string; name: string }[]; money: boolean; can_supplier: boolean; can_po: boolean;
  can_receive: boolean; can_return: boolean; can_transfer: boolean; can_invoice: boolean; can_pay: boolean;
  suppliers: { id: string; name: string; active: boolean; payment_terms_days: number }[]; items: { id: string; name: string; code: string; unit: string }[];
};
export type PoRow = { id: string; number: string; branch_id: string; supplier_id: string; supplier_name: string; state: PoState; expected_date: string | null; note: string | null;
  created_at: string; sent_at: string | null; cancel_reason: string | null; closed_short_reason: string | null; total: number | null };
export type ReceiptRow = { id: string; branch_id: string; supplier_id: string; supplier_name: string; po_id: string | null; po_number: string | null; depot_id: string;
  delivery_note: string | null; received_at: string; received_as: string; received_by: string;
  checks: { checked: boolean; temperature: number | null; mismatch: string | null } | null; reversed: { at: string; reason: string; by: string } | null;
  review: { state: (typeof PO_REQUEST_STATES)[number]; approval_id: string; reason: string | null } | null;
  lines: { receipt_id: string; batch_id: string; batch_no: string; expiry: string; item: string; unit: string; quantity: number; unit_cost: number | null; grni: number | null; invoiced: boolean; bonus: boolean }[] };
export type PoDetail = PoRow & {
  lines: { id: string; item_id: string; name: string; unit: string; ordered: number; received: number; active: boolean; unit_price: number | null;
    list_price?: number | null; discount_pct?: number | null; discount_rp?: number | null }[]; // unit_price is net
  advance?: { paid: number; left: number } | null; // Bayar di Muka of this order, for cost readers
  receipts: ReceiptRow[];
};
export type Balance = { supplier_id: string; supplier_name: string; invoiced_total: number; allocated_payments: number; unallocated_payments: number; applied_credits: number;
  available_credits: number; open_payable: number; net_balance: number };
export type PayableBlock = "owner_review_pending" | "owner_review_refused" | "owner_review_cancelled"; // a receipt without an order waits for the owner (0234)
export type PayableOverview = {
  branch_id: string; today: string;
  invoices: { id: string; supplier_id: string; supplier_name: string; number: string; kind: string; invoice_date: string; due_date: string; total: number; paid: number;
    credited: number; outstanding: number; state: InvoiceState; overdue: boolean; variance: number | null; blocked: PayableBlock | null }[];
  uninvoiced: { receipt_id: string; supplier_id: string; supplier_name: string; item: string; unit: string; batch_no: string; quantity: number; unit_cost: number; grni: number;
    received_at: string; delivery_note: string | null }[];
  payments: { id: string; supplier_id: string; supplier_name: string; amount: number; unallocated: number; method: PaymentMethod; paid_on: string; reference: string | null;
    state: LedgerState; po_id: string | null; po_number: string | null }[];
  credit_notes: { id: string; supplier_id: string; supplier_name: string; number: string; amount: number; available: number; source: string; issued_on: string; state: LedgerState }[];
  expected_credits: { return_id: string; supplier_id: string; supplier_name: string; amount: number; uncosted: boolean; created_at: string; write_off_waiting: boolean }[];
  written_off: { return_id: string; supplier_id: string; supplier_name: string; amount: number; created_at: string; closed_at: string; reason: string }[]; // no credit came since
  credit_refunds: { id: string; supplier_name: string; number: string; amount: number; received_on: string; reference: string; state: LedgerState }[]; // the last 90 days
  balances: Balance[];
};
export const read = async <T>(db: pg.ClientBase, sql: string, args: unknown[]): Promise<T> => (await call(() => db.query(sql, args))).rows[0].r as T;
export const purchasingContext = (db: pg.ClientBase) => read<PurchasingContext>(db, `select purchasing_context() as r`, []);
export const listPurchaseOrders = (db: pg.ClientBase, branchId: string | null, state: PoState | null = null) =>
  read<PoRow[]>(db, `select po_list($1, $2) as r`, [branchId, state]);
export type LastPrice = { price: number; supplier: string; on: string };
/** What each item cost per use unit at its last receipt in the branch that was not corrected (0354), by item id. */
export async function lastPrices(db: pg.ClientBase, branchId: string | null): Promise<Record<string, LastPrice>> {
  return read<Record<string, LastPrice>>(db, `select coalesce(jsonb_object_agg(item_id, jsonb_build_object('price', unit_price, 'supplier', supplier_name, 'on', received_on)), '{}'::jsonb) as r from po_last_prices($1)`, [branchId]);
}
export const getPurchaseOrder = (db: pg.ClientBase, poId: string) => read<PoDetail>(db, `select po_get($1) as r`, [poId]);
export type PoApproval = {
  needed: boolean; // a draft at or above the limit in force now
  can_request: boolean; owner_from: number | null;
  request: { state: (typeof PO_REQUEST_STATES)[number]; approval_id: string; amount: number | null; requested_at: string; own: boolean; requested_by: string | null; decided_at: string | null;
    decided_by: string | null; decision_reason: string | null } | null; // the newest one
};
export const purchaseOrderApproval = (db: pg.ClientBase, poId: string) => read<PoApproval>(db, `select po_approval_get($1) as r`, [poId]);
// The owner approval of each draft at a branch, for the PO list: the PO page's own reader, so both say the same.
// lazy: one po_approval_get per draft (a branch has few); return it from po_list when a branch keeps hundreds of drafts.
export const draftApprovals = (db: pg.ClientBase, branchId: string) =>
  read<Record<string, PoApproval>>(db, `select coalesce(jsonb_object_agg(id, po_approval_get(id)), '{}') as r from purchase_orders where branch_id = $1 and state = 'draft'`, [branchId]);
export const listReceipts = (db: pg.ClientBase, branchId: string | null, limit = 50) => read<ReceiptRow[]>(db, `select goods_receipt_list($1, $2) as r`, [branchId, limit]);
export const payableOverview = (db: pg.ClientBase, branchId: string | null) => read<PayableOverview>(db, `select payable_overview($1) as r`, [branchId]);
