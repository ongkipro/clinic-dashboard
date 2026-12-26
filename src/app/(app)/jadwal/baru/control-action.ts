"use server";
// A read for Janji Baru, sent as a POST so that no patient id stands in an address: the open requests for a control visit of one patient at this
// branch (0238, 0280). Front office and Central CS only, the database decides. `failed`: the form says so, and booking stays possible.
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { controlRequests } from "../../../../modules/treatment/record";
import { str, UUID } from "../../pelimpahan/run";
import { logFailure } from "../../../../lib/log";

export type ControlChoice = { id: string; treatment: string; treatedOn: string; wantedOn: string };
export type ControlState = { asked?: string; requests?: ControlChoice[]; failed?: boolean };
export async function controlChoicesAction(_: ControlState, f: FormData): Promise<ControlState> {
  const [patient, branch] = [str(f, "patient"), str(f, "branch")];
  const rc = await requestContext();
  if (rc.kind !== "ok" || staleContext(f, rc.active.context) || !UUID.test(patient) || !UUID.test(branch)) return {};
  try {
    // lazy: the branch's open list, narrowed to one patient; a reader of its own when a branch keeps hundreds of open requests
    const { requests } = await withTenantContext(await appPool(), rc.active.context, (db) => controlRequests(db, branch));
    return { asked: patient, requests: requests.filter((r) => r.patient_id === patient).map((r) => ({ id: r.id, treatment: r.treatment, treatedOn: r.treated_on, wantedOn: r.wanted_on })) };
  } catch (e) {
    if (!(e instanceof CommandError)) logFailure("jadwal: reader failed", e, { reader: "control-requests" });
    return { asked: patient, failed: true };
  }
}
