// Konsol Vendor › Tagihan Server (UX-43; T-103 increment 2; Panel 2 option A). The console names its caller by the vendor session token; the
// database runs the vendor guard (role, IP allowlist; the code of the day to read, a code of the last 10 minutes to change something, 0604), logs every authenticated outcome and re-reads the caller's authority
// after its last wait. Requests are server_fee_change / invoice_waiver only; deciding never applies: the worker
// does (applyApprovedRequests, 0208). The support note is evidence only: it never changes an attempt, the outstanding or whether a new attempt is allowed (not D2).
import type pg from "pg";
import { withAuthorityRecheck } from "../authority";
import type { BankAccount, BillPaper, Withholding } from "./billing";
import { call, type ConsoleCall, type Result } from "../tenants/tenants";

export type BillingGates = { settlement_confirmed: boolean; fee_bearer: "vendor" | null; tax_treatment_set: boolean; vendor_tax_status_set: boolean;
  bank_account_set: boolean; income_tax_set: boolean; pending_decisions: number };
// `first_bill`: a live clinic without any bill (V1): what the button would make, with the fee used and whether it is the default.
export type BillingTenantRow = { id: string; name: string | null; state: string; issued: number; outstanding: number; reviews: number; pending_requests: number;
  first_bill: { since: string; bills: number; fee: number; fee_default: boolean; held: boolean } | null; transfers_waiting: number; slips_waiting: number;
  oldest: { id: string; number: string; period: string; due_date: string; payable: number; late_days: number } | null; late_bills: number;
  contact: { name: string; whatsapp: string | null; email: string | null } | null };
export type BillingList = { role: string; gates: BillingGates; tenants: BillingTenantRow[]; billed_this_year: number; is_pkp: boolean | null };
export type PlannedBill = { period: string; kind: "first" | "monthly"; service_from: string; service_to: string; issue_date: string; due_date: string; fee_amount: number;
  fee_default: boolean; days: number; days_in_month: number; amount: number; vat: number | null };
export type ConsoleTransfer = { id: string; received_on: string; amount: number; sender: string; reference: string; state: "recorded" | "confirmed" | "rejected"; mine: boolean;
  decision_reason: string | null; recorded_by: string | null; decided_by: string | null };
export type ConsoleAttempt = { id: string; reff_id: string; channel: string; amount: number; state: string; rc: string | null; closed_by: string | null;
  expires_at: string; advice_count: number; channel_cost: number | null; observations: { at: string; interpreted: string; rc: string | null; status: string | null; amount: string | null }[];
  notes: { at: string; evidence_ref: string; reason: string }[] };
export type ConsoleInvoice = { id: string; number: string; kind: "first" | "monthly"; period: string; service_from: string; service_to: string; issue_date: string;
  due_date: string; fee_amount: number; fee_source: string; proration: { days: number; days_in_month: number }; amount: number; vat: number; total: number;
  state: string; outstanding: number; payable: number; vat_status: "pkp" | "non_pkp" | null; tax_invoice: { number: string; date: string } | null; withholding: Withholding | null;
  transfers: ConsoleTransfer[]; attempts: ConsoleAttempt[]; reminders: { kind: "due" | "plus7" | "plus14" | "slip_ended"; sent_at: string }[] };
export type BillingRequest = { id: string; kind: "server_fee_change" | "invoice_waiver"; payload: Record<string, unknown>; reason: string; state: string;
  requested_by: string | null; requested_at: string; decided_by: string | null; decided_at: string | null; consumed: boolean; mine: boolean };
// 0660. `step`: how often it was closed and opened again (even = open); `stands`: why it cannot be closed yet; `by` null = the matter itself came back.
export type BillingReview = { id: string; kind: string; subject_id: string | null; period: string | null; created_at: string; step: number;
  stands: "review_held" | "review_checking" | "review_holds_bill" | null; events: { action: "close" | "reopen"; reason: string | null; at: string; by: string | null }[] };
export type BillingDetail = { role: string; tenant: { id: string; name: string | null; state: string }; plan: PlannedBill[];
  fee_versions: { amount: number; effective_month: string; reason: string; created_at: string }[]; invoices: ConsoleInvoice[];
  credits: { kind: string; amount: number; remaining: number; reason: string; created_at: string }[];
  reviews: BillingReview[]; requests: BillingRequest[] };

