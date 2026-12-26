// Kode Promo data (PR-77, UX-50): the codes with the services and branches their terms may name. Owner, Admin Pusat and Marketing.
import "server-only";
import type { Role } from "../../../../auth/policy";
import { withTenantContext } from "../../../../db/rls/context";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type PromoWish, promoWishes } from "../../../../modules/inventory/slow";
import { listPromoCodes, type PromoCodeRow } from "../../../../modules/promo/promo";
import { type PromoItem, promoItems } from "../../../../modules/promo/offers";

export const PROMO_READERS: readonly Role[] = ["owner", "admin_pusat", "marketing"];
export type Named = { id: string; name: string };
export type PromoPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "ok"; ctx: RenderedContext; promos: PromoCodeRow[]; /** what a new code may name: treatments, products and packages on sale, no medicine */ items: PromoItem[]; branches: Named[]; /** GF-8: cosmetics the pharmacy asks to offer */ wishes: PromoWish[] };

export async function loadPromo(): Promise<PromoPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const role = rc.active.context.actingRole;
  if (!PROMO_READERS.includes(role)) return { kind: "forbidden", role };
  const { promos, items, wishes } = await withTenantContext(await appPool(), rc.active.context, async (db) => ({
    promos: await listPromoCodes(db),
    items: await promoItems(db),
    wishes: await promoWishes(db),
  }));
  return { kind: "ok", ctx: renderedContext(rc.active.context), promos, items, wishes, branches: rc.active.branches.map((b) => ({ id: b.id, name: b.name })) };
}
