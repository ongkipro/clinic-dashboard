// Kasir (UX-12, PR-19, BILL-2, BILL-17, BILL-19; T-072, migration 0087, DEC-082). Server code over the Kasir
// definers; every call runs inside withTenantContext and the database decides authority (owner, manager, FO/cashier,
// finance write; the auditor reads masked), the branch, the SET-14 methods and the allocation. Writers go through
// runCommand (idempotency by key). Nothing here reaches a payment provider: QRIS, VA and payment link wait for the
// payment port (T-073), the patient balance for T-075 (ERR_NOT_AVAILABLE).
import type pg from "pg";
import { CommandError, runCommand, type Json } from "../../../lib/command";
import type { TaxCategory } from "../../tax/policy";
import { cancelCharge, pollCharge, type Settle } from "../../payments/payments";
import { type DiscountWhy, whyFields } from "../discounts/reasons";
import { type ListedPrice, listedFields } from "./listed-price";
import { deployEnv } from "../../vendor/profile/profile";
import { refusals } from "../../refusals";

export class KasirError extends CommandError {}
const KNOWN = new Set([
  "ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT", "ERR_GATE_CLOSED",
  "ERR_NOT_AVAILABLE", "ERR_BALANCE_INSUFFICIENT", "ERR_MIN_DP_NOT_MET",
]);
const { call, command } = refusals(KasirError, KNOWN);
export { call };

// ── Writers ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type OpenInput = { branchId?: string | null; patientId?: string | null; visitId?: string | null; counter?: boolean; closingBcId?: string | null; requestId?: string | null };
// closingBcId and requestId: named by the same form in a command of their own (attributeSale, linkRequestBill); here they only belong to what the key stands for
export async function openKasirInvoice(db: pg.ClientBase, key: string, o: OpenInput) {
  const p: Record<string, Json> = {};
  if (o.patientId) p.patient_id = o.patientId;
  if (o.visitId) p.visit_id = o.visitId;
  if (o.counter) p.counter = true;
  const out = await command<string>(db, "invoice_open", key, { branch_id: o.branchId ?? null, invoice: p, ...(o.closingBcId ? { closing_bc_staff_id: o.closingBcId } : {}), ...(o.requestId ? { request_id: o.requestId } : {}) }, `select invoice_open($1, $2, $3::jsonb) as r`,
    [key, o.branchId ?? null, JSON.stringify(p)]);
  return { invoiceId: out.result, replayed: out.replayed };
}

// planItemId: an addition line (T-074, PR-15); an invoice is all addition lines or all ordinary ones.
// why (P06, 0259): every manual discount says why.
export type { DiscountWhy };
export type KasirLine = { itemId: string; quantity: number; discount?: number; planItemId?: string; substitutionId?: string; promoCode?: string; selectionItemId?: string; dispensingId?: string; why?: DiscountWhy; listed?: ListedPrice }; // substitutionId: T-076; promoCode: T-081; selectionItemId: T-105 G-Q4 S1 (the visit selection row this line bills, exact quantity); dispensingId: P03 (the waiting medicine this line bills, all its whole units)
// discount_pending (T-080): lines whose manual discount waits in Persetujuan (issued at full price, not payable yet).
// promo_lines (T-081): lines carrying a promo code (its use reserved).
export type Issued = { invoice_id: string; number: string; issued_at: string; is_pkp_at_issue: boolean; total: number; discount_pending: number; promo_lines: number };
const issueBody = (lines: KasirLine[]) => ({ lines: lines.map((l) => ({ item_id: l.itemId, quantity: l.quantity, ...(l.discount !== undefined ? { discount: l.discount } : {}),
    ...(l.planItemId ? { plan_item_id: l.planItemId } : {}), ...(l.substitutionId ? { substitution_id: l.substitutionId } : {}),
    ...(l.promoCode ? { promo_code: l.promoCode } : {}), ...(l.selectionItemId ? { selection_item_id: l.selectionItemId } : {}), ...(l.dispensingId ? { dispensing_id: l.dispensingId } : {}),
    ...whyFields(l.why), ...listedFields(l.listed) })) });
