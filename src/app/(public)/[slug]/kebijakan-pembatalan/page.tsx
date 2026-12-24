// Public cancellation policy page (/{slug}/kebijakan-pembatalan; PR-64, UX-51; T-123).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { LegalPage, loadPublicSite, NEUTRAL_NOT_FOUND_META } from "../_shared";

// Blocking dynamic route so unknown/unpublished/revoked tenants return a real HTTP 404 (not streamed 200).
export const instant = false;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  await connection();
  const { slug } = await params;
  const resolved = await loadPublicSite(slug);
  if (resolved.state !== "published") return NEUTRAL_NOT_FOUND_META;
  return {
    title: `Kebijakan Pembatalan · ${resolved.dto.brand}`,
    description: `Ketentuan pembatalan dan perubahan jadwal kunjungan di ${resolved.dto.brand}.`,
    referrer: "no-referrer",
  };
}

export default async function CancellationPolicyPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  await connection();
  const { slug } = await params;
  const resolved = await loadPublicSite(slug);
  if (resolved.state !== "published") notFound();

  return <LegalPage site={resolved.dto} kind="kebijakan-pembatalan" title="Kebijakan Pembatalan" />;
}
