// Pengembalian Bahan data (PR-17; migration 0199): the returns waiting for the pharmacist at the active branch. The database decides.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { returnList, type ReturnList } from "../../../../modules/inventory/materials/leftovers";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { READERS } from "../labels";

export async function loadReturns(): Promise<{ kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "ok"; ctx: RenderedContext; list: ReturnList; cold: Set<string> }> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" };
  return withTenantContext(await appPool(), c, async (db) => {
    const list = await returnList(db);
    // STOCK-10 (0217): a material kept cold goes back to stock only when the pharmacist confirms its temperature.
    const cold = (await db.query<{ id: string }>(
      `select distinct l.return_id as id from material_return_lines l join stock_items i on i.tenant_id = l.tenant_id and i.id = l.item_id where l.return_id = any ($1::uuid[]) and i.storage in ('sejuk', 'dingin')`,
      [list.returns.map((r) => r.id)])).rows;
    return { kind: "ok" as const, ctx: renderedContext(c), list, cold: new Set(cold.map((r) => r.id)) };
  });
}
