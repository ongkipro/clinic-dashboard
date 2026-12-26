// Purchasing rules (0234; STOCK-28, STOCK-29, STOCK-33, BILLING-PO-BYPASS): the supplier's licence, the pharmacist's signature on a medicine
// order, a receipt prepared by purchasing and confirmed by the pharmacist, the written delegation, a wrong receipt reversed, the invoice's
// papers. The medicine rules hold per branch from the date set in purchasing_rule_starts. Same call path as payables.ts.
import { createHash } from "node:crypto";
import type pg from "pg";
import type { ItemCodes } from "../../inventory/registration";
import type { Json } from "../../../lib/command";
import { command, type InvoiceState, type PayableBlock, read, type ReceiptLine, type ReceiptRow, PayablesError } from "../payables/payables";
import type { SupplierReturn } from "../suppliers/suppliers";

const file = (name: string, content: Buffer) =>
  ({ file_name: name.replace(/[/\\]/g, "_").trim().slice(0, 200) || "dokumen", sha256: createHash("sha256").update(content).digest("hex") });

// ── Terima Barang ──────────────────────────────────────────────────────────────────────────────────────
export type ReceiptCheck = { checked?: boolean; temperature?: string | null; mismatch?: string | null };
export type ReceiptInput = { supplierId: string; poId?: string | null; depotId?: string | null; deliveryNote?: string | null; draftId?: string | null; check?: ReceiptCheck; lines: ReceiptLine[] };
// receiptId: in stock. draftId: prepared, the pharmacist confirms it (only while the rules hold at the branch).
export async function submitReceipt(db: pg.ClientBase, key: string, branchId: string | null, r: ReceiptInput) {
  const p: Record<string, Json> = { supplier_id: r.supplierId, lines: r.lines.map((l) => {
    const x: Record<string, Json> = { item_id: l.itemId, batch_no: l.batchNo, expiry: l.expiry, quantity: l.quantity };
    if (l.unitCost != null) {
      if (!Number.isSafeInteger(l.unitCost) || l.unitCost < 0) throw new PayablesError("ERR_INVALID_INPUT", "amount");
      x.unit_cost = l.unitCost;
    }
    if (l.bonus) x.bonus = true;
    return x;
  }) };
  if (r.poId) p.po_id = r.poId;
  if (r.depotId) p.depot_id = r.depotId;
  if (r.deliveryNote) p.delivery_note = r.deliveryNote;
  if (r.draftId) p.draft_id = r.draftId;
  const check: Record<string, Json> = {};
  if (r.check?.checked) check.checked = true;
  if (r.check?.temperature) check.temperature = r.check.temperature;
  if (r.check?.mismatch) check.mismatch = r.check.mismatch;
  if (Object.keys(check).length) p.check = check;
  const out = await command<{ receipt_id?: string; draft_id?: string }>(db, "goods_receipt_submit", key, { branch_id: branchId, receipt: p },
    `select goods_receipt_submit($1, $2, $3::jsonb) as r`, [key, branchId, JSON.stringify(p)]);
  return { receiptId: out.result.receipt_id ?? null, draftId: out.result.draft_id ?? null, replayed: out.replayed };
}
export async function closeReceiptDraft(db: pg.ClientBase, key: string, draftId: string, reason: string) {
  const out = await command(db, "goods_receipt_draft_close", key, { draft_id: draftId, reason }, `select goods_receipt_draft_close($1, $2) as r`, [draftId, reason]);
  return { replayed: out.replayed };
}
export async function reverseReceipt(db: pg.ClientBase, key: string, receiptId: string, reason: string) {
  const out = await command<string>(db, "goods_receipt_reverse", key, { receipt_id: receiptId, reason }, `select goods_receipt_reverse($1, $2, $3) as r`, [key, receiptId, reason]);
  return { reversalId: out.result, replayed: out.replayed };
}
// Asks the owner again after a refusal; the first request is made by the receipt itself.
export async function askReceiptReview(db: pg.ClientBase, key: string, receiptId: string, note: string) {
  const out = await command<string>(db, "receipt_review_ask", key, { receipt_id: receiptId, note }, `select receipt_review_ask($1, $2, $3) as r`, [key, receiptId, note]);
  return { approvalId: out.result, replayed: out.replayed };
}

