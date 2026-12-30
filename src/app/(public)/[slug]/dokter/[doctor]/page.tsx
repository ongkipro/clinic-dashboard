// One doctor (PR-66, PR-67, UX-51; T-125): the neutral 404 at once after a withdrawal or the end of the work.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { doctorLd, pageWords } from "../../../../../modules/public-site/structured";
import { loadPage } from "../../_load";
import { DrawnPage, NEUTRAL_NOT_FOUND_META, pageMeta, urlOf } from "../../_shared";

// Drawn on every request (nonce, live closures). The 404 of what is not public comes from the proxy (sitePageShown): this page is streamed as a 200.
export const instant = false;

export async function generateMetadata({ params }: { params: Promise<{ slug: string; doctor: string }> }): Promise<Metadata> {
  await connection();
  const { slug, doctor } = await params;
  const page = await loadPage(slug, { page: "doctor", slug: doctor });
  if (!page) return NEUTRAL_NOT_FOUND_META;
  const { dto } = page.site;
  return pageMeta(dto, `/dokter/${doctor}`, pageWords(page.input).doctor(page.input.doctors.find((d) => d.slug === doctor)!));
}

export default async function Page({ params, searchParams }: { params: Promise<{ slug: string; doctor: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const [{ slug, doctor }, sp] = [await params, searchParams ? await searchParams : undefined];
  const page = await loadPage(slug, { page: "doctor", slug: doctor }, sp?.sumber);
  if (!page) notFound();
  return <DrawnPage {...page} ld={doctorLd(page.site.dto, page.input.doctors.find((d) => d.slug === doctor)!, await urlOf(slug))} />;
}