// A prescription medicine billed by hand gets its name here (0642): a line that names nothing can be sold work that the journal never books. One waiting row of
// that item: the line takes it, and the database holds its quantity to the prescription. More than one: the cashier picks the rows from the list. No waiting
// prescription of the item: as it came. A medicine an earlier line pays in part keeps its unnamed rest; finance names it in Produk Belum Ditagih.
async function nameMedicines(db: pg.ClientBase, invoiceId: string, lines: KasirLine[]): Promise<KasirLine[]> {
  const byHand = (l: KasirLine) => !l.planItemId && !l.substitutionId && !l.selectionItemId && !l.dispensingId;
  if (!lines.some(byHand)) return lines;
  const { visit_id: visit } = await kasirInvoice(db, invoiceId);
  if (!visit) return lines;
  const { products } = await kasirVisitLines(db, visit);
  const waiting = products.filter((p) => p.state === "unbilled" && p.open === p.quantity
    && !lines.some((l) => l.dispensingId === p.dispensing_id || l.selectionItemId && l.selectionItemId === p.selection_item_id));
  return lines.map((l) => {
    const rows = byHand(l) ? waiting.filter((p) => p.item_id === l.itemId) : [];
    if (!rows.some((p) => p.source === "prescription")) return l;
    if (rows.length > 1 || lines.filter((x) => byHand(x) && x.itemId === l.itemId).length > 1) throw new KasirError("ERR_VERSION_CONFLICT", "medicine_unclear");
    return { ...l, dispensingId: rows[0].dispensing_id };
  });
}
export async function issueKasirInvoice(db: pg.ClientBase, key: string, invoiceId: string, lines: KasirLine[]) {
  // the key stands for what the page sent; the names are looked up once, when the command really runs
  const out = await command<Issued>(db, "invoice_issue", key, { invoice_id: invoiceId, issue: issueBody(lines) }, `select invoice_issue($1, $2, $3::jsonb) as r`,
    async (c) => [key, invoiceId, JSON.stringify(issueBody(await nameMedicines(c, invoiceId, lines)))]);
  return { ...out.result, replayed: out.replayed };
}

// qris_manual (HYG-AUDIT-35, 0161): a counter tender like EDC — no port; details.reference (RRN / transaction id) required, once per tenant.
export const TENDER_METHODS = ["cash", "edc", "transfer", "qris", "qris_manual", "va", "payment_link", "balance", "paylater", "voucher"] as const; // paylater: tender_details, off until SET-14 lists it; voucher: 0529, off until a platform is on
export type TenderMethod = (typeof TENDER_METHODS)[number];
export type Tender = {
  method: TenderMethod;
  amount: number;
  cashTendered?: number;
  details?: { card_type?: string; bank?: string; trace?: string; approval_code?: string; reference?: string; instalment_months?: string; provider?: string };
};
export type Received = { receipt_id: string; number: string; paid: number; change: number; outstanding: number };
// `seen`: what the cashier's page said was left. Two people who each took a part of the same money from an open page recorded it twice (walk of
// 24 December): when the bill had another amount left under the lock, nothing is kept and the page has to be read again. The caller's transaction rolls back.
export async function receivePayment(db: pg.ClientBase, key: string, invoiceId: string, tenders: Tender[], seen?: number) {
  const p = {
    tenders: tenders.map((t) => ({
      method: t.method, amount: t.amount,
      ...(t.cashTendered !== undefined ? { cash_tendered: t.cashTendered } : {}),
      ...(t.details && Object.keys(t.details).length ? { details: t.details as Record<string, Json> } : {}),
    })),
  };
  const out = await command<Received>(db, "payment_receive", key, { invoice_id: invoiceId, receive: p }, `select payment_receive($1, $2, $3::jsonb) as r`,
    [key, invoiceId, JSON.stringify(p)]);
  // a resend answers as before, also when the page was read again meanwhile: "not recorded" would have it charged twice
  if (seen !== undefined && !out.replayed && out.result.outstanding + out.result.paid !== seen) throw new KasirError("ERR_VERSION_CONFLICT", "bill_moved");
  return { ...out.result, replayed: out.replayed };
}

