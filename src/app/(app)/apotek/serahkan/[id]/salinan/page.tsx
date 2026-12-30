// Salinan Resep (N08; Permenkes 34/2021 pasal 9): the copy the pharmacist signs and gives to the patient: everything of the original, the
// clinic with its licence number, the pharmacist with the practice permit, and per medicine whether it was handed over (det) or not (nedet).
// Never a diagnosis. Opening it is written to the audit log. The content is provisional until the responsible pharmacist confirms it.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PrintButton } from "../../../../../../components/print/print-button";
import { PrintPreview, SAVE_PDF } from "../../../../../../components/print/print-preview";
import { ListPage, PageTitle } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { NoBranch } from "../../../../ruang/no-branch";
import { activeZone } from "../../../../active-zone";
import { when } from "../../../../ruang/sisa/labels";
import { loadCopy } from "../../../data";
import { CopyForm } from "../../../rx-forms";
import { missingOn, RxPrint } from "../../../rx-print";

const TITLE = "Salinan Resep";
export const metadata: Metadata = { title: "Salinan Resep" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await loadCopy(id);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "salinan resep", page: "/apotek/serahkan", role: r.role }} />;
  if (r.kind === "no-branch") return <NoBranch title={TITLE} />;
  if (r.kind === "not-found") notFound();
  const tz = await activeZone();
  const c = r.copy;
  const missing = missingOn(c).join(", ");
  return (
    <>
      <PageTitle title={TITLE} subtitle={c.patient.name} back={{ label: "Rincian Penyerahan", href: `/apotek/serahkan/${id}` }} actionSlot={<PrintButton />} />
      {missing && <p className="m-0 text-sm text-warning [overflow-wrap:anywhere]">{`Belum tercatat: ${missing}. Tulis tangan di salinan, dan lengkapi di Profil Klinik, Staf, atau data pasien.`}</p>}
      <PrintPreview title="Salinan ini" items={["Diberikan ke pasien setelah ditandatangani Apoteker.", "Diagnosis tidak ikut tercetak.", SAVE_PDF]} side={
      <section aria-label="Tujuan salinan" className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:p-6 print:hidden">
        <CopyForm ctx={r.ctx} dispensing={id} />
        {c.copies?.length > 0 && <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{`Tercatat: ${c.copies.map((x) => `${x.purpose === "arsip" ? "arsip" : "beli di tempat lain"}, ${when(x.at, tz)}${x.by ? `, ${x.by}` : ""}`).join("; ")}.`}</p>}
      </section>}>
        <RxPrint tz={tz} c={c} title={TITLE} />
      </PrintPreview>
    </>
  );
}

export default function SalinanPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} /></>}><Body params={params} /></Suspense>
    </main>
  );
}
