// What every page of a clinic's public site reads (PR-64): the published copy with its live overlay, once per request, turned into the model a design
// draws. The clinic comes from the slug the proxy put in the internal path, never from what a visitor sends.
import { cache } from "react";
import { appPool } from "../../../modules/org/context/store";
import { resolvePublicDoctorsBySlug, resolvePublicSiteBySlug, type ResolvedPublicSite } from "../../../modules/public-site";
import { onlineBookingOpen } from "../../../modules/public-site/booking/open";
import { siteLinks } from "../../../modules/public-site/links";
import { buildPage, type PageAsk, type SiteInput } from "../../../modules/public-site/pages";
import type { PageModel, PageOf } from "../../../site-designs/_contract";

export type PublishedSite = Extract<ResolvedPublicSite, { state: "published" }>;
/** generateMetadata and the page share one read. */
export const loadPublicSite = cache(async (slug: string): Promise<ResolvedPublicSite> => resolvePublicSiteBySlug(slug, await appPool()));
const loadDoctors = cache(async (slug: string) => resolvePublicDoctorsBySlug(slug, await appPool()));

const loadBookingOpen = cache(async (slug: string) => onlineBookingOpen(slug, await appPool()));

// `doctors: false` for pages that show none (booking, the policies, metadata): one read less.
export async function siteInput(site: PublishedSite, doctors = true): Promise<SiteInput> {
  const { dto, look, licences } = site;
  return { dto, look, licences, doctors: doctors && dto.sections.doctors ? await loadDoctors(dto.slug) : [], links: siteLinks(), now: new Date(),
    bookingOpen: await loadBookingOpen(dto.slug) };
}

export type LoadedPage<K extends PageModel["page"]> = { site: PublishedSite; input: SiteInput; model: PageOf<K> };
/** null: the clinic, the section or the item is not public. The page answers with the one neutral 404. */
export async function loadPage<A extends PageAsk>(slug: string, ask: A): Promise<LoadedPage<A["page"]> | null> {
  const site = await loadPublicSite(slug);
  if (site.state !== "published") return null;
  const input = await siteInput(site, ask.page !== "treatments" && ask.page !== "branches");
  const model = buildPage(input, ask);
  return model && { site, input, model: model as PageOf<A["page"]> };
}
