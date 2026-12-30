// One branch (PR-2, PR-64, UX-51), with the live closures of the next 30 days, never their reason (Finding #5).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { branchLd, pageWords } from "../../../../../modules/public-site/structured";
import { loadPage } from "../../_load";
import { DrawnPage, NEUTRAL_NOT_FOUND_META, pageMeta, urlOf } from "../../_shared";

// Drawn on every request (nonce, live closures). The 404 of what is not public comes from the proxy (sitePageShown): this page is streamed as a 200.
export const instant = false;

export async function generateMetadata({ params }: { params: Promise<{ slug: string; branch: string }> }): Promise<Metadata> {
  await connection();
  const { slug, branch } = await params;
  const page = await loadPage(slug, { page: "branch", slug: branch });
  if (!page) return NEUTRAL_NOT_FOUND_META;
  const { dto } = page.site;
  return pageMeta(dto, `/cabang/${branch}`, pageWords(page.input).branch(dto.branches.find((b) => b.slug === branch)!));
}

export default async function Page({ params, searchParams }: { params: Promise<{ slug: string; branch: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const [{ slug, branch }, sp] = [await params, searchParams ? await searchParams : undefined];
  const page = await loadPage(slug, { page: "branch", slug: branch }, sp?.sumber);
  if (!page) notFound();
  const { dto } = page.site;
  return <DrawnPage {...page} ld={branchLd(dto, dto.branches.find((b) => b.slug === branch)!, await urlOf(slug))} pixel={`/cabang/${branch}`} />;
}
