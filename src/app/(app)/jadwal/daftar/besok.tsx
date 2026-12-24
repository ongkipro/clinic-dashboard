// Daftar Reservasi, Besok: the front office calls the patients of the next day (or another day to come) one by one: the number, a message to copy, Konfirmasi
// and Tidak Diangkat with who tried last and when (0385). Nothing is sent from here. The number follows the patient's profile (contacts): a role that sees it
// masked there gets no number here either. Offered to the roles that may confirm (WRITERS).
import { cn } from "cn";
import { CalendarPlus, Phone } from "lucide-react";
import Link from "next/link";
import { JadwalKosongScene } from "../../../../components/art/scenes";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { type DataColumn, UntilTier } from "../../../../components/templates/data-table";
import { SecondTrack } from "../../../../components/templates/own-tabs";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage } from "../../../../components/templates/templates";
import { CopyText } from "../../../../components/ui/copy-text";
import { SuccessNotice } from "../../../../components/ui/states";
import { CommandError } from "../../../../lib/command";
import { formatPhone } from "../../../../lib/phone";
import { calendar, type CalendarRow, type MissedCalls, missedCalls, withUnstaffed } from "../../../../modules/scheduling/appointments/appointments";
import { PAYERS } from "../../kasir/labels";
import { WRITERS } from "../data";
import { type Contact, contacts } from "../janji";
import { RowConfirm, RowUnanswered } from "../janji-forms";
import { isDate } from "../janji-text";
import { tint } from "../janji-view";
import { dayLabel, dayTitle, localDate, time, ZONE } from "../labels";
import { addDays, frame, WAITLIST_READERS } from "./data";
import { callMessage, callQueue } from "./model";
import { DateSteps, hours, Next, segments, State } from "./view";

export const besokHref = (cabang: string, dari?: string) => `/jadwal/daftar?${new URLSearchParams({ cabang, hari: "besok", ...(dari ? { dari } : {}) })}`;

