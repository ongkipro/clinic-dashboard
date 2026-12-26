// Cetak Hasil Mutu Layanan: one A4 per branch and year with the counts, the results and the targets. No name of anybody observed exists to print.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PrintButton } from "../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../components/print/print-preview";
import { AskBranch } from "../../../pembelian/frame";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { type Indicator, qualityYear } from "../../../../../modules/safety/quality";
import { readBranch } from "../../branch-reader";
import { halfName, halfOk, halfStart, monthName, monthOk } from "../../periods";
import { count, few, MONTHLY, NAME, READERS, scoreText, targetText } from "../labels";

export const metadata: Metadata = { title: "Cetak Hasil Mutu Layanan", robots: { index: false, follow: false } };
const TITLE = "Cetak Hasil Mutu Layanan";
type Q = Record<string, string | string[] | undefined>;

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await readBranch(READERS, typeof q.cabang === "string" ? q.cabang : undefined, async (db, b) => {
    const now = b.today.slice(0, 4);
    const year = typeof q.tahun === "string" && /^20[2-9]\d$/.test(q.tahun) && q.tahun <= now ? q.tahun : now;
    return { year, y: await qualityYear(db, b.branch.id, Number(year)) };
  });
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "mutu layanan", page: "/kepatuhan/mutu", role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "choose") return <ListPage as="section" title={TITLE} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/kepatuhan/mutu/cetak" keep={{ tahun: typeof q.tahun === "string" ? q.tahun : undefined }} ask="Cabang mana yang ingin dicetak?" about="Hasil mutu dihitung per cabang." /></ListPage>;
  const { year, y } = p.d;
  const find = (i: Indicator, period: string) => y.results.find((r) => r.indicator === i && r.period === period);
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`).filter((m) => monthOk(m, p.today));
  const halves = [`${year}-1`, `${year}-2`].filter((h) => halfOk(h, p.today));
  const cell = (i: Indicator, m: string) => { const r = find(i, `${m}-01`); return r ? `${scoreText(r)} (${count(r.met)}/${count(r.observed)})` : "Belum diisi"; };
  const back = { label: "Mutu Layanan", href: `/kepatuhan/mutu${p.wide ? `?cabang=${p.branch.id}` : ""}` };
  return (
    <>
      <PageTitle title={TITLE} back={back} subtitle={`${p.branch.name}, ${year}`} actionSlot={<PrintButton />} />
      <PrintPreview items={["Angka dalam kurung: yang sesuai dibagi yang diamati.", "Bulan yang belum diisi tertulis Belum diisi.", SAVE_PDF]}>
        <PrintDocument clinic={p.clinic} branch={p.branch.name} address={p.branch.address} title={`Hasil Mutu Layanan ${year}`} printedBy={p.printedBy} printedAt={p.printedAt} signatures={[{ role: "Penanggung jawab klinik" }]}>
          <table>
            <thead><tr><th scope="col">Bulan</th>{MONTHLY.map((i) => <th key={i} scope="col">{NAME[i]}<br />{`Target ${targetText(i)}`}</th>)}</tr></thead>
            <tbody>{months.map((m) => <tr key={m}><th scope="row">{monthName(m)}</th>{MONTHLY.map((i) => <td key={i}>{cell(i, m)}</td>)}</tr>)}</tbody>
          </table>
          <table>
            <thead><tr><th scope="col">{NAME.satisfaction}</th><th scope="col">{`Indeks, target ${targetText("satisfaction")}`}</th><th scope="col">Pasien yang mengisi</th></tr></thead>
            <tbody>{halves.map((h) => { const r = find("satisfaction", halfStart(h)); return <tr key={h}><th scope="row">{halfName(h)}</th><td>{r ? scoreText(r) : "Belum diisi"}</td><td>{r ? few(r, y.patients[h.endsWith("1") ? 0 : 1]) ?? count(r.respondents!) : "Belum diisi"}</td></tr>; })}</tbody>
          </table>
        </PrintDocument>
      </PrintPreview>
    </>
  );
}

export default function CetakMutuPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat hasil mutu" />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
