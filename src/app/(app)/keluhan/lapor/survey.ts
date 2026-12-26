// A complaint from a low survey score (PLAN 22): the survey row, read under the caller's RLS (surveys_readable, 0113), gives the visit, its patient and
// its branch; complaint_flag re-checks them, and refuses a second report while one is unresolved (already_flagged, 0202). A score above 2 is not a
// complaint start.
import type pg from "pg";
import { CommandError } from "../../../../lib/command";
import { flagComplaint, type FlagInput } from "../../../../modules/clinical/complaints/complaints";

export const lowSurvey = async (db: pg.ClientBase, id: string) => (await db.query(
  `select s.id, s.branch_id, s.visit_id, v.patient_id, s.recorded_at from surveys s join visits v on v.tenant_id = s.tenant_id and v.id = s.visit_id
    where s.id = $1 and s.score <= 2`, [id])).rows[0] as { id: string; branch_id: string; visit_id: string; patient_id: string; recorded_at: Date } | undefined;

/** The complaint already reported from each of these surveys (staff_flag on the survey's visit, after the score), as far as the caller may read it. */
export async function surveyComplaints(db: pg.ClientBase, surveys: readonly string[]): Promise<Map<string, string>> {
  if (surveys.length === 0) return new Map();
  const { rows } = await db.query<{ survey: string; complaint: string }>(
    `select distinct on (s.id) s.id as survey, c.id as complaint from surveys s
       join complaint_tasks c on c.tenant_id = s.tenant_id and c.visit_id = s.visit_id and c.source = 'staff_flag' and c.created_at >= s.recorded_at
      where s.id = any($1::uuid[]) order by s.id, c.created_at desc, c.id desc`, [surveys]);
  return new Map(rows.map((r) => [r.survey, r.complaint]));
}

export async function flagLowSurvey(db: pg.ClientBase, key: string, id: string, about: Pick<FlagInput, "kind" | "summary" | "triage" | "category">) {
  const s = await lowSurvey(db, id);
  if (!s) throw new CommandError("ERR_NOT_FOUND");
  return flagComplaint(db, key, { ...about, patientId: s.patient_id, visitId: s.visit_id, source: "staff_flag" });
}
