// Ringkasan Cabang (UX-21, PR-33b, 19:34): scroll summary for the manager's one branch, on the shared dashboard kit. In reading order: Perlu
// ditangani (one strip), today's numbers, Janji per jam, Besok (K15 gaps), Staf hari ini and Kas, Risiko Stok (K18, with Buat PO), Staf bulan
// ini (K19, completions), and one quiet line for what no reader gives yet; what stands beside what per page width: cells.ts. Server component:
// data in, markup out; every value leads to the records behind it (PR-33). Layout follows the container in em, never the viewport. Names are React text only. An unavailable value is said,
// never 0 or Rp0. No patient name, phone or clinical text exists in the model.
import { BranchTargetCard } from "../../../../components/dashboard/branch-target";
import { cn } from "cn";
import { CalendarDays, ChevronRight, ClipboardList } from "lucide-react";
import Link from "next/link";
import { AttentionStrip } from "../../../../components/dashboard/attention-strip";
import { ChartCard } from "../../../../components/dashboard/chart-card";
import { KpiCard, KpiGrid } from "../../../../components/dashboard/kpi-card";
import { type CellLayout, DashboardCell, DashboardGrid, DashboardHeader, DashboardPage, fillRows } from "../../../../components/dashboard/page";
import { CardNote, SectionCard, ShowMore } from "../../../../components/dashboard/section-card";
import type { ChartSeries } from "../../../../components/dashboard/series";
import { DashboardSkeleton } from "../../../../components/dashboard/skeleton";
import { DataTable } from "../../../../components/dashboard/table-card";
import { TrendChart } from "../../../../components/dashboard/trend-chart";
import { PersonName } from "../../../../components/templates/person";
import { StateView } from "../../../../components/templates/templates";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import { BlockedState, PermissionState } from "../../../../components/ui/states";
import { Notice } from "../../../../components/ui/notice";
import { buttonVariants } from "../../../../components/ui/button";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { localDate } from "../../../../modules/tax/policy";
import { day, time, when } from "../../kasir/labels";
import { signed } from "../../kasir/tutup/labels";
import { Initials } from "../peran/parts";
import { AttendanceMark, type AttendanceToday } from "../../staf/kehadiran/today";
import { cellsOf, LOADING } from "./cells";
import {
  type BranchSummary, drill, ROUTE, type GapRow, type HourRow, quantity, rupiah, type Rows, show, type StaffRow, type StockRow, type Tile,
  type Unavailable, UNAVAILABLE_COPY, utilization, type ViewState, visibleChase,
} from "./model";
import { type BranchToday, type StaffToday } from "./today";

