// SITE_HOST /robots.txt (HYG-AUDIT-93): crawling allowed with the sitemap in production only; staging and local site
// hosts disallow everything. The other hosts have no robots file of their own (unchanged).
import { connection } from "next/server";
import { robotsTxt } from "../_site";

export async function GET() {
  await connection();
  return new Response(robotsTxt(), { headers: { "content-type": "text/plain; charset=utf-8" } });
}
