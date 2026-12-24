// Kode Promo data (PR-77, UX-50): the codes with the services and branches their terms may name. Owner, Admin Pusat and Marketing.
import "server-only";
import type { Role } from "../../../../auth/policy";
import { withTenantContext } from "../../../../db/rls/context";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { listPromoCodes, type PromoCodeRow } from "../../../../modules/promo/promo";
import { getSiteAdminView } from "../../../../modules/public-site";

export const PROMO_READERS: readonly Role[] = ["owner", "admin_pusat", "marketing"];
export type Named = { id: string; name: string };
export type PromoPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "ok"; ctx: RenderedContext; promos: PromoCodeRow[]; services: Named[]; branches: Named[] };

export async function loadPromo(): Promise<PromoPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const role = rc.active.context.actingRole;
  if (!PROMO_READERS.includes(role)) return { kind: "forbidden", role };
  const { promos, services } = await withTenantContext(await appPool(), rc.active.context, async (db) => ({
    promos: await listPromoCodes(db),
    services: (await getSiteAdminView(db)).services.map((s) => ({ id: s.itemId, name: s.name })),
  }));
  return { kind: "ok", ctx: renderedContext(rc.active.context), promos, services, branches: rc.active.branches.map((b) => ({ id: b.id, name: b.name })) };
}
