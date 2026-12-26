// Cetak Rekap untuk Dinas: the rows of the page on one A4. Totals only; the same small numbers stay hidden for a role without record access.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PrintButton } from "../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../components/print/print-preview";
import { AskBranch } from "../../../pembelian/frame";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { weighed } from "../../../../../modules/safety/recap";
import { halfMonths, halfName, interim, monthName } from "../../periods";
import { ask, loadRecap } from "../data";
import { activityParts, count, kg, MASKED_NOTE, wasteName } from "../labels";

export const metadata: Metadata = { title: "Cetak Rekap untuk Dinas", robots: { index: false, follow: false } };
const TITLE = "Cetak Rekap untuk Dinas";
type Q = Record<string, string | string[] | undefined>;

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = ask(await searchParams);
  const p = await loadRecap(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "rekap untuk dinas", page: "/kepatuhan/rekap", role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "choose") return <ListPage as="section" title={TITLE} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/kepatuhan/rekap/cetak" keep={q} ask="Cabang mana yang ingin dicetak?" about="Rekap dibuat per cabang." /></ListPage>;
  const { d } = p;
  const back = new URLSearchParams({ ...(d.part === "limbah" ? { bagian: "limbah", semester: d.half } : { bulan: d.month }), ...(p.wide ? { cabang: p.branch.id } : {}) });
  const partial = interim(d.part === "limbah" ? d.half : d.month, p.today);
  const title = `${d.part === "limbah" ? `Rekap Limbah B3, ${halfMonths(d.half)}` : `Rekap Kegiatan Klinik, ${monthName(d.month)}`}${partial ? ` (${partial})` : ""}`;
  return (
    <>
      <PageTitle title={TITLE} back={{ label: "Rekap untuk Dinas", href: `/kepatuhan/rekap?${back}` }} subtitle={`${p.branch.name}, ${d.part === "limbah" ? halfName(d.half) : monthName(d.month)}`} actionSlot={<PrintButton />} />
      <PrintPreview items={[partial !== null && `${partial}. Untuk dinas, cetak lagi setelah ${d.part === "limbah" ? "semester" : "bulan"} ini selesai.`, "Hanya jumlah yang tercetak, tanpa nama pasien.", d.part === "kegiatan" && d.a.masked && MASKED_NOTE, "Bila dinas memberi formulir sendiri, salin angkanya ke formulir itu.", SAVE_PDF]}>
        <PrintDocument clinic={p.clinic} branch={p.branch.name} address={p.branch.address} title={title} printedBy={p.printedBy} printedAt={p.printedAt} signatures={[{ role: "Penanggung jawab klinik" }]}>
          {d.part === "kegiatan" ? activityParts(d.a).map((x) => (
            <table key={x.id}>
              <thead><tr><th scope="col">{x.title}</th><th scope="col" data-number>Jumlah</th></tr></thead>
              <tbody>{x.rows.length === 0 ? <tr><td colSpan={2}>{x.empty}</td></tr> : x.rows.map((r) => <tr key={r.name}><td>{r.name}</td><td data-number>{count(r.n)}</td></tr>)}</tbody>
            </table>
          )) : (
            <table>
              <thead><tr><th scope="col">Bulan</th><th scope="col">Jenis</th>{["Sisa awal", "Masuk", "Diserahkan", "Selisih timbang", "Sisa akhir"].map((h) => <th key={h} scope="col" data-number>{h}</th>)}</tr></thead>
              <tbody>{d.w.rows.length === 0 ? <tr><td colSpan={7}>Tidak ada limbah B3 yang disimpan atau diserahkan pada semester ini.</td></tr> : d.w.rows.map((r) => (
                <tr key={r.month + r.category}><td>{monthName(r.month)}</td><td>{wasteName(r.category)}</td>{[r.opening, r.in, r.out, weighed(r), r.closing].map((g, i) => <td key={i} data-number>{kg(g)}</td>)}</tr>
              ))}</tbody>
            </table>
          )}
        </PrintDocument>
      </PrintPreview>
    </>
  );
}

export default function CetakRekapPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat rekap" />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
