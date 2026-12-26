// The letter that goes with goods returned to a supplier (N09): what, which batch, why, signed by the clinic and by whoever takes them.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PrintButton } from "../../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../../components/print/print-preview";
import { PageTitle } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { when } from "../../../../stok/labels";
import { loadReturn } from "../../../data";
import { branchQ, Main, NotOkState } from "../../../frame";
import { canSee, date, qty, RETURN_REASON } from "../../../labels";

const TITLE = "Surat Retur Barang";
export const metadata: Metadata = { title: "Surat Retur Barang · Pembelian" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadReturn(id);
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/pembelian/retur" who="retur" />;
  if (!canSee(d.p.role, "retur")) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title={TITLE} page="/pembelian/retur" who="retur" />;
  const { ret: r } = d;
  const lh = r.letterhead;
  return (
    <>
      <PageTitle title={TITLE} subtitle={`${r.item} ke ${r.supplier.name}`} back={{ label: "Retur", href: `/pembelian/retur${branchQ(d.p.role, r.branch_id)}` }} actionSlot={<PrintButton />} />
      <PrintPreview title="Surat ini" items={["Ikut dengan barangnya, dan ditandatangani yang menyerahkan dan yang menerima.", "Nota kredit dari pemasok dicatat di Utang Pemasok.", SAVE_PDF]}>
      <PrintDocument clinic={lh.clinic} branch={lh.branch} address={lh.address} title={TITLE} reason={`${RETURN_REASON[r.reason]}. ${r.note}`}
        signatures={[{ role: "Yang menyerahkan", name: r.returned_by }, { role: `Yang menerima, ${r.supplier.name}` }]} printedBy={r.printed_by} printedAt={when(lh.printed_at)}>
        <table>
          <tbody>
            <tr><th scope="row">Tanggal retur</th><td>{date(r.returned_at)}</td></tr>
            <tr><th scope="row">Kepada</th><td>{[r.supplier.name, r.supplier.address, r.supplier.phone].filter(Boolean).join(", ")}</td></tr>
          </tbody>
        </table>
        <table>
          <thead><tr><th scope="col">Barang</th><th scope="col">Batch</th><th scope="col">Kedaluwarsa</th><th scope="col">Jumlah</th></tr></thead>
          <tbody><tr><td>{r.item}</td><td>{r.batch_no}</td><td>{date(r.expiry)}</td><td>{`${qty(r.quantity)} ${r.unit}`}</td></tr></tbody>
        </table>
      </PrintDocument>
      </PrintPreview>
    </>
  );
}

export default function SuratReturPage({ params }: { params: Promise<{ id: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
