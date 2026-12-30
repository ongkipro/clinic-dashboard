// Kartu Suhu (/logbook/kartu-suhu; STOCK-24, 0227): an empty card of one month per storage place, to print and hang beside the fridge for the days
// without a device at hand. No data but the names and limits of the places; what is written on paper is entered in the logbook later.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PrintButton } from "../../../../components/print/print-button";
import { PrintDocument } from "../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../components/print/print-preview";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { AskBranch } from "../../pembelian/frame";
import { loadLogbook } from "../data";
import { limits, roleLabel, when } from "../labels";

export const metadata: Metadata = { title: "Kartu Suhu", robots: { index: false, follow: false } };
const TITLE = "Kartu Suhu Penyimpanan";
const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadLogbook(typeof q.cabang === "string" ? q.cabang : undefined, "temperature");
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "logbook", page: "/logbook", role: d.role }} />;
  if (d.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  if (d.kind === "choose") return <ListPage as="section" title={TITLE} state={{ kind: "rows" }}><AskBranch branches={d.branches} path="/logbook/kartu-suhu" ask="Cabang mana yang ingin dicetak?" about="Kartu ini dicetak per cabang." /></ListPage>;
  const back = { label: "Suhu Penyimpanan", href: `/logbook?tab=temperature${d.wide ? `&cabang=${d.branch.id}` : ""}` };
  const places = d.ov.places.filter((x) => x.active);
  if (places.length === 0) return <ListPage as="section" title={TITLE} back={back} state={{ kind: "empty", message: "Belum ada tempat penyimpanan. Apoteker atau Penanggung Jawab Klinik menambahkannya lebih dulu." }} />;
  return (
    <>
      <PageTitle title={TITLE} back={back} subtitle="Kartu kosong untuk satu bulan." actionSlot={<PrintButton />} />
      <PrintPreview title="Cara memakai kartu" items={["Gantung di dekat tempat penyimpanan, satu kartu untuk satu bulan.", "Tulis suhu pagi dan sore, lalu beri paraf.", "Salin isinya ke logbook setiap hari.", "Bila suhu di luar batas, jangan pakai isinya dulu. Beri tahu apoteker, lalu catat di logbook.", SAVE_PDF]}>
        <PrintDocument clinic={d.branch.name} branch="Logbook suhu penyimpanan obat" title={TITLE} printedBy={roleLabel(d.ctx.r)} printedAt={when(new Date().toISOString(), d.tz)}>
          {places.map((x) => (
            <section key={x.id} className="mt-4">
              <p><strong>{x.name}</strong>{` · batas ${limits(x.low, x.high)} · bulan: ........................`}</p>
              <table>
                <thead><tr><th>Tanggal</th><th>Pagi (°C)</th><th>Sore (°C)</th><th>Terendah (°C)</th><th>Tertinggi (°C)</th><th>Paraf</th></tr></thead>
                <tbody>{DAYS.map((n) => <tr key={n}><td>{n}</td><td /><td /><td /><td /><td /></tr>)}</tbody>
              </table>
            </section>
          ))}
        </PrintDocument>
      </PrintPreview>
    </>
  );
}

export default function KartuSuhuPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={{ label: "Suhu Penyimpanan", href: "/logbook?tab=temperature" }} /><LoadingList rows={4} /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
