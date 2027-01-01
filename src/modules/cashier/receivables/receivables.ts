// Piutang & Refund (PR-21, PR-37, PR-15, B-04, B-14, B-18; T-078, migration 0094, DEC-090). Server code over the refund and
// receivable definers; every call runs inside withTenantContext and the database decides authority, the branch, the room on
// the line (the shared moved_to_balance ceiling), the SET-11 approver and the money moves. A refund goes to the patient balance
// by default; a cash refund is an approved exception (Persetujuan), then paid at the drawer. A visit's delivered unpaid remainder
// becomes a receivable so the visit can close; it is collected later (KW receipt) or written off by the owner.
import type pg from "pg";
import { CommandError, lockClinic, type Json } from "../../../lib/command";
import { refusals } from "../../refusals";

export class ReceivableError extends CommandError {}
const KNOWN = new Set([
  "ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT", "ERR_NOT_AVAILABLE",
  "ERR_APPROVER_IS_REQUESTER", "ERR_BALANCE_INSUFFICIENT", "ERR_GATE_CLOSED", // the last: VAT on a consultation fee that comes back
]);
const { call, command } = refusals(ReceivableError, KNOWN);
export { call, command };

// ── Refunds ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type RefundCause = "clinic" | "doctor" | "patient";
export type RefundAccount = { bank: string; holder: string; number: string };
// P05 (0249): cause (not given: the patient's own choice), the patient's yes to balance when the clinic or the doctor caused it, a clinical complaint for harm.
export type RefundInput = {
  amount: number; destination?: "balance" | "cash"; reason: string; returnedQuantity?: number;
  cause?: RefundCause; patientAgreed?: boolean; complaintId?: string; goodsLeft?: boolean; account?: RefundAccount;
};
// `seen`: what the page showed as refundable. The same refund sent from two open pages would be recorded twice; the lock lines them up and the second is
// refused and read again (the caller's transaction rolls back). A resend of the same key answers as before.
export async function requestRefund(db: pg.ClientBase, key: string, lineId: string, r: RefundInput, seen?: { invoiceId: string; room: number }) {
  const p: Record<string, Json> = { amount: r.amount, reason: r.reason };
  if (r.destination) p.destination = r.destination;
  if (r.returnedQuantity !== undefined) p.returned_quantity = r.returnedQuantity;
  if (r.cause) p.cause = r.cause;
  if (r.patientAgreed !== undefined) p.patient_agreed = r.patientAgreed;
  if (r.complaintId) p.complaint_id = r.complaintId;
  if (r.goodsLeft !== undefined) p.goods_left = r.goodsLeft;
  if (r.account) p.account = r.account;
  // fee_deducted (T-079): the consultation fee re-charged from this refund (PR-12), 0 otherwise.
  if (seen) await db.query(`select pg_advisory_xact_lock(hashtextextended('refund_line:' || $1, 0))`, [lineId]);
  if (seen) await lockClinic(db);
  const before = seen && (await refundOptions(db, seen.invoiceId)).lines.find((l) => l.id === lineId)?.room;
  const out = await command<{ refund_id: string; state: string; approval_id: string | null; fee_deducted: number }>(db, "refund_request", key, { line_id: lineId, refund: p },
    `select refund_request($1, $2, $3::jsonb) as r`, [key, lineId, JSON.stringify(p)]);
  if (seen && !out.replayed && before !== seen.room) throw new ReceivableError("ERR_VERSION_CONFLICT", "refund_moved");
  return out.result;
}
export async function payRefund(db: pg.ClientBase, key: string, refundId: string, method: "cash" | "transfer" | "split" | "paylater" | "voucher", details?: { bank?: string; reference?: string }) {
  const p: Record<string, Json> = { method };
  if (details) p.details = details;
  const out = await command<{ refund_id: string; state: string; fee_deducted: number }>(db, "refund_pay", key, { refund_id: refundId, pay: p },
    `select refund_pay($1, $2, $3::jsonb) as r`, [key, refundId, JSON.stringify(p)]);
  return { ...out.result, replayed: out.replayed };
}

// ── Receivables ─────────────────────────────────────────────────────────────────────────────────────────────────────

