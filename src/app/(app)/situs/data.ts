// Situs Klinik data (UX-50, PR-64, PR-65): who may open it and what they may do there. The database checks the same roles again
// (site_admin_view, site_save_settings, site_save_web_field, site_publish, 0136 and 0173).
import "server-only";
import type { Role } from "../../../auth/policy";
import { withTenantContext } from "../../../db/rls/context";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import {
  applyLiveBranchOverlay,
  getSiteAdminView,
  previewPublicSite,
  resolvePublicSiteBySlug,
  type SiteAdminView,
  waitingParts,
} from "../../../modules/public-site";
import { getPublicBookingCatalog } from "../../../modules/public-site/booking/db";
import { codeRouteOpen, onlineBookingOpen } from "../../../modules/public-site/booking/open";
import { boundMainName, mainOrigin } from "../../../modules/public-site/hosts";
import { offline } from "./labels";

export const READERS: readonly Role[] = ["owner", "admin_pusat", "marketing", "facility_head"];
export type BookingAvailability = "open" | "no_code" | "hidden" | "no_service" | "no_page";

export type SitusPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "ok"; ctx: RenderedContext; role: Role; canEdit: boolean; canApprove: boolean; view: SiteAdminView; address: string | null; booking: BookingAvailability; waiting: string[] }; // address: "https://nama.klinikmu.id" or the clinic's own domain; null before a name is saved

/** As the booking page asks it: online, reviewed, bookable and offered at a branch that is shown. */
async function bookable(slug: string, pool: Awaited<ReturnType<typeof appPool>>): Promise<boolean> {
  const c = await getPublicBookingCatalog(pool, slug);
  return c.state === "open" && c.treatments.length > 0;
}

export async function loadSitus(): Promise<SitusPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  // Scope is per acting role (identity.ts: app.roles carries the acting role only), as on every other page.
  const role = rc.active.context.actingRole;
  if (!READERS.includes(role)) return { kind: "forbidden", role };
  const canEdit = role !== "facility_head"; // the facility head reviews treatment copy and approves it, nothing else
  const pool = await appPool();
  const { view, main, preview } = await withTenantContext(pool, rc.active.context, async (db) => {
    const view = await getSiteAdminView(db);
    const main = await boundMainName(db, view.site?.slug ?? null);
    const preview = canEdit && view.site?.state === "published" && offline(view) === null
      ? await previewPublicSite(db)
      : null;
    return { view, main, preview };
  });
  const slug = view.site?.slug ?? null;
  const canSend = slug ? await onlineBookingOpen(slug, pool) : codeRouteOpen(1);
  const publishedServices = view.services.filter((s) => s.webField?.published);
  const booking: BookingAvailability = !canSend
    ? "no_code"
    : view.site?.showTreatments === false
      ? "hidden"
      : publishedServices.length > 0 && !publishedServices.some((s) => s.onlineBookable)
        ? "no_service"
        : slug && view.site?.state === "published" && offline(view) === null && !(await bookable(slug, pool))
          ? "no_page"
          : "open";
  let waiting: string[] = [];
  if (preview?.dto && slug) {
    const live = await resolvePublicSiteBySlug(slug, pool);
    if (live.state === "published") {
      const liveSlugs = new Set(view.branches.filter((b) => b.inPublishWindow).map((b) => b.slug));
      const saved = applyLiveBranchOverlay(preview.dto, liveSlugs, []);
      if (saved) waiting = waitingParts(saved, live.dto, preview.left);
    }
  }
  return {
    kind: "ok", ctx: renderedContext(rc.active.context), role, view, address: main && mainOrigin(main), booking, waiting,
    canEdit,
    canApprove: role === "owner" || role === "facility_head",
  };
}
