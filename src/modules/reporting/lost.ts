// Pasien yang Hilang (PF-6, 0535): the names behind K21, the tasks for the ones somebody ticked, and how many patients come back to whom. The database decides who
// reads: owner, manager (own branch) and Central CS the names; owner and manager the return. Never a basis for pay (A-09).
import type pg from "pg";
import { CommandError } from "../../lib/command";
import { refusals } from "../refusals";

export class LostError extends CommandError {}
const { call, command } = refusals(LostError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]));

export type ContactState = "ok" | "no_promo" | "stopped"; // patient_contact_state: FF-6 puts the patient's own choice of contact there
export type LostRow = {
  patient_id: string; name: string; mrn: string; last_on: string; branch: string; treatment: string | null; performer: string | null; spent: number | null; spent_known: boolean; sessions: number;
  next_on: string | null; here_since: string | null; task: { id: string; due_on: string; who: string | null; queue: "cs" | "bc" } | null; called: { on: string; outcome: string | null } | null; contact: ContactState; bc: string | null;
};
export type Lost = { as_of: string; branch_id: string | null; role: string; active: number; lost: number; dormant_days: number; rows: LostRow[] };
export const lostPatients = (db: pg.ClientBase, asOf: string, branchId: string | null) =>
  call(async () => (await db.query(`select report_lost_patients($1::date, $2) as r`, [asOf, branchId])).rows[0].r as Lost);

export const CALL_AGAIN_DAYS = 30; // lost_followups_create: a closed call this recent
export type Why = "has_task" | "has_appointment" | "came_back" | "stopped" | "no_promo" | "just_called";
/** Why nobody makes a new task for this patient now, by the rules of lost_followups_create; null: he may be ticked. */
export const heldBy = (r: LostRow, now = Date.now()): Why | null =>
  r.task ? "has_task" : r.next_on ? "has_appointment" : r.here_since ? "came_back" : r.contact !== "ok" ? r.contact
    : r.called && now - Date.parse(r.called.on) < CALL_AGAIN_DAYS * 86_400_000 ? "just_called" : null;

export const LOST_MAX = 200; // one press, and the longest list on the page
export type Made = { made: number; to_bc: number; left: { name: string; why: Why }[] };
export const makeLostFollowups = (db: pg.ClientBase, key: string, patients: string[], toBc: boolean) => {
  const ids = [...new Set(patients)].sort();
  return command<Made>(db, "lost_followups_create", key, { patients: ids, to_bc: toBc }, `select lost_followups_create($1::uuid[], $2) as r`, [ids, toBc]);
};

export const RETURN_BY = ["performer", "bc", "service"] as const;
export type ReturnBy = (typeof RETURN_BY)[number];
export type ReturnRow = { key: string; name: string | null; seen: number; d30: number; d60: number; d90: number; same: number };
export type Return = { from: string; to: string; rows: ReturnRow[] };
export const patientReturn = (db: pg.ClientBase, to: string, branchId: string | null, by: ReturnBy) =>
  call(async () => (await db.query(`select report_patient_return($1::date, $2, $3) as r`, [to, branchId, by])).rows[0].r as Return);
export const FEW = 10; // under ten patients one of them moves the share by more than ten points: no percentage
