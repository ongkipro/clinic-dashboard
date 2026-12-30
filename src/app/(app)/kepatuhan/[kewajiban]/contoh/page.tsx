// Kepatuhan ▸ Contoh Naskah (d-start): a sample of one of the eight papers a clinic needs before it opens, to print, complete and sign. Read by
// whoever reads the register; the agreement with KlinikMu shows KlinikMu's own text instead (0614), once there is one.
// A sample: nothing is stored, and the sheet says that nobody has checked it.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PrintButton } from "../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../components/print/print-preview";
import { ListPage } from "../../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import type { AgreementText } from "../../../../../modules/compliance/compliance";
import { renderLegalTemplate } from "../../../../../modules/public-site/legal-templates";
import { type PaperHead, printedAt } from "../../../privasi/head";
import { AGREEMENT_KEY, loadSampleHead } from "../../data";
import { hasSample, SAMPLES } from "../../samples";

export const metadata: Metadata = { title: "Contoh Naskah" };

const DOTS = "........................"; // what KlinikMu or the clinic has not filled in is written by hand
// KlinikMu's own agreement (0614), with the names of this clinic: read, signed by both, then uploaded as evidence.
function Agreement({ text, head }: { text: AgreementText; head: PaperHead }) {
  const vendor = text.vendor ?? DOTS;
  const body = renderLegalTemplate(text.body, {
    "klinik.nama": head.clinic, "klinik.alamat": head.address || DOTS, "klinik.kontak": head.whatsapp || DOTS, "klinik.email": DOTS, "klinik.masa_kontak": DOTS, "vendor.nama": vendor,
  });
  return (
    <ListPage as="section" title="Naskah Perjanjian" state={{ kind: "rows" }} back={{ label: "Perjanjian Pengolahan Data", href: `/kepatuhan/${AGREEMENT_KEY}` }} actionSlot={<PrintButton />}
      subtitle="Naskah KlinikMu untuk ditandatangani klinik.">
      <PrintPreview title="Cara memakainya" items={["Cetak, lalu baca isinya.", "Tanda tangani, lalu unggah hasilnya sebagai bukti di halaman kewajiban ini.", SAVE_PDF]}>
        <PrintDocument clinic={head.clinic} branch="Semua cabang" address={head.address} title="Perjanjian Pengolahan Data" printedBy={head.by} printedAt={printedAt()}
          signatures={[{ role: `Untuk ${head.clinic}` }, { role: `Untuk ${text.vendor ?? "KlinikMu"}` }]}>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{body}</p>
          <p className="mt-4">{`Naskah versi ${text.version}`}</p>
        </PrintDocument>
      </PrintPreview>
    </ListPage>
  );
}

async function Body({ params }: { params: Promise<{ kewajiban: string }> }) {
  const { kewajiban } = await params;
  const own = kewajiban === AGREEMENT_KEY;
  if (!own && !hasSample(kewajiban)) notFound();
  const d = await loadSampleHead(kewajiban);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title="Contoh Naskah" object="register kepatuhan" page="/kepatuhan" role={d.role} />;
  if (own) {
    if (!d.agreement) notFound();
    return <Agreement text={d.agreement} head={d.head} />;
  }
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
