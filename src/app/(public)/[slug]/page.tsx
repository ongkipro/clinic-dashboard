// Home page of a clinic (PR-64, UX-51).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { homeLd, pageWords } from "../../../modules/public-site/structured";
import { loadPage } from "./_load";
import { DrawnPage, NEUTRAL_NOT_FOUND_META, pageMeta, urlOf } from "./_shared";

// Drawn on every request (nonce, live closures). The 404 of what is not public comes from the proxy (sitePageShown): this page is streamed as a 200.
export const instant = false;

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  await connection();
  const { slug } = await params;
  const page = await loadPage(slug, { page: "home" });
  if (!page) return NEUTRAL_NOT_FOUND_META;
  const { dto } = page.site;
  return pageMeta(dto, "/", pageWords(page.input).home);
}

export default async function Page({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const [{ slug }, sp] = [await params, searchParams ? await searchParams : undefined];
  const page = await loadPage(slug, { page: "home" }, sp?.sumber);
  if (!page) notFound();
  return <DrawnPage {...page} ld={homeLd(page.site.dto, await urlOf(slug), page.model.cover?.src ?? null)} pixel="/" />;
}
