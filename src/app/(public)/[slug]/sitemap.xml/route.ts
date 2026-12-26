// /sitemap.xml of a clinic's main address: exactly the pages its site shows, never the booking steps.
import { connection } from "next/server";
import { appPool } from "../../../../modules/org/context/store";
import { resolvePublicDoctorsBySlug } from "../../../../modules/public-site";
import { loadPublicSite, pageUrl } from "../_shared";

export async function GET(_req: Request, ctx: { params: Promise<{ slug: string }> }): Promise<Response> {
  await connection();
  const { slug } = await ctx.params;
  const site = await loadPublicSite(slug);
  const home = await pageUrl(slug, "/");
  if (site.state !== "published" || !home) return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  const { sections, treatments, branches } = site.dto;
  const doctors = sections.doctors ? await resolvePublicDoctorsBySlug(slug, await appPool()) : [];
  const paths = [
    "/",
    ...(sections.treatments ? ["/perawatan", ...treatments.map((t) => `/perawatan/${t.slug}`)] : []),
    ...(sections.branches ? ["/cabang", ...branches.map((b) => `/cabang/${b.slug}`)] : []),
    ...(sections.doctors ? ["/dokter", ...doctors.map((d) => `/dokter/${d.slug}`)] : []),
    "/kebijakan-privasi", "/syarat-ketentuan", "/kebijakan-pembatalan",
  ];
  // Host names and slugs are letters, digits, dots and hyphens only (0425, 0136 checks), so nothing needs XML escaping.
  const urls = paths.map((p) => `  <url><loc>${new URL(p, home).href}</loc></url>`).join("\n");
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`, {
    headers: { "content-type": "application/xml; charset=utf-8" },
  });
}
