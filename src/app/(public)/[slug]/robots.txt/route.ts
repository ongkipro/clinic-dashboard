// /robots.txt of a clinic's main address (spec/08-DOMAIN-ROUTING.md): open to search engines in production only, the booking steps and the public API never.
// src/proxy.ts answers for a published clinic only, so an address that serves nothing has no robots file either.
import { connection } from "next/server";
import { pageUrl } from "../_shared";

export async function GET(_req: Request, ctx: { params: Promise<{ slug: string }> }): Promise<Response> {
  await connection();
  const map = process.env.DEPLOY_ENV === "production" ? await pageUrl((await ctx.params).slug, "/sitemap.xml") : null;
  return new Response(map ? `User-agent: *\nAllow: /\nDisallow: /booking\nDisallow: /api/\n\nSitemap: ${map}\n` : "User-agent: *\nDisallow: /\n", {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
