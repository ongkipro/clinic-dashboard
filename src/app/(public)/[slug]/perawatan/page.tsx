// Treatments of a clinic (PR-64, PR-65, UX-51); ?kategori= shows one category, without JavaScript (19 §4).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { pageWords, sectionLd } from "../../../../modules/public-site/structured";
import { loadPage } from "../_load";
import { DrawnPage, NEUTRAL_NOT_FOUND_META, pageMeta, urlOf } from "../_shared";

// Drawn on every request (nonce, live closures). The 404 of what is not public comes from the proxy (sitePageShown): this page is streamed as a 200.
export const instant = false;

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  await connection();
  const { slug } = await params;
  const page = await loadPage(slug, { page: "treatments" });
  if (!page) return NEUTRAL_NOT_FOUND_META;
  const { dto } = page.site;
  return pageMeta(dto, "/perawatan", pageWords(page.input).treatments);
}

export default async function Page({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const [{ slug }, sp] = [await params, await searchParams];
  const raw = sp.kategori;
  const page = await loadPage(slug, { page: "treatments", category: typeof raw === "string" ? raw : null }, sp.sumber);
  if (!page) notFound();
  return <DrawnPage {...page} ld={sectionLd("Perawatan", "/perawatan", await urlOf(slug))} />;
}
