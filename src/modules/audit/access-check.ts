// The monthly look at who opened a record (RULES-BUILD P24, ACCESS-01; migration 0214): the facility head reads a small sample of the openings of a
// finished month at the active branch and notes that it was done. The database picks the rows (every opening of a patient who carries a staff
// member's name, and twenty of the rest), decides role, branch and month, and keeps each check as a row of its own. Nothing clinical.
import type pg from "pg";
import { CommandError, type ErrorCode, runCommand } from "../../lib/command";

export type AccessOpening = {
  seq: number; at: string; staff_name: string; acting_role: string; reason_code: string; patient_id: string; patient_name: string; patient_mrn: string;
  staff_record: boolean; // the patient carries the name of a staff member
  present: boolean; // the patient was at the branch that day
};
export type AccessCheck = { at: string; by: string; note: string | null; rows: number };
export type AccessSample = { openings: number; rows: AccessOpening[]; checks: AccessCheck[] }; // openings: all of the month, by others than the reader

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isMonth = (m: string): boolean => MONTH.test(m);

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const m = /^(ERR_FORBIDDEN|ERR_INVALID_INPUT|ERR_NOT_FOUND)\b/.exec((e as { message?: string }).message ?? "");
    if (m) throw new CommandError(m[1] as ErrorCode);
    throw e;
  }
}
const first = (month: string) => {
  if (!isMonth(month)) throw new CommandError("ERR_INVALID_INPUT");
  return `${month}-01`;
};

export async function accessSample(db: pg.ClientBase, month: string): Promise<AccessSample> {
  return call(async () => (await db.query<{ r: AccessSample }>(`select record_access_sample($1::date) as r`, [first(month)])).rows[0].r);
}

// One key, one check: a second press with the same key answers the first one again.
export async function recordAccessCheck(db: pg.ClientBase, key: string, i: { month: string; note: string }): Promise<{ id: string; replayed: boolean }> {
  const month = first(i.month);
  const note = i.note.trim();
  const out = await runCommand(db, { command: "record_access_check", key, body: { month, note } }, (c) =>
    call(async () => (await c.query<{ id: string }>(`select record_access_check($1::date, $2) as id`, [month, note])).rows[0].id));
  if (!out.ok) throw out.error;
  return { id: out.result, replayed: out.replayed };
}

// Riwayat Akses of one patient (0580): one row per day, person, role and branch, twenty days with openings at a time; `next` is the day to ask for what is older.
export const ACCESS_LOG_READERS: readonly string[] = ["owner", "facility_head"];
export type PatientOpening = {
  day: string; timezone: string; first_at: string; last_at: string; role: string | null; branch: string | null; what: string[];
  staff: string | null; // null: an operator of KlinikMu in an approved support session
  present: boolean; // the patient was at that branch on that day
};
export async function patientAccessLog(db: pg.ClientBase, patientId: string, before: string | null = null): Promise<{ next: string | null; rows: PatientOpening[] }> {
  return call(async () => (await db.query(`select patient_access_log($1, $2::date) as r`, [patientId, before])).rows[0].r);
}
