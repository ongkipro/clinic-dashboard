// Rutinitas di Rumah (CF-7, 0512): the versions of what a patient uses morning and evening, and "Masih dipakai?" at an intake. The database decides who
// reads and writes, and that only a doctor touches a medicine.
import type pg from "pg";
import { CommandError, type Json } from "../../../lib/command";
import { refusals } from "../../refusals";
import type { PatientRoutine, RoutineLine } from "./words";

export class RoutineError extends CommandError {}
const { call, command } = refusals(RoutineError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]));

export const ROUTINE_READERS: readonly string[] = ["doctor", "bc"];
export const patientRoutine = async (db: pg.ClientBase, patientId: string): Promise<PatientRoutine> => (await call(() => db.query(`select patient_routine($1) as r`, [patientId]))).rows[0].r as PatientRoutine;

export type LineInput = Pick<RoutineLine, "id" | "morning" | "evening" | "use" | "every" | "stock_item_id" | "from_on" | "stop_days"> & { name?: string; medicine?: boolean };
export async function saveRoutine(db: pg.ClientBase, key: string, patientId: string, seen: number, lines: LineInput[], note?: string) {
  const p = { seen, lines, ...(note ? { note } : {}) };
  const out = await command<number>(db, "patient_routine_save", key, { patient_id: patientId, ...p } as unknown as Record<string, Json>, `select patient_routine_save($1, $2::jsonb) as r`, [patientId, JSON.stringify(p)]);
  return { version: out.result, replayed: out.replayed };
}
export async function saveRoutineCheck(db: pg.ClientBase, key: string, visitId: string, version: number, answers: Record<string, string>) {
  const out = await command<string>(db, "routine_check_save", key, { visit_id: visitId, version, answers }, `select routine_check_save($1, $2, $3::jsonb) as r`, [visitId, version, JSON.stringify(answers)]);
  return { checkId: out.result, replayed: out.replayed };
}
