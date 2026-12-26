// Antrean data (UX-6 ▸ Antrean, PR-71, T-048): the queue of the branch acted on (the active branch; Owner
// and Admin Pusat pick one). Owner, Admin Pusat, manager and FO; the database decides (queue_board).
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { commercialCatalog } from "../../../modules/catalog/catalog";
import { type Branch, branchRooms, listBranches, offeredServices } from "../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { type Board, queueBoard, roomsToCallTo } from "../../../modules/visits/queue/queue";
import { visitWaitsOrNull } from "../../../modules/visits/waiting/waiting";
import { type Person, type Wait, waitsOf } from "../../../modules/visits/waiting/estimate";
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
  | { kind: "choose"; branches: Branch[] }
  | { kind: "ok"; ctx: RenderedContext; role: string; branches: Branch[]; branch: Branch; board: Board; facts: ArrivalFacts | null; pickBranch: boolean; openPack: boolean; services?: Service[]; waits?: Record<string, Wait>; people?: Person[] };
export type Service = { versionId: string; itemId: string; name: string }; // what a walk-in can be given a place for (FF-4)

export async function loadAntrean(q: { cabang?: string }): Promise<AntreanData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  if (!BOARD.includes(rc.active.context.actingRole)) return { kind: "forbidden", role: rc.active.context.actingRole };
  const c = rc.active.context;
  // Owner and Admin Pusat on "Semua Cabang" pick a branch; the others act on their active branch only.
  const pickBranch = ["owner", "admin_pusat"].includes(c.actingRole) && !c.activeBranchId;
  return withTenantContext(await appPool(), c, async (db) => {
    const branches = (await listBranches(db)).filter((b) => !b.closedAt || b.id === q.cabang || b.id === c.activeBranchId); // a closed branch only where it was asked for
    const branch = pickBranch ? branches.find((b) => b.id === q.cabang) ?? (branches.length === 1 ? branches[0] : undefined) : branches.find((b) => b.id === c.activeBranchId);
    if (!branch && pickBranch && branches.length > 1) return { kind: "choose" as const, branches }; // "Semua Cabang": it asks, and never shows the first branch as if it were all
    if (!branch) return { kind: "no-branch" as const };
    const board = await queueBoard(db, pickBranch ? branch.id : null);
    const w = await visitWaitsOrNull(db, branch.id);
    const offered = new Set(await offeredServices(db, branch.id));
    const services = (await commercialCatalog(db)).filter((r) => r.kind === "service" && offered.has(r.itemId)).map((r) => ({ versionId: r.versionId, itemId: r.itemId, name: r.name }));
    return { kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, branches: pickBranch ? branches : [branch], branch, pickBranch, services, waits: w ? waitsOf(w) : {}, people: w?.people ?? [],
      openPack: PACKAGE_READERS.has(c.actingRole), board: { ...board, rooms: roomsToCallTo(board.rooms, await branchRooms(db, branch.id)) }, facts: await arrivalFactsOrNull(db, branch.id) };
  });
}