const TITLE = "Ringkasan Cabang";
const linkCls = "inline-flex min-h-[32px] max-md:min-h-[44px] items-center self-start text-sm font-medium text-primary no-underline hover:underline";
// "Selasa, 1 Desember 2026" (dateStyle "full" zero-pads the day in id-ID: "01 Desember")
const dateFmt = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const dayLabel = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`));

// "Belum tersedia" is already on the card or line; only a reason that adds something is repeated.
const reasonOf = (r: Unavailable) => (r === "reader_pending" ? undefined : UNAVAILABLE_COPY[r]);
const LIST = 5; // rows of a list shown at once; the rest open in place, so a long list never stretches the card beside it

function Kpi({ t }: { t: Tile }) {
  return t.metric.kind === "unavailable"
    ? <KpiCard id={t.key} label={t.label} unavailable={reasonOf(t.metric.reason) ?? ""} href={t.href} />
    : <KpiCard id={t.key} label={t.label} value={show(t.metric)} href={t.href} />;
}

const rowCls = "flex min-h-9 min-w-0 items-center justify-between gap-3 rounded-md py-2 text-sm text-foreground no-underline hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-md:min-h-[44px]";
// A count inside a card: the whole row is the link to its records.
function CountRow({ t }: { t: Tile }) {
  const off = t.metric.kind === "unavailable";
  return (
    <li className="min-w-0">
      <Link href={t.href} data-metric={t.key} data-state={off ? "unavailable" : "value"}
        className={rowCls}>
        <span className="min-w-0 [overflow-wrap:anywhere]">{t.label}</span>
        <span className="inline-flex shrink-0 items-center gap-1">
          <span className={off ? "text-xs text-muted-foreground" : "tabular font-semibold"}>{show(t.metric)}</span>
          <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
        </span>
      </Link>
    </li>
  );
}
const countList = "m-0 grid min-w-0 list-none divide-y divide-border p-0";

function ListUnavailable<T>({ rows, children }: { rows: Rows<T>; children: (r: T[]) => React.ReactNode }) {
  if (rows.kind === "unavailable") return <div data-state="unavailable"><CardNote>{UNAVAILABLE_COPY[rows.reason]}.</CardNote></div>;
  return <>{children(rows.rows)}</>;
}

const SERIES: ChartSeries[] = [{ key: "janji", label: "Janji", color: 1 }, { key: "datang", label: "Datang", color: 2, dashed: true }];
const jam = (h: number) => `${String(h).padStart(2, "0")}.00`;
// The reader lists only hours that have an appointment, from the whole day's book, so an hour it leaves out is a measured zero. The axis
// covers 08.00–17.00 and widens to the book.
function hourAxis(rows: HourRow[]) {
  const by = new Map(rows.map((r) => [r.hour, r]));
  const from = Math.min(8, ...by.keys()), to = Math.max(17, ...by.keys());
  return Array.from({ length: to - from + 1 }, (_, i) => ({ label: jam(from + i), janji: by.get(from + i)?.booked ?? 0, datang: by.get(from + i)?.arrived ?? 0 }));
}
function hourFinding(rows: HourRow[]) {
  if (rows.length === 1) return `${quantity(rows[0].booked)} janji, pukul ${jam(rows[0].hour)}`;
  const top = Math.max(...rows.map((r) => r.booked));
  const at = rows.filter((r) => r.booked === top).map((r) => jam(r.hour));
  return at.length > 2 ? `Janji per jam, paling banyak ${quantity(top)}` : `Janji terbanyak pukul ${at.join(" dan ")}`;
}

const booked = (rows: Rows<HourRow>) => (rows.kind === "rows" ? rows.rows.filter((r) => r.booked > 0) : []);
function Hours({ rows }: { rows: Rows<HourRow> }) {
  const list = booked(rows);
  if (list.length === 0) {
    return (
      <SectionCard id="jam" title="Janji per jam" description="Hari ini, menurut jam mulai">
        <ListUnavailable rows={rows}>{() => <CardNote>Belum ada janji hari ini.</CardNote>}</ListUnavailable>
      </SectionCard>
    );
  }
  const title = hourFinding(list);
  return (
    <ChartCard kind="bar" id="jam" title={title} description="Jumlah janji hari ini, menurut jam mulai" series={SERIES}
      table={{
        caption: "Janji per jam hari ini",
        columns: [{ id: "jam", label: "Jam" }, { id: "janji", label: "Janji", numeric: true }, { id: "datang", label: "Datang", numeric: true }],
        rows: list.map((h) => ({ key: String(h.hour), cells: { jam: jam(h.hour), janji: quantity(h.booked), datang: quantity(h.arrived) } })),
      }}>
      <TrendChart kind="bar" series={SERIES} data={hourAxis(list)} format="jumlah" label={`Janji per jam hari ini. ${title}.`} />
    </ChartCard>
  );
}

const gapCells = (g: GapRow) => {
  const u = utilization(g);
  return u.kind === "ok"
    ? { util: `${u.percent}%`, open: `${quantity(u.openMin)} dari ${quantity(g.rosteredMin)}` }
    : { util: UNAVAILABLE_COPY[u.reason], open: "-" };
};

const k19Text = (s: StaffRow) => {
  if (s.k19 === null) return "-";
  if (s.k19.kind === "unavailable") return UNAVAILABLE_COPY[s.k19.reason];
  return `${rupiah(s.k19.closing)} dari ${rupiah(s.k19.target)}`;
};

function Gaps({ caption, rows }: { caption: string; rows: readonly GapRow[] }) {
  return (
    <DataTable
      caption={caption}
      from="22em"
      columns={[{ id: "nama", label: "Tenaga" }, { id: "util", label: "Utilisasi", numeric: true }, { id: "open", label: "Menit belum terisi", numeric: true }]}
      rows={rows.map((g) => ({ key: g.staffId, cells: { nama: g.name, ...gapCells(g) } }))}
    />
  );
}

function Tomorrow({ s }: { s: BranchSummary }) {
  const d = drill(s.today);
  return (
    <SectionCard id="besok" title="Besok" description={dayLabel(s.tomorrow)} link={{ label: "Buka Jadwal Besok", href: d.tomorrow }}>
      <ul aria-label="Besok" className={countList}>{s.tomorrowTiles.map((t) => <CountRow key={t.key} t={t} />)}</ul>
      <ListUnavailable rows={s.gaps}>
        {(r) => (r.length === 0 ? <CardNote>Tidak ada celah jadwal besok.</CardNote> : (
          <>
            <Gaps caption="Celah jadwal besok per tenaga" rows={r.slice(0, LIST)} />
            {r.length > LIST && <ShowMore n={r.length - LIST}><Gaps caption="Celah jadwal besok per tenaga, lanjutan" rows={r.slice(LIST)} /></ShowMore>}
          </>
        ))}
      </ListUnavailable>
      <Link className={`${linkCls} mt-auto`} href={d.leave}>Buka Jadwal Praktik</Link>
    </SectionCard>
  );
}

function BelowRows({ label, rows, d }: { label: string; rows: readonly StockRow[]; d: ReturnType<typeof drill> }) {
  return (
    <ul aria-label={label} className="m-0 grid list-none divide-y divide-border p-0">
      {rows.map((i) => (
        <li key={i.itemId} data-item={i.itemId} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 py-1.5">
          <div className="grid min-w-0 flex-[1_1_10em]">
            <Link href={d.item(i.itemId)} className="inline-flex min-h-8 items-center text-sm font-medium text-foreground no-underline hover:underline max-md:min-h-[44px] [overflow-wrap:anywhere]">{i.name}</Link>
            <span className="text-xs text-muted-foreground">Sisa {quantity(i.onHand)} {i.unit} · minimum {quantity(i.minQty)} {i.unit}</span>
          </div>
          <Link href={d.reorderLow} className={linkCls} aria-label={`Buat PO untuk ${i.name}`}>Buat PO</Link>
        </li>
      ))}
    </ul>
  );
}

function Stock({ s }: { s: BranchSummary }) {
  const d = drill(s.today);
  return (
    <SectionCard id="stok" title="Risiko stok" link={{ label: "Buka Stok", href: d.expiring }}>
      {/* in a card across the page the counts and the items stand beside each other, so a number stays near its label */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-4 @min-[36em]:grid-cols-2">
      <ul aria-label="Risiko stok" className={`${countList} content-start`}>{s.stockTiles.map((t) => <CountRow key={t.key} t={t} />)}</ul>
      <div className="grid min-w-0 content-start gap-1 border-t border-border pt-3 @min-[36em]:border-t-0 @min-[36em]:pt-2">
        <h3 className="m-0 text-sm font-semibold text-foreground">Di bawah minimum</h3>
        <ListUnavailable rows={s.below}>
          {(r) => (r.length === 0 ? <CardNote>Tidak ada item di bawah minimum.</CardNote> : (
            <>
              <BelowRows label="Di bawah minimum" rows={r.slice(0, LIST)} d={d} />
              {r.length > LIST && <ShowMore n={r.length - LIST}><BelowRows label="Di bawah minimum, lanjutan" rows={r.slice(LIST)} d={d} /></ShowMore>}
            </>
          ))}
        </ListUnavailable>
      </div>
      </div>
    </SectionCard>
  );
}

// Who has a target comes first, so the rows shown at once hold every figure of the last column; else the reader's order (by name).
const byTarget = (rows: readonly StaffRow[]) => [...rows.filter((x) => x.k19 !== null), ...rows.filter((x) => x.k19 === null)];
function StaffTable({ caption, rows }: { caption: string; rows: readonly StaffRow[] }) {
  return (
    <DataTable
      caption={caption}
      from="40em"
      columns={[{ id: "nama", label: "Nama dan peran" }, { id: "selesai", label: "Layanan selesai", numeric: true }, { id: "k19", label: "Target BC", numeric: true }]}
      rows={rows.map((x) => ({ key: x.staffId, cells: { nama: <span className="flex min-w-0 items-center gap-3"><Initials name={x.name} staffId={x.staffId} /><span className="grid min-w-0"><span><PersonName name={x.name} role={ROLE_LABEL[x.role]} /></span> <span className="text-xs font-normal text-muted-foreground">{ROLE_LABEL[x.role]}</span></span></span>, selesai: show(x.completions), k19: k19Text(x) } }))}
    />
  );
}

function Staff({ s }: { s: BranchSummary }) {
  const d = drill(s.today);
  return (
    <SectionCard id="staf" title="Staf bulan ini" description="Dihitung dari semua cabang tempat staf bekerja." link={d.staff ? { label: "Target & Scorecard", href: d.staff } : undefined}>
      <ListUnavailable rows={s.staff}>
        {(r) => (r.length === 0 ? <CardNote>Belum ada staf bertugas bulan ini.</CardNote> : (
          <>
            <StaffTable caption="Staf cabang bulan ini" rows={byTarget(r).slice(0, LIST)} />
            {r.length > LIST && <ShowMore n={r.length - LIST}><StaffTable caption="Staf cabang bulan ini, lanjutan" rows={byTarget(r).slice(LIST)} /></ShowMore>}
          </>
        ))}
      </ListUnavailable>
    </SectionCard>
  );
}

const jamKerja = (h: StaffToday["hours"]) => h.map((x) => `${x.starts}–${x.ends}`.replaceAll(":", ".")).join(", ");
// Who works here today; someone away keeps a row that says only that (the kind of leave and its reason stay in Jadwal Staf).
function StaffRows({ label, rows, away, came, out }: { label: string; rows: readonly StaffToday[]; away?: boolean; out?: Record<string, string>; came?: AttendanceToday["by"] }) {
  return (
    <ul aria-label={label} className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
      {rows.map((p) => (
        <li key={p.staffId} data-staff={p.staffId} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 text-sm first:pt-0 last:pb-0">
          <span className="flex min-w-0 flex-[1_1_10em] items-center gap-3">
            <Initials name={p.name} staffId={p.staffId} />
            <span className="grid min-w-0 [overflow-wrap:anywhere]">
              <span className="font-medium text-foreground"><PersonName name={p.name} role={p.roles.length > 0 ? ROLE_LABEL[p.roles[0]] : undefined} /></span>
              {p.roles.length > 0 && <span className="text-xs text-muted-foreground">{p.roles.map((r) => ROLE_LABEL[r]).join(", ")}</span>}
            </span>
          </span>
          {away ? <StatusBadge tone="warning">Tidak hadir</StatusBadge> : <span className="tabular grid justify-items-end gap-1 text-muted-foreground">{jamKerja(p.hours)}{out?.[p.staffId] ? <StatusBadge tone="warning">{`Tidak bisa bertugas ${out[p.staffId]}`}</StatusBadge> : <AttendanceMark of={came?.[p.staffId]} />}</span>}
        </li>
      ))}
    </ul>
  );
}
function StaffOnDuty({ staff: { present: rostered, absent, href }, attendance: a, out }: { staff: BranchToday["staff"]; out?: Record<string, string>; attendance?: AttendanceToday }) {
  const present = out ? [...rostered].sort((x, y) => Number(Boolean(out[y.staffId])) - Number(Boolean(out[x.staffId]))) : rostered; // who had to stop stands first
  return (
    <SectionCard id="staf-hari-ini" title="Staf hari ini" link={a ? { label: "Buka Kehadiran", href: a.href } : { label: "Buka Jadwal Praktik", href }}>
      {present.length + absent.length === 0 ? <CardNote>Belum ada staf terjadwal hari ini.</CardNote> : (
        <div className="grid min-w-0 gap-1">
          {present.length > 0 && <StaffRows label="Bertugas hari ini" rows={present.slice(0, LIST)} out={out} came={a?.by} />}
          {present.length > LIST && <ShowMore n={present.length - LIST}><StaffRows label="Bertugas hari ini, lanjutan" rows={present.slice(LIST)} out={out} came={a?.by} /></ShowMore>}
          {absent.length > 0 && <StaffRows label="Tidak hadir hari ini" rows={absent} away />}
        </div>
      )}
    </SectionCard>
  );
}

// The cash drawer: an open shift shows its opening float only, never the system amount (the cashier counts first).
function Cash({ cash, today, tz }: { tz: string; cash: BranchToday["cash"]; today: string }) {
  const { open, waiting, recount, last } = cash;
  const links = [
    ...(waiting.n > 0 ? [{ href: waiting.href, text: `${quantity(waiting.n)} shift menunggu persetujuan` }] : []),
    ...(recount.n > 0 ? [{ href: recount.href, text: `${quantity(recount.n)} shift perlu dihitung ulang` }] : []),
    ...(last ? [{ href: `/kasir/tutup/${last.id}`, text: `Tutup terakhir ${last.cashier}, ${day(last.closedAt, tz)}: ${last.variance === 0 ? "tidak ada selisih" : signed(last.variance).replace("Selisih", "selisih")}` }] : []),
  ];
  return (
    <SectionCard id="kas" title="Kas" link={{ label: "Lihat Shift Kasir", href: cash.href }}>
      {open.length === 0 ? <CardNote>Belum ada shift kasir yang dibuka.</CardNote> : (
        <ul aria-label="Shift terbuka" className="m-0 grid min-w-0 list-none gap-1 p-0">
          {open.map((s) => (
            <li key={s.id} className="tabular min-w-0 text-sm text-foreground [overflow-wrap:anywhere]">
              {/* a shift left open since an earlier day says its date */}
              {`Shift ${s.cashier} dibuka ${localDate(new Date(s.openedAt), tz) === today ? time(s.openedAt, tz) : when(s.openedAt, tz)} · modal awal ${rupiah(s.openingFloat)}`}
            </li>
          ))}
        </ul>
      )}
      {links.length > 0 && (
        <ul aria-label="Tutup shift" className={countList}>
          {links.map((l) => (
            <li key={l.href} className="min-w-0">
              <Link href={l.href} className={rowCls}>
                <span className="tabular min-w-0 [overflow-wrap:anywhere]">{l.text}</span><ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

function Summary({ s, now }: { s: BranchSummary; now?: BranchToday }) {
  const at = cellsOf({ chart: booked(s.hours).length > 0, now: Boolean(now) });
  // without the staff and cash block its neighbour takes the room
  const all: { key: string; cell: CellLayout; body: React.ReactNode }[] = [
    { key: "jam", cell: at.hours, body: <Hours rows={s.hours} /> },
    { key: "besok", cell: at.tomorrow, body: <Tomorrow s={s} /> },
    { key: "kini", cell: at.today, body: now && <><StaffOnDuty staff={now.staff} attendance={now.attendance} out={now.outages?.since} /><Cash tz={now.tz} cash={now.cash} today={now.today} /></> },
    { key: "stok", cell: at.stock, body: <Stock s={s} /> },
    { key: "bulan", cell: at.month, body: <Staff s={s} /> },
  ];
  const cells = fillRows(all.filter((c) => c.body).map(({ cell, ...c }) => ({ ...c, ...cell })));
  return (
    <>
      <AttentionStrip items={visibleChase(s).map((t) => (t.metric.kind === "unavailable"
        ? { key: t.key, label: t.label.charAt(0).toUpperCase() + t.label.slice(1), unavailable: UNAVAILABLE_COPY[t.metric.reason] }
        : { key: t.key, count: show(t.metric), label: t.label, href: t.href }))} />
      {now?.rosterEnds && <Notice tone="todo" action={<Link href={now.rosterEnds.href} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Isi Jadwal</Link>}>{now.rosterEnds.text}</Notice>}
      <KpiGrid label="Hari ini" cols={6}>{s.todayTiles.map((t) => <Kpi key={t.key} t={t} />)}</KpiGrid>
      <BranchTargetCard data={now?.target} one />
      <DashboardGrid>{cells.map(({ key, body, ...cell }) => <DashboardCell key={key} {...cell}>{body}</DashboardCell>)}</DashboardGrid>
    </>
  );
}

function Header({ s, act }: { s?: BranchSummary; act?: boolean }) {
  return (
    <DashboardHeader
      title={TITLE}
      scope={s ? `${s.branch.name} · ${dayLabel(s.today)}` : undefined}
      actions={s && act ? [{ label: "Rekap Harian", href: "/kasir/rekap", icon: ClipboardList }, { label: "Buka Hari Ini", href: drill(s.today).today, icon: CalendarDays }] : []}
    />
  );
}

export function BranchSummaryView({ state }: { state: ViewState }) {
  switch (state.kind) {
    case "loading":
      return <DashboardSkeleton as="main" title={TITLE} kpis={6} short strip cells={LOADING} />;
    case "permission":
      return <DashboardPage><Header /><PermissionState object="Ringkasan Cabang" page="/ringkasan/cabang" /></DashboardPage>;
    case "no-branch":
      return <DashboardPage><Header /><BlockedState reason="Belum ada cabang aktif" unblock="Pilih cabang di Saya › Ganti Cabang" /></DashboardPage>;
    case "error":
      return (
        <DashboardPage>
          <Header />
          <StateView state={{ kind: "error", message: "Ringkasan cabang belum bisa dimuat.", retryHref: ROUTE }} />
        </DashboardPage>
      );
    case "empty":
      return (
        <DashboardPage>
          <Header s={state.summary} />
          <StateView state={{ kind: "empty", message: "Belum ada aktivitas di cabang ini." }} />
        </DashboardPage>
      );
    case "ok":
      return <DashboardPage><Header s={state.summary} act /><Summary s={state.summary} now={state.now} /></DashboardPage>;
  }
}
