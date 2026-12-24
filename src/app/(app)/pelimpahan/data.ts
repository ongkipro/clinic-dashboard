// Pelimpahan Tindakan data (0231): the active branch's delegations; the database decides what each role reads.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { delegationOverview, type DelegationOverview } from "../../../modules/safety/delegation";
import { READERS } from "./labels";

export type DelegationPage = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "ok"; ctx: RenderedContext; o: DelegationOverview };
export async function loadDelegations(): Promise<DelegationPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" };
  try {
    return { kind: "ok", ctx: renderedContext(c), o: await withTenantContext(await appPool(), c, (db) => delegationOverview(db)) };
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: c.actingRole };
    throw e;
  }
}
