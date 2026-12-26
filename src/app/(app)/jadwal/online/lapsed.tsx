// Lewat batas DP (P08; rulebook DEPOSIT-11): bookings of the last 14 days whose DP did not come in time. Their slot is free again; the front office books the
// same time again when the patient still wants it, or opens the appointment to write down money that came late. Below it (DEPOSIT-12): late money that was noted
// and is not in the books yet, or was promised back and not asked for yet.
import Link from "next/link";
import { WorkRow } from "../../../../components/templates/rows";
import type { LapsedHold } from "../../../../modules/cashier/deposits/holds";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ListCard } from "../../kasir/frame";
import { hours, outline, When } from "../daftar/view";
import { AgainForm } from "../hold-forms";
import { stepText } from "../hold-text";
import { moment } from "../janji-text";
import { dayLabel, localDate, rupiah } from "../labels";

export function LapsedHolds({ ctx, rows, tz, now, pay }: { ctx: RenderedContext; rows: LapsedHold[]; tz: string; now: Date; pay: boolean }) {
  const lapsed = rows.filter((a) => a.step === "lapsed"), money = rows.filter((a) => a.step !== "lapsed");
  const base = (a: LapsedHold) => ({ person: true, name: a.patientName, href: `/jadwal/${a.id}`, lead: <When day={dayLabel(localDate(a.startsAt, tz))} hours={hours(a, tz)} /> });
  const open = (a: LapsedHold) => <Link href={`/jadwal/${a.id}`} className={outline}>Buka<span className="sr-only">{` janji ${a.patientName}`}</span></Link>;
  return (
    <>
      {lapsed.length > 0 && (
        <ListCard title={`Lewat batas DP (${lapsed.length})`} note="Slotnya sudah dilepas. Ini bukan pasien yang tidak datang.">
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {lapsed.map((a) => (
              <WorkRow key={a.id} {...base(a)} detail={[a.patientMrn, a.serviceName, `DP ${rupiah(a.amount)} sampai ${moment(a.holdUntil, tz)}`].join(" · ")}
                next={<span className="flex flex-wrap items-start justify-end gap-2">{a.startsAt.getTime() > now.getTime() && <AgainForm ctx={ctx} id={a.id} who={a.patientName} />}{open(a)}</span>} />
            ))}
          </ul>
        </ListCard>
      )}
      {money.length > 0 && (
        <ListCard title={`Uang DP terlambat, belum selesai (${money.length})`} note="Uang ini sudah dicatat, tetapi langkah di Kasir belum selesai. Isi nomor referensinya di Kasir agar barisnya hilang dari sini.">
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {money.map((a) => (
              <WorkRow key={a.id} {...base(a)} detail={[a.patientMrn, `${rupiah(a.lateAmount ?? 0)} (${a.reference})`, stepText(a)].join(" · ")}
                next={<span className="flex flex-wrap items-start justify-end gap-2">
                  {pay && <Link href={`/kasir/paket-saldo/${a.patientId}${a.step === "refund" ? "/cairkan" : a.outcome === "balance" || a.outcome === "refund" ? "#isi-saldo" : "#dp"}`} className={outline}>{a.step === "refund" ? "Cairkan Saldo" : "Buka di Kasir"}<span className="sr-only">{` untuk ${a.patientName}`}</span></Link>}
                  {open(a)}
                </span>} />
            ))}
          </ul>
        </ListCard>
      )}
    </>
  );
}
