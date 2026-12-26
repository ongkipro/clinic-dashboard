// "Belum Ditandatangani" (PLAN.md rank 10, 0198 pemeriksaan_unsigned): draft examinations of earlier days, or of a visit already closed,
// which the queue of today no longer shows. The doctor reads their own (only the author signs), the facility head and the records officer those of the
// branch; the records officer without `visit_id` (0248): who still has to sign, not the draft.
import type pg from "pg";
import { CommandError, type ErrorCode } from "../../../lib/command";
import { ExamError } from "./exam";

export type UnsignedExam = {
  visit_id?: string; exam_id: string; checked_in_at: string; days: number; patient_name: string; patient_mrn: string; author_id: string; author_name: string;
};
// `total` counts every one; `exams` holds the 200 oldest. `timezone`: the branch's, the one `days` is counted in. `elsewhere`: the doctor's own drafts
// at their other branches, a count per branch.
export type Unsigned = { today: string; timezone: string; branch_name: string; total: number; exams: UnsignedExam[]; elsewhere: { branch_name: string; total: number }[] };

export async function unsignedExams(db: pg.ClientBase, branchId: string): Promise<Unsigned> {
  try {
    return (await db.query(`select pemeriksaan_unsigned($1) as r`, [branchId])).rows[0].r as Unsigned;
  } catch (e) {
    const m = /^(ERR_FORBIDDEN|ERR_NOT_FOUND|ERR_TENANT_SUSPENDED):\s*(.*)$/.exec((e as { message?: string }).message ?? "");
    if (m && !(e instanceof CommandError)) throw new ExamError(m[1] as ErrorCode, m[2]);
    throw e;
  }
}
