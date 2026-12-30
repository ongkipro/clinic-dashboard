// Cetak Resep (P18, 0330): the doctor prints the signed prescription so the patient can buy it at an apotek, and notes that this is what happens. Only the doctor who
// wrote it. Opening it is written to the audit log (prescription_copy), so no list prefetches it.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PrintButton } from "../../../../../../components/print/print-button";
import { PrintPreview, SAVE_PDF } from "../../../../../../components/print/print-preview";
import { ListPage, PageTitle } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { loadCopy } from "../../../../apotek/data";
import { missingOn, RxPrint } from "../../../../apotek/rx-print";
import { NoBranch } from "../../../../ruang/no-branch";
import { activeZone } from "../../../../active-zone";
import { when } from "../../../../ruang/sisa/labels";
import { ElsewhereForm } from "../../../rx-elsewhere";

const TITLE = "Cetak Resep";
export const metadata: Metadata = { title: "Cetak Resep" };

async function Body({ params }: { params: Promise<{ visitId: string; dispensing: string }> }) {
  const { visitId, dispensing } = await params;
  const r = await loadCopy(dispensing, "doctor");
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "resep", roles: ["doctor"], role: r.role }} />;
  if (r.kind === "no-branch") return <NoBranch title={TITLE} />;
  if (r.kind === "not-found") notFound();
  const tz = await activeZone();
  const c = r.copy;
  const missing = missingOn(c);
  const gone = c.copies?.filter((x) => x.purpose === "beli_lain") ?? [];
  return (
    <>
      <PageTitle title={TITLE} subtitle={c.patient.name} back={{ label: "Pemeriksaan", href: `/pemeriksaan/${visitId}` }} actionSlot={<PrintButton />} />
      {missing.length > 0 && <p className="m-0 text-sm text-warning [overflow-wrap:anywhere] print:hidden">{`Belum tercatat: ${missing.join(", ")}. Tulis tangan di kertasnya.`}</p>}
      <PrintPreview title="Resep ini" items={["Diberikan ke pasien setelah ditandatangani dokter.", "Diagnosis tidak ikut tercetak.", SAVE_PDF]} side={
      <section aria-label="Dibeli di apotek lain" className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:p-6 print:hidden">
        {gone.length > 0 ? <p role="status" className="m-0 text-sm [overflow-wrap:anywhere]">{`Dibeli di apotek lain, dicatat ${when(gone[0].at, tz)}${gone[0].by ? ` oleh ${gone[0].by}` : ""}. Obat ini tidak lagi menunggu di apotek klinik.`}</p>
          : <ElsewhereForm ctx={r.ctx} visit={visitId} dispensing={dispensing} />}
      </section>}>
        <RxPrint tz={tz} c={c} title="Resep" />
      </PrintPreview>
    </>
  );
}

export default function CetakResepPage(props: { params: Promise<{ visitId: string; dispensing: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} /></>}><Body {...props} /></Suspense>
    </main>
  );
}