export async function requestVoid(db: pg.ClientBase, key: string, invoiceId: string, reason: string) {
  const out = await command<string>(db, "invoice_void_request", key, { invoice_id: invoiceId, reason }, `select invoice_void_request($1, $2) as r`, [invoiceId, reason]);
  return { approvalId: out.result, replayed: out.replayed };
}

// E1-07: Cek Status and Batalkan of a port charge with the form's key (runCommand: a replay returns the stored answer, as every other
// money command). The port functions stay as they are (payments module); only the idempotency record is added here.
export async function pollChargeOnce(db: pg.ClientBase, key: string, chargeId: string) {
  const out = await call(() => runCommand<Json>(db, { command: "payment_charge_poll", key, body: { charge_id: chargeId } },
    async (c) => (await pollCharge(c, chargeId)) as unknown as Json));
  if (!out.ok) throw out.error;
  return out.result as unknown as Settle;
}
export async function cancelChargeOnce(db: pg.ClientBase, key: string, chargeId: string) {
  const out = await call(() => runCommand<null>(db, { command: "payment_charge_cancel", key, body: { charge_id: chargeId } },
    async (c) => { await cancelCharge(c, chargeId); return null; }));
  if (!out.ok) throw out.error;
}

// ── Readers ─────────────────────────────────────────────────────────────────────────────────────────────────────

// The staff a Kasir form may name at a branch (0148 kasir_branch_staff): addition collectors (FO/cashier, manager) and BCs.
export type BranchStaff = { collectors: { id: string; name: string }[]; bcs: { id: string; name: string }[] };
export const kasirBranchStaff = (db: pg.ClientBase, branchId: string) =>
  call(async () => (await db.query(`select kasir_branch_staff($1) as r`, [branchId])).rows[0].r as BranchStaff);
// What the Kasir may sell or take for a patient at a branch (0148 kasir_patient_sale_options): package items with the branch price (E1-01)
// and scheduled appointments owing a booking DP (E1-10).
export type PatientSaleOptions = { packages: { item_id: string; name: string; price: number | null }[]; dp_due: { id: string; starts_at: string; name: string; amount: number }[] };
export const kasirPatientSaleOptions = (db: pg.ClientBase, branchId: string, patientId: string) =>
  call(async () => (await db.query(`select kasir_patient_sale_options($1, $2) as r`, [branchId, patientId])).rows[0].r as PatientSaleOptions);
// The sale attribution of a tagihan (0148 kasir_sale_attribution): active closing/guiding BC and a pending correction.
export type SaleAttribution = { invoice_id: string; branch_id: string; closing: { id: string; name: string } | null; guiding: { id: string; name: string } | null; pending: boolean };
export const kasirSaleAttribution = (db: pg.ClientBase, invoiceId: string) =>
  call(async () => (await db.query(`select kasir_sale_attribution($1) as r`, [invoiceId])).rows[0].r as SaleAttribution);

export type PatientRef = { id: string; name: string | null; mrn: string } | null;
export type InvoiceRow = {
  id: string; number: string | null; state: "draft" | "issued" | "void"; counter: boolean; visit_id: string | null; issued_at: string | null;
  patient: PatientRef; total: number; outstanding: number; void_pending: boolean;
  taken_off?: number; // 0250: of items taken off after the bill was issued; already out of total and received
  received: number; // 0210: paid on the lines (a simulated payment is not); less than the total with nothing outstanding: a receivable, or cancelled
};
export type KasirQueue = {
  now: string; branch: { id: string; name: string }; role: string;
  ready: { visit_id: string; checked_in_at: string; patient: PatientRef; draft_id: string | null }[];
  // T-079: consultation visits owing the SET-6 fee (only while SET-6 is set); E1-08 renders them.
  // waits (0224): why the fee is early: a chosen package or choice is not billed yet, or the examination is not signed; null: due now.
  consultation_due: { visit_id: string; checked_in_at: string; patient: PatientRef; amount: number; waits: "package" | "bill" | "unsigned" | null }[];
  // 0232 (P03): open visits with a product or medicine that no bill pays yet, besides those in `ready`; handed: something already left the pharmacy.
  products: { visit_id: string; checked_in_at: string; patient: PatientRef; handed: boolean; draft_id: string | null }[];
  // 0215: packages the BC marked as chosen in the plan and nobody has sold since; bc_id is the BC to name on the sale.
  packages: { visit_id: string; checked_in_at: string; patient: PatientRef; item_id: string; name: string | null; bc_id: string }[];
  open: InvoiceRow[]; recent: InvoiceRow[];
};
export const kasirQueue = (db: pg.ClientBase, branchId: string | null = null) =>
  call(async () => (await db.query(`select kasir_queue($1) as r`, [branchId])).rows[0].r as KasirQueue);
