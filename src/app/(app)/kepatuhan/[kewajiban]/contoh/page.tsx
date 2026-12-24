// Kepatuhan ▸ Contoh Naskah (d-start): a sample of one of the six papers a clinic needs before it opens, to print, complete and sign. Read by
// whoever reads the register; nothing is stored, and the sheet says that nobody has checked it.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PrintButton } from "../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../components/print/print-preview";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { printedAt } from "../../../privasi/head";
import { loadSampleHead } from "../../data";
import { hasSample, SAMPLES } from "../../samples";

export const metadata: Metadata = { title: "Contoh Naskah" };

async function Body({ params }: { params: Promise<{ kewajiban: string }> }) {
  const { kewajiban } = await params;
  if (!hasSample(kewajiban)) notFound();
  const d = await loadSampleHead();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <><PageTitle title="Contoh Naskah" /><PermissionState object="register kepatuhan" page="/kepatuhan" role={d.role} /></>;
  const s = SAMPLES[kewajiban];
  return (
    <ListPage as="section" title="Contoh Naskah" state={{ kind: "rows" }} back={{ label: s.title, href: `/kepatuhan/${kewajiban}` }} actionSlot={<PrintButton />}
      subtitle="Naskah untuk dilengkapi dan ditandatangani klinik.">
      <PrintPreview title="Cara memakainya" items={["Cetak, lalu lengkapi bagian bertitik.", "Periksa isinya, lalu tanda tangani.", "Unggah hasilnya sebagai bukti di halaman kewajiban ini.", SAVE_PDF]}>
      <PrintDocument clinic={d.head.clinic} branch="Semua cabang" address={d.head.address} title={s.title} printedBy={d.head.by} printedAt={printedAt()} signatures={s.signs.map((role) => ({ role }))}>
        <p><strong>Contoh. Belum diperiksa dokter, apoteker, atau penasihat hukum.</strong></p>
        <p className="mt-2">{s.intro}</p>
        {s.table && (
          <table className="mt-3">
            <thead><tr>{s.table.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>{s.table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
          </table>
        )}
        {s.parts.map((p) => (
          <section key={p.title} className="mt-3">
            <p><strong>{p.title}</strong></p>
            <ol className="m-0 list-decimal pl-5">{p.lines.map((l) => <li key={l}>{l}</li>)}</ol>
          </section>
        ))}
        <p className="mt-4">Berlaku mulai tanggal: ........................</p>
      </PrintDocument>
      </PrintPreview>
    </ListPage>
  );
}

export default function Page({ params }: { params: Promise<{ kewajiban: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat contoh" />}><Body params={params} /></Suspense>
    </main>
  );
}
