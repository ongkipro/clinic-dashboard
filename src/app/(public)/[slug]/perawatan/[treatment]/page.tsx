// One treatment (PR-64, PR-65, UX-51). Page, metadata and structured data all come from the same published copy (Findings #1 and #4).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { sharedCity } from "../../../../../modules/public-site/pages";
import { treatmentLd } from "../../../../../modules/public-site/structured";
import { loadPage } from "../../_load";
import { DrawnPage, NEUTRAL_NOT_FOUND_META, pageMeta, urlOf, words } from "../../_shared";

// Drawn on every request (nonce, live closures). The 404 of what is not public comes from the proxy (sitePageShown): this page is streamed as a 200.
export const instant = false;

export async function generateMetadata({ params }: { params: Promise<{ slug: string; treatment: string }> }): Promise<Metadata> {
  await connection();
  const { slug, treatment } = await params;
  const page = await loadPage(slug, { page: "treatment", slug: treatment });
  if (!page) return NEUTRAL_NOT_FOUND_META;
  const { dto } = page.site;
  const item = dto.treatments.find((t) => t.slug === treatment)!;
  return pageMeta(dto, `/perawatan/${item.slug}`, words(dto).treatment(item, sharedCity(dto.branches.filter((b) => item.branchSlugs.includes(b.slug)))), item.heroPhoto);
}

export default async function Page({ params }: { params: Promise<{ slug: string; treatment: string }> }) {
  await connection();
  const { slug, treatment } = await params;
  const page = await loadPage(slug, { page: "treatment", slug: treatment });
  if (!page) notFound();
  const { dto } = page.site;
  return <DrawnPage {...page} ld={treatmentLd(dto, dto.treatments.find((t) => t.slug === treatment)!, await urlOf(slug))} />;
}
