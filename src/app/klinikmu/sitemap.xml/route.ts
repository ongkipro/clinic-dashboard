// SITE_HOST /sitemap.xml (HYG-AUDIT-93): the site pages (src/lib/hosts.ts SITE_PAGES) as absolute URLs on SITE_HOST.
import { connection } from "next/server";
import { siteOrigin, sitemapXml } from "../_site";

export async function GET() {
  await connection();
  const origin = siteOrigin();
  if (!origin) return new Response(null, { status: 404 });
  return new Response(sitemapXml(origin), { headers: { "content-type": "application/xml; charset=utf-8" } });
}
