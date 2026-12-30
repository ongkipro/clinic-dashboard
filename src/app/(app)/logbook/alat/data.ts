// Kartu Alat data (/logbook/alat; migration 0367). The readers of the logbook; the database decides again. A branch role reads its active branch, a clinic-wide
// reader picks one (?cabang=).
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { branchOf, listBranches } from "../../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { deviceCard, deviceCards, type DeviceList, type DevicePage } from "../../../../modules/safety/devices";
import { type DeviceLife, deviceLife, deviceLives, type LifeRow, repairExpenses } from "../../../../modules/safety/device-life";
import { branchZones } from "../../active-zone";
import { READERS, WIDE } from "../labels";

export const REPORTERS = new Set(["doctor", "nurse", "therapist", "manager"]);
type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function reader() {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  if (!WIDE.has(c.actingRole) && !c.activeBranchId) return { kind: "no-branch" as const };
  return { kind: "ok" as const, c, wide: WIDE.has(c.actingRole) };
}

type Named = { id: string; name: string };
export async function loadDevices(cabang?: string): Promise<NotOk | { kind: "choose"; branches: Named[] } | { kind: "ok"; ctx: RenderedContext; wide: boolean; branch: Named; zone: string; branches: Named[]; d: DeviceList; life: Record<string, LifeRow> }> {
  const r = await reader();
  if (r.kind !== "ok") return r;
  return withTenantContext(await appPool(), r.c, async (db) => {
    const all = (await listBranches(db)).map((b) => ({ id: b.id, name: b.name }));
    const branches = r.wide ? all : all.filter((b) => b.id === r.c.activeBranchId);
    const branch = branchOf(branches, cabang, r.c.activeBranchId);
    if (branches.length > 1 && !branch) return { kind: "choose" as const, branches };
    if (!branch) return { kind: "no-branch" as const };
    return { kind: "ok" as const, ctx: renderedContext(r.c), wide: r.wide, branch, zone: (await branchZones(db))(branch.id), branches, d: await deviceCards(db, branch.id), life: await deviceLives(db, branch.id) };
  });
}

export async function loadDevice(id: string): Promise<NotOk | { kind: "not-found" } | { kind: "ok"; ctx: RenderedContext; wide: boolean; d: DevicePage; life: DeviceLife; /** the zone of its branch */ zone: string; /** where it may go */ others: Named[]; expenses: { id: string; on: string; amount: number; description: string }[] }> {
  const r = await reader();
  if (r.kind !== "ok") return r;
  if (!UUID.test(id)) return { kind: "not-found" };
  try {
    return await withTenantContext(await appPool(), r.c, async (db) => {
      const d = await deviceCard(db, id), life = await deviceLife(db, id);
      return { kind: "ok" as const, ctx: renderedContext(r.c), wide: r.wide, d, life, zone: (await branchZones(db))(d.device.branch_id),
        others: life.can_move ? (await listBranches(db)).filter((b) => b.id !== d.device.branch_id && !b.closedAt).map((b) => ({ id: b.id, name: b.name })) : [],
        expenses: life.can_note ? await repairExpenses(db, d.device.branch_id) : [] };
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" };
    throw e;
  }
}
