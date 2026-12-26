// The printed order (STOCK-29): "Surat Pesanan Obat" with the pharmacist's name and SIPA when it holds medicine, else "Purchase Order".
// Prices are printed for cost readers of the clinic only.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PrintButton } from "../../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../../components/print/print-document";
import { PrintPreview } from "../../../../../../components/print/print-preview";
import { PageTitle } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { when } from "../../../../stok/labels";
import { loadPo } from "../../../data";
import { Main, NotOkState } from "../../../frame";
import { canSee, date, discountText, qty, rp } from "../../../labels";
import { lineValue } from "../ubah/model";

export const metadata: Metadata = { title: "Cetak PO · Pembelian" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadPo(id);
  if (d.kind !== "ok") return <NotOkState d={d} title="Cetak PO" page="/pembelian/po" who="po" />;
  if (!canSee(d.p.role, "po")) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Cetak PO" page="/pembelian/po" who="po" />;
  const { po, facts: f } = d;
  const title = f.medicine ? "Surat Pesanan Obat" : "Purchase Order";
  const sig = f.signature?.current ? f.signature : null;
  const lh = f.letterhead;
  const lines = po.lines.filter((l) => l.active);
  const note = [po.state === "draft" && "PO ini masih draf, belum dikirim ke pemasok.", po.state === "cancelled" && "PO ini sudah dibatalkan.", f.medicine && !sig && "Belum ditandatangani Apoteker."].filter(Boolean).join(" ");
  return (
    <>
      <PageTitle title={f.medicine ? "Cetak Surat Pesanan" : "Cetak PO"} subtitle={`${po.number} ke ${f.supplier.name}`} back={{ label: po.number, href: `/pembelian/po/${po.id}` }} actionSlot={<PrintButton />} />
      {note && <p className="m-0 text-sm text-warning [overflow-wrap:anywhere]">{note}</p>}
      <PrintPreview title="Sampai ke pemasok" items={[
        f.medicine && "Surat Pesanan Obat berlaku setelah ditandatangani Apoteker.",
        "Cetak atau simpan sebagai PDF, lalu kirim sendiri ke pemasok. Sistem tidak mengirimnya.",
        po.state === "draft" && d.p.can_po && "Setelah dikirim, buka PO ini dan tekan Tandai Terkirim.",
        "Saat barangnya datang, catat dengan Terima Barang di PO ini.",
      ]}>
      <PrintDocument clinic={lh.clinic} branch={lh.branch} address={[lh.address, `Izin klinik: ${lh.licence_number ?? "...................."}`].filter(Boolean).join(" · ")} title={title}
        signatures={f.medicine ? [{ role: `Apoteker, SIPA ${sig?.sipa ?? "...................."}`, name: sig?.name }] : [{ role: "Pemesan" }]} printedBy={f.printed_by} printedAt={when(lh.printed_at)}>
        <table>
          <tbody>
            <tr><th scope="row">Nomor</th><td>{`${po.number}${po.state === "draft" ? " (draf)" : po.state === "cancelled" ? " (dibatalkan)" : ""}`}</td></tr>
            <tr><th scope="row">Tanggal</th><td>{date(po.sent_at ?? po.created_at)}</td></tr>
            <tr><th scope="row">Kepada</th><td>{[f.supplier.name, f.supplier.address, f.supplier.phone].filter(Boolean).join(", ")}</td></tr>
            {po.expected_date && <tr><th scope="row">Diharapkan tiba</th><td>{date(po.expected_date)}</td></tr>}
            {sig && <tr><th scope="row">Ditandatangani</th><td>{when(sig.at)}</td></tr>}
            {po.note && <tr><th scope="row">Catatan</th><td>{po.note}</td></tr>}
          </tbody>
        </table>
        <table>
          <thead><tr><th scope="col">No.</th><th scope="col">Barang</th><th scope="col">Jumlah</th>{d.p.money && <><th scope="col">Harga satuan</th><th scope="col">Subtotal</th></>}</tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.id}><td>{i + 1}</td><td>{l.name}</td><td>{`${qty(l.ordered)} ${l.unit}`}</td>
                {d.p.money && <><td>{rp(l.unit_price)}{l.list_price != null && <><br /><small>{discountText(l)}</small></>}</td><td>{l.unit_price == null ? null : rp(lineValue(l.ordered, l.unit_price))}</td></>}</tr>
            ))}
            {d.p.money && <tr><td colSpan={4}><strong>Total</strong></td><td><strong>{rp(po.total)}</strong></td></tr>}
          </tbody>
        </table>
      </PrintDocument>
      </PrintPreview>
    </>
  );
}

export default function CetakPoPage({ params }: { params: Promise<{ id: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
