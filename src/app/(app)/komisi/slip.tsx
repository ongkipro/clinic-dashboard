// The slip of a commission payment (rulebook 71, 0278), the same for the recipient (Saya › Komisi Saya) and for owner, finance and auditor: what was earned, what
// was taken off and why, before tax, the tax that was withheld, what was received. It adds up to the amount paid. No patient, no bill.
import { PrintButton } from "../../../components/print/print-button";
import { PrintDocument } from "../../../components/print/print-document";
import { PageTitle } from "../../../components/templates/templates";
import type { Slip } from "../../../modules/commission/commission";
import { TZ } from "../ringkasan/admin-pusat/model";
import { closes, day, METHOD, month, rp, TYPE } from "./labels";
import { slipRows } from "./slip-rows";

const clock = (iso: string, tz: string) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: tz }).format(new Date(iso))} ${TZ[tz] ?? ""}`.trim();

export function SlipDocument({ s, back }: { s: Slip; back: { label: string; href: string } }) {
  const title = `Slip Komisi ${month(s.period)}`;
  const debt = Number(s.carry_forward_out);
  return (
    <>
      <PageTitle title={title} subtitle={s.staff} back={back} actionSlot={<PrintButton />} />
      <PrintDocument clinic={s.clinic} branch="Rincian pembayaran komisi staf" title={title} printedBy={s.printed_by} printedAt={clock(s.printed_at, s.timezone)}>
        <table>
          <tbody>
            <tr><th scope="row">Nama</th><td>{s.staff}</td></tr>
            <tr><th scope="row">Komisi sampai</th><td>{`${closes(s.period_end)}, yang belum pernah dibayar`}</td></tr>
            <tr><th scope="row">Tanggal dibayar</th><td>{`${day(s.paid_on)}, ${METHOD[s.paid_method].toLowerCase()}`}</td></tr>
          </tbody>
        </table>
        <table>
          <thead><tr><th scope="col">Rincian</th><th scope="col" data-number="">Jumlah</th></tr></thead>
          <tbody>
            {slipRows(s, TYPE, month).map((r) => (
              <tr key={r.label}>{r.total ? <th scope="row">{r.label}</th> : <td>{r.label}</td>}<td data-number="">{r.total ? <strong>{rp(r.amount)}</strong> : rp(r.amount)}</td></tr>
            ))}
          </tbody>
        </table>
        {debt > 0 && <p>{`${s.recovered === null ? "Dibawa ke bulan berikutnya" : "Sisa yang masih harus dikembalikan"}: ${rp(debt)}. Dipotong dari komisi berikutnya.`}</p>}
        <p>{s.withheld === null ? "Jumlah ini sebelum pajak penghasilan. Pajaknya dihitung bagian keuangan klinik." : "Pajak dihitung dan diperiksa bagian keuangan klinik."}</p>
      </PrintDocument>
    </>
  );
}