export async function convertToReceivable(db: pg.ClientBase, key: string, visitId: string, seen?: number) {
  const out = await command<{ receivable_id: string; amount: number }>(db, "receivable_convert", key, { visit_id: visitId },
    `select receivable_convert($1, $2) as r`, async (c) => {
      if (seen !== undefined) {
        await lockClinic(c);
        // Against what the page reads, not the converted sum: a line that waits for its discount is in the first and not in the second (0096).
        const shown = (await piutang(c, null)).convertible.find((v) => v.visit_id === visitId);
        if (shown && shown.amount !== seen) throw new ReceivableError("ERR_VERSION_CONFLICT", "conversion_moved");
      }
      return [key, visitId];
    });
  return out.result;
}
export type Collection = { method: "cash" | "edc" | "transfer" | "balance" | "qris_manual" | "paylater"; amount: number; cashTendered?: number; details?: Record<string, string> };
export async function collectReceivable(db: pg.ClientBase, key: string, receivableId: string, c: Collection, seen?: number) {
  const p: Record<string, Json> = { method: c.method, amount: c.amount };
  if (c.cashTendered !== undefined) p.cash_tendered = c.cashTendered;
  if (c.details) p.details = c.details;
  const out = await command<{ receipt_id: string; number: string; open: number; change: number }>(db, "receivable_collect", key,
    { receivable_id: receivableId, collect: p }, `select receivable_collect($1, $2, $3::jsonb) as r`, [key, receivableId, JSON.stringify(p)]);
  // As for receivePayment, the locked result gives the exact remainder before this payment. Throwing rolls back the receipt too.
  if (seen !== undefined && !out.replayed && out.result.open + c.amount !== seen) throw new ReceivableError("ERR_VERSION_CONFLICT", "receivable_moved");
  return { ...out.result, replayed: out.replayed };
}
// Check the amount in the dialog under the writer lock, only on a new command. A replay must still find its original approval.
// Missing or RLS-hidden rows fall through so the database definer returns the authoritative ERR_FORBIDDEN / ERR_NOT_FOUND.
async function checkWriteOff(db: pg.ClientBase, id: string, seen?: number) {
  if (seen === undefined) return;
  await lockClinic(db);
  const r = (await db.query(`select amount - collected_amount - written_off_amount as remaining from receivables where id = $1`, [id])).rows[0];
  if (r && Number(r.remaining) !== seen) throw new ReceivableError("ERR_VERSION_CONFLICT", "receivable_moved");
}
export async function requestWriteOff(db: pg.ClientBase, key: string, receivableId: string, reason: string, seen?: number) {
  const out = await command<string>(db, "receivable_write_off_request", key, { receivable_id: receivableId, reason },
    `select receivable_write_off_request($1, $2) as r`, async (c) => {
      await checkWriteOff(c, receivableId, seen);
      return [receivableId, reason];
    });
  return { approvalId: out.result };
}
export async function writeOffAsOwner(db: pg.ClientBase, key: string, receivableId: string, reason: string, seen?: number) {
  const out = await command<{ write_off_id: string; approval_id: string }>(db, "receivable_write_off_owner", key, { receivable_id: receivableId, reason },
    `select receivable_write_off_owner($1, $2, $3) as r`, async (c) => {
      await checkWriteOff(c, receivableId, seen);
      return [key, receivableId, reason];
    });
  return out.result;
}

// ── Readers ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Patient = { id: string; name: string | null; mrn: string };
export type ReceivableRow = {
  id: string; branch_id: string; patient: Patient; visit_id: string | null; amount: number; collected: number; written_off: number; open: number;
  state: "open" | "collected" | "written_off" | "opening_reversed"; write_off_pending: boolean; created_at: string;
  billed_on?: string; // the day of its oldest bill, from which the age counts (0245)
  age_days: number; bucket: "0-30" | "31-60" | "61-90" | ">90";
  collector: string | null; created_by: string | null; lines: { name: string; amount: number }[];
};
export type RefundRow = {
  id: string; kind: "line" | "deposit" | "payout"; patient: Patient; invoice_id: string | null; amount: number; destination: "balance" | "cash";
  cause?: RefundCause | null; type?: string | null; // 0249: null on an older refund
  state: "requested" | "approved" | "paid" | "failed"; delivered: boolean; reason: string | null; approval_id: string | null; requested_at: string; paid_at: string | null;
};
export type Piutang = { role: string; receivables: ReceivableRow[]; refunds: RefundRow[]; convertible: { visit_id: string; patient: Patient; amount: number }[] };
export const piutang = (db: pg.ClientBase, branchId: string | null) =>
  call(async () => (await db.query(`select piutang_get($1) as r`, [branchId])).rows[0].r as Piutang);

/** The bills a debt came from, however old (0659); more than one when several bills of the visit were owed. `known` false: the data does not say it (an imported debt). */
export type ReceivableSource = { known: boolean; bills: { id: string; number: string | null; issued_at: string | null }[] };
export const receivableSource = (db: pg.ClientBase, receivableId: string) =>
  call(async () => (await db.query(`select receivable_source($1) as r`, [receivableId])).rows[0].r as ReceivableSource);

// kind, quantity, unit_price, substitution: 0210; unit_price is before the discount, substitution the price difference of a dearer package session
export type RefundLine = {
  id: string; name: string; kind: "service" | "product" | "package" | "material"; quantity: number; unit_price: number; substitution: boolean;
  line_total: number; room: number; delivered: boolean; blocked: string | null;
  // 0249
  paid: number; cancelled: number; moved: number; given: number; methods: Record<string, number>; /** paid with a paylater and not back yet: goes through the provider first */ paylater?: number; /** the last card or QRIS payment: what the machine or the bank may still undo */ last_paid_at: string | null; fee: number; units_left: number; take_off: string | null;
};
export type RefundOptions = { invoice_id: string; number: string | null; state: string; patient: Patient | null; lines: RefundLine[]; complaints: { id: string; at: string }[] };
export const refundOptions = (db: pg.ClientBase, invoiceId: string) =>
  call(async () => (await db.query(`select refund_line_options($1) as r`, [invoiceId])).rows[0].r as RefundOptions);
export type RefundPick = { id: string; number: string; total: number; patient: Patient; issued_at: string; branch: string };
/** Issued patient bills with something left to refund, newest first; the query looks in the bill number, the name and the No. RM. At most 31 (0393): the page shows 30. */
export const refundPicks = (db: pg.ClientBase, query: string | null = null) => call(async () => (await db.query(`select refund_invoice_search($1) as r`, [query])).rows[0].r as RefundPick[]);

