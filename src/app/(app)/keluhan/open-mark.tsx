// "Ada keluhan terbuka" beside a patient (VF-2, 0494): only that there is one, so whoever receives or treats the patient asks first. It is a link for who may open that
// complaint. Lists hand over what arrivalFacts read; a page of one patient puts OpenComplaint (its own read, nothing when refused) under a Suspense.
import { withTenantContext } from "../../../db/rls/context";
import { logFailure } from "../../../lib/log";
import { openComplaintMarks } from "../../../modules/clinical/complaints/followed";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { ComplaintBadge } from "./complaint-badge";

export async function OpenComplaint({ patient, name }: { patient: string; name: string }) {
  const rc = await requestContext();
  if (rc.kind !== "ok") return null;
  const marks = await withTenantContext(await appPool(), rc.active.context, (db) => openComplaintMarks(db, [patient])).catch((e) => { logFailure("keluhan: mark failed", e); return null; });
  return marks?.has(patient) ? <div className="flex min-w-0"><ComplaintBadge id={marks.get(patient) ?? null} name={name} /></div> : null;
}
