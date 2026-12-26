// Permintaan Barang data (GF-3, 0496). The database decides what each role reads: a branch role what its branch asked and what is asked of it.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { type Elsewhere, goodsElsewhere, type GoodsRequest, goodsRequests } from "../../../../modules/inventory/requests";
import { madeHere, runOut, toAsk, urgent } from "../../../../modules/inventory/run-out";
import { listItems } from "../../../../modules/inventory/stock";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { READERS } from "../labels";

type Base = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" };
export const ASKERS = new Set(["pharmacist", "manager"]);
async function context(roles: ReadonlySet<string>) {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !roles.has(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  if (ASKERS.has(c.actingRole) && !c.activeBranchId) return { kind: "no-branch" as const };
  return { kind: "ok" as const, c };
}
export async function loadRequests(): Promise<Base | { kind: "ok"; ctx: RenderedContext; role: string; requests: GoodsRequest[] }> {
  const x = await context(READERS);
  if (x.kind !== "ok") return x;
  return withTenantContext(await appPool(), x.c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(x.c), role: x.c.actingRole, requests: await goodsRequests(db) }));
}
/** `low`: what is under its minimum in the branch, with what is missing up to the target. */
export async function loadAsk(withSoon = false): Promise<Base | { kind: "ok"; ctx: RenderedContext; else: Elsewhere; low: { itemId: string; quantity: number }[]; /** runs out before a new order can be there (GF-5) */ soon: { itemId: string; quantity: number }[] }> {
  const x = await context(ASKERS);
  if (x.kind !== "ok") return x;
  return withTenantContext(await appPool(), x.c, async (db) => {
    const items = await listItems(db, x.c.activeBranchId!);
    const out = withSoon ? await runOut(db, x.c.activeBranchId!) : null, made = out ? await madeHere(db) : new Map<string, string>();
    return { kind: "ok" as const, ctx: renderedContext(x.c), soon: (out?.items ?? []).filter((i) => urgent(i) && !made.has(i.item_id)).map((i) => ({ itemId: i.item_id, quantity: toAsk(i) })), else: await goodsElsewhere(db),
      low: items.filter((i) => i.low).map((i) => ({ itemId: i.id, quantity: Math.round((Number(i.target_qty) - Number(i.fit_quantity)) * 10_000) / 10_000 })).filter((i) => i.quantity > 0) };
  });
}
