// Jadwal (UX-5, PR-83, T-045): Hari · Minggu for one branch, filtered by performer, room or device. As Volum's calendar: one toolbar row
// (steps and dates, branch, filters, Hari · Minggu), then the day as a table (compact rows on a phone) or the week as a grid of seven day
// columns (stacked days on a phone). Each appointment shows its state as a word (UI-3) and the branch zone; writers get Konfirmasi on the
// row and Ubah Jadwal, Tandai Tidak Datang and Batalkan in its "..." menu (Ubah and Batalkan open the appointment's page, which shows the
// DP result first), and Buat Janji (the one prominent action, its own page: /jadwal/baru, where the old ?aksi=baru and ?pasien= addresses
// lead). Each row opens the appointment's page (/jadwal/[id]).
import { cn } from "cn";
import { CalendarPlus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { JadwalKosongScene } from "../../../components/art/scenes";
import { BranchSelect } from "../../../components/shell/branch-select";
import type { DataColumn } from "../../../components/templates/data-table";
import { PersonCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { ListPage } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { SecondTrack } from "../../../components/templates/own-tabs";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import type { CalendarRow } from "../../../modules/scheduling/appointments/appointments";
import { WAITLIST_READERS } from "./daftar/data";
import { DateSteps, hours, outline, segments, State, TwoLines, When, withWhom } from "./daftar/view";
import { loadJadwal } from "./data";
import { FilterSelect } from "./filter-select";
import { RowChanges } from "./janji-forms";
import { dayLabel, dayTitle, localDate, noShowQuestion, overdue, STATE, time, ZONE } from "./labels";

export const metadata: Metadata = { title: "Jadwal" };
type Q = { cabang?: string; tampilan?: string; tanggal?: string; pasien?: string; aksi?: string; dokter?: string; ruang?: string; alat?: string };
const HEAD = { title: "Jadwal", subtitle: "Lihat dan atur janji pasien per hari atau per minggu." };
const GONE = ["cancelled", "rescheduled", "no_show"];
const clear = cn(buttonVariants({ variant: "ghost", size: "sm" }), "no-underline");
const shift = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

type Ready = Extract<Awaited<ReturnType<typeof loadJadwal>>, { kind: "ok" }>;

function Changes({ p, a }: { p: Ready; a: CalendarRow }) {
  const tz = p.branch.timezone;
  const label = `${a.patientName} ${time(a.startsAt, tz)}`;
  const open = <Link className={outline} href={`/jadwal/${a.id}`}>Buka<span className="sr-only">{` janji ${label}`}</span></Link>;
  if (!p.write) return open;
  return (
    <RowChanges ctx={p.ctx} id={a.id} state={overdue(a, p.nowMs) ? "confirmed" : a.state /* nothing to confirm once its time is over */} label={label} noShowReady={p.nowMs >= a.noShowFrom.getTime()} noShowLabel={`${time(a.noShowFrom, tz)} ${ZONE[tz] ?? ""}`.trim()}
      ask={noShowQuestion(label, p.held[a.id] ?? null, p.noShow[a.id] !== undefined, p.noShow[a.id])}>{open}</RowChanges>
  );
}

function Day({ p, rows }: { p: Ready; rows: CalendarRow[] }) {
  const tz = p.branch.timezone;
  const columns: [DataColumn<CalendarRow>, ...DataColumn<CalendarRow>[]] = [
    { id: "waktu", label: "Waktu", cell: (a) => <span className="tabular whitespace-nowrap">{hours(a, tz)}</span> },
    { id: "pasien", label: "Pasien", cell: (a) => <PersonCell name={a.patientName} detail={a.patientMrn} href={`/jadwal/${a.id}`} /> },
    { id: "layanan", label: "Layanan", cell: (a) => <TwoLines main={a.serviceName} sub={withWhom(a)} />, fill: true },
    { id: "status", label: "Status", cell: (a) => <State a={a} now={p.nowMs} /> },
    { id: "aksi", label: "Aksi", numeric: true, cell: (a) => <Changes p={p} a={a} /> },
  ];
  return (
    <section aria-label={dayTitle(p.day)} className="min-w-0">
      <TableOrRows label={`Janji ${dayTitle(p.day)}`} columns={columns} rows={rows} rowKey={(a) => a.id} from="48em" row={(a) => (
        <WorkRow key={a.id} person name={a.patientName} href={`/jadwal/${a.id}`} lead={<When day={dayLabel(p.day)} hours={hours(a, tz)} />} badge={<State a={a} now={p.nowMs} />}
          detail={[a.patientMrn, a.serviceName, withWhom(a)].join(" · ")} next={<Changes p={p} a={a} />} />
      )} />
    </section>
  );
}

// An appointment in the week is one coloured block, as an event in Volum's calendar: the actions are on its own page.
const TINT: Partial<Record<StatusTone, string>> = {
  success: "border-success/25 bg-success-soft",
  warning: "border-warning/30 bg-warning-soft/60",
  danger: "border-destructive/25 bg-danger-soft",
};
function Event({ p, a }: { p: Ready; a: CalendarRow }) {
  const st = overdue(a, p.nowMs) ? { label: "Lewat jamnya", tone: "warning" as const } : STATE[a.state] ?? { label: a.state, tone: "neutral" as const };
  return (
    <li className="min-w-0">
      <Link href={`/jadwal/${a.id}`} prefetch={false} className={cn("group/event flex min-h-[var(--target)] min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 rounded-md border px-2.5 py-1.5 text-foreground no-underline @t3/page:grid @t3/page:px-2", TINT[st.tone] ?? "border-border bg-neutral-soft")}>
        <span className="tabular text-xs leading-4">{hours(a, p.branch.timezone)}</span>
        <span className="grid min-w-0 flex-[1_1_10rem]">
          <span className="text-sm leading-5 font-medium underline-offset-2 [overflow-wrap:anywhere] group-hover/event:underline group-focus-visible/event:underline">{a.patientName}</span>
          <span className="text-xs leading-4 [overflow-wrap:anywhere]">{a.serviceName}</span>
        </span>
        <StatusBadge tone={st.tone} className="border-transparent bg-transparent px-0">{st.label}</StatusBadge>
        {a.unstaffed && <StatusBadge tone="warning">Petugas perlu diganti</StatusBadge>}
      </Link>
    </li>
  );
}

function Week({ p, byDay }: { p: Ready; byDay: (d: string) => CalendarRow[] }) {
  return (
    // the days one below the other on a phone, two beside each other on an upright tablet, seven columns from t3
    <div className="min-w-0">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] divide-y divide-border overflow-hidden rounded-[var(--radius-group)] border border-border bg-card @t2/page:@max-t3/page:grid-cols-2 @t2/page:@max-t3/page:[&>:nth-child(odd):not(:last-child)]:border-r @t2/page:@max-t3/page:[&>:last-child]:col-span-2 @t3/page:min-h-96 @t3/page:grid-cols-7 @t3/page:divide-x @t3/page:divide-y-0">
        {p.days.map((d) => {
          const rows = byDay(d);
          const now = d === p.today;
          const [weekday, date] = dayLabel(d).split(", ");
          const [number, month] = date.split(" ");
          return (
            <section key={d} aria-label={dayLabel(d)} className="grid min-w-0 content-start gap-2 p-3 @t3/page:gap-0 @t3/page:p-0">
              <h2 className="m-0 flex min-w-0 items-center gap-1.5 text-sm font-medium text-foreground @t3/page:justify-center @t3/page:border-b @t3/page:border-border @t3/page:bg-muted/30 @t3/page:py-1.5">
                <span className="@t3/page:font-normal @t3/page:text-muted-foreground">{weekday}</span>
                <span className={cn("tabular inline-grid min-h-[1.75rem] place-items-center", now && "min-w-[1.75rem] rounded-full bg-primary font-semibold text-primary-foreground")}>{number}</span>
                <span className="@t3/page:sr-only">{month}{now && " · Hari ini"}</span>
              </h2>
              {rows.length === 0
                ? <p className="m-0 text-xs text-muted-foreground @t3/page:sr-only">Tidak ada janji.</p>
                : <ul className="m-0 grid min-w-0 list-none gap-1.5 p-0 @t3/page:p-1.5">{rows.map((a) => <Event key={a.id} p={p} a={a} />)}</ul>}
            </section>
          );
        })}
      </div>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadJadwal(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage {...HEAD} state={{ kind: "permission", object: "jadwal", page: "/jadwal", role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage {...HEAD} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  const book = (pasien?: string) => `/jadwal/baru?${new URLSearchParams({ cabang: p.branch.id, tanggal: p.day, ...(pasien ? { pasien } : {}) })}`;
  if (p.openNew) redirect(book(p.patient?.id));
  const tz = p.branch.timezone;
  const href = (o: Partial<Q>) => {
    const u = new URLSearchParams({ cabang: p.branch.id, tampilan: p.view, tanggal: p.day, ...(q.dokter ? { dokter: q.dokter } : {}), ...(q.ruang ? { ruang: q.ruang } : {}), ...(q.alat ? { alat: q.alat } : {}), ...o });
    for (const [k, v] of [...u.entries()]) if (!v) u.delete(k);
    return `/jadwal?${u}`;
  };
  const rooms = new Map<string, string>();
  const devices = new Map<string, string>();
  for (const a of p.cal.appointments) {
    for (const r of a.rooms) rooms.set(r.id, r.name);
    for (const d of a.devices) devices.set(d.id, d.name);
  }
  const filtered = p.cal.appointments.filter((a) =>
    (!q.dokter || a.performerId === q.dokter) && (!q.ruang || a.rooms.some((r) => r.id === q.ruang)) && (!q.alat || a.devices.some((d) => d.id === q.alat)));
  const anyFilter = Boolean(q.dokter || q.ruang || q.alat);
  const off = filtered.filter((a) => GONE.includes(a.state)).length; // in the list, and not somebody to expect
  const byDay = (d: string) => filtered.filter((a) => localDate(a.startsAt, tz) === d);
  const step = p.view === "minggu" ? 7 : 1;
  const none = href({ dokter: "", ruang: "", alat: "" });
  return (
    <ListPage
      {...HEAD}
      primaryAction={p.write ? { label: "Buat Janji", href: book(), icon: <CalendarPlus /> } : undefined}
      tabs={segments({ active: "kalender", role: p.role, cabang: p.branch.id, waitlist: WAITLIST_READERS.includes(p.role) })}
      tabsLabel="Bagian jadwal"
      branch={
        <>
          <DateSteps prev={href({ tanggal: shift(p.day, -step) })} next={href({ tanggal: shift(p.day, step) })} today={p.day === p.today ? undefined : href({ tanggal: p.today })}>
            {p.view === "minggu" ? `${dayLabel(p.days[0])} – ${dayLabel(p.days[6])}` : dayTitle(p.day)}
          </DateSteps>
          {filtered.length > 0 && <span className="text-sm tabular-nums text-muted-foreground">{`${filtered.length - off} janji${off > 0 ? `, ${off} batal, dipindah, atau tidak datang` : ""}`}</span>}
          {/* another branch has other people and rooms: the filters do not travel */}
          <BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal" keep={{ tampilan: p.view, tanggal: p.day }} />
          <FilterSelect label="Petugas" items={[
            { label: "Semua", href: href({ dokter: "" }), active: !q.dokter },
            ...p.cal.performers.map((x) => ({ label: x.name, href: href({ dokter: x.id }), active: q.dokter === x.id })),
          ]} />
          {(rooms.size > 0 || devices.size > 0) && (
            <FilterSelect label="Ruang dan alat" items={[
              { label: "Semua", href: href({ ruang: "", alat: "" }), active: !q.ruang && !q.alat },
              ...[...rooms].map(([id, name]) => ({ label: name, href: href({ ruang: id, alat: "" }), active: q.ruang === id })),
              ...[...devices].map(([id, name]) => ({ label: name, href: href({ alat: id, ruang: "" }), active: q.alat === id })),
            ]} />
          )}
          {anyFilter && filtered.length > 0 && <Link className={clear} href={none}>Hapus Filter</Link>}
          <div className="min-w-0 min-[1180px]:ml-auto"><SecondTrack label="Tampilan" items={[
            { label: "Hari", href: href({ tampilan: "hari" }), active: p.view === "hari" },
            { label: "Minggu", href: href({ tampilan: "minggu" }), active: p.view === "minggu" },
          ]} /></div>
        </>
      }
      state={p.cal.appointments.length === 0
        ? { kind: "empty", message: p.view === "minggu" ? "Belum ada janji minggu ini." : "Belum ada janji pada tanggal ini.", art: <JadwalKosongScene /> }
        : filtered.length === 0 ? { kind: "filtered-empty", message: "Tidak ada janji untuk filter ini.", clearHref: none }
        : { kind: "rows" }}
    >
      {p.view === "minggu" ? <Week p={p} byDay={byDay} /> : <Day p={p} rows={byDay(p.day)} />}
    </ListPage>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Q> }) {
  return <Suspense fallback={<ListPage {...HEAD} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>;
}
