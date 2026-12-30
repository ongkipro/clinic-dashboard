// Kasir ▸ Cetak Tagihan (N01): an unpaid bill on A4 for the patient or the payer, marked "Belum dibayar" (or how much is paid). It is not a receipt:
// a paid bill leads to its receipt instead. Opening it is written to the audit log (bill-print.ts).
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PrintButton } from "../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../components/print/print-document";
import { PageTitle } from "../../../../../components/templates/templates";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { loadBillPrint } from "../../data";
import { link, Main, NotOkState } from "../../frame";
import { payState, rp } from "../../labels";
import { ZONE } from "../../../hari-ini/labels";
import { branchContact, withPhone } from "../../../ruang/clinic-phone";

export const metadata: Metadata = { title: "Cetak Tagihan · Kasir" };

async function Body({ params }: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = await params;
  const d = await loadBillPrint(invoiceId);
  if (d.kind !== "ok") return <NotOkState d={d} title="Cetak Tagihan" />;
  const i = d.inv;
  const back = { label: "Tagihan", href: `/kasir/${i.id}` };
  if (!d.open) {
    const last = i.receipts.at(-1);
    return (
      <>
        <PageTitle title="Cetak Tagihan" back={back} />
        <BlockedState reason={i.state === "void" ? "Tagihan ini dibatalkan" : i.state === "draft" ? "Tagihan belum diterbitkan" : "Tidak ada sisa yang harus dibayar"}
          unblock={last ? "Cetak struknya" : "Buka tagihan untuk melihat keadaannya"} />
        {last && <Link href={`/kasir/struk/${last.id}`} className={link}>Buka Struk</Link>}
      </>
    );
  }
  const at = (iso: string | Date) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: d.tz }).format(new Date(iso)).replace(",", "")} ${ZONE[d.tz] ?? ""}`.trim();
  const paid = Number(i.received); // 0250: without what was paid for an item taken off
  const vat = i.lines.reduce((t, l) => t + Number(l.vat_amount), 0);
  const cut = i.lines.reduce((t, l) => t + Number(l.discount), 0);
  const st = payState(i);
  const sum = (label: string, value: number, strong = false) => (
    <tr><td colSpan={3}>{strong ? <strong>{label}</strong> : label}</td><td data-number>{strong ? <strong>{rp(value)}</strong> : rp(value)}</td></tr>
  );
  const contact = await branchContact(i.branch.id);
  return (
    <>
      <PageTitle title="Cetak Tagihan" status={st} back={back} subtitle={i.number ?? undefined} actionSlot={<PrintButton />} />
      {d.tax && !d.tax.address && <FormNotice answer={{ error: "Alamat terdaftar PT belum diisi. Owner mengisinya di Pengaturan, bagian Pajak." }} />}
      <PrintDocument clinic={d.clinic} legal={d.legal} registered={d.tax} branch={i.branch.name} address={withPhone(d.address, contact?.phone)} title={`Tagihan ${i.number ?? ""}`.trim()} printedBy={d.by} printedAt={at(new Date())}>
        <p><strong>{paid > 0 ? `Baru dibayar ${rp(paid)}, sisa ${rp(i.outstanding)}` : "Belum dibayar"}</strong></p>
        <p>{i.patient ? `Pasien: ${i.patient.name ?? "Pasien"} (${i.patient.mrn})` : "Penjualan langsung"}</p>
        {i.issued_at && <p>{`Tanggal tagihan: ${at(i.issued_at)}`}</p>}
        <table>
          <thead><tr><th>Item</th><th data-number>Jumlah</th><th data-number>Harga</th><th data-number>Total</th></tr></thead>
          <tbody>
            {i.lines.map((l) => (
              <tr key={l.id}><td>{d.tax && d.packages?.includes(l.item_id) && "Pembayaran di muka untuk "}{l.name}{Number(l.discount) > 0 && ` (diskon ${rp(l.discount)})`}{d.tax && l.tax_category === "exempt_medical" && <><br />PPN dibebaskan (PP 49/2022)</>}</td><td data-number>{l.quantity}</td><td data-number>{rp(l.unit_price)}</td><td data-number>{rp(l.line_total)}</td></tr>
            ))}
            {cut > 0 && sum("Diskon yang sudah dihitung", cut)}
            {!!i.taken_off && sum("Item yang dibatalkan", -i.taken_off)}
            {sum("Total tagihan", i.total)}
            {vat > 0 && sum("Harga termasuk PPN", vat)}
            {paid > 0 && sum("Sudah dibayar", paid)}
            {sum("Sisa yang harus dibayar", i.outstanding, true)}
          </tbody>
        </table>
        <p>Lembar ini bukan bukti pembayaran. Struk diberikan setelah pembayaran diterima.</p>
      </PrintDocument>
    </>
  );
}

export default function CetakTagihanPage({ params }: { params: Promise<{ invoiceId: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
