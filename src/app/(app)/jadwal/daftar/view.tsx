// Jadwal, shared presentation (HYG-NAV-2): the date steps, the appointment table with
// its compact row, and the empty state. Server components; names and MRNs only, never clinical content.
import { cn } from "cn";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { type DataColumn, UntilTier } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { WorkRow } from "../../../../components/templates/rows";
import { buttonVariants } from "../../../../components/ui/button";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { CalendarRow } from "../../../../modules/scheduling/appointments/appointments";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { RowConfirm } from "../row-actions";
import { CHANNEL, dayLabel, localDate, overdue, STATE, time, ZONE, togetherText } from "../labels";
import { type DateChoice, DatePick } from "./date-pick";

// The steps to the period before or after and the period itself, as in Volum's calendar: the arrows come first, so they stay in place while
// the dates change. `today` leads back and shows only on another period.
const step = cn(buttonVariants({ variant: "outline", size: "icon-sm" }), "no-underline");
export function DateSteps({ prev, next, today, pick, children }: { prev?: string; /* none: there is nothing before it */ next?: string; /* none: nothing after it yet */ today?: string; pick?: DateChoice; children: string }) {
  return (
    <div role="group" aria-label="Navigasi tanggal" className="flex min-w-0 flex-wrap items-center gap-1.5">
      {prev ? <Link className={step} href={prev} aria-label="Sebelumnya" title="Sebelumnya"><ChevronLeft aria-hidden="true" /></Link>
        : <span className={cn(step, "opacity-50")} aria-hidden="true"><ChevronLeft /></span>}
      {next ? <Link className={step} href={next} aria-label="Berikutnya" title="Berikutnya"><ChevronRight aria-hidden="true" /></Link>
        : <span className={cn(step, "opacity-50")} aria-hidden="true"><ChevronRight /></span>}
      {pick ? <DatePick pick={pick}>{children}</DatePick> : <span className="px-1.5 text-sm font-semibold tabular-nums text-foreground">{children}</span>}
      {today && <Link className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")} href={today}>Hari ini</Link>}
    </div>
  );
}

export const hours = (a: { startsAt: Date; endsAt: Date }, tz: string) => `${time(a.startsAt, tz)}–${time(a.endsAt, tz)} ${ZONE[tz] ?? ""}`.trim();
/** Who treats, and where. */
export const withWhom = (a: Pick<CalendarRow, "performerName" | "rooms" | "devices" | "links">) => [a.performerName, ...a.rooms.map((x) => x.name), ...a.devices.map((x) => x.name), togetherText(a.links)].filter(Boolean).join(" · ");
/** The state, and "Petugas perlu diganti" when the performer no longer works there at that time (ACCESS-26). */
/** `now` (ms): an appointment that is over and still open reads "Lewat jamnya". */
export function State({ a, now }: { a: { state: string; unstaffed?: boolean; startsAt?: Date; expectedAt?: Date | null }; now?: number }) {
  const st = now !== undefined && a.startsAt && overdue({ ...a, startsAt: a.startsAt }, now) ? { label: "Lewat jamnya", tone: "warning" as const } : STATE[a.state] ?? { label: a.state, tone: "neutral" as const };
  const badge = <StatusBadge tone={st.tone}>{st.label}</StatusBadge>;
  return a.unstaffed ? <span className="inline-flex min-w-0 flex-wrap items-center gap-1">{badge}<StatusBadge tone="warning">Petugas perlu diganti</StatusBadge></span> : badge;
}
export const outline = cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline");

// The rows of Daftar Reservasi and Booking Online Masuk.
// `open`: the list is not about changing (Booking Online Masuk waits for a confirmation), so its buttons are Konfirmasi (`confirm`) and Buka.
type RowProps = { tz: string; now?: number; write: boolean; pay?: boolean; open?: boolean; confirm?: { ctx: RenderedContext; branch: string } };
const channel = (a: CalendarRow) => CHANNEL[a.channel] ?? (a.channel === "online" ? "booking online" : a.channel);
const via = (a: CalendarRow) => `lewat ${channel(a)}`;
// A held booking (Menunggu DP) has no Ubah Jadwal or Batalkan: deposit_receive moves it to Terjadwal, so the Kasir payers get Terima DP
// (HYG-AUDIT-48). Ubah Jadwal and Batalkan live on the appointment's page (/jadwal/[id]), so a row that may still change says Ubah.
export function Next({ a, tz, write, pay, open, confirm }: RowProps & { a: CalendarRow }) {
  if (write && pay && a.state === "held") return <Link href={`/kasir/paket-saldo/${a.patientId}#dp`} className={outline}>Terima DP<span className="sr-only">{` di Kasir untuk ${a.patientName}`}</span></Link>;
  const change = write && !open && (a.state === "booked" || a.state === "confirmed");
  const go = <Link href={`/jadwal/${a.id}`} className={outline}>{change ? "Ubah" : "Buka"}<span className="sr-only">{` janji ${a.patientName} ${time(a.startsAt, tz)}`}</span></Link>;
  if (!confirm || !write || a.state !== "booked") return go;
  return <div className="flex min-w-0 flex-wrap items-start justify-end gap-2"><RowConfirm {...confirm} id={a.id} label={`${a.patientName} ${time(a.startsAt, tz)}`} />{go}</div>;
}
// the later time a late patient gave counts only while the appointment is open
const waits = (a: CalendarRow, p: RowProps) => a.expectedAt && (a.state === "booked" || a.state === "confirmed") ? `Ditunggu ${time(a.expectedAt, p.tz)}` : p.write && !p.pay && a.state === "held" ? "DP diterima di Kasir" : "";

/** `dated`: the list says the day in a heading above the rows, so a row has the hours alone. */
export const appointmentColumns = (p: RowProps & { dated?: boolean }): [DataColumn<CalendarRow>, ...DataColumn<CalendarRow>[]] => [
  { id: "waktu", label: "Waktu", cell: (a) => p.dated ? <span className="tabular whitespace-nowrap">{hours(a, p.tz)}</span> : <TwoLines main={dayLabel(localDate(a.startsAt, p.tz))} sub={hours(a, p.tz)} /> },
  { id: "pasien", label: "Pasien", cell: (a) => <PersonCell name={a.patientName} detail={a.patientMrn} href={`/jadwal/${a.id}`} /> },
  { id: "layanan", label: "Layanan", fill: p.dated, cell: (a) => <span className="grid min-w-0 gap-0.5"><span className="text-sm leading-5 [overflow-wrap:anywhere]">{a.serviceName}</span>{a.links && <span className="text-xs leading-4 text-muted-foreground">{togetherText(a.links)}</span>}<UntilTier at="t5">{`${a.performerName} · ${via(a)}`}</UntilTier></span> },
  { id: "tenaga", label: "Petugas", at: "t5", cell: (a) => a.performerName },
  { id: "lewat", label: "Dibuat lewat", at: "t5", cell: (a) => <span className="block first-letter:uppercase">{channel(a)}</span> },
  { id: "status", label: "Status", cell: (a) => <div className="grid min-w-0 gap-1"><State a={a} now={p.now} />{waits(a, p) && <span className="text-xs text-muted-foreground">{waits(a, p)}</span>}</div> },
  { id: "aksi", label: "Aksi", numeric: true, cell: (a) => <Next a={a} {...p} /> },
];

/** A value with one muted line under it, as the name cells have. */
export function TwoLines({ main, sub }: { main: string; sub?: string }) {
  return (
    <span className="grid min-w-0 gap-0.5">
      <span className="tabular text-sm leading-5 [overflow-wrap:anywhere]">{main}</span>
      {sub && <span className="tabular text-xs leading-4 font-normal text-muted-foreground [overflow-wrap:anywhere]">{sub}</span>}
    </span>
  );
}

/** The day and hours before the name of a row; with large text on a phone it goes on in a second line inside the list. */
export function When({ day, hours: at }: { day: string; hours: string }) {
  // from t2 one width for every day name, so the patients stand under each other
  return <span className="inline-block max-w-[calc(100cqw-32px)] @t2/page:min-w-[14.75em]">{`${day} · ${at}`}</span>;
}

export function AppointmentRow({ a, dated, ...p }: RowProps & { a: CalendarRow; dated?: boolean }) {
  return (
    <WorkRow person name={a.patientName} href={`/jadwal/${a.id}`} lead={dated ? hours(a, p.tz) : <When day={dayLabel(localDate(a.startsAt, p.tz))} hours={hours(a, p.tz)} />} badge={<State a={a} now={p.now} />}
      detail={[a.patientMrn, a.serviceName, togetherText(a.links), a.performerName, via(a), waits(a, p)].filter(Boolean).join(" · ")} next={<Next a={a} {...p} />} />
  );
}

// Nothing to show, centred as every other empty list, with the way on. `art`: one small scene from components/art/scenes, for a list that is
// simply quiet.
export function Empty({ message, action, art }: { message: string; action?: { label: string; href: string }; art?: React.ReactNode }) {
  return (
    <div role="status" className="@container grid min-w-0 justify-items-center gap-3 rounded-[var(--radius-group)] border border-border bg-card px-4 py-10 text-center">
      {art}
      <p className="m-0 max-w-md text-sm font-medium text-foreground [overflow-wrap:anywhere]">{message}</p>
      {action && <Link href={action.href} className={outline}>{action.label}</Link>}
    </div>
  );
}
