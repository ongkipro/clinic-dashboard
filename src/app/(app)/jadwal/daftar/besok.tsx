// Daftar Reservasi, Besok: the front office calls the patients of the next day (or another day to come) one by one: the number, a message to copy, Konfirmasi
// and Tidak Diangkat with who tried last and when (0385). Nothing is sent from here. The number follows the patient's profile (contacts): a role that sees it
// masked there gets no number here either: for it the list says that the front office of the branch calls, and offers only what goes over WhatsApp. Offered to the roles that may confirm (WRITERS).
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
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import { CommandError } from "../../../../lib/command";
import { formatPhone } from "../../../../lib/phone";
import { aboutPatients, callbacks } from "../../../../modules/patients/contact/contact";
import { lastText, wishParts } from "../../../../modules/patients/contact/words";
import { CallAgain } from "./call-again";
import { calendar, type CalendarRow, type MissedCalls, missedCalls, withUnstaffed } from "../../../../modules/scheduling/appointments/appointments";
import { PAYERS } from "../../kasir/labels";
import { WRITERS } from "../data";
import { CONTACT_MASKED } from "../../pasien/[id]/tabs";
import { type Contact, contacts } from "../janji";
import { RowConfirm, RowUnanswered } from "../row-actions";
import { isDate } from "../janji-text";
import { tint } from "../janji-view";
import { dayLabel, dayTitle, localDate, time, ZONE } from "../labels";
import { addDays, frame } from "./data";
import { callMessage, callQueue } from "./model";
import { DateSteps, hours, Next, State, TwoLines, withWhom } from "./view";

export const besokHref = (cabang: string, dari?: string) => `/jadwal/daftar?${new URLSearchParams({ cabang, hari: "besok", ...(dari ? { dari } : {}) })}`;

