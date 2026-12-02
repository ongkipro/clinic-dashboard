// Catat Survei candidates (19:170; HYG-AUDIT-22). No `server-only`: tests/crm/survey-record.test.ts runs it against PostgreSQL.
import type { withTenantContext } from "../../../../db/rls/context";
import type { SurveyVisit } from "../forms";

// Closed visits of the last 14 days without a survey, newest first. visits, patients and surveys are read under the caller's RLS (the
// manager: its branches), and, like survey_record (0113: a caller bound to an active branch records only there), only at the active
// branch when one is bound, so the list never shows a visit survey_record would refuse as not found (review L1).
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
export async function unsurveyed(db: Db): Promise<SurveyVisit[]> {
  const r = await db.query<{ id: string; closed_at: Date; branch: string; full_name: string; mrn: string }>(
    `select v.id, v.closed_at, b.name as branch, p.full_name, p.mrn
       from visits v
       join branches b on b.tenant_id = v.tenant_id and b.id = v.branch_id
       join patients p on p.tenant_id = v.tenant_id and p.id = v.patient_id
      where v.closed_at is not null and v.closed_at >= now() - interval '14 days'
        and (nullif(current_setting('app.active_branch_id', true), '') is null
             or v.branch_id = nullif(current_setting('app.active_branch_id', true), '')::uuid)
        and not exists (select 1 from surveys s where s.tenant_id = v.tenant_id and s.visit_id = v.id)
      order by v.closed_at desc limit 50`);
  const day = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" });
  return r.rows.map((x) => ({ id: x.id, label: `${x.full_name} · ${x.mrn} · ${day.format(x.closed_at)} · ${x.branch}` }));
}