// ── Medicine: licence, signature, delegation, start date ───────────────────────────────────────────────
export type LicenceInput = { kind: "produsen" | "distributor"; licenceNo: string; licenceUntil?: string | null; certificateNo: string; certificateUntil: string };
export async function recordLicence(db: pg.ClientBase, key: string, supplierId: string, l: LicenceInput) {
  const p: Record<string, Json> = { kind: l.kind, licence_no: l.licenceNo, certificate_no: l.certificateNo, certificate_until: l.certificateUntil };
  if (l.licenceUntil) p.licence_until = l.licenceUntil;
  const out = await command<string>(db, "supplier_licence_record", key, { supplier_id: supplierId, licence: p }, `select supplier_licence_record($1, $2, $3::jsonb) as r`, [key, supplierId, JSON.stringify(p)]);
  return { licenceId: out.result, replayed: out.replayed };
}
export async function signPurchaseOrder(db: pg.ClientBase, key: string, poId: string, version: string) {
  const out = await command<string>(db, "po_sign", key, { po_id: poId, version }, `select po_sign($1, $2, $3) as r`, [key, poId, version]);
  return { signatureId: out.result, replayed: out.replayed };
}
export async function setPurchasingRules(db: pg.ClientBase, key: string, branchId: string, startsOn: string, active: boolean) {
  const out = await command<string>(db, "purchasing_rules_set", key, { branch_id: branchId, starts_on: startsOn, active }, `select purchasing_rules_set($1, $2, $3::date, $4) as r`, [key, branchId, startsOn, active]);
  return { startId: out.result, replayed: out.replayed };
}
export type DelegationInput = { staffId: string; validFrom: string; validUntil: string; paperRef: string; fileName: string; content: Buffer };
export async function recordDelegation(db: pg.ClientBase, key: string, branchId: string | null, d: DelegationInput) {
  const p = { staff_id: d.staffId, valid_from: d.validFrom, valid_until: d.validUntil, paper_ref: d.paperRef, ...file(d.fileName, d.content) };
  const out = await command<string>(db, "receiving_delegation_record", key, { branch_id: branchId, delegation: p }, `select receiving_delegation_record($1, $2, $3::jsonb, $4) as r`,
    [key, branchId, JSON.stringify(p), d.content]);
  return { delegationId: out.result, replayed: out.replayed };
}
export async function revokeDelegation(db: pg.ClientBase, key: string, delegationId: string, reason: string) {
  const out = await command(db, "receiving_delegation_revoke", key, { delegation_id: delegationId, reason }, `select receiving_delegation_revoke($1, $2) as r`, [delegationId, reason]);
  return { replayed: out.replayed };
}

// ── Papers ─────────────────────────────────────────────────────────────────────────────────────────────
export async function addInvoicePaper(db: pg.ClientBase, key: string, invoiceId: string, fileName: string, content: Buffer) {
  const p = file(fileName, content);
  const out = await command<string>(db, "supplier_invoice_paper_add", key, { invoice_id: invoiceId, paper: p }, `select supplier_invoice_paper_add($1, $2, $3::jsonb, $4) as r`,
    [key, invoiceId, JSON.stringify(p), content]);
  return { paperId: out.result, replayed: out.replayed };
}
// One file, audited in the database as an export.
export async function purchasingPaper(db: pg.ClientBase, kind: "invoice" | "delegation", id: string): Promise<{ fileName: string; mediaType: string; content: Buffer; sha256: string }> {
  return read(db, `select json_build_object('fileName', file_name, 'mediaType', media_type, 'sha256', sha256, 'content', encode(content, 'base64')) as r from purchasing_paper($1, $2)`, [kind, id])
    .then((r) => ({ ...(r as { fileName: string; mediaType: string; sha256: string }), content: Buffer.from((r as { content: string }).content, "base64") }));
}

