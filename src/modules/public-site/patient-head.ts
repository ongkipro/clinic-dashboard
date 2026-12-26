// What a patient's own pages (aftercare, survey) take from the clinic's published site: its logo and the way to its booking. Those pages stand on the shared
// booking host, which serves no pictures of a clinic, so the logo goes into the page itself.
import type pg from "pg";
import { getPublicBookingCatalog } from "./booking/db";
import { resolvePublicSiteBySlug } from "./db";
import { resolveHostName, siteUrl } from "./hosts";
import { readPublicMedia } from "./media";

const LOGO_MAX = 200_000; // a heavier logo is left out: it would travel with every opening of the page

/** `slug` comes from the database for the clinic of the link, never from the address. */
export async function siteLogo(db: pg.Pool, slug: string | null): Promise<string | null> {
  if (!slug) return null;
  const site = await resolvePublicSiteBySlug(slug, db);
  const file = site.state === "published" ? site.dto.logo?.split("/").pop() : undefined;
  const image = file ? await readPublicMedia(db, slug, file).catch(() => null) : null; // a missing picture never closes her page
  return image && image.bytes.length <= LOGO_MAX ? `data:${image.contentType};base64,${image.bytes.toString("base64")}` : null;
}

/** The address of Buat Janji, or null while the clinic's site takes no booking online. */
export async function openBooking(db: pg.Pool, slug: string | null): Promise<string | null> {
  if (!slug) return null;
  const catalog = await getPublicBookingCatalog(db, slug);
  if (catalog.state !== "open" || catalog.treatments.length === 0) return null;
  const main = (await resolveHostName({ kind: "sub", name: slug }, db))?.main;
  return main ? siteUrl(main, "/booking") : null;
}
