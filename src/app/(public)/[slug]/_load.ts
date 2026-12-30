// What every page of a clinic's public site reads (PR-64): the published copy with its live overlay, once per request, turned into the model a design
// draws. The clinic comes from the slug the proxy put in the internal path, never from what a visitor sends.
import { cache } from "react";
import { appPool } from "../../../modules/org/context/store";
import { resolvePublicDoctorsBySlug, resolvePublicSiteBySlug, type ResolvedPublicSite } from "../../../modules/public-site";
import { getPublicBookingCatalog } from "../../../modules/public-site/booking/db";
import { onlineBookingOpen } from "../../../modules/public-site/booking/open";
import { siteDesign } from "../../../modules/public-site/design";
import { channelOf, keepChannel, siteLinks } from "../../../modules/public-site/links";
import { buildPage, type PageAsk, type SiteInput } from "../../../modules/public-site/pages";
import type { PageModel, PageOf } from "../../../site-designs/_contract";
import type { DesignChoice } from "../../../site-designs/_render";

export type PublishedSite = Extract<ResolvedPublicSite, { state: "published" }>;
/** generateMetadata and the page share one read. */
export const loadPublicSite = cache(async (slug: string): Promise<ResolvedPublicSite> => resolvePublicSiteBySlug(slug, await appPool()));
const loadDoctors = cache(async (slug: string) => resolvePublicDoctorsBySlug(slug, await appPool()));
const loadBookingOpen = cache(async (slug: string) => {
  const db = await appPool();
  if (!(await onlineBookingOpen(slug, db))) return false;
  const catalog = await getPublicBookingCatalog(db, slug);
  return catalog.state === "open" && catalog.treatments.length > 0;
});
const loadDesign = cache(async (slug: string) => siteDesign(await appPool(), slug));

// Booking already checked availability and its own frame never links back to booking.
export async function siteInput(site: PublishedSite, page: PageModel["page"] | "booking" | "legal" = "home", channel?: unknown): Promise<SiteInput> {
  const { dto, look, licences } = site;
  const showDoctors = dto.sections.doctors && !["booking", "legal", "treatments", "branches"].includes(page);
  const [doctors, bookingOpen] = await Promise.all([
    showDoctors ? loadDoctors(dto.slug) : [],
    page === "booking" ? false : loadBookingOpen(dto.slug),
  ]);
  return { dto, look, licences, doctors, links: siteLinks(keepChannel(channelOf(channel))), now: new Date(), bookingOpen };
}

export type LoadedPage<K extends PageModel["page"]> = { site: PublishedSite; input: SiteInput; model: PageOf<K>; design: DesignChoice };
/** null: the clinic, the section or the item is not public. The page answers with the one neutral 404. */
export async function loadPage<A extends PageAsk>(slug: string, ask: A, channel?: unknown): Promise<LoadedPage<A["page"]> | null> {
  const site = await loadPublicSite(slug);
  if (site.state !== "published") return null;
  const [input, design] = await Promise.all([siteInput(site, ask.page, channel), loadDesign(site.slug)]);
  const model = buildPage(input, ask);
  return model && { site, input, model: model as PageOf<A["page"]>, design };
}