// ── Readers ─────────────────────────────────────────────────────────────────────────────────────────────
export type ReceivingFacts = {
  rules_on: boolean; today: string; near_days: number; next: { starts_on: string; active: boolean } | null; can_start: boolean; can_end: boolean; confirmer: boolean; sipa: boolean;
  medicine: string[]; cold: string[]; unlicensed: string[]; never?: string[]; codes?: ItemCodes; // codes: barcodes and the end of a registration number (0388). never: a cosmetic number on something that is injected (C11, 0344)
};
export const receivingFacts = (db: pg.ClientBase, branchId: string | null) => read<ReceivingFacts>(db, `select receiving_facts($1) as r`, [branchId]);
export type Letterhead = { clinic: string; branch: string; address: string | null; licence_number: string | null; printed_at: string };
export type PartyBlock = { name: string; address: string | null; phone: string | null };
export type PoFacts = {
  version: string; medicine: boolean; rules_on: boolean; cash: boolean; licensed: boolean; sipa: string | null; own: boolean;
  signature: { name: string; sipa: string; at: string; current: boolean } | null; draft: { id: string; at: string } | null; week: { total: number; entries: number } | null;
  letterhead: Letterhead; printed_by: string; supplier: PartyBlock;
};
export const poFacts = (db: pg.ClientBase, poId: string) => read<PoFacts>(db, `select po_facts($1) as r`, [poId]);
export type WeekTotal = { supplier_id: string; supplier_name: string; total: number; entries: number };
export const supplierWeeks = (db: pg.ClientBase, branchId: string | null) => read<WeekTotal[]>(db, `select supplier_week_list($1) as r`, [branchId]);
export type SupplierLicences = {
  cash: boolean; can_record: boolean; licensed: boolean;
  records: { id: string; kind: LicenceInput["kind"]; licence_no: string; licence_until: string | null; certificate_no: string; certificate_until: string; recorded_at: string; recorded_by: string }[];
};
export const supplierLicences = (db: pg.ClientBase, supplierId: string) => read<SupplierLicences>(db, `select supplier_licence_get($1) as r`, [supplierId]);
export type ReceiptBlocker = "receipt_reversed" | "receipt_invoiced" | "receipt_used";
export type ReceiptDetail = ReceiptRow & { branch_name: string; depot: string; blocker: ReceiptBlocker | null; held: boolean };
export const getReceipt = (db: pg.ClientBase, receiptId: string) => read<ReceiptDetail>(db, `select goods_receipt_get($1) as r`, [receiptId]);
export type ReceiptDraft = {
  id: string; branch_id: string; supplier_id: string; supplier_name: string; po_id: string | null; po_number: string | null; delivery_note: string | null; prepared_at: string; prepared_by: string;
  checks: { checked?: boolean; temperature?: string; mismatch?: string }; state: "waiting" | "returned" | "confirmed"; close_reason: string | null;
  lines: { item_id: string; name: string; unit: string; batch_no: string; expiry: string; quantity: number; bonus: boolean }[];
};
export const listReceiptDrafts = (db: pg.ClientBase, branchId: string | null) => read<ReceiptDraft[]>(db, `select goods_receipt_draft_list($1) as r`, [branchId]);
export const getReceiptDraft = (db: pg.ClientBase, id: string) => read<ReceiptDraft>(db, `select goods_receipt_draft_get($1) as r`, [id]);
export type Delegations = {
  rows: { id: string; staff: string; own: boolean; valid_from: string; valid_until: string; paper_ref: string; file_name: string; recorded_at: string; recorded_by: string; revoked_at: string | null;
    revoke_reason: string | null }[];
  candidates: { id: string; name: string }[];
};
export const listDelegations = (db: pg.ClientBase, branchId: string | null) => read<Delegations>(db, `select receiving_delegation_list($1) as r`, [branchId]);
export type PayableDetail = {
  advances: { id: string; left: number; paid_on: string; po_number: string | null; own: boolean }[]; // own: paid for the order of this invoice
  today: string; branch: { id: string; name: string }; reverse_reason: string | null;
  invoice: { id: string; supplier_id: string; supplier_name: string; number: string; kind: string; invoice_date: string; due_date: string; total: number; paid: number; credited: number; outstanding: number;
    state: InvoiceState; overdue: boolean; variance: number | null; blocked: PayableBlock | null };
  lines: { receipt_id: string; goods_receipt_id: string | null; item: string; unit: string; batch_no: string; quantity: number; grni: number; amount: number; received_at: string }[];
  papers: { id: string; file_name: string; uploaded_at: string }[];
  // 0256: the VAT the supplier charged and what of it finance credited
  tax: { amount: number; included: boolean; number: string | null; date: string | null; credited: number; can_credit: boolean } | null;
};
export const getPayable = (db: pg.ClientBase, invoiceId: string) => read<PayableDetail>(db, `select payable_get($1) as r`, [invoiceId]);
/** The payments put on one supplier invoice, oldest first; one taken back stays in the list. Read under RLS (supplier_payments_read: the roles that see cost). */
export type InvoicePayment = { id: string; paid_on: string; method: string; reference: string | null; amount: number; reversed: boolean };
export const invoicePayments = async (db: pg.ClientBase, invoiceId: string) => (await db.query<InvoicePayment>(
  `select a.id, p.paid_on::text as paid_on, p.method, p.reference, a.amount::float8 as amount, (a.reversed or p.state = 'reversed') as reversed
     from supplier_payment_allocations a join supplier_payments p on p.tenant_id = a.tenant_id and p.id = a.payment_id where a.invoice_id = $1 order by a.allocated_at, a.id`, [invoiceId])).rows;
export type ReturnDetail = SupplierReturn & { letterhead: Letterhead; returned_by: string; printed_by: string; supplier: PartyBlock };
export const getReturn = (db: pg.ClientBase, returnId: string) => read<ReturnDetail>(db, `select supplier_return_get($1) as r`, [returnId]);
