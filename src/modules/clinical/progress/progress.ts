// Perkembangan (CF-8, 0521): what was measured, done and handed over, and the doctor's word at the end of a stage. The database leaves figures and
// evaluations out for a BC, and shows another branch only while the patient has an open visit here.
import type pg from "pg";
import { CommandError } from "../../../lib/command";
import { refusals } from "../../refusals";
import type { Progress, Result } from "./words";

export class ProgressError extends CommandError {}
const { call, command } = refusals(ProgressError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]));

export const PROGRESS_READERS: readonly string[] = ["doctor", "facility_head", "bc"];
export const patientProgress = async (db: pg.ClientBase, patientId: string): Promise<Progress> => (await call(() => db.query(`select patient_progress($1) as r`, [patientId]))).rows[0].r as Progress;

export type EvaluationInput = { plan_id: string; stage: number; result: Result; next_step: string };
export async function addEvaluation(db: pg.ClientBase, key: string, examId: string, p: EvaluationInput) {
  const out = await command<string>(db, "plan_evaluation_add", key, { examination_id: examId, ...p }, `select plan_evaluation_add($1, $2::jsonb) as r`, [examId, JSON.stringify(p)]);
  return { evaluationId: out.result, replayed: out.replayed };
}
