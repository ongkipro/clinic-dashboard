// Situs Klinik data (UX-50, PR-64, PR-65): who may open it and what they may do there. The database checks the same roles again
// (site_admin_view, site_save_settings, site_save_web_field, site_publish, 0136 and 0173).
import "server-only";
import type { Role } from "../../../auth/policy";
import { withTenantContext } from "../../../db/rls/context";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { getSiteAdminView, type SiteAdminView } from "../../../modules/public-site";
import { boundMainName, mainOrigin } from "../../../modules/public-site/hosts";

export const READERS: readonly Role[] = ["owner", "admin_pusat", "marketing", "facility_head"];

export type SitusPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "ok"; ctx: RenderedContext; role: Role; canEdit: boolean; canApprove: boolean; view: SiteAdminView; address: string | null }; // address: "https://nama.klinikmu.id" or the clinic's own domain; null before a name is saved

export async function loadSitus(): Promise<SitusPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  // Scope is per acting role (identity.ts: app.roles carries the acting role only), as on every other page.
  const role = rc.active.context.actingRole;
  if (!READERS.includes(role)) return { kind: "forbidden", role };
  const { view, main } = await withTenantContext(await appPool(), rc.active.context, async (db) => {
    const view = await getSiteAdminView(db);
    return { view, main: await boundMainName(db, view.site?.slug ?? null) };
  });
  return {
    kind: "ok", ctx: renderedContext(rc.active.context), role, view, address: main && mainOrigin(main),
    canEdit: role !== "facility_head", // the facility head reviews treatment copy and approves it, nothing else
    canApprove: role === "owner" || role === "facility_head",
  };
}
