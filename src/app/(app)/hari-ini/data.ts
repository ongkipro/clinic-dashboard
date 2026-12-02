// Hari Ini data (UX-6, PR-7, T-047): one request in the active context. FO/cashier, manager, Owner and
// Admin Pusat read a branch's board (the database decides: visits_today); the same four check patients
// in and close visits. Owner and Admin Pusat may pick any branch, the others their own. The queue number of
// each visit (DEC-058: every check-in gets one) comes from the Antrean reader, which admits the same four roles.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { type Branch, listBranches } from "../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { queueBoard } from "../../../modules/visits/queue/queue";
import { type Today, today } from "../../../modules/visits/visits";

export const BOARD = ["owner", "admin_pusat", "manager", "fo_cashier"];

export type HariIniData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden" }
  | { kind: "no-branch" }
  | { kind: "ok"; ctx: RenderedContext; branches: Branch[]; branch: Branch; board: Today; numbers: Record<string, string> };

export async function loadHariIni(q: { cabang?: string }): Promise<HariIniData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked" || !BOARD.includes(rc.active.context.actingRole)) return { kind: "forbidden" };
  const c = rc.active.context;
  const wide = ["owner", "admin_pusat"].includes(c.actingRole);
  const allowed = rc.active.branches.map((b) => b.id);
  return withTenantContext(await appPool(), c, async (db) => {
    const all = await listBranches(db);
    const branches = wide ? all : all.filter((b) => allowed.includes(b.id));
    const branch = branches.find((b) => b.id === q.cabang) ?? branches.find((b) => b.id === c.activeBranchId) ?? branches[0];
    if (!branch) return { kind: "no-branch" as const };
    const board = await today(db, branch.id);
    // The numbers under a SAVEPOINT: queue_board refuses a manager or FO looking at a branch other than its active one; the board then
    // shows without numbers (never without the board). A failure that is not a refusal is logged by reader name only.
    let numbers: Record<string, string> = {};
    await db.query("savepoint hari_ini_queue");
    try {
      numbers = Object.fromEntries((await queueBoard(db, branch.id)).tickets.map((t) => [t.visitId, t.number]));
      await db.query("release savepoint hari_ini_queue");
    } catch (e) {
      await db.query("rollback to savepoint hari_ini_queue");
      if (!(e instanceof CommandError)) console.error("hari-ini: queue reader failed", { error: e instanceof Error ? e.name : "unknown" });
    }
    return { kind: "ok" as const, ctx: renderedContext(c), branches, branch, board, numbers };
  });
}