export const billingList = (db: pg.Pool, c: ConsoleCall) =>
  call<BillingList>(db, `select vendor_console_billing($1, $2, $3) as r`, [c.token, c.ip, null], { tenant: null });
export const billingDetail = (db: pg.Pool, c: ConsoleCall, tenantId: string | null) =>
  call<BillingDetail>(db, `select vendor_console_billing($1, $2, $3) as r`, [c.token, c.ip, tenantId], { tenant: tenantId });
// One bill as a paper (0604): the seller, the buyer under the name the bill was issued to, the amounts and the account.
export const billPaper = (db: pg.Pool, c: ConsoleCall, tenantId: string, invoiceId: string) =>
  call<{ by: string; bill: BillPaper }>(db, `select vendor_console_bill_paper($1, $2, $3, $4) as r`, [c.token, c.ip, tenantId, invoiceId], { tenant: tenantId });

export type BillingRequestInput =
  | { kind: "server_fee_change"; amountRupiah: number; effectiveMonth: string }
  | { kind: "invoice_waiver"; invoiceId: string; amountRupiah: number };
export function requestBilling(db: pg.Pool, c: ConsoleCall, tenantId: string | null, p: BillingRequestInput, reason: string) {
  const payload = p.kind === "server_fee_change" ? { amount_rupiah: p.amountRupiah, effective_month: p.effectiveMonth } : { invoice_id: p.invoiceId, amount_rupiah: p.amountRupiah };
  return call<{ id: string }>(db, `select vendor_console_billing_request($1, $2, $3, $4, $5::jsonb, $6) as r`,
    [c.token, c.ip, tenantId, p.kind, JSON.stringify(payload), reason], { tenant: tenantId });
}
export const decideBilling = (db: pg.Pool, c: ConsoleCall, requestId: string | null, approve: boolean, reason: string) =>
  call<{ state: "approved" | "rejected" }>(db, `select vendor_console_billing_decide($1, $2, $3, $4, $5) as r`, [c.token, c.ip, requestId, approve, reason], { object: requestId });
export const cancelBilling = (db: pg.Pool, c: ConsoleCall, requestId: string | null) =>
  call<object>(db, `select vendor_console_billing_cancel($1, $2, $3) as r`, [c.token, c.ip, requestId], { object: requestId });

// Terbitkan Tagihan (UX-43; Panel 2 option b): the BILL-31 issuer for one tenant on today's date; reports issued / held by the tax gate /
// nothing due — never a success when nothing was issued.
export const issueBilling = (db: pg.Pool, c: ConsoleCall, tenantId: string | null) =>
  call<{ issued: number; held: number }>(db, `select vendor_console_billing_issue($1, $2, $3) as r`, [c.token, c.ip, tenantId], { tenant: tenantId });

// Close a review or open it again (0660): vendor finance, with a reason; no bill, payment or attempt changes. `seen` is the step on the screen.
export const setReview = (db: pg.Pool, c: ConsoleCall, reviewId: string | null, close: boolean | null, seen: number | null, reason: string) =>
  call<{ closed: boolean }>(db, `select vendor_console_billing_review_set($1, $2, $3, $4, $5, $6) as r`, [c.token, c.ip, reviewId, close, seen, reason], { object: reviewId });

// The support note (a2-2 N). Not a vendor_console_* name, so the authority re-check refusal is mapped here explicitly.
export async function noteAttempt(db: pg.Pool, c: ConsoleCall, attemptId: string | null, evidenceRef: string, reason: string): Promise<Result<object>> {
  return withAuthorityRecheck(db, c, "vendor_billing_attempt_note", { object: attemptId }, async () => {
    const r = (await db.query<{ r: { ok: boolean; code?: string; reason?: string } }>(`select vendor_billing_attempt_note($1, $2, $3, $4, $5) as r`,
      [c.token, c.ip, attemptId, evidenceRef, reason])).rows[0].r;
    return r.ok ? ({ ok: true, data: r } as const) : ({ ok: false, code: r.code ?? "ERR_FORBIDDEN", reason: r.reason } as const);
  });
}

