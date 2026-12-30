// Catat Survei candidates (19:170; HYG-AUDIT-22). No `server-only`: tests/crm/survey-record.test.ts runs it against PostgreSQL.
import type { Db } from "../../../../db/rls/context";
import { dayAt } from "../../branch-time";
import type { SurveyVisit } from "../forms";

const UNSURVEYED_FROM = `
  from visits v
  join branches b on b.tenant_id = v.tenant_id and b.id = v.branch_id
  join patients p on p.tenant_id = v.tenant_id and p.id = v.patient_id
 where v.cancel_reason is null and v.closed_at is not null and v.closed_at >= now() - interval '14 days'
   and (nullif(current_setting('app.active_branch_id', true), '') is null
        or v.branch_id = nullif(current_setting('app.active_branch_id', true), '')::uuid)
   and not exists (select 1 from surveys s where s.tenant_id = v.tenant_id and s.visit_id = v.id)
   and ($1 = '' or strpos(lower(p.full_name), lower($1)) > 0 or strpos(lower(p.mrn), lower($1)) > 0)`;

// Closed visits of the last 14 days without a survey, newest first; a cancelled arrival (0667) is no visit. visits, patients and surveys are read under the caller's RLS (the
// manager: its branches), and, like survey_record (0113: a caller bound to an active branch records only there), only at the active
// branch when one is bound, so the list never shows a visit survey_record would refuse as not found (review L1).
export async function unsurveyed(db: Db, q = ""): Promise<SurveyVisit[]> {
  const r = await db.query<{ id: string; closed_at: Date; branch: string; tz: string; full_name: string; mrn: string }>(
    `select v.id, v.closed_at, b.name as branch, b.timezone as tz, p.full_name, p.mrn
     ${UNSURVEYED_FROM}
     order by v.closed_at desc, v.id desc limit 50`,
    [q.trim()],
  );
  return r.rows.map((x) => ({ id: x.id, label: `${x.full_name} · ${x.mrn} · ${dayAt(x.closed_at.toISOString(), x.tz)} · ${x.branch}` }));
}

export async function unsurveyedTotal(db: Db, q = ""): Promise<number> {
  const r = await db.query<{ n: number }>(`select count(*)::int as n ${UNSURVEYED_FROM}`, [q.trim()]);
  return Number(r.rows[0]?.n ?? 0);
}
