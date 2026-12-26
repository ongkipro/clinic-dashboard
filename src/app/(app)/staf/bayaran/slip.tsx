// The one slip of a month (PF-2, 0500), the same for the person (Saya › Bayaran Saya) and for Owner, finance and auditor: uang duduk, typed lines with their reason,
// commission with what it is made of, what was paid. Every figure is a row of the sheet or of its commission batch, and they add up. No patient, no bill.
import { PrintButton } from "../../../../components/print/print-button";
import { PrintDocument } from "../../../../components/print/print-document";
import { PageTitle } from "../../../../components/templates/templates";
import { dayLabel } from "../../jadwal/labels";
import { day, METHOD, rp, TYPE } from "../../komisi/labels";
import { slipRows } from "../../komisi/slip-rows";
import { TZ } from "../../ringkasan/admin-pusat/model";
import type { FullSlip } from "./data";
import { monthName } from "./labels";
import { payRows } from "./slip-rows";
import { shiftText } from "./shifts";

const clock = (iso: string, tz: string) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: tz }).format(new Date(iso))} ${TZ[tz] ?? ""}`.trim();

export function PaySlipDocument({ x, back }: { x: FullSlip; back: { label: string; href: string } }) {
  const { s, c } = x;
  const title = `Slip Bayaran ${monthName(s.period)}`;
  return (
    <>
      <PageTitle title={title} subtitle={s.staff} back={back} actionSlot={<PrintButton />} />
      <PrintDocument clinic={s.clinic} branch="Rincian bayaran staf" title={title} printedBy={s.printed_by} printedAt={clock(s.printed_at, s.timezone)}>
        <table>
          <tbody>
            <tr><th scope="row">Nama</th><td>{s.staff}</td></tr>
            <tr><th scope="row">Masa kerja</th><td>{`${day(s.first_day)} sampai ${day(s.last_day)}`}</td></tr>
            <tr><th scope="row">Tanggal dibayar</th><td>{`${day(s.paid_on!)}, ${METHOD[s.paid_method!].toLowerCase()}`}</td></tr>
          </tbody>
        </table>
        <table>
          <thead><tr><th scope="col">Rincian</th><th scope="col" data-number="">Jumlah</th></tr></thead>
          <tbody>
            {payRows(s, monthName).map((r, i) => (
              <tr key={i}>{r.total ? <th scope="row">{r.label}</th> : <td>{r.label}</td>}<td data-number="">{r.total ? <strong>{rp(r.amount)}</strong> : rp(r.amount)}</td></tr>
            ))}
          </tbody>
        </table>
        {c && (
          <table>
            <thead><tr><th scope="col">Asal komisi</th><th scope="col" data-number="">Jumlah</th></tr></thead>
            <tbody>{slipRows(c, TYPE, monthName).map((r) => <tr key={r.label}><td>{r.label}</td><td data-number="">{rp(r.amount)}</td></tr>)}</tbody>
          </table>
        )}
        {s.shifts.length > 0 && (
          <table>
            <thead><tr><th scope="col">Hadir</th><th scope="col">Cabang</th><th scope="col" data-number="">Uang duduk</th></tr></thead>
            <tbody>{s.shifts.map((r) => <tr key={`${r.branch}-${r.starts}`}><td>{[dayLabel(r.date), shiftText(r, s.period)].filter(Boolean).join(". ")}</td><td>{r.branch}</td><td data-number="">{rp(r.amount)}</td></tr>)}</tbody>
          </table>
        )}
        {s.batch_apart && s.sums.commission > 0 && <p>{`Komisi bulan ini ${rp(s.sums.commission - s.sums.withheld)} dibayar terpisah, lihat Slip Komisi.`}</p>}
        <p>Kehadiran yang dikoreksi setelah slip ini dibayar masuk ke slip bulan berikutnya.</p>
      </PrintDocument>
    </>
  );
}
