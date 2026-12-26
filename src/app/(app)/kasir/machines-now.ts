// The EDC machines and QRIS stickers a payment can name (MF-7): the switched-on ones of the branch. Never in the way of a payment: when they cannot be read, the form asks nothing.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { paymentMachines } from "../../../modules/cashier/machines/machines";
import type { Machine } from "../../../modules/cashier/machines/model";
import { appPool, requestContext } from "../../../modules/org/context/store";

export async function machinesNow(): Promise<Machine[]> {
  const rc = await requestContext();
  if (rc.kind !== "ok" || !["owner", "finance", "manager", "fo_cashier"].includes(rc.active.context.actingRole)) return [];
  try {
    return (await withTenantContext(await appPool(), rc.active.context, (db) => paymentMachines(db, rc.active.context.activeBranchId ?? null))).filter((m) => m.active && (m.kind === "edc" || m.kind === "qris"));
  } catch {
    return [];
  }
}
