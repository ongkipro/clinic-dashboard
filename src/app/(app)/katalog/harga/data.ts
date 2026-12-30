// Daftar Harga (B-06): the price list of the desk and of the chat, for the roles that answer "berapa harganya?" and have no catalogue row.
// Commercial data only: no materials, cost, commission or clinical text; one branch at a time, the price in force there today.
import "server-only";
import type { Role } from "../../../../auth/policy";
import { withTenantContext } from "../../../../db/rls/context";
import { commercialCatalog, type CommercialRow } from "../../../../modules/catalog/catalog";
import { type BranchSummary, priceBranches, type PriceBranch, priceRows, summarise } from "../../../../modules/catalog/prices/prices";
import { offeredServices } from "../../../../modules/org/branches/branches";
import { emptyPackageVersions } from "../../../../modules/packages/contents";
import { stoppedItems } from "../../../../modules/packages/on-sale";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";

export const READERS: readonly Role[] = ["fo_cashier", "central_cs", "bc"];
// `offered`: false = a service that is not on the branch's own list of services (branch_services), so booking there refuses it.
// A branch that recorded no list at all marks nothing. `empty`: a package without contents, which the cashier cannot sell (N12).
export type PriceLine = Pick<CommercialRow, "itemId" | "kind" | "code" | "name" | "normalPrice" | "bookingDpEnabled" | "bookingDpAmount" | "minDpPct" | "validityDays"> & { price: BranchSummary; offered: boolean; empty: boolean };
export type PriceList =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "no-branch" }
  | { kind: "choose"; branches: PriceBranch[] } // "Semua Cabang": it asks, and never shows the first branch as if it were all
  | { kind: "ok"; ctx: RenderedContext; branch: PriceBranch; branches: PriceBranch[]; rows: PriceLine[] };

export async function loadPriceList(cabang: string | undefined): Promise<PriceList> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.includes(c.actingRole as Role)) return { kind: "forbidden", role: c?.actingRole };
  const ctx = renderedContext(c);
  return withTenantContext(await appPool(), c, async (db) => {
    const branches = await priceBranches(db);
    const branch = branches.find((b) => b.id === cabang) ?? branches.find((b) => b.id === ctx.b) ?? (branches.length === 1 ? branches[0] : undefined);
    if (branches.length === 0) return { kind: "no-branch" as const };
    if (!branch) return { kind: "choose" as const, branches };
    const all = await priceRows(db);
    const services = new Set(await offeredServices(db, branch.id));
    const off = await stoppedItems(db);
    const sold = (await commercialCatalog(db)).filter((r) => r.kind !== "material" && !off.has(r.itemId));
    const empty = await emptyPackageVersions(db, sold.filter((r) => r.kind === "package").map((r) => r.versionId));
    const rows = sold.map((r): PriceLine => ({
      itemId: r.itemId, kind: r.kind, code: r.code, name: r.name, normalPrice: r.normalPrice, bookingDpEnabled: r.bookingDpEnabled,
      bookingDpAmount: r.bookingDpAmount, minDpPct: r.minDpPct, validityDays: r.validityDays, offered: r.kind !== "service" || services.size === 0 || services.has(r.itemId), empty: empty.has(r.versionId),
      price: summarise(all.filter((x) => x.itemId === r.itemId), [branch.id], r.normalPrice)[0],
    }));
    return { kind: "ok" as const, ctx, branch, branches, rows };
  });
}
