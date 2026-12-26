// Laporan Selisih Hitung Stok (STOCK-12; 0217): every line that differs with its reason, what the same items were short in the last three
// months, and who counted and decided. Printable. Refused by the database while a blind count still waits for its decision.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PrintButton } from "../../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../../components/print/print-preview";
import { ListPage, PageTitle } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { loadCountReport } from "../../../data";
import { NotOkState } from "../../../frame";
import { COUNT_STATE, date, qty, WAIT_LABEL, when } from "../../../labels";

const TITLE = "Laporan Selisih Hitung Stok";
export const metadata: Metadata = { title: "Laporan Selisih · Stok" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadCountReport(id);
  if (d.kind === "waiting") return <ListPage as="section" title={TITLE} back={{ label: "Hitungan", href: `/stok/opname/${id}` }} state={{ kind: "empty", message: "Laporan bisa dibuka setelah hitungan diputuskan." }} />;
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/stok/opname" />;
  const r = d.report;
  const signed = (n: number, unit: string) => `${n > 0 ? "+" : ""}${qty(n, unit)}`;
  const decided = r.state === "applied" || r.state === "rejected";
  return (
    <>
      <PageTitle title={TITLE} subtitle={`${r.lines.length} dari ${r.lines_total} batch berbeda.`} back={{ label: "Hitungan", href: `/stok/opname/${id}` }} status={COUNT_STATE[r.state]} actionSlot={<PrintButton />} />
      <PrintPreview title="Laporan ini" items={["Ditandatangani yang menghitung dan yang memutuskan.", "Memuat hanya batch yang berbeda dari catatan.", SAVE_PDF]}>
      <PrintDocument clinic={r.clinic} branch={r.branch} title={TITLE} reason={r.reason} printedBy={d.by} printedAt={when(new Date().toISOString())}
        signatures={[{ role: "Yang menghitung", name: r.counted_by.join(", ") || r.started_by || undefined }, { role: "Yang memutuskan", name: r.decided_by ?? undefined }]}>
        <table>
          <tbody>
            <tr><th scope="row">Mulai dihitung</th><td>{when(r.started_at)}</td></tr>
            <tr><th scope="row">Diajukan</th><td>{when(r.submitted_at)}</td></tr>
            <tr><th scope="row">Hasil</th><td>{`${COUNT_STATE[r.state].label}${decided && r.decided_at ? `, ${when(r.decided_at)}` : ""}`}</td></tr>
            {r.wait_codes && r.wait_codes.length > 0 && <tr><th scope="row">Perlu keputusan karena</th><td>{r.wait_codes.map((w) => WAIT_LABEL[w]).filter(Boolean).join(", ")}</td></tr>}
          </tbody>
        </table>
        {r.lines.length === 0 ? <p>Semua batch cocok dengan catatan.</p> : (
          <table>
            <thead><tr><th scope="col">Item dan batch</th><th scope="col" data-number>Sistem</th><th scope="col" data-number>Terhitung</th><th scope="col" data-number>Selisih</th><th scope="col">Alasan</th></tr></thead>
            <tbody>
              {r.lines.map((l) => (
                <tr key={l.id}>
                  <td>{`${l.name}${l.toxin ? " (toksin)" : l.high_value ? " (nilai tinggi)" : ""}, batch ${l.batch_no}, kedaluwarsa ${date(l.expiry)}${l.depot ? `, ${l.depot}` : ""}`}</td>
                  <td data-number>{qty(l.system_qty, l.unit)}</td><td data-number>{qty(l.counted_qty, l.unit)}</td><td data-number>{signed(l.difference, l.unit)}</td>
                  <td>{l.note ? `${l.note}${l.note_by ? ` (${l.note_by})` : ""}` : "Belum ditulis"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {r.shortages.length > 0 && (
          <table>
            <caption>{`Kekurangan item yang sama, ${date(r.shortage_from)} sampai ${date(r.shortage_to)}`}</caption>
            <thead><tr><th scope="col">Item</th><th scope="col" data-number>Jumlah kurang</th><th scope="col" data-number>Berapa kali hitung</th></tr></thead>
            <tbody>{r.shortages.map((x) => <tr key={x.item_id}><td>{x.name}</td><td data-number>{qty(x.quantity, x.unit)}</td><td data-number>{x.counts}</td></tr>)}</tbody>
          </table>
        )}
      </PrintDocument>
      </PrintPreview>
    </>
  );
}

export default function LaporanHitungPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={{ label: "Hitungan", href: "/stok/opname" }} /><LoadingList rows={4} /></>}><Body params={params} /></Suspense>
    </main>
  );
}
