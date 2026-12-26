// One making (GF-10): the record on paper with its ingredients and batches. The labels for the pots have a page of their own, on their own paper.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PrintButton } from "../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../components/print/print-preview";
import { FormSection } from "../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { STORE_LABEL } from "../../../apotek/labels";
import { rp } from "../../../keuangan/biaya/labels";
import { link, NotOkState } from "../../frame";
import { BATCH_STATE, date, qty, UNFIT_LABEL, when } from "../../labels";
import { loadMaking } from "../data";

export const metadata: Metadata = { title: "Catatan Racikan" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ params, searchParams }: Props) {
  const { id } = await params, sp = await searchParams, d = await loadMaking(id);
  if (d.kind !== "ok") return <NotOkState d={d} title="Catatan Racikan" page="/stok/racik" />;
  const { making: m, lines, extras, formula, value, clinic, reader } = d.data, unit = m.item.unit, left = Number(m.left);
  const status = left === 0 ? { tone: "neutral" as const, label: "Habis" } : m.unfit ? { tone: "danger" as const, label: UNFIT_LABEL[m.unfit] ?? "Jangan dipakai" } : { tone: "success" as const, label: "Bisa dipakai" };
  return (
    <>
      <PageTitle title={m.item.name} subtitle={`Catatan racikan, batch ${m.batch_no}`} status={status} back={{ label: "Racik Persediaan", href: "/stok/racik" }} action={left > 0 && !m.unfit && d.role === "pharmacist" ? { label: "Cetak Label Wadah", href: `/stok/racik/${m.id}/label` } : undefined}
        facts={[["Jadi", qty(Number(m.quantity), unit)], ["Sisa", qty(left, unit)], ["Batas pakai", date(m.use_by)], ["Dibuat", `${when(m.at)}${m.by ? `, ${m.by}` : ""}`], ...(d.role === "pharmacist" ? [] : [["Nilai", value === null ? "Belum ada harga" : rp(value)] as [string, string]])]} />
      {sp.ok === "jadi" && <p role="status" className="m-0 text-sm font-medium text-success print:hidden">Racikan tercatat dan bahannya sudah berkurang. Cetak labelnya dan tempel di setiap wadah.</p>}
      {m.unfit && left > 0 && <p role="alert" className="m-0 text-sm font-medium text-destructive print:hidden">Simpan terpisah dan jangan dipakai. Racikan ini kedaluwarsa, ditahan, atau salah satu bahannya ditahan. Lanjutkan di Pemusnahan bila tidak dipakai lagi.</p>}
      <PrintPreview title="Catatan pembuatan" items={["Simpan bersama catatan apotek.", "Batch bahan di sini yang dicari bila ada bahan ditarik.", "Salah catat jumlah dibetulkan di Hitung Stok, racikan yang gagal di Pemusnahan.", SAVE_PDF]} side={<FormSection title="Cetak" stacked><div><PrintButton second={left > 0 && !m.unfit && d.role === "pharmacist"}>Cetak Catatan</PrintButton></div><p className="m-0 text-sm"><Link href={`/stok/racik/formula/${m.formula_id}`} className={link}>{`Formula versi ${m.version}`}</Link></p></FormSection>}>
        <PrintDocument clinic={clinic} branch={m.branch} title={`Catatan Racikan ${m.item.name}`} signatures={[{ role: "Dibuat oleh", name: m.by ?? undefined }]} printedBy={reader ?? ""} printedAt={when(new Date().toISOString())}>
          <table>
            <tbody>
              {[["Batch", m.batch_no], ["Dibuat", when(m.at)], ["Direncanakan", qty(Number(m.planned), unit)], ["Jadi", qty(Number(m.quantity), unit)], ["Batas pakai", date(m.use_by)], ["Simpan", STORE_LABEL[m.storage]], ["Depot", m.depot], ["Formula", `Versi ${m.version}`]].map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}
            </tbody>
          </table>
          <table>
            <thead><tr><th scope="col">Bahan</th><th scope="col">Batch</th><th scope="col">Kedaluwarsa</th><th scope="col">Jumlah</th></tr></thead>
            <tbody>
              {lines.map((l) => <tr key={`${l.item_id}${l.batch_no}`}><td>{l.name}</td><td>{`${l.batch_no}${l.state === "active" ? "" : ` (${(BATCH_STATE[l.state]?.label ?? l.state).toLowerCase()})`}`}</td><td>{date(l.expiry)}</td><td>{qty(Number(l.quantity), l.unit)}</td></tr>)}
              {extras.map((l, n) => <tr key={`x${n}`}><td>{l.name}</td><td colSpan={2}>Tidak dari stok</td><td>{qty(Number(l.quantity), l.unit)}</td></tr>)}
            </tbody>
          </table>
          <h2 style={{ fontWeight: 600, marginTop: "4mm" }}>Langkah pembuatan</h2>
          <p style={{ whiteSpace: "pre-line" }}>{formula.steps}</p>
        </PrintDocument>
      </PrintPreview>
    </>
  );
}
export default function CatatanRacikanPage(props: Props) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={5} record />}><Body {...props} /></Suspense></main>;
}
