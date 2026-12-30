// Jadwal (UX-5, PR-83, T-045; FF-1): Hari · Papan · Minggu · Bulan for one branch, filtered by performer, room or device. As Volum's calendar: one
// toolbar row (steps and dates, branch, filters, the view), then the day as a table (compact rows on a phone), as columns of people, rooms or devices
// with the free places to book (board-view.tsx; the day list on a phone), the week as a grid of seven day columns (stacked days on a phone) or the
// month with a number per day (month-view.tsx). Each appointment shows its state as a word (UI-3) and the branch zone; writers get Konfirmasi on the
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
import { type DataColumn, UntilTier } from "../../../components/templates/data-table";
import { PersonCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { ListPage } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { SecondTrack } from "../../../components/templates/own-tabs";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../components/ui/worklist-refresh";
import type { CalendarRow } from "../../../modules/scheduling/appointments/appointments";
import { COLUMNS, dayBoard } from "./board";
import { kindOf, Papan } from "./board-view";
import { DateSteps, Empty, hours, outline, State, TwoLines, When, withWhom } from "./daftar/view";
import { loadJadwal, monthOf, type View, VIEWS } from "./data";
import { FilterSelect } from "./filter-select";
import { RowChanges } from "./row-actions";
import { dayLabel, dayTitle, localDate, noShowQuestion, overdue, STATE, time, ZONE } from "./labels";
import { causeValue } from "./janji-text";
import { Month, monthTitle } from "./month-view";
import { ServicePick } from "./service-pick";
import { AskBranch } from "../pembelian/frame";

export const metadata: Metadata = { title: "Jadwal" };
type Q = { cabang?: string; tampilan?: string; tanggal?: string; pasien?: string; aksi?: string; dokter?: string; ruang?: string; alat?: string; kolom?: string; layanan?: string };
const HEAD = { title: "Jadwal", subtitle: "Lihat dan atur janji pasien, dan cari siapa yang kosong." };
const ROSTER = ["owner", "admin_pusat", "manager"]; // Jadwal Praktik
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
    { id: "pasien", label: "Pasien", cell: (a) => <PersonCell name={a.patientName} detail={<>{a.patientMrn}<UntilTier at="t3">{[a.serviceName, withWhom(a)].filter(Boolean).join(" · ")}</UntilTier></>} href={`/jadwal/${a.id}`} /> },
    { id: "layanan", label: "Layanan", at: "t3", cell: (a) => <TwoLines main={a.serviceName} sub={withWhom(a)} />, fill: true },
    { id: "status", label: "Status", cell: (a) => <State a={a} now={p.nowMs} /> },
    { id: "aksi", label: "Aksi", numeric: true, cell: (a) => <Changes p={p} a={a} /> },
  ];
  return (
    <section aria-label={dayTitle(p.day)} className="min-w-0">
      <TableOrRows label={`Janji ${dayTitle(p.day)}`} columns={columns} rows={rows} rowKey={(a) => a.id} row={(a) => (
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
          {a.performerName && <span className="text-xs leading-4 [overflow-wrap:anywhere]">{a.performerName}</span>}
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
  if (p.kind === "choose") return <ListPage {...HEAD} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/jadwal" keep={q} ask="Cabang mana yang ingin dilihat?" about="Jadwal dibaca per cabang." /></ListPage>;
  const book = (pasien?: string) => `/jadwal/baru?${new URLSearchParams({ cabang: p.branch.id, tanggal: p.day, ...(pasien ? { pasien } : {}) })}`;
  if (p.openNew) redirect(book(p.patient?.id));
  const tz = p.branch.timezone;
  const kind = kindOf(q.kolom);
  const href = (o: Partial<Q>) => {
    const u = new URLSearchParams({ cabang: p.branch.id, tampilan: p.view, tanggal: p.day, ...(q.dokter ? { dokter: q.dokter } : {}), ...(q.ruang ? { ruang: q.ruang } : {}), ...(q.alat ? { alat: q.alat } : {}), ...(p.view === "papan" ? { ...(kind !== "petugas" ? { kolom: kind } : {}), ...(p.fits && q.layanan ? { layanan: q.layanan } : {}) } : {}), ...o });
    for (const [k, v] of [...u.entries()]) if (!v) u.delete(k);
    return `/jadwal?${u}`;
  };
  const rooms = new Map<string, string>(p.places.rooms.map((x) => [x.id, x.name]));
  const devices = new Map<string, string>(p.places.devices.map((x) => [x.id, x.name]));
  for (const a of p.cal.appointments) {
    for (const r of a.rooms) rooms.set(r.id, r.name);
    for (const d of a.devices) devices.set(d.id, d.name);
  }
  const papan = p.board && dayBoard({ board: p.board, rows: p.cal.appointments, kind, day: p.day, tz, now: new Date(p.nowMs), starts: p.fits ?? undefined });
  const closed = p.board !== null && p.board.open.length === 0;
  const month = p.day.slice(0, 7);
  const filtered = p.cal.appointments.filter((a) => p.view === "papan" ||
    (!q.dokter || a.performerId === q.dokter) && (!q.ruang || a.rooms.some((r) => r.id === q.ruang)) && (!q.alat || a.devices.some((d) => d.id === q.alat)));
  const anyFilter = Boolean(q.dokter || q.ruang || q.alat);
  const off = filtered.filter((a) => GONE.includes(a.state)).length; // in the list, and not somebody to expect
  const byDay = (d: string) => filtered.filter((a) => localDate(a.startsAt, tz) === d);
  const step = (n: number) => (p.view === "bulan" ? monthOf(p.day, n) : shift(p.day, n * (p.view === "minggu" ? 7 : 1)));
  const here = p.view === "bulan" ? month === p.today.slice(0, 7) : p.day === p.today;
  const total = p.view === "bulan" ? p.counts.filter((d) => d.date.startsWith(month)).reduce((n, d) => n + d.count, 0) : filtered.length - off;
  // the board shows everybody and every room, so the filters stay behind; another view has no columns
  const view = (v: View) => href({ tampilan: v, ...(v === "papan" ? { dokter: "", ruang: "", alat: "" } : { kolom: "", layanan: "" }) });
  const none = href({ dokter: "", ruang: "", alat: "" });
  return (
    <>
      {p.view !== "bulan" && p.days[p.days.length - 1] >= p.today && <WorklistRefresh />}
      <ListPage
        {...HEAD}
        primaryAction={p.write ? { label: "Buat Janji", href: book(), icon: <CalendarPlus /> } : undefined}
      branch={
        <>
          <DateSteps prev={href({ tanggal: step(-1) })} next={href({ tanggal: step(1) })} today={here ? undefined : href({ tanggal: p.today })} pick={p.view === "bulan" ? { by: "month", at: month, href: href({ tanggal: "TANGGAL-01" }) } : { by: "day", today: p.today, at: p.days[0], until: p.view === "minggu" ? p.days[6] : undefined, href: href({ tanggal: "TANGGAL" }) }}>
            {p.view === "minggu" ? `${dayLabel(p.days[0])} – ${dayLabel(p.days[6])}` : p.view === "bulan" ? monthTitle(month) : dayTitle(p.day)}
          </DateSteps>
          {(p.view === "bulan" ? total : filtered.length) > 0 && <span className="text-sm tabular-nums text-muted-foreground">{`${total} janji${(p.view === "hari" || p.view === "minggu") && off > 0 ? `, ${off} batal, dipindah, atau tidak datang` : ""}`}</span>}
          {/* another branch has other people and rooms: the filters do not travel */}
          <BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal" keep={{ tampilan: p.view, tanggal: p.day, kolom: p.view === "papan" && kind !== "petugas" ? kind : undefined }} />
          {p.view === "papan" ? (
            <div className="hidden @t2/page:contents">
              <FilterSelect label="Kolom" items={(Object.keys(COLUMNS) as (keyof typeof COLUMNS)[]).filter((k) => k !== "alat" || p.board!.devices.length > 0).map((k) => ({ label: COLUMNS[k], href: href({ kolom: k }), active: k === kind }))} />
              {p.write && p.services.length > 0 && <ServicePick value={p.fits ? q.layanan ?? "" : ""} services={p.services} href={href({ layanan: "LAYANAN" })} />}
            </div>
          ) : (
            <FilterSelect label="Petugas" items={[
              { label: "Semua", href: href({ dokter: "" }), active: !q.dokter },
              ...p.cal.performers.map((x) => ({ label: x.name, href: href({ dokter: x.id, ...(p.view === "bulan" ? { ruang: "", alat: "" } : {}) }), active: q.dokter === x.id })),
            ]} />
          )}
          {p.view !== "papan" && (rooms.size > 0 || devices.size > 0) && (
            <FilterSelect label="Ruang dan alat" items={[
              { label: "Semua", href: href({ ruang: "", alat: "" }), active: !q.ruang && !q.alat },
              ...[...rooms].map(([id, name]) => ({ label: name, href: href({ ruang: id, alat: "", ...(p.view === "bulan" ? { dokter: "" } : {}) }), active: q.ruang === id })),
              ...[...devices].map(([id, name]) => ({ label: name, href: href({ alat: id, ruang: "", ...(p.view === "bulan" ? { dokter: "" } : {}) }), active: q.alat === id })),
            ]} />
          )}
          {anyFilter && p.view !== "papan" && (filtered.length > 0 || p.view === "bulan") && <Link className={clear} href={none}>Hapus Filter</Link>}
          <SecondTrack end label="Tampilan" items={(Object.keys(VIEWS) as View[]).map((v) => ({ label: VIEWS[v], href: view(v), active: p.view === v }))} />
        </>
      }
      state={p.view === "bulan" ? { kind: "rows" }
        : papan ? (papan.columns.length > 0 && (!closed || filtered.length > off) ? { kind: "rows" }
          : closed ? { kind: "empty", message: "Klinik tutup pada tanggal ini.", art: <JadwalKosongScene /> }
          : kind !== "petugas" ? { kind: "empty", message: `Belum ada ${COLUMNS[kind].toLowerCase()} yang dicatat di cabang ini.` }
          : { kind: "empty", message: "Belum ada petugas yang dijadwalkan pada tanggal ini.", art: <JadwalKosongScene />, ...(ROSTER.includes(p.role) ? { action: "Isi Jadwal Praktik", actionHref: `/jadwal-staf?${new URLSearchParams({ cabang: p.branch.id, minggu: p.day })}` } : {}) })
        : p.cal.appointments.length === 0
        ? { kind: "empty", message: p.view === "minggu" ? "Belum ada janji minggu ini." : "Belum ada janji pada tanggal ini.", art: <JadwalKosongScene /> }
        : filtered.length === 0 ? { kind: "filtered-empty", message: "Tidak ada janji untuk filter ini.", clearHref: none }
        : { kind: "rows" }}
    >
      {papan ? (
        <>
          <div className="hidden min-w-0 @t2/page:block">
            <Papan b={papan} kind={kind} tz={tz} nowMs={p.nowMs} label={`Papan ${COLUMNS[kind].toLowerCase()} ${dayTitle(p.day)}`}
              book={p.write && p.day >= p.today ? (c, jam) => `/jadwal/baru?${new URLSearchParams({ cabang: p.branch.id, tanggal: p.day, jam, ...(kind === "petugas" ? { dokter: c.id } : {}), ...(p.fits && q.layanan ? { layanan: q.layanan } : {}), dari: "papan" })}` : undefined}
              out={p.write && p.day >= p.today ? (c) => `/jadwal/terdampak${c.alert || c.out ? "" : "/catat"}?${new URLSearchParams({ cabang: p.branch.id, sebab: causeValue({ kind: ({ petugas: "staff", ruang: "room", alat: "device" } as const)[kind], id: c.id }) })}` : undefined} />
          </div>
          <div className="min-w-0 @t2/page:hidden">{filtered.length > 0 ? <Day p={p} rows={byDay(p.day)} /> : <Empty message="Belum ada janji pada tanggal ini." />}</div>
        </>
      ) : p.view === "bulan" ? <Month days={p.counts} month={month} today={p.today} href={(d) => href({ tampilan: "hari", tanggal: d })} />
        : p.view === "minggu" ? <Week p={p} byDay={byDay} /> : <Day p={p} rows={byDay(p.day)} />}
      </ListPage>
    </>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Q> }) {
  return <Suspense fallback={<ListPage {...HEAD} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>;
}
