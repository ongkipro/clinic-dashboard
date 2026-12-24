// Bertugas Hari Ini (GAPS N02): one request in the active context. Front office reads its own branches, Central CS any branch; the others have
// Jadwal Staf. The database decides (duty_today).
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { type Branch, listBranches } from "../../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { dutyToday, type OnDuty } from "../../../../modules/scheduling/rosters/duty";

export const READERS = ["fo_cashier", "central_cs"];
export type BertugasData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "no-branch" }
  | { kind: "ok"; ctx: RenderedContext; branches: Branch[]; branch: Branch; today: string; now: string; staff: OnDuty[] };

export async function loadBertugas(q: { cabang?: string }): Promise<BertugasData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const c = rc.active.context;
  if (!READERS.includes(c.actingRole)) return { kind: "forbidden", role: c.actingRole };
  const allowed = rc.active.branches.map((b) => b.id);
  return withTenantContext(await appPool(), c, async (db) => {
    const all = await listBranches(db);
    const branches = c.actingRole === "central_cs" ? all : all.filter((b) => allowed.includes(b.id));
    const branch = branches.find((b) => b.id === q.cabang) ?? branches.find((b) => b.id === c.activeBranchId) ?? branches[0];
    if (!branch) return { kind: "no-branch" as const };
    const now = (await db.query(`select to_char(clock_timestamp() at time zone $1, 'HH24:MI') as t`, [branch.timezone])).rows[0].t as string;
    return { kind: "ok" as const, ctx: renderedContext(c), branches, branch, now, ...(await dutyToday(db, branch.id)) };
  });
}
