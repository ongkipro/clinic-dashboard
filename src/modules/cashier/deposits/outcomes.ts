// What becomes of a booking DP when the ordinary road ends (P07; rulebook 1 to 4, 7, 8 and 14; migration 0262): the patient came and was not treated,
// chooses balance or money, was here on another visit that day, was marked wrongly, or brought the DP from the old system. Server code over the deposit
// definers: the database decides authority, branch and money. DP itself stays off (SET-10) until the lawyer has answered.
import type pg from "pg";
import { type Json, runCommand } from "../../../lib/command";
import { bindResidencyContext } from "../../platform/residency";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import { call } from "./deposits";

export async function command<T extends Json>(db: pg.ClientBase, name: string, key: string, body: Record<string, Json>, sql: string, args: unknown[]) {
  await assertProductionGoLive(db);
  await bindResidencyContext(db);
  const out = await call(() => runCommand<T>(db, { command: name, key, body }, async (c) => ((await c.query(sql, args)).rows[0]?.r ?? null) as T));
  if (!out.ok) throw out.error;
  return out.result as T;
}

export type StopCause = "clinic" | "doctor" | "declined";
export type ClaimState = "unconfirmed" | "waiting" | "balance" | "closed";
/** Why the patient was not treated. The doctor's tap confirms 'doctor' and 'declined'; the cashier's stays unconfirmed until then. */
export const stopVisit = (db: pg.ClientBase, key: string, visitId: string, cause: StopCause) =>
  command<{ deposit_id: string; state: ClaimState }>(db, "deposit_stop", key, { visit_id: visitId, cause }, `select deposit_stop($1, $2) as r`, [visitId, cause]);
/** Takes back a stop nobody has confirmed: a wrong row, or the doctor does not agree. No money moves; the DP goes on as before (0272). */
export const withdrawStop = (db: pg.ClientBase, key: string, visitId: string) =>
  command<{ deposit_id: string; state: "withdrawn" }>(db, "deposit_stop_withdraw", key, { visit_id: visitId }, `select deposit_stop_withdraw($1) as r`, [visitId]);
/** For the doctor's card: null when there is no DP to decide about. Never an amount. */
export type StopView = { cause: StopCause | null; state: ClaimState | null; open: boolean };
export const stopOfVisit = (db: pg.ClientBase, visitId: string) =>
  call(async () => (await db.query(`select deposit_stop_get($1) as r`, [visitId])).rows[0].r as StopView | null);

export type PayoutAccount = { bank: string; holder: string; number: string };
/** The patient's choice. Money: a request that holds the amount and waits for the owner or the branch manager (Persetujuan), then paid under Refund. */
export const chooseDeposit = (db: pg.ClientBase, key: string, depositId: string, choice: "balance" | "money", account?: PayoutAccount) => {
  const p: Record<string, Json> = { choice, ...(account ? { account } : {}) };
  return command<{ deposit_id: string; state: "balance" | "asked"; amount: number; refund_id?: string }>(db, "deposit_choose", key, { deposit_id: depositId, choice: p },
    `select deposit_choose($1, $2, $3::jsonb) as r`, [key, depositId, JSON.stringify(p)]);
};
/** A DP still held after the patient came, or one from the old system without an appointment. `paid`: what it paid on the visit's bills at once. */
export const settleDeposit = (db: pg.ClientBase, key: string, depositId: string, outcome: "balance" | "forfeit", reason?: string) => {
  const p: Record<string, Json> = { outcome, ...(reason ? { reason } : {}) };
  return command<{ deposit_id: string; amount: number; paid: number }>(db, "deposit_settle", key, { deposit_id: depositId, settle: p }, `select deposit_settle($1, $2::jsonb) as r`, [depositId, JSON.stringify(p)]);
};
/** The booked hour was missed but the patient was here that day: 'balance' closes it as came and not served; 'forfeit' is the manager's, with a reason. */
export const closeVisited = (db: pg.ClientBase, key: string, appointmentId: string, outcome: "balance" | "forfeit", reason?: string) => {
  const p: Record<string, Json> = { outcome, ...(reason ? { reason } : {}) };
  return command<{ appointment_id: string; deposit: "none" | "moved_to_balance" | "forfeited" | "waiting" }>(db, "deposit_visited", key, { appointment_id: appointmentId, visited: p },
    `select deposit_visited($1, $2::jsonb) as r`, [appointmentId, JSON.stringify(p)]);
};
export type CorrectionKind = "mistake" | "emergency";
export const correctForfeit = (db: pg.ClientBase, key: string, depositId: string, kind: CorrectionKind, reason: string) =>
  command<{ correction_id: string; amount: number }>(db, "deposit_correct", key, { deposit_id: depositId, kind, reason }, `select deposit_correct($1, $2, $3) as r`, [depositId, kind, reason]);
export const undoCorrection = (db: pg.ClientBase, key: string, correctionId: string, reason: string) =>
  command<{ correction_id: string; amount: number }>(db, "deposit_correct_undo", key, { correction_id: correctionId, reason }, `select deposit_correct_undo($1, $2) as r`, [correctionId, reason]);

export type DeskGroup = "waiting" | "unconfirmed" | "asked" | "balance" | "arrived" | "stuck" | "imported" | "missed"; // missed: she did not come and nobody decided by closing (0277)
type DeskPatient = { id: string; name: string | null; mrn: string };
export type DeskDeposit = {
  id: string; branch_id: string; patient: DeskPatient; /** null: hidden from front office until the imported DP is attached (rulebook 14) */ amount: number | null; method: string; service: string | null; starts_at: string | null; appointment_id: string | null; visit_id: string | null;
  received_at: string; group: DeskGroup; cause: StopCause | null; since: string; claimable: number | null; refund_id: string | null; refund_state: "requested" | "approved" | null;
  asked_at: string | null; due_at: string | null; refund_amount: number | null; care: boolean | null; forfeits: boolean;
};
export type DeskForfeit = { id: string; branch_id: string; patient: DeskPatient; amount: number; service: string | null; starts_at: string | null; at: string; code: string; by: string; mine: boolean };
export type DeskCorrection = { id: string; branch_id: string; patient: DeskPatient; amount: number; kind: CorrectionKind; reason: string | null; at: string; by: string; reversed_at: string | null };
export type DepositDesk = { role: string; staff_id: string; deposits: DeskDeposit[]; forfeited: DeskForfeit[]; corrections: DeskCorrection[] };
/** Every DP that needs someone, the forfeits of 12 months and their corrections. Branch roles: their branch; the auditor reads it masked. */
export const depositDesk = (db: pg.ClientBase, branchId: string | null) =>
  call(async () => {
    const desk = (await db.query(`select deposit_desk($1) as r`, [branchId])).rows[0].r as DepositDesk;
    if (desk.role !== "fo_cashier") return desk; // the second lock: deposit_desk blanks it since 0659
    return { ...desk, deposits: desk.deposits.map((d) => (d.group === "imported" ? { ...d, amount: null, claimable: null } : d)) };
  });
