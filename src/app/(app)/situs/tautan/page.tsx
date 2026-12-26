// Situs Klinik › Tautan Booking: the link and the button a clinic puts on a site it already has. The lightest of the three ways (CLINIC-SITE.md 9.2):
// no key, nobody to ask, and the booking happens on the clinic's own booking page. Owner, Admin Pusat, Marketing.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FormGuide, FormSection } from "../../../../components/templates/form-page";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { readableAccent } from "../../../../styles/tokens";
import { loadSitus } from "../data";
import { SitusFrame, TITLE } from "../frame";
import { offline } from "../labels";
import { LinkBuilder } from "./forms";

export const metadata: Metadata = { title: "Tautan Booking" };

async function Body() {
  const d = await loadSitus();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden" || !d.canEdit) return <PermissionState title={TITLE} object="Tautan Booking" roles={["marketing", "admin_pusat", "owner"]} role={d.role} />;
  const { view, address } = d;
  const live = view.site?.state === "published" && !offline(view) ? address : null;
  return (
    <SitusFrame d={d} part="tautan" side={<FormGuide title="Yang perlu diketahui" items={[
      "Pasien memilih jadwal, mengisi data, lalu menerima kode lewat WhatsApp di halaman booking klinik.",
      "Janji dari tautan ini masuk ke jadwal seperti biasa dan terhitung sebagai Situs web di Laporan Atribusi.",
      "Halaman booking tidak bisa dibingkai (iframe) di situs lain. Itu melindungi pasien dari halaman tiruan.",
      <>Tautan untuk Instagram, TikTok, Google, dan iklan ada di <Link href="/situs?bagian=penerbitan" prefetch={false} className="font-medium underline underline-offset-2">Penerbitan</Link>.</>,
    ]} />}>
      {live ? (
        <LinkBuilder origin={live} accent={readableAccent(view.site?.accentHex).accent}
          branches={view.branches.filter((b) => b.inPublishWindow).map((b) => ({ value: b.slug, label: b.name }))}
          treatments={view.services.filter((x) => x.webField?.published && x.onlineBookable).map((x) => ({ value: x.webField!.publicSlug, label: x.name }))} />
      ) : <FormSection title="Tautan booking" description="Tautan muncul setelah situs klinik terbit dan bisa dibuka calon pasien.">{null}</FormSection>}
    </SitusFrame>
  );
}

export default function TautanPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}><Body /></Suspense>
    </main>
  );
}
