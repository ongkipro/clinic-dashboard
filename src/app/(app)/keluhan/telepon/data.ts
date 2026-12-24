// Telepon Pasien: the follow-up calls of the active branch. followup_call_list (0258) decides who reads and leaves the treatment out for the front office.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type CallView, type FollowUpCall, followUpCalls } from "../../../../modules/treatment/calls";
import { CALLERS } from "./labels";

type Base = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" };
export type CallsData = Base | { kind: "ok"; ctx: RenderedContext; role: string; today: string; calls: FollowUpCall[] };
export type CallData = Base | { kind: "not-found" } | { kind: "ok"; ctx: RenderedContext; role: string; today: string; branch: string; me: string; call: FollowUpCall };

async function context() {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !(CALLERS as readonly string[]).includes(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" as const };
  return { kind: "ok" as const, c };
}
export async function loadCalls(view: CallView): Promise<CallsData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  const d = await withTenantContext(await appPool(), x.c, (db) => followUpCalls(db, view));
  return { kind: "ok", ctx: renderedContext(x.c), role: d.role, today: d.today, calls: d.calls };
}
// lazy: the lists of the branch are read to find one call (days of a small clinic); a reader of its own when they grow long.
export async function loadCall(id: string): Promise<CallData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  return withTenantContext(await appPool(), x.c, async (db) => {
    for (const view of ["due", "next", "closed"] as const) {
      const d = await followUpCalls(db, view);
      const call = d.calls.find((k) => k.id === id);
      if (!call) continue;
      const branch = (await db.query(`select name from branches where id = $1`, [x.c.activeBranchId])).rows[0]?.name as string;
      const me = ((await db.query(`select display_name from staff where id = $1`, [x.c.staffId])).rows[0]?.display_name as string | undefined) ?? "";
      return { kind: "ok" as const, ctx: renderedContext(x.c), role: d.role, today: d.today, branch, me, call };
    }
    return { kind: "not-found" as const };
  });
}