export async function loadBesok(q: { cabang?: string; dari?: string }) {
  try {
    return await frame(WRITERS, q.cabang, async (db, f) => {
      const tomorrow = addDays(f.today, 1);
      const day = isDate(q.dari) && q.dari >= f.today ? q.dari : tomorrow;
      const rows = await withUnstaffed(db, f.branch.id, day, day, callQueue((await calendar(db, f.branch.id, day, day)).appointments));
      return { day, tomorrow, rows, calls: await missedCalls(db, f.branch.id, day), contact: await contacts(db, f.role, [...new Set(rows.map((r) => r.patientId))]) };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "forbidden" as const, role: undefined };
    throw e;
  }
}
type Data = Extract<Awaited<ReturnType<typeof loadBesok>>, { kind: "ok" }>;

export function PatientNumber({ a, contact }: { a: CalendarRow; contact: Contact }) {
  const of = <span className="sr-only">{` ${a.patientName}`}</span>;
  return (
    <span className="grid min-w-0 justify-items-start gap-0.5 text-sm">
      {contact.phone ? <a href={`tel:${contact.phone}`} className={cn(tint, "tabular gap-1.5 whitespace-nowrap")}><Phone aria-hidden="true" className="size-4" />{formatPhone(contact.phone)}{of}</a>
        : contact.masked ? <span className="text-muted-foreground">Nomor disamarkan</span>
        : <Link href={`/pasien/${a.patientId}`}>Lengkapi nomor{of}</Link>}
      {contact.conversation && <Link href={`/pesan/${contact.conversation}`}>Buka WhatsApp{of}</Link>}
    </span>
  );
}
export function callLine(c: MissedCalls | undefined, tz: string): string {
  return c ? `Tidak diangkat ${c.n} kali, terakhir ${dayLabel(localDate(c.lastAt, tz))} ${time(c.lastAt, tz)} oleh ${c.lastBy}` : "";
}

export function Besok({ p, done }: { p: Data; done: boolean }) {
  const tz = p.branch.timezone, zone = ZONE[tz] ?? "";
  const waiting = p.rows.filter((a) => a.state !== "confirmed").length;
  const missed = (a: CalendarRow) => (a.state === "confirmed" ? "" : callLine(p.calls[a.id], tz));
  const actions = (a: CalendarRow) => {
    if (a.state !== "booked") return <Next a={a} tz={tz} write pay={PAYERS.has(p.role)} open />;
    const label = `${a.patientName} ${time(a.startsAt, tz)}`;
    return (
      <div className="flex min-w-0 flex-wrap items-start justify-end gap-2">
        <CopyText size="sm" label="Salin Pesan" name={`pesan untuk ${a.patientName}`} text={callMessage(p.branch.name, dayTitle(p.day), `${time(a.startsAt, tz)} ${zone}`.trim())} />
        <RowUnanswered ctx={p.ctx} id={a.id} label={label} seen={p.calls[a.id]?.n ?? 0} />
        <RowConfirm ctx={p.ctx} id={a.id} branch={p.branch.id} label={label} day={p.day} />
      </div>
    );
  };
  const columns: [DataColumn<CalendarRow>, ...DataColumn<CalendarRow>[]] = [
    { id: "jam", label: "Jam", cell: (a) => <span className="tabular whitespace-nowrap">{hours(a, tz)}</span> },
    { id: "pasien", label: "Pasien", cell: (a) => <span className="grid min-w-0 gap-0.5"><PersonCell name={a.patientName} detail={a.patientMrn} href={`/jadwal/${a.id}`} /><UntilTier at="t5">{a.serviceName}</UntilTier></span> },
    { id: "nomor", label: "Nomor", cell: (a) => <PatientNumber a={a} contact={p.contact[a.patientId]} /> },
    { id: "layanan", label: "Layanan", at: "t5", cell: (a) => a.serviceName },
    { id: "status", label: "Status", cell: (a) => <div className="grid min-w-0 gap-1"><State a={a} />{missed(a) && <span className="text-xs text-muted-foreground">{missed(a)}</span>}</div> },
    { id: "aksi", label: "Aksi", numeric: true, cell: actions },
  ];
  const range = (hari: string) => `/jadwal/daftar?${new URLSearchParams({ cabang: p.branch.id, hari })}`;
  return (
    <>
      {done && <div className="mb-4"><SuccessNotice message="Kedatangan dikonfirmasi." /></div>}
      <ListPage
        title="Daftar Reservasi" subtitle={p.rows.length === 0 ? "Hubungi pasien sebelum hari janjinya." : `${waiting} belum dikonfirmasi, ${p.rows.length - waiting} sudah. Hubungi pasien, lalu catat hasilnya.`}
        primaryAction={{ label: "Buat Janji", href: `/jadwal/baru?cabang=${p.branch.id}`, icon: <CalendarPlus /> }}
        tabs={segments({ active: "daftar", role: p.role, cabang: p.branch.id, waitlist: WAITLIST_READERS.includes(p.role) })}
        tabsLabel="Bagian jadwal"
        branch={
          <>
            <DateSteps prev={p.day > p.today ? besokHref(p.branch.id, addDays(p.day, -1)) : undefined} next={besokHref(p.branch.id, addDays(p.day, 1))}>{dayTitle(p.day)}</DateSteps>
            <BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal/daftar" keep={{ hari: "besok", dari: p.day === p.tomorrow ? undefined : p.day }} />
            <div className="min-w-0 min-[1180px]:ml-auto"><SecondTrack label="Rentang" items={[
              { label: "Besok", href: besokHref(p.branch.id), active: p.day === p.tomorrow },
              { label: "7 hari", href: range("7"), active: false }, { label: "30 hari", href: range("30"), active: false },
            ]} /></div>
          </>
        }
        state={p.rows.length === 0 ? { kind: "empty", message: `Belum ada janji pada ${dayTitle(p.day)}.`, art: <JadwalKosongScene /> } : { kind: "rows" }}
      >
        <TableOrRows label="Janji yang dihubungi" from="64em" columns={columns} rows={p.rows} rowKey={(a) => a.id} row={(a) => (
          <WorkRow key={a.id} person name={a.patientName} href={`/jadwal/${a.id}`} lead={hours(a, tz)} badge={<State a={a} />} detail={[a.patientMrn, a.serviceName, missed(a)].filter(Boolean).join(" · ")}
            next={<div className="flex min-w-0 flex-wrap items-center justify-end gap-x-4 gap-y-2"><PatientNumber a={a} contact={p.contact[a.patientId]} />{actions(a)}</div>} />
        )} />
      </ListPage>
    </>
  );
}
