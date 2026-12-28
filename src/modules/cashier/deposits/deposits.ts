// DP booking (PR-22, BILL-13, B-05; T-077, migration 0093, DEC-089). Server code over the deposit definers; every call runs
// inside withTenantContext and the database decides authority, the branch, the cutoff and the money moves. A deposit is taken
// at the Kasir (KW receipt, payment with no invoice), then decided once: applied on arrival (automatically at invoice issue, or
// explicitly), moved to balance or forfeited by the patient's change (appointment cancel, reschedule, no-show), moved to balance
// by a clinic cancellation, or refunded for a clinic cause (scenario 17).
import type pg from "pg";
import { CommandError, runCommand, type Json } from "../../../lib/command";
import { bindResidencyContext } from "../../platform/residency";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import { refusals } from "../../refusals";

export class DepositError extends CommandError {}
const KNOWN = new Set([
  "ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT", "ERR_NOT_AVAILABLE",
  "ERR_GATE_CLOSED", "ERR_BALANCE_INSUFFICIENT",
]);
export const { call } = refusals(DepositError, KNOWN);
async function command<T extends Json>(db: pg.ClientBase, name: string, key: string, body: Record<string, Json>, sql: string, args: unknown[]) {
  await assertProductionGoLive(db);
  await bindResidencyContext(db);
  const out = await call(() => runCommand<T>(db, { command: name, key, body }, async (c) => ((await c.query(sql, args)).rows[0]?.r ?? null) as T));
  if (!out.ok) throw out.error;
  return { result: out.result, replayed: out.replayed };
}

export type DepositTender = { method: "cash" | "edc" | "transfer" | "qris_manual" | "balance"; // qris_manual: details.reference, as at the Kasir (0277)
  cashTendered?: number; details?: Record<string, string> };
export async function receiveDeposit(db: pg.ClientBase, key: string, appointmentId: string, t: DepositTender) {
  const p: Record<string, Json> = { method: t.method };
  if (t.cashTendered !== undefined) p.cash_tendered = t.cashTendered;
  if (t.details) p.details = t.details;
  const out = await command<{ deposit_id: string; receipt_id: string; number: string; amount: number; change: number }>(db, "deposit_receive", key,
    { appointment_id: appointmentId, deposit: p }, `select deposit_receive($1, $2, $3::jsonb) as r`, [key, appointmentId, JSON.stringify(p)]);
  return { ...out.result, replayed: out.replayed };
}
export async function applyDeposit(db: pg.ClientBase, key: string, invoiceId: string) {
  // invoice_line_id null and `moved`: less was left on the booked line than the DP, so the DP went to the balance and paid the bill from there (P07)
  const out = await command<{ deposit_id: string; invoice_line_id: string | null; moved?: number }>(db, "deposit_apply", key, { invoice_id: invoiceId },
    `select deposit_apply($1) as r`, [invoiceId]);
  return out.result;
}
export async function cancelAppointmentByClinic(db: pg.ClientBase, key: string, appointmentId: string, reason: string) {
  await command(db, "appointment_cancel_clinic", key, { appointment_id: appointmentId, reason }, `select appointment_cancel_clinic($1, $2) as r`, [appointmentId, reason]);
}
// An imported opening deposit has no appointment (DEC-133): the patient's own appointments it may be attached to, then the one-time attach.
// From there it is an ordinary held deposit (applied on arrival, moved or forfeited by the patient's change).
export type OpeningDeposit = { id: string; branch_id: string; /** null for front office, who types it (rulebook 14, 0659) */ amount: number | null; received_at: string; appointments: { id: string; starts_at: string; service: string }[] };
export const openingDeposits = (db: pg.ClientBase, patientId: string) =>
  call(async () => (await db.query(`select import_opening_deposit_options($1) as r`, [patientId])).rows[0].r as OpeningDeposit[]);
// P07 (rulebook 14): front office types name, phone and amount as they stand on the old list; anything that does not match is the manager's or the owner's.
export type OpeningCheck = { name: string; phone: string; amount: number };
// Its wrong tries are counted per DP (0659), so that refusal is an answer (`refused`), not an error: an error would roll the count back. Do not throw on it inside the transaction.
export type OpeningRefusal = "match_manager" | "match_limit";
export async function attachOpeningDeposit(db: pg.ClientBase, key: string, depositId: string, appointmentId: string, check?: OpeningCheck) {
  const out = await command<{ depositId: string; appointmentId: string; catalogVersionId: string } | { refused: OpeningRefusal }>(db, "import_opening_deposit_match", key,
    { deposit_id: depositId, appointment_id: appointmentId, ...(check ? { check } : {}) }, `select import_opening_deposit_match($1, $2, $3::jsonb) as r`,
    [depositId, appointmentId, check ? JSON.stringify(check) : null]);
  return { refused: undefined, ...out.result, replayed: out.replayed };
}
export type DepositRefund = { method: "cash" | "edc" | "transfer"; reason: string; details?: { bank?: string; reference?: string }; cause?: "clinic" | "doctor" }; // cause absent: clinic (0235)
export async function refundDepositForClinic(db: pg.ClientBase, key: string, depositId: string, r: DepositRefund) {
  const p: Record<string, Json> = { method: r.method, reason: r.reason };
  if (r.details) p.details = r.details;
  if (r.cause && r.cause !== "clinic") p.cause = r.cause;
  const out = await command<{ deposit_id: string; state: string }>(db, "deposit_refund_clinic", key, { deposit_id: depositId, refund: p },
    `select deposit_refund_clinic($1, $2, $3::jsonb) as r`, [key, depositId, JSON.stringify(p)]);
  return { deposit_id: out.result.deposit_id, state: out.result.state, replayed: out.replayed };
}
