// Serahkan Produk data (P3B, 0328; cosmetic_handover_list): the paid cosmetics that wait at the active branch, for the front office and the doctor.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type CosmeticList, cosmeticList } from "../../../../modules/pharmacy/cosmetics";

export const COSMETIC_ROLES = ["fo_cashier", "doctor"];
export type CosmeticData = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "ok"; ctx: RenderedContext; list: CosmeticList };
export async function loadCosmetics(): Promise<CosmeticData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !COSMETIC_ROLES.includes(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" };
  return { kind: "ok", ctx: renderedContext(c), list: await withTenantContext(await appPool(), c, (db) => cosmeticList(db)) };
}
