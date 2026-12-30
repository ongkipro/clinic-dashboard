// The monthly KlinikMu bill of one clinic as one A4 paper (AU-growth-vendor-14, 0604): seller, buyer under the name the bill was issued to, period, amounts and where to pay.
// The same sheet for the console and for the clinic, from one database answer (vendor_bill_paper), so both hold the same paper. It is a bill, not a tax invoice.
import type { BillPaper } from "../../modules/vendor/billing/billing";
import { PrintDocument } from "./print-document";
import { PrintPreview, SAVE_PDF } from "./print-preview";

const rupiah = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n).replace(/\s/g, "");
const day = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: "Asia/Jakarta" }).format(new Date(d));
const month = (p: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "Asia/Jakarta" }).format(new Date(`${p}-01T00:00:00+07:00`));
const STATE: Record<string, string> = { issued: "Belum lunas", paid: "Lunas", waived: "Dibebaskan", credited: "Dikreditkan" };
const CREDIT: Record<string, string> = { waiver: "Pembebasan", credit: "Kredit", overpayment: "Kelebihan bayar sebelumnya", exit_remainder: "Sisa periode keluar", withholding: "PPh 23 dipotong klinik" };

export const billTitle = (b: BillPaper) => `Tagihan ${b.number}`;

export function ServerBill({ bill: b, printedBy, printedAt }: { bill: BillPaper; printedBy: string; printedAt: string }) {
  const part = b.kind === "first" && b.proration.days !== b.proration.days_in_month;
  const contact = [b.seller?.email, b.seller?.phone].filter(Boolean).join(" · ");
  return (
    <PrintPreview items={[SAVE_PDF, "Nomor tagihan ditulis di berita transfer.", b.vat_status === "pkp" && !b.tax_invoice && "Faktur pajak menyusul dan nomornya tampil di sini setelah dicatat."]}>
      <PrintDocument clinic={b.seller?.name ?? "KlinikMu"} registered={{ npwp: b.seller?.npwp ?? null, address: null }} branch={contact || "KlinikMu"} ownLogo={false} title={billTitle(b)} printedBy={printedBy} printedAt={printedAt}>
        <table>
          <tbody>
            <tr><th scope="row">Kepada</th><td>{b.buyer.name}{b.buyer.address && <><br />{b.buyer.address}</>}{b.buyer.npwp && <><br />{`NPWP ${b.buyer.npwp}`}</>}</td></tr>
            <tr><th scope="row">Tanggal terbit</th><td>{day(b.issue_date)}</td></tr>
            <tr><th scope="row">Jatuh tempo</th><td>{day(b.due_date)}</td></tr>
            <tr><th scope="row">Status</th><td>{STATE[b.state] ?? b.state}</td></tr>
          </tbody>
        </table>
        <table>
          <thead><tr><th scope="col">Uraian</th><th scope="col" data-number>Jumlah</th></tr></thead>
          <tbody>
            <tr>
              <td>{`Biaya server KlinikMu ${month(b.period)}, ${day(b.service_from)} sampai ${day(b.service_to)}`}{part && <><br />{`${b.proration.days} dari ${b.proration.days_in_month} hari, biaya penuh ${rupiah(b.fee_amount)} sebulan`}</>}</td>
              <td data-number>{rupiah(b.amount)}</td>
            </tr>
            {b.vat > 0 && <tr><td>{b.dpp !== null ? `PPN 12% dari dasar pengenaan ${rupiah(b.dpp)}` : "PPN"}</td><td data-number>{rupiah(b.vat)}</td></tr>}
            <tr><th scope="row">Total tagihan</th><th data-number>{rupiah(b.total)}</th></tr>
            {b.credits.map((c, k) => <tr key={k}><td>{CREDIT[c.kind] ?? "Kredit"}</td><td data-number>{`−${rupiah(c.amount)}`}</td></tr>)}
            {b.paid > 0 && <tr><td>Sudah dibayar</td><td data-number>{`−${rupiah(b.paid)}`}</td></tr>}
            {b.outstanding !== b.total && <tr><th scope="row">Sisa tagihan</th><th data-number>{rupiah(b.outstanding)}</th></tr>}
            {b.payable !== b.outstanding && <tr><th scope="row">Dibayar sekarang</th><th data-number>{rupiah(b.payable)}</th></tr>}
          </tbody>
        </table>
        {b.outstanding > 0 && (
          <p className="mt-3">{b.bank_account ? `Transfer ke ${b.bank_account.bank} ${b.bank_account.number} atas nama ${b.bank_account.holder}. Tulis ${b.number} di berita transfer.` : "Hubungi KlinikMu untuk cara membayar."}</p>
        )}
        <p className="mt-2">{b.tax_invoice ? `Faktur pajak ${b.tax_invoice.number}, ${day(b.tax_invoice.date)}.` : "Tagihan ini bukan faktur pajak."}</p>
      </PrintDocument>
    </PrintPreview>
  );
}
