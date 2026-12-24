// Antrean data (UX-6 ▸ Antrean, PR-71, T-048): the queue of the branch acted on (the active branch; Owner
// and Admin Pusat pick one). Owner, Admin Pusat, manager and FO; the database decides (queue_board).
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { type Branch, branchRooms, listBranches } from "../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { type Board, queueBoard, roomsToCallTo } from "../../../modules/visits/queue/queue";
import { type ArrivalFacts, arrivalFactsOrNull } from "../../../modules/visits/visits";
import { READERS as PACKAGE_READERS } from "../kasir/paket-saldo/data";

export const BOARD = ["owner", "admin_pusat", "manager", "fo_cashier"];
export const DISPLAY = ["owner", "admin_pusat", "manager"];
// Who /pasien/baru admits (its REGISTRARS, pasien/baru/page.tsx); Pendaftaran Pasien links only for them (HYG-AUDIT-48).
export const REGISTRARS = ["fo_cashier", "central_cs"];

export type AntreanData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "no-branch" }
  | { kind: "ok"; ctx: RenderedContext; role: string; branches: Branch[]; branch: Branch; board: Board; facts: ArrivalFacts | null; pickBranch: boolean; openPack: boolean };

export async function loadAntrean(q: { cabang?: string }): Promise<AntreanData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  if (!BOARD.includes(rc.active.context.actingRole)) return { kind: "forbidden", role: rc.active.context.actingRole };
  const c = rc.active.context;
  // Owner and Admin Pusat on "Semua Cabang" pick a branch; the others act on their active branch only.
  const pickBranch = ["owner", "admin_pusat"].includes(c.actingRole) && !c.activeBranchId;
  return withTenantContext(await appPool(), c, async (db) => {
    const branches = await listBranches(db);
    const branch = pickBranch ? branches.find((b) => b.id === q.cabang) ?? branches[0] : branches.find((b) => b.id === c.activeBranchId);
    if (!branch) return { kind: "no-branch" as const };
    const board = await queueBoard(db, pickBranch ? branch.id : null);
    return { kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, branches: pickBranch ? branches : [branch], branch, pickBranch,
      openPack: PACKAGE_READERS.has(c.actingRole), board: { ...board, rooms: roomsToCallTo(board.rooms, await branchRooms(db, branch.id)) }, facts: await arrivalFactsOrNull(db, branch.id) };
  });
}