export async function loadBesok(q: { cabang?: string; dari?: string }) {
  try {
    return await frame(WRITERS, q.cabang, async (db, f) => {
      const tomorrow = addDays(f.today, 1);
      const day = isDate(q.dari) && q.dari >= f.today ? q.dari : tomorrow;
      const rows = await withUnstaffed(db, f.branch.id, day, day, callQueue((await calendar(db, f.branch.id, day, day)).appointments));
      return { day, tomorrow, rows, calls: await missedCalls(db, f.branch.id, day), contact: await contacts(db, f.role, [...new Set(rows.map((r) => r.patientId))]), about: await aboutPatients(db, rows.map((r) => r.patientId)), again: await callbacks(db, f.branch.id) };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "forbidden" as const, role: undefined };
    throw e;
  }
}
type Data = Extract<Awaited<ReturnType<typeof loadBesok>>, { kind: "ok" }>;

export function PatientNumber({ a, contact }: { a: Pick<CalendarRow, "patientId" | "patientName">; contact: Contact }) {
  const of = <span className="sr-only">{` ${a.patientName}`}</span>;
  return (
    <span className="grid min-w-0 justify-items-start gap-0.5 text-sm">
      {contact.phone ? <a href={`tel:${contact.phone}`} className={cn(tint, "tabular gap-1.5 whitespace-nowrap")}><Phone aria-hidden="true" className="size-4" />{formatPhone(contact.phone)}{of}</a>
        : contact.masked ? !contact.conversation && <span className="text-muted-foreground">Belum ada chat</span>
        : <Link href={`/pasien/${a.patientId}`}>Lengkapi nomor{of}</Link>}
      {contact.conversation && <Link href={`/pesan/${contact.conversation}`}>Buka WhatsApp{of}</Link>}
    </span>
  );
}
/** For a role that sees no number the column holds the chats, and goes when there is none. */
export const reachColumn = (role: string, contact: Record<string, Contact>) =>
  !CONTACT_MASKED.includes(role) ? "Nomor" : Object.values(contact).some((c) => c.conversation) ? "WhatsApp" : null;
export function callLine(c: MissedCalls | undefined, tz: string): string {
  return c ? `Tidak diangkat ${c.n} kali, terakhir ${dayLabel(localDate(c.lastAt, tz))} ${time(c.lastAt, tz)} oleh ${c.lastBy}` : "";
}

export function Besok({ p, done }: { p: Data; done: boolean }) {
  const tz = p.branch.timezone, zone = ZONE[tz] ?? "";
  const waiting = p.rows.filter((a) => a.state !== "confirmed").length;
  const reach = reachColumn(p.role, p.contact);
  const calls = !CONTACT_MASKED.includes(p.role);
  const missed = (a: CalendarRow) => (a.state === "confirmed" ? "" : callLine(p.calls[a.id], tz));
  // her wishes, and who spoke to her last: nobody calls a patient a colleague just had on the phone (FF-6)
  const newer = (a: CalendarRow) => { const l = p.about.last[a.patientId], c = p.calls[a.id]; return l && c && missed(a) && new Date(l.at).getTime() <= c.lastAt.getTime() ? undefined : l; }; // the missed call is said already
  const about = (a: CalendarRow) => { const w = p.about.wish[a.patientId]; return [w?.special && "Tamu khusus", ...wishParts(w), lastText(newer(a), (iso) => `${dayLabel(localDate(new Date(iso), tz))} ${time(new Date(iso), tz)}`)].filter(Boolean).join(" · "); };
  const actions = (a: CalendarRow) => {
    if (a.state !== "booked") return <Next a={a} tz={tz} write pay={PAYERS.has(p.role)} open />;
    const label = `${a.patientName} ${time(a.startsAt, tz)}`;
    return (
      <div className="ml-auto flex w-max max-w-[calc(100vw-4rem)] flex-wrap items-center justify-end gap-1.5">
        {(calls || p.contact[a.patientId]?.conversation) && <CopyText size="icon" label="Salin Pesan" name={`pesan untuk ${a.patientName}`} text={callMessage(p.branch.name, dayTitle(p.day), `${time(a.startsAt, tz)} ${zone}`.trim())} />}
        {calls && <RowUnanswered ctx={p.ctx} id={a.id} label={label} seen={p.calls[a.id]?.n ?? 0} />}
        <RowConfirm ctx={p.ctx} id={a.id} branch={p.branch.id} label={label} day={p.day} />
      </div>
    );
  };
  const columns: [DataColumn<CalendarRow>, ...DataColumn<CalendarRow>[]] = [
    { id: "jam", label: "Jam", cell: (a) => <span className="tabular whitespace-nowrap">{hours(a, tz)}</span> },
    { id: "pasien", label: "Pasien", cell: (a) => <span className="grid min-w-0 gap-0.5"><PersonCell name={a.patientName} detail={a.patientMrn} href={`/jadwal/${a.id}`} /><UntilTier at="t5">{`${a.serviceName} · ${withWhom(a)}`}</UntilTier></span> },
    ...(reach ? [{ id: "nomor", label: reach, cell: (a: CalendarRow) => <PatientNumber a={a} contact={p.contact[a.patientId]} /> }] : []),
    { id: "layanan", label: "Layanan", at: "t5", cell: (a) => <TwoLines main={a.serviceName} sub={withWhom(a)} /> },
    { id: "status", label: "Status", cell: (a) => <div className="grid min-w-0 gap-1"><State a={a} />{missed(a) && <span className="text-xs text-muted-foreground">{missed(a)}</span>}{about(a) && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{about(a)}</span>}</div> },
    { id: "aksi", label: "Aksi", numeric: true, cell: actions },
  ];
  const range = (hari: string) => `/jadwal/daftar?${new URLSearchParams({ cabang: p.branch.id, hari })}`;
  return (
    <>
      <WorklistRefresh />
      {done && <div className="mb-4"><SuccessNotice message="Kedatangan dikonfirmasi." /></div>}
      <ListPage noun="janji"
        title="Daftar Reservasi" subtitle={p.rows.length === 0 ? (calls ? "Hubungi pasien sebelum hari janjinya." : "Pasien dihubungi front office cabang sebelum hari janjinya.") : `${waiting} belum dikonfirmasi, ${p.rows.length - waiting} sudah. ${calls ? "Hubungi pasien, lalu catat hasilnya." : "Front office cabang menelepon pasien ini. Tekan Konfirmasi bila pasien sudah menjawab lewat WhatsApp."} Batal atau minta jadwal lain: tekan namanya.`}
        primaryAction={{ label: "Buat Janji", href: `/jadwal/baru?cabang=${p.branch.id}`, icon: <CalendarPlus /> }}
        figures={p.again.length > 0 && <CallAgain ctx={p.ctx} branch={p.branch} today={p.today} rows={p.again} />}
        branch={
          <>
            <DateSteps prev={p.day > p.today ? besokHref(p.branch.id, addDays(p.day, -1)) : undefined} next={besokHref(p.branch.id, addDays(p.day, 1))} pick={{ by: "day", today: p.today, at: p.day, min: p.today, href: besokHref(p.branch.id, "TANGGAL") }}>{dayTitle(p.day)}</DateSteps>
            <BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal/daftar" keep={{ hari: "besok", dari: p.day === p.tomorrow ? undefined : p.day }} />
            <SecondTrack end label="Rentang" items={[
              { label: "Besok", href: besokHref(p.branch.id), active: p.day === p.tomorrow },
              { label: "7 hari", href: range("7"), active: false }, { label: "30 hari", href: range("30"), active: false },
            ]} />
          </>
        }
        state={p.rows.length === 0 ? { kind: "empty", message: `Belum ada janji pada ${dayTitle(p.day)}.`, art: <JadwalKosongScene /> } : { kind: "rows" }}
      >
        <TableOrRows label="Janji yang dihubungi" from="64em" columns={columns} rows={p.rows} rowKey={(a) => a.id} row={(a) => (
          <WorkRow key={a.id} person name={a.patientName} href={`/jadwal/${a.id}`} lead={hours(a, tz)} badge={<State a={a} />} detail={[a.patientMrn, a.serviceName, withWhom(a), missed(a), about(a)].filter(Boolean).join(" · ")}
            next={<div className="grid min-w-0 justify-items-end gap-1">{reach && <PatientNumber a={a} contact={p.contact[a.patientId]} />}{actions(a)}</div>} />
        )} />
      </ListPage>
    </>
  );
}
