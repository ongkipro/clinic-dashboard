// Stok Ruang data (GF-2, 0493). The database decides what is read: the rooms of the active branch, without prices.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { roomStock, type RoomStock } from "../../../../modules/inventory/rooms";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";

/** `room`: who works there (asks, opens, uses); `level`: who sets how full a room is kept. */
export type RoomStockData = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "ok"; ctx: RenderedContext; role: string; stock: RoomStock };
const READERS = new Set(["nurse", "therapist", "doctor", "pharmacist", "manager"]);
export async function loadRoomStock(): Promise<RoomStockData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" };
  return withTenantContext(await appPool(), c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, stock: await roomStock(db) }));
}