export type OpenBills = { branch: { id: string; name: string }; role: string; total: number; owed: number; page: number; rows: InvoiceRow[] };
export const openBills = (db: pg.ClientBase, branchId: string | null = null, page = 1) =>
  call(async () => (await db.query(`select kasir_open_bills($1, $2) as r`, [branchId, page])).rows[0].r as OpenBills);

// 0555: issued and voided bills, newest first, of the reader's branch (every branch for owner, finance and auditor); at most 31 (found.ts).
export type FoundInvoice = InvoiceRow & { branch: string };
export const findInvoices = (db: pg.ClientBase, by: { query: string } | { patientId: string }) =>
  call(async () => (await db.query(`select kasir_invoice_search($1, $2) as r`, "query" in by ? [by.query, null] : [null, by.patientId])).rows[0].r as FoundInvoice[]);

export type KasirLineRow = {
  id: string; item_id: string; name: string; quantity: number; unit_price: number; discount: number; line_total: number; tax_category: TaxCategory;
  discount_kind: "manual" | "promo" | null; discount_requested: number | null; // T-080: the amount waiting for approval
  promo_code: string | null; // T-081
  vat_amount: number; vat_recognised: number; paid: number; plan_item_id: string | null; dispensing: { id: string; state: string } | null;
};
export type TenderOption = { method: TenderMethod; available: boolean; blocked: "payment_port" | "balance" | "method_disabled" | null };
export type PortCharge = {
  id: string; channel: "qris" | "va" | "payment_link"; amount: number; state: "pending" | "paid" | "expired" | "failed" | "cancelled"; order_ref: string; expires_at: string;
  is_simulated: boolean; review_flag: string | null; balance_pending: number; receipt_id: string | null;
};
export type KasirInvoice = InvoiceRow & {
  branch: { id: string; name: string }; is_pkp_at_issue: boolean | null; patient_balance: number | null; voided_at: string | null; role: string; can_pay: boolean;
  lines: KasirLineRow[];
  receipts: { id: string; number: string; total: number; issued_at: string; is_simulated: boolean; cancelled?: boolean; payments: { seq: number; method: TenderMethod; amount: number; change: number | null; instalment_months?: string | null; provider?: string | null }[] }[];
  tenders: TenderOption[];
  port: { provider: string; simulated: boolean } | null;
  charges: PortCharge[];
  void: { approval_id: string; state: "pending" | "approved" | "rejected" | "cancelled"; requested_at: string; reason: string | null;
    /** 0573 */ requested_by: By; decided_by: By; decided_at: string | null; decision_reason: string | null } | null;
};
export type By = { name: string; role: string } | null;
// The tenders depend on the deployment (T-073: the mock port is never offered in production, BILL-29).
export const kasirInvoice = (db: pg.ClientBase, invoiceId: string) =>
  call(async () => {
    await db.query(`select set_config('app.deploy_env', $1, true)`, [deployEnv()]);
    return (await db.query(`select kasir_invoice_get($1) as r`, [invoiceId])).rows[0].r as KasirInvoice;
  });

/** What payment_receive takes on this bill now: the figure of kasir_payable (0096), so without the lines whose discount still waits. The app role may not call
 *  that function; the same rows are read here, on the server, and tests/cashier/discounts.test.ts holds the two equal. */
