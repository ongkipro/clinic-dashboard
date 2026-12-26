// Promo Berlaku (q-market-2): the codes that run at a branch today, for the roles that answer "ada promo apa?". Read only, no patient, no counts of use
// per patient. Codes are made in Kode Promo (/situs/promo).
import "server-only";
import type { Role } from "../../../../auth/policy";
import { withTenantContext } from "../../../../db/rls/context";
import { priceBranches, type PriceBranch } from "../../../../modules/catalog/prices/prices";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type PromoOffer, promoOffers } from "../../../../modules/promo/offers";

export const READERS: readonly Role[] = ["fo_cashier", "central_cs", "bc"];
export type RunningPromos =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "no-branch" }
  | { kind: "choose"; branches: PriceBranch[] } // "Semua Cabang": it asks, and never shows the first branch as if it were all
  | { kind: "ok"; ctx: RenderedContext; branch: PriceBranch; branches: PriceBranch[]; offers: PromoOffer[] };

export async function loadRunning(cabang: string | undefined): Promise<RunningPromos> {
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
    return { kind: "ok" as const, ctx, branch, branches, offers: await promoOffers(db, branch.id) };
  });
}
