// Salinan Resep (N08; Permenkes 34/2021 pasal 9): the copy the pharmacist signs and gives to the patient: everything of the original, the
// clinic with its licence number, the pharmacist with the practice permit, and per medicine whether it was handed over (det) or not (nedet).
// Never a diagnosis. Opening it is written to the audit log. The content is provisional until the responsible pharmacist confirms it.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PrintButton } from "../../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../../components/print/print-document";
import { ListPage, PageTitle } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { NoBranch } from "../../../../ruang/no-branch";
import { amount, when } from "../../../../ruang/sisa/labels";
import { loadCopy } from "../../../data";
import { date, rxNumber } from "../../../labels";
import { CopyForm } from "../../../rx-forms";
import { handedText } from "../../../rx-model";

const TITLE = "Salinan Resep";
export const metadata: Metadata = { title: "Salinan Resep — Clinic Dashboard" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await loadCopy(id);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "salinan resep", page: "/apotek/serahkan", role: r.role }} />;
  if (r.kind === "no-branch") return <NoBranch title={TITLE} />;
  if (r.kind === "not-found") notFound();
  const c = r.copy;
  const missing = [!c.licence_number && "nomor izin klinik", !c.address && "alamat cabang", !c.pharmacist_sipa && "nomor SIPA apoteker", !c.prescriber_sip && "nomor SIP dokter"].filter(Boolean).join(", ");
  return (
    <>
      <PageTitle title={TITLE} subtitle={`${c.patient.name}. Diberikan ke pasien setelah ditandatangani apoteker.`} back={{ label: "Rincian Penyerahan", href: `/apotek/serahkan/${id}` }} actionSlot={<PrintButton />} />
      {missing && <p className="m-0 text-sm text-warning [overflow-wrap:anywhere]">{`Belum tercatat: ${missing}. Tulis tangan di salinan, dan lengkapi di Profil Klinik atau Staf.`}</p>}
      <section aria-label="Tujuan salinan" className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:p-6 print:hidden">
        <CopyForm ctx={r.ctx} dispensing={id} />
        {c.copies?.length > 0 && <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{`Tercatat: ${c.copies.map((x) => `${x.purpose === "arsip" ? "arsip" : "beli di tempat lain"}, ${when(x.at)}${x.by ? `, ${x.by}` : ""}`).join("; ")}.`}</p>}
      </section>
      <PrintDocument clinic={c.clinic} branch={c.branch} address={[c.address, `Izin klinik: ${c.licence_number ?? "...................."}`].filter(Boolean).join(" · ")} title={TITLE}
        signatures={[{ role: `Apoteker, SIPA ${c.pharmacist_sipa ?? "...................."}`, name: c.pharmacist }]} printedBy={c.pharmacist} printedAt={when(c.printed_at)}>
        <table>
          <tbody>
            <tr><th scope="row">Nomor resep</th><td>{rxNumber(c.id)}</td></tr>
            <tr><th scope="row">Tanggal resep</th><td>{date(c.signed_at)}</td></tr>
            <tr><th scope="row">Dokter</th><td>{`${c.prescriber ?? "...................."}, SIP ${c.prescriber_sip ?? "...................."}`}</td></tr>
            <tr><th scope="row">Pasien</th><td>{`${c.patient.name}${c.patient.mrn ? ` (${c.patient.mrn})` : ""}${c.birth_date ? `, lahir ${date(c.birth_date)}` : ""}`}</td></tr>
          </tbody>
        </table>
        <table>
          <thead><tr><th scope="col">R/</th><th scope="col">Jumlah</th><th scope="col">Aturan pakai</th><th scope="col">Penyerahan</th></tr></thead>
          <tbody>
            {c.items.map((i) => (
              <tr key={i.id}><td>{i.item.name}</td><td>{`${amount(Number(i.quantity), i.item.unit)}${i.repeats > 0 ? `, iter ${i.repeats}x` : ""}`}</td><td>{`${i.signa}${i.external_use ? " (obat luar)" : ""}`}</td>
                <td>{handedText(i, (n) => amount(n, i.item.unit))}</td></tr>
            ))}
          </tbody>
        </table>
      </PrintDocument>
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
