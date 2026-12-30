// Whether a clinic's site has the page an address asks for: a section it hides or an item it does not publish has none. Asked by the proxy, because a
// page of this app is streamed and can no longer turn its 200 into a 404 (nor say so to a browser without JavaScript). The same rule as buildPage in
// pages.ts (tests/public/site-pages.test.ts).
import { resolvePublicDoctorsBySlug } from "./doctors";
import { resolvePublicSiteBySlug, type ResolvedPublicSite } from "./db";

export async function sitePageShown(
  slug: string,
  path: string,
  db: Parameters<typeof resolvePublicSiteBySlug>[1],
  resolved?: ResolvedPublicSite,
): Promise<boolean> {
  const [, area, item] = path.split("/");
  if (area !== "perawatan" && area !== "dokter" && area !== "cabang") return true; // home, booking and the policies of a clinic that serves
  const site = resolved ?? (await resolvePublicSiteBySlug(slug, db));
  if (site.state !== "published") return false;
  const { sections, treatments, branches } = site.dto;
  if (area === "dokter") return sections.doctors && (!item || (await resolvePublicDoctorsBySlug(slug, db)).some((d) => d.slug === item));
  return area === "perawatan" ? sections.treatments && (!item || treatments.some((t) => t.slug === item)) : sections.branches && (!item || branches.some((b) => b.slug === item));
}