export async function payableNow(db: pg.ClientBase, i: KasirInvoice): Promise<number> {
  const waiting = i.lines.filter((l) => l.discount_requested != null);
  if (i.state !== "issued" || waiting.length === 0) return i.outstanding;
  const off = (await db.query<{ id: string; off: string }>(`select id, cancelled_amount + receivable_amount as off from invoice_lines where id = any($1::uuid[])`, [waiting.map((l) => l.id)])).rows;
  return waiting.reduce((n, l) => n - Math.max(0, Number(l.line_total) - Number(off.find((x) => x.id === l.id)?.off ?? 0) - Number(l.paid)), Number(i.outstanding));
}

// 0232 (P03): one waiting or handed product or medicine of the visit as the cashier may see it: never why, never how it is used.
export type VisitProduct = {
  dispensing_id: string; item_id: string; name: string; source: "prescription" | "selection"; selection_item_id: string | null /* only when a line can bill the whole row */; quantity: number; open: number; handed: boolean;
  price: number | null; state: "unbilled" | "billed" | "declined" | "covered"; cause: "not_taken" | "refunded" | null;
};
export type VisitLines = {
  visit_id: string; branch_id: string; closed: boolean; patient: PatientRef;
  issued: InvoiceRow | null; // 0224: the live bill of the choice itself, never the consultation fee or an addition's bill
  // selection_item_id (T-105 G-Q4 S1): set for a product row a line can link exactly (integer quantity); billed: a live line bills it
  lines: { item_id: string; name: string; kind: "service" | "product"; quantity: number; price: number | null; price_today?: number | null /* the price on the bill is that of the booking day when it is lower (0279) */; selection_item_id: string | null; billed: boolean; session: boolean; free?: boolean; dropped?: boolean }[];
  later: InvoiceRow[]; // the visit's other ordinary bills, oldest first
  products: VisitProduct[];
  rebill: { item_id: string; name: string | null; units: number; price: number | null }[]; // treatments and chosen products whose money went back in full before they were given
  stopped: { invoice_id: string; line_id: string; name: string; paid: number }[]; // on a bill, but taken off the queue by the pharmacist: the money goes back
  // session (0215): a reserved package session pays it, so it is not billed; free (0259): care linked to a complaint or an incident, not billed either
  // dropped (0232): a chosen product the patient did not take, or the pharmacist cancelled; from 0248 also a treatment the patient refuses: nothing of it is left to bill
};
export const kasirVisitLines = (db: pg.ClientBase, visitId: string) =>
  call(async () => (await db.query(`select kasir_visit_lines($1) as r`, [visitId])).rows[0].r as VisitLines);

/** barcode: of its stock item; ended: the day its registration number ended (0388). */
export type CounterItem = { /** file name of its photo (0636) */ photo?: string | null; stock?: { free: number; unit: string } | null; item_id: string; code: string; barcode?: string | null; ended?: string | null; name: string; tax_category: TaxCategory; price: number | null };
export const kasirCounterItems = (db: pg.ClientBase, branchId: string | null, query: string | null = null) =>
  call(async () => (await db.query(`select kasir_counter_items($1, $2) as r`, [branchId, query])).rows[0].r as CounterItem[]);

export type Receipt = {
  // invoice_id: null for an Isi Saldo receipt (T-076).
  id: string; number: string; invoice_id: string | null; total: number; paper: "a4" | "80mm" | "58mm"; body: string; issued_at: string; is_simulated: boolean;
  payments: { seq: number; method: TenderMethod; amount: number; change: number | null; first_method?: TenderMethod | null; corrected_at?: string | null }[]; // first_method: recorded, then corrected (0356)
  // 0490 Batalkan Pembayaran: the last request on this receipt, why it cannot be asked (null: it can), who took the money
  cancel?: { state: "pending" | "approved" | "rejected" | "cancelled"; requested_at: string; decided_at: string | null; approval_id: string; mine: boolean; reason: string | null; decision_reason: string | null; decided_by: string | null } | null;
  cancel_blocked?: string | null; taken_by?: { name: string; mine: boolean } | null;
};
export const getReceipt = (db: pg.ClientBase, receiptId: string) =>
  call(async () => (await db.query(`select receipt_get($1) as r`, [receiptId])).rows[0].r as Receipt);
