// Situs Klinik › Perawatan › one treatment (UX-50, PR-64, PR-65): its text for the public site, and the clinical review of the stored text.
// Editors fill the form; the Owner and the facility head approve exactly the revision the page shows.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { EmptyState, LoadingList, PermissionState } from "../../../../../components/ui/states";
import { wordsRefused } from "../../../../../modules/public-site/rules/rules";
import { loadSitus } from "../../data";
import { ServiceReview, ServiceWebForm } from "../../forms";
import { TEXT_STATE, textState } from "../../labels";
import { PromoRules } from "../../../../../components/templates/promo-rules";

export const metadata: Metadata = { title: "Perawatan di Situs" };

async function Body({ params }: { params: Promise<{ itemId: string }> }) {
  const { itemId } = await params;
  const d = await loadSitus();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title="Situs Klinik" object="Situs Klinik" page="/situs" role={d.role} />;
  const s = d.view.services.find((x) => x.itemId === itemId);
  if (!s) notFound();
  const text = textState(s);
  return (
    <>
      <PageTitle title={s.name} back={{ label: "Perawatan di Situs", href: "/situs?bagian=perawatan" }} status={TEXT_STATE[text]}
        subtitle={d.canEdit ? "Teks halaman perawatan ini di situs klinik. Teks yang berubah ditinjau lagi oleh Owner atau Penanggung Jawab Klinik sebelum terbit." : s.webField ? "Setujui bila teks di bawah ini benar secara klinis." : "Belum ada teks untuk ditinjau."} />
      {d.canEdit && <ServiceWebForm ctx={d.ctx} service={s} tariffAllowed={d.view.site?.tariffListAllowed ?? false} />}
      {(d.canEdit || (d.canApprove && s.webField)) && <PromoRules />}
      {!d.canEdit && !s.webField && <EmptyState message="Teks situs untuk perawatan ini belum diisi oleh Marketing, Admin Pusat, atau Owner." />}
      {d.canApprove && s.webField && <ServiceReview ctx={d.ctx} service={s} webField={s.webField} reviewed={text === "ditinjau"} primary={!d.canEdit}
        words={wordsRefused({ ...s.webField, name: s.name, contraindications: s.contraindications, preparation: s.preparation ?? null })} />}
    </>
  );
}

export default function SitusPerawatanPage({ params }: { params: Promise<{ itemId: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
