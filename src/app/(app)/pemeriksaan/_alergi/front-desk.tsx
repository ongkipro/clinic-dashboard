// Front office on the patient profile (rule 108, P20): an allergy the patient mentions at the desk, while a visit of the patient is open at the active branch.
// Front office does not read allergies, so nothing recorded is shown here. A visit opened under a merged file keeps that file, so it counts too. RLS (visits_read) decides which visits are seen.
import { withTenantContext } from "../../../../db/rls/context";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { AddAllergy } from "./forms";

export async function FrontDeskAllergy({ patient }: { patient: string }) {
  const rc = await requestContext();
  if (rc.kind !== "ok" || rc.active.context.actingRole !== "fo_cashier" || !rc.active.context.activeBranchId) return null;
  const c = rc.active.context;
  const visit = await withTenantContext(await appPool(), c, async (db) =>
    (await db.query<{ id: string }>(`select id from visits where (patient_id = $1 or patient_id in (select m.merged_id from patient_merges m where m.survivor_id = $1 and m.undone_at is null))
                                     and branch_id = $2 and closed_at is null order by checked_in_at desc limit 1`, [patient, c.activeBranchId])).rows[0]?.id);
  if (!visit) return null;
  return <AddAllergy ctx={renderedContext(c)} visit={visit} back={`/pasien/${patient}`} />;
}
