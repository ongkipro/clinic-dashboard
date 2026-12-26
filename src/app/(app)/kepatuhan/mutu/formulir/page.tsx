// Lembar Hitung Mutu: the blank sheets of Mutu Layanan to print. One tally sheet for the three things that are watched, one questionnaire for the patient (nine
// questions, no name). ?jenis=kuesioner shows the second.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PrintButton } from "../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../components/print/print-preview";
import { AskBranch } from "../../../pembelian/frame";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { SecondTrack } from "../../../../../components/templates/own-tabs";
import { LoadingList } from "../../../../../components/ui/states";
import { readBranch } from "../../branch-reader";
import { COUNTED, MONTHLY, NAME, QUESTIONS, READERS } from "../labels";

export const metadata: Metadata = { title: "Lembar Hitung Mutu", robots: { index: false, follow: false } };
const TITLE = "Lembar Hitung Mutu";
type Q = Record<string, string | string[] | undefined>;
const box = <span aria-hidden="true">{"☐\u00a0"}</span>;

// Empty room for the marks of a month by hand: about four lines of tallies in each cell, which take most of the paper's width (200 marks a month).
const room = <div aria-hidden="true" data-slot="tally-room" style={{ height: "28mm" }} />;

const Tally = () => (
  <>
    <p>Bulan: ____________________ Ruang: ____________________ Pengamat: ____________________</p>
    <table>
      <colgroup><col style={{ width: "30%" }} /><col style={{ width: "35%" }} /><col style={{ width: "35%" }} /></colgroup>
      <thead><tr><th scope="col">Yang diukur</th><th scope="col">Diamati (beri turus)</th><th scope="col">Sesuai (beri turus)</th></tr></thead>
      <tbody>
        {MONTHLY.map((i) => (
          <tr key={i}>
            <th scope="row">{NAME[i]}<p>{COUNTED[i].about}</p></th>
            <td>{COUNTED[i].observed}{room}<p>Jumlah: ________</p></td><td>{COUNTED[i].met}{room}<p>Jumlah: ________</p></td>
          </tr>
        ))}
      </tbody>
    </table>
    <p>Kebersihan tangan dihitung pada lima saat: sebelum menyentuh pasien, sebelum tindakan bersih atau steril, setelah terkena cairan tubuh, setelah menyentuh pasien, dan setelah menyentuh benda di sekitar pasien.</p>
    <p>Sekali mengamati paling lama 20 menit dan paling banyak 3 petugas. Jangan menulis nama petugas atau pasien.</p>
  </>
);
const Questionnaire = () => (
  <>
    <p>Terima kasih sudah datang. Beri tanda pada satu jawaban di setiap baris. Nama Anda tidak perlu ditulis.</p>
    <table>
      <thead><tr><th scope="col">Pertanyaan</th>{[1, 2, 3, 4].map((n) => <th key={n} scope="col">{n}</th>)}</tr></thead>
      <tbody>{QUESTIONS.map((x, i) => <tr key={x.part}><th scope="row">{`${i + 1}. ${x.ask}`}</th>{x.answers.map((a) => <td key={a}>{box}{a}</td>)}</tr>)}</tbody>
    </table>
    <p>Saran untuk klinik: ______________________________________________________________</p>
  </>
);

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const survey = q.jenis === "kuesioner";
  const p = await readBranch(READERS, typeof q.cabang === "string" ? q.cabang : undefined, async () => null);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "mutu layanan", page: "/kepatuhan/mutu", role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "choose") return <ListPage as="section" title={TITLE} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/kepatuhan/mutu/formulir" keep={{ jenis: survey ? "kuesioner" : undefined }} ask="Cabang mana yang ingin dicetak?" about="Lembar ini dicetak per cabang." /></ListPage>;
  const cabang = p.wide ? `cabang=${p.branch.id}` : "";
  const here = (jenis?: string) => `/kepatuhan/mutu/formulir?${[jenis && `jenis=${jenis}`, cabang].filter(Boolean).join("&")}`;
  return (
    <>
      <PageTitle title={TITLE} back={{ label: "Mutu Layanan", href: `/kepatuhan/mutu${cabang && `?${cabang}`}` }} subtitle={p.branch.name} actionSlot={<PrintButton />} />
      <SecondTrack label="Jenis lembar" items={[{ label: "Lembar Pengamatan", href: here(), active: !survey }, { label: "Kuesioner Pasien", href: here("kuesioner"), active: survey }]} />
      <PrintPreview items={survey ? ["Beri satu lembar kepada setiap pasien yang bersedia mengisi.", "Nilai jawaban mengikuti angka di atas kolomnya, 1 sampai 4.", "Jumlahkan semua jawaban terisi dan semua nilainya, lalu isi di Mutu Layanan.", SAVE_PDF]
        : ["Beri satu turus di Diamati untuk setiap kesempatan atau petugas, dan satu turus di Sesuai bila dilakukan dengan benar.", "Akhir bulan, jumlahkan semua lembar lalu isi di Mutu Layanan.", SAVE_PDF]}>
        <PrintDocument clinic={p.clinic} branch={p.branch.name} address={p.branch.address} title={survey ? "Kuesioner Kepuasan Pasien" : "Lembar Pengamatan Mutu Layanan"} printedBy={p.printedBy} printedAt={p.printedAt}>
          {survey ? <Questionnaire /> : <Tally />}
        </PrintDocument>
      </PrintPreview>
    </>
  );
}

export default function LembarMutuPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat lembar" />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
