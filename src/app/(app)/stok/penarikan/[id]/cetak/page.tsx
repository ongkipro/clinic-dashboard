// Daftar Pengembalian (P14, 0330): one recalled batch on paper for the supplier or the maker: what goes back, how much, under which letter. Never a patient.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PrintButton } from "../../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../../components/print/print-preview";
import { PageTitle } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { loadRecallReturn } from "../../../data";
import { NotOkState } from "../../../frame";
import { date, dayOf, qty, when } from "../../../labels";

const TITLE = "Daftar Pengembalian";
export const metadata: Metadata = { title: "Daftar Pengembalian · Stok" };

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ id }, q] = [await params, await searchParams];
  const d = await loadRecallReturn(id, typeof q.batch === "string" ? q.batch : "");
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/stok/penarikan" />;
  const b = d.row;
  const l = b.letter;
  const blank = "....................";
  const rows: [string, string][] = [
    ["Item", b.name], ["Batch", `${b.batch_no}, kedaluwarsa ${date(b.expiry)}`], ["Jumlah tersisa di cabang", qty(b.quantity, b.unit)],
    ["Alasan penarikan", b.hold ? `${b.hold.reason} (${dayOf(b.hold.at)})` : blank],
    ["Kelas penarikan", l?.class ? `Kelas ${l.class}` : blank], ["Nomor dan tanggal surat", `${l?.letter_no ?? blank}, ${l?.letter_date ? date(l.letter_date) : blank}`],
    ["Dikembalikan paling lambat", l?.return_by ? date(l.return_by) : blank], ["Sudah dikembalikan", l?.returned_on ? `${date(l.returned_on)}${l.note ? `, ${l.note}` : ""}` : blank],
  ];
  return (
    <>
      <PageTitle title={TITLE} subtitle={`${b.name}, batch ${b.batch_no}`} back={{ label: "Penarikan Batch", href: "/stok/penarikan" }} actionSlot={<PrintButton />} />
      <PrintPreview title="Daftar ini" items={["Ikut dengan barang yang dikembalikan ke pemasok atau produsen.", "Titik-titik ditulis tangan bila datanya belum dicatat.", "Ditandatangani Apoteker dan penerima barang.", SAVE_PDF]}>
      <PrintDocument clinic={d.clinic} branch={d.branch_name} title={TITLE} printedBy={d.by} printedAt={when(new Date().toISOString())} signatures={[{ role: "Apoteker" }, { role: "Penerima barang" }]}>
        <table><tbody>{rows.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}</tbody></table>
      </PrintDocument>
      </PrintPreview>
    </>
  );
}

export default function DaftarPengembalianPage(props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} /></>}><Body {...props} /></Suspense>
    </main>
  );
}
