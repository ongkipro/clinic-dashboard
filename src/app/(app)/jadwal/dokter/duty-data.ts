// Jadwal Dokter, Hari Ini (GAPS N02): one request in the active context. Front office reads its own branches, Central CS any branch; the others have
// Jadwal Praktik. The database decides (duty_today).
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { type Branch, branchOf, listBranches } from "../../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { visitWaitsOrNull } from "../../../../modules/visits/waiting/waiting";
import type { Person } from "../../../../modules/visits/waiting/estimate";
import { dutyToday, type OnDuty } from "../../../../modules/scheduling/rosters/duty";

export const DUTY_READERS = ["fo_cashier", "central_cs"];
export type DutyData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "no-branch" }
  | { kind: "choose"; branches: Branch[] }
  | { kind: "ok"; ctx: RenderedContext; branches: Branch[]; branch: Branch; today: string; now: string; staff: OnDuty[]; people?: Person[] };

export async function loadDuty(q: { cabang?: string }): Promise<DutyData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const c = rc.active.context;
  if (!DUTY_READERS.includes(c.actingRole)) return { kind: "forbidden", role: c.actingRole };
  const allowed = rc.active.branches.map((b) => b.id);
  return withTenantContext(await appPool(), c, async (db) => {
    const all = await listBranches(db);
    const branches = c.actingRole === "central_cs" ? all : all.filter((b) => allowed.includes(b.id));
    const branch = branchOf(branches, q.cabang, c.activeBranchId);
    if (branches.length > 1 && !branch) return { kind: "choose" as const, branches };
    if (!branch) return { kind: "no-branch" as const };
    const now = (await db.query(`select to_char(clock_timestamp() at time zone $1, 'HH24:MI') as t`, [branch.timezone])).rows[0].t as string;
    return { kind: "ok" as const, ctx: renderedContext(c), branches, branch, now, people: (await visitWaitsOrNull(db, branch.id))?.people ?? [], ...(await dutyToday(db, branch.id)) };
  });
}
