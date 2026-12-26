import "server-only";
import type { Db } from "../../db/rls/context";
import { requestContext } from "../../modules/org/context/store";

/** The time zone of the branch the reader works in, from the context this request already has. Without one branch: Jakarta. */
export async function activeZone(): Promise<string> {
  const rc = await requestContext();
  if (rc.kind !== "ok") return "Asia/Jakarta";
  return rc.active.branches?.find((b) => b.id === rc.active.context.activeBranchId)?.timezone ?? "Asia/Jakarta";
}

/** The zone of each branch, for a list over several branches. A row without a branch, or of a branch this role does not read: Jakarta. */
export async function branchZones(db: Db): Promise<(branchId: string | null) => string> {
  const zones = new Map((await db.query<{ id: string; timezone: string }>(`select id, timezone from branches`)).rows.map((b) => [b.id, b.timezone]));
  return (id) => (id && zones.get(id)) || "Asia/Jakarta";
}