// ── 0331 (DECIDED-q-vendor.md V2–V5): the vendor's billing values, asked by one person and approved by another; bank transfers; slips; tax invoices.
export type DecisionKind = "tax_status" | "tax_treatment" | "income_tax" | "bank_account" | "fee_bearer" | "settlement_rule";
export type BillingDecision = { id: string; kind: DecisionKind; payload: Record<string, unknown>; evidence_ref: string; responsible_name: string | null; responsible_on: string | null;
  effective_from: string; reason: string; state: "pending" | "approved" | "rejected" | "cancelled"; requested_by: string | null; requested_at: string; decided_by: string | null;
  decided_at: string | null; decision_reason: string | null; mine: boolean };
export type BillingSettings = { role: string; billed_this_year: number; decisions: BillingDecision[];
  current: { tax_status: { is_pkp: boolean; from: string | null } | null; tax_treatment: string | null; income_tax_bp: number | null; bank_account: BankAccount | null;
    fee_bearer: "vendor" | null; settlement_rules: { meaning: string; status: string }[] } };
export const billingSettings = (db: pg.Pool, c: ConsoleCall) =>
  call<BillingSettings>(db, `select vendor_console_billing_settings($1, $2) as r`, [c.token, c.ip], { object: null });
export type DecisionInput = { kind: string; payload: object; evidence: string; responsible: string | null; responsibleOn: string | null; effectiveFrom: string | null; reason: string };
export const requestDecision = (db: pg.Pool, c: ConsoleCall, d: DecisionInput) =>
  call<{ id: string }>(db, `select vendor_console_decision_request($1, $2, $3, $4::jsonb, $5, $6, $7::date, $8::date, $9) as r`,
    [c.token, c.ip, d.kind, JSON.stringify(d.payload), d.evidence, d.responsible, d.responsibleOn, d.effectiveFrom, d.reason], { object: null });
export const decideDecision = (db: pg.Pool, c: ConsoleCall, id: string | null, approve: boolean, reason: string) =>
  call<{ state: "approved" | "rejected" }>(db, `select vendor_console_decision_decide($1, $2, $3, $4, $5) as r`, [c.token, c.ip, id, approve, reason], { object: id });
export const cancelDecision = (db: pg.Pool, c: ConsoleCall, id: string | null) =>
  call<object>(db, `select vendor_console_decision_cancel($1, $2, $3) as r`, [c.token, c.ip, id], { object: id });

export type TransferInput = { invoiceId: string | null; key: string; receivedOn: string | null; amount: number | null; sender: string; reference: string };
export const recordTransfer = (db: pg.Pool, c: ConsoleCall, t: TransferInput) =>
  call<{ id: string; replayed: boolean }>(db, `select vendor_console_transfer_record($1, $2, $3, $4, $5::date, $6, $7, $8) as r`,
    [c.token, c.ip, t.invoiceId, t.key, t.receivedOn, t.amount, t.sender, t.reference], { object: t.invoiceId });
export const decideTransfer = (db: pg.Pool, c: ConsoleCall, id: string | null, approve: boolean, reason: string) =>
  call<{ state: "confirmed" | "rejected" }>(db, `select vendor_console_transfer_decide($1, $2, $3, $4, $5) as r`, [c.token, c.ip, id, approve, reason], { object: id });
export const recordTaxInvoice = (db: pg.Pool, c: ConsoleCall, invoiceId: string | null, number: string, issuedOn: string | null) =>
  call<object>(db, `select vendor_console_tax_invoice_record($1, $2, $3, $4, $5::date) as r`, [c.token, c.ip, invoiceId, number, issuedOn], { object: invoiceId });
export const decideSlip = (db: pg.Pool, c: ConsoleCall, id: string | null, approve: boolean, reason: string) =>
  call<{ state: "accepted" | "rejected" }>(db, `select vendor_console_slip_decide($1, $2, $3, $4, $5) as r`, [c.token, c.ip, id, approve, reason], { object: id });
export const slipFile = (db: pg.Pool, c: ConsoleCall, id: string | null) =>
  call<{ file_name: string; media_type: string; content: string }>(db, `select vendor_console_slip_file($1, $2, $3) as r`, [c.token, c.ip, id], { object: id });
