// Cancellation policy of a clinic, as published (PR-64, UX-51). Always our page, never a design's.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { LegalPage, legalMeta, loadPublicSite } from "../_shared";

// Drawn on every request (nonce, live closures). The 404 of what is not public comes from the proxy (sitePageShown): this page is streamed as a 200.
export const instant = false;

type Props = { params: Promise<{ slug: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await connection();
  return legalMeta((await params).slug, "kebijakan-pembatalan");
}

export default async function Page({ params, searchParams }: Props) {
  await connection();
  const [{ slug }, sp] = [await params, searchParams ? await searchParams : undefined];
  const site = await loadPublicSite(slug);
  if (site.state !== "published") notFound();
  return <LegalPage site={site} kind="kebijakan-pembatalan" channel={sp?.sumber} />;
}
