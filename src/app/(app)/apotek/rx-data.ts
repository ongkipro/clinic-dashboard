// Resep Berlanjut and Racikan data (P17, 0253). Pharmacist at the active branch; the database refuses everyone else.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { type CompoundingOptions, compoundingOptions } from "../../../modules/pharmacy/compounding";
import { type DispensingDetail, getDispensing } from "../../../modules/pharmacy/pharmacy";
import { type PickupDetail, pickupGet, pickupList, type PickupRow } from "../../../modules/pharmacy/pickups";
import { READERS } from "./labels";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Base = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "not-found" };
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
async function frame<T>(fn: (db: Db) => Promise<T>): Promise<Base | ({ kind: "ok"; ctx: RenderedContext } & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" };
  try {
    return { kind: "ok", ctx: renderedContext(c), ...(await withTenantContext(await appPool(), c, fn)) };
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}
export const loadPickups = () => frame<{ total: number; rows: PickupRow[] }>((db) => pickupList(db));
export const loadPickup = async (id: string) => (UUID.test(id) ? frame<{ x: PickupDetail }>(async (db) => ({ x: await pickupGet(db, id) })) : ({ kind: "not-found" } as const));
export const loadCompounding = async (id: string) => (UUID.test(id)
  ? frame<{ d: DispensingDetail; o: CompoundingOptions }>(async (db) => ({ d: await getDispensing(db, id), o: await compoundingOptions(db, id) })) : ({ kind: "not-found" } as const));
