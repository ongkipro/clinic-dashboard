// Daftar Reservasi (19 §2.3, UX-5 ▸ Daftar; HYG-NAV-2): the appointments of one branch for the next 7 or 30 days as a list, filtered by
// status (dibuat, dikonfirmasi, datang, tidak datang, batal, dijadwal ulang). Reads appointments_window (T-044/T-045); each row opens the
// appointment's page (/jadwal/[id]), which holds the changes. Names and MRNs only. ?hari=besok is the list to call from (besok.tsx).
import type { Metadata } from "next";
import { CalendarPlus } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { JadwalKosongScene } from "../../../../components/art/scenes";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { TableOrRows } from "../../../../components/templates/rows";
import { ListPage } from "../../../../components/templates/templates";
import { Disclosure } from "../../../../components/ui/disclosure";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import { SecondTrack } from "../../../../components/templates/own-tabs";
import { PAYERS } from "../../kasir/labels";
import { WRITERS } from "../data";
import { FilterSelect } from "../filter-select";
import { dateText, dayTitle, localDate } from "../labels";
import { CALENDAR_READERS, addDays, loadAppointments } from "./data";
import { Besok, besokHref, loadBesok } from "./besok";
import { countByStatus, filterReservations, listState, parseStatus, STATUS_FILTERS } from "./model";
import { appointmentColumns, AppointmentRow, DateSteps } from "./view";
import { AskBranch } from "../../pembelian/frame";

export const metadata: Metadata = { title: "Daftar Reservasi" };
type Q = { cabang?: string; dari?: string; hari?: string; status?: string; hasil?: string };
const HEAD = { title: "Daftar Reservasi", subtitle: "Janji 7 atau 30 hari ke depan di satu cabang, urut waktu." };

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  if (q.hari === "besok") {
    const b = await loadBesok(q);
    if (b.kind === "redirect") redirect(b.to);
    if (b.kind === "ok") return <Besok p={b} done={q.hasil === "dikonfirmasi"} />; // a role that changes no appointment gets the 7 days below
  }
  const p = await loadAppointments(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage {...HEAD} state={{ kind: "permission", object: "daftar reservasi", page: "/jadwal/daftar", roles: [...CALENDAR_READERS] as Role[], role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage {...HEAD} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "choose") return <ListPage {...HEAD} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/jadwal/daftar" keep={q} ask="Cabang mana yang ingin dilihat?" about="Daftar ini dibaca per cabang." /></ListPage>;
  const status = parseStatus(q.status);
  const counts = countByStatus(p.cal.appointments);
  const rows = filterReservations(p.cal.appointments, status);
  const href = (o: Partial<Q>) => {
    const u = new URLSearchParams({ cabang: p.branch.id, dari: p.from, hari: String(p.days), ...(status === "semua" ? {} : { status }), ...o });
    if (u.get("status") === "semua") u.delete("status");
    return `/jadwal/daftar?${u}`;
  };
  const state = listState(p.cal.appointments.length, rows.length);
  const write = WRITERS.includes(p.role);
  // One part per day, the first open and the others closed with their number; a list of a screen or less is open as a whole.
  const days = [...Map.groupBy(rows, (a) => localDate(a.startsAt, p.branch.timezone))];
  const short = rows.length <= 10;
  const row = { tz: p.branch.timezone, now: p.now.getTime(), write, pay: PAYERS.has(p.role) };
  return (
    <>
      {p.to >= p.today && <WorklistRefresh />}
      <ListPage noun="janji"
        {...HEAD}
        primaryAction={write ? { label: "Buat Janji", href: `/jadwal/baru?cabang=${p.branch.id}`, icon: <CalendarPlus /> } : undefined}
        branch={
          <>
            <DateSteps prev={href({ dari: addDays(p.from, -p.days) })} next={href({ dari: addDays(p.from, p.days) })} today={p.from === p.today ? undefined : href({ dari: p.today })} pick={{ by: "day", today: p.today, at: p.from, until: p.to, href: href({ dari: "TANGGAL" }) }}>
              {`${dateText(p.from)} – ${dateText(p.to)}`}
            </DateSteps>
            <BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal/daftar" />
            <FilterSelect label="Status" items={STATUS_FILTERS.map((f) => ({ label: `${f.label} (${counts[f.id]})`, href: href({ status: f.id }), active: f.id === status }))} />
            <SecondTrack end label="Rentang" items={[
              ...(write ? [{ label: "Besok", href: besokHref(p.branch.id), active: false }] : []),
              { label: "7 hari", href: href({ hari: "7" }), active: p.days === 7 },
              { label: "30 hari", href: href({ hari: "30" }), active: p.days === 30 },
            ]} />
          </>
        }
        state={state === "empty" ? { kind: "empty", message: "Belum ada reservasi pada rentang ini.", art: <JadwalKosongScene /> }
          : state === "filtered-empty" ? { kind: "filtered-empty", message: "Tidak ada reservasi untuk filter ini.", clearHref: href({ status: "semua" }) }
          : { kind: "rows" }}
      >
        <div className="grid min-w-0 gap-3">
          {days.map(([day, list], i) => (
            <Disclosure key={`${day}|${status}`} tone="heading" summary={dayTitle(day)} count={list.length} open={i === 0 || short}>
              <div className="mt-1 min-w-0">
                <TableOrRows label={`Reservasi ${dayTitle(day)}`} from="48em" columns={appointmentColumns({ ...row, dated: true })} rows={list} rowKey={(a) => a.id} row={(a) => <AppointmentRow key={a.id} a={a} {...row} dated />} />
              </div>
            </Disclosure>
          ))}
        </div>
      </ListPage>
    </>
  );
}

export default function DaftarReservasiPage({ searchParams }: { searchParams: Promise<Q> }) {
  return <Suspense fallback={<ListPage {...HEAD} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>;
}
