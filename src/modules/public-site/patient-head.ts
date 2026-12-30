// What a patient's own pages (aftercare, survey) take from the clinic's published site: its look, its logo, its policies and the way to its booking. Those
// pages stand on the shared booking host, which serves no pictures of a clinic, so the logo goes into the page itself. All of it is public already; nothing
// here knows the patient.
import type pg from "pg";
import type { Mood } from "../../site-designs/_contract";
import { getPublicBookingCatalog } from "./booking/db";
import { onlineBookingOpen } from "./booking/open";
import { resolvePublicSiteBySlug } from "./db";
import { resolveHostName, siteUrl } from "./hosts";
import { readPublicMedia } from "./media";

const LOGO_MAX = 200_000; // a heavier logo is left out: it would travel with every opening of the page

export type PatientSite = {
  origin: string | null; // the clinic's main address without a trailing slash; null while it has none
  logo: string | null;
  mood: Mood;
  accent: string;
  line: string | null;
  branches: { name: string; address: string | null; whatsapp: string | null }[] | null; // null: the clinic keeps its branches off its site
};

/** `slug` comes from the database for the clinic of the link, never from the address. null: no published site. */
export async function patientSite(db: pg.Pool, slug: string | null): Promise<PatientSite | null> {
  if (!slug) return null;
  const site = await resolvePublicSiteBySlug(slug, db);
  if (site.state !== "published") return null;
  const file = site.dto.logo?.split("/").pop();
  const [image, host] = await Promise.all([
    file ? readPublicMedia(db, slug, file, undefined, LOGO_MAX).catch(() => null) : null, // a missing picture never closes her page
    resolveHostName({ kind: "sub", name: slug }, db),
  ]);
  const main = host?.main;
  return {
    origin: main ? siteUrl(main, "/").slice(0, -1) : null,
    logo: image ? `data:${image.contentType};base64,${image.bytes.toString("base64")}` : null,
    mood: site.look.mood, accent: site.look.accent, line: site.dto.oneLine,
    branches: site.dto.sections.branches ? site.dto.branches.map((b) => ({ name: b.name, address: b.address, whatsapp: b.whatsapp })) : null,
  };
}

/** The address of Buat Janji, or null while the clinic's site takes no booking online or no code can be sent. */
export async function openBooking(db: pg.Pool, slug: string | null): Promise<string | null> {
  if (!slug) return null;
  const [catalog, canBook] = await Promise.all([getPublicBookingCatalog(db, slug), onlineBookingOpen(slug, db)]);
  if (catalog.state !== "open" || catalog.treatments.length === 0 || !canBook) return null;
  const main = (await resolveHostName({ kind: "sub", name: slug }, db))?.main;
  return main ? siteUrl(main, "/booking") : null;
}
