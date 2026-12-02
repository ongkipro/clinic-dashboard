// Ringkasan Cabang (UX-21, PR-33b, 19:34): scroll summary for the manager's one branch, top → bottom: Perlu Ditangani (chase
// list), Hari Ini (counts and per hour), Besok (K15 gaps, leave conflicts), Risiko Stok (K18, with Buat PO), Staf (K19, K17,
// completions). Server component: data in, markup out; every value is a link to the records behind it (PR-33). Compact 390
// stacks tiles and shows cards; ≥ 700 px shows tables; ≥ 1180 px sets tiles four across. Names are React text only.
// An unavailable value reads "Belum tersedia" (never 0 or Rp0). No patient name, phone or clinical text exists in the model.
import { cn } from "cn";
import Link from "next/link";
import { PageTitle, ReportTable } from "../../../../components/templates/templates";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import { LinkTabs } from "../../../../components/ui/link-tabs";
import { BlockedState, LoadingList, PermissionState } from "../../../../components/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../../components/ui/table";
import {
  type BranchSummary, filterHref, type Filter, type GapRow, quantity, rupiah, type Rows, show, type StaffRow, type Tile, UNAVAILABLE_COPY,
  utilization, type ViewState, visibleChase, drill,
} from "./model";

const TITLE = "Ringkasan Cabang";
const linkCls = "inline-flex min-h-[32px] max-md:min-h-[44px] items-center self-start text-sm font-medium text-primary no-underline hover:underline";
const muted = "m-0 text-xs text-muted-foreground";
// "Selasa, 1 Desember 2026" (dateStyle "full" zero-pads the day in id-ID: "01 Desember")
const dateFmt = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const dayLabel = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`));

function Root({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-6">{children}</main>;
}

type Col = { id: string; label: string; numeric?: boolean };
function StaffTable({ caption, empty, columns, rows }: { caption: string; empty: string; columns: [Col, ...Col[]]; rows: Record<string, string>[] }) {
  if (rows.length === 0) return <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm text-muted-foreground shadow-xs">{empty}</p>;
  return (
    <div className="@container grid min-w-0">
      <div tabIndex={0} role="region" aria-label={caption} className="hidden min-w-0 overflow-hidden rounded-[var(--radius-group)] border border-border bg-card shadow-xs focus-visible:outline-2 focus-visible:outline-ring @min-[64em]:block">
        <Table>
          <caption className="sr-only">{caption}</caption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {columns.map((c) => (
                <TableHead key={c.id} scope="col" className={cn(c.numeric && "text-right")}>{c.label}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={i}>
                {columns.map((c, j) => (j === 0
                  ? <th key={c.id} scope="row" className="px-3 py-2.5 text-left text-sm font-medium text-foreground">{r[c.id]}</th>
                  : <TableCell key={c.id} className={cn(c.numeric && "tabular text-right")}>{r[c.id]}</TableCell>))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul aria-label={caption} className="m-0 grid list-none gap-2.5 p-0 @min-[64em]:hidden">
        {rows.map((r, i) => (
          <li key={i} className="grid gap-2 rounded-[var(--radius-group)] border border-border bg-card p-3.5 shadow-xs">
            <p className="m-0 text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{r[columns[0].id]}</p>
            <dl className="m-0 grid gap-y-1">
              {columns.slice(1).map((c) => (
                <div key={c.id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                  <dt className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{c.label}</dt>
                  <dd className={cn("m-0 min-w-0 text-right text-sm [overflow-wrap:anywhere]", c.numeric && "tabular")}>{r[c.id]}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Section({ id, title, children, action }: { id: string; title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="grid min-w-0 gap-3 scroll-mt-20">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
        <h2 id={`${id}-h`} className="m-0 text-base font-semibold text-foreground">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

// One KPI tile = one link (PR-33 drill-down). Unavailable uses a quiet dashed surface so it
// never visually overpowers live operational metrics.
export function TileLink({ t }: { t: Tile }) {
  const off = t.metric.kind === "unavailable";
  return (
    <li className="min-w-0">
      <Link
        href={t.href}
        data-metric={t.key}
        data-state={off ? "unavailable" : "value"}
        className={cn(
          "grid min-h-full min-w-0 content-between gap-1.5 rounded-[var(--radius-group)] border p-3.5 no-underline transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          off
            ? "border-dashed border-border bg-muted/30 text-muted-foreground hover:bg-muted/60"
            : "border-border bg-card text-foreground shadow-xs hover:border-primary/40 hover:bg-muted/30",
        )}
      >
        <span className="text-xs font-medium text-muted-foreground [overflow-wrap:anywhere]">{t.label}</span>
        <span className={cn("[overflow-wrap:anywhere]", off ? "text-xs font-medium text-muted-foreground" : "tabular text-2xl font-bold leading-8 tracking-tight text-foreground")}>
          {show(t.metric)}
        </span>
      </Link>
    </li>
  );
}

function Tiles({ label, items }: { label: string; items: Tile[] }) {
  return (
    <ul aria-label={label} className="m-0 grid min-w-0 list-none grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3 p-0 min-[1180px]:grid-cols-4">
      {items.map((t) => <TileLink key={t.key} t={t} />)}
    </ul>
  );
}

function ListUnavailable<T>({ rows, children }: { rows: Rows<T>; children: (r: T[]) => React.ReactNode }) {
  if (rows.kind === "unavailable") {
    return <p role="status" data-state="unavailable" className="m-0 rounded-[var(--radius-group)] border border-dashed border-border bg-muted/30 p-3.5 text-xs text-muted-foreground">{UNAVAILABLE_COPY[rows.reason]}.</p>;
  }
  return <>{children(rows.rows)}</>;
}

const gapCells = (g: GapRow) => {
  const u = utilization(g);
  return u.kind === "ok"
    ? { util: `${u.percent}%`, open: `${quantity(u.openMin)} menit` }
    : { util: UNAVAILABLE_COPY[u.reason], open: UNAVAILABLE_COPY[u.reason] };
};

const k19Text = (s: StaffRow) => {
  if (s.k19 === null) return "—";
  if (s.k19.kind === "unavailable") return UNAVAILABLE_COPY[s.k19.reason];
  return `${rupiah(s.k19.closing)} dari ${rupiah(s.k19.target)}`;
};

function Summary({ s, filter }: { s: BranchSummary; filter: Filter }) {
  const chase = visibleChase(s);
  const d = drill(s.today);
  return (
    <>
      <LinkTabs
        label="Tampilan"
        ariaCurrent="true"
        items={[
          { label: "Semua", href: filterHref("semua"), active: filter === "semua" },
          { label: "Perlu Ditangani", href: filterHref("perlu"), active: filter === "perlu" },
        ]}
      />
      {chase.length > 0 && (
        <Section id="perlu" title="Perlu Ditangani">
          <Tiles label="Perlu Ditangani" items={chase} />
        </Section>
      )}
      {filter === "semua" && (
        <>
          <Section id="hari-ini" title="Hari Ini" action={<Link className={linkCls} href={d.today}>Buka Hari Ini</Link>}>
            <Tiles label="Hari ini" items={s.todayTiles} />
            <ListUnavailable rows={s.hours}>
              {(r) => (
                <ReportTable
                  caption="Janji per jam hari ini"
                  empty="Belum ada janji hari ini."
                  columns={[{ id: "jam", label: "Jam" }, { id: "janji", label: "Janji", numeric: true }, { id: "datang", label: "Datang", numeric: true }]}
                  rows={r.map((h) => ({ jam: `${String(h.hour).padStart(2, "0")}.00`, janji: quantity(h.booked), datang: quantity(h.arrived) }))}
                />
              )}
            </ListUnavailable>
          </Section>
          <Section id="besok" title={`Besok · ${dayLabel(s.tomorrow)}`} action={<Link className={linkCls} href={d.tomorrow}>Buka Jadwal Besok</Link>}>
            <Tiles label="Besok" items={s.tomorrowTiles} />
            <ListUnavailable rows={s.gaps}>
              {(r) => (
                <ReportTable
                  caption="Celah jadwal besok per tenaga"
                  empty="Tidak ada celah jadwal besok."
                  columns={[{ id: "nama", label: "Tenaga" }, { id: "util", label: "Utilisasi", numeric: true }, { id: "open", label: "Belum terisi", numeric: true },
                    { id: "cap", label: "Jadwal besok", numeric: true }]}
                  rows={r.map((g) => ({ nama: g.name, ...gapCells(g), cap: `${quantity(g.rosteredMin)} menit` }))}
                />
              )}
            </ListUnavailable>
          </Section>
          <Section id="stok" title="Risiko Stok" action={<Link className={linkCls} href={d.expiring}>Buka Stok</Link>}>
            <Tiles label="Risiko stok" items={s.stockTiles} />
            <ListUnavailable rows={s.below}>
              {(r) =>
                r.length === 0 ? (
                  <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card p-4 text-[var(--label-2)] shadow-xs">Tidak ada item di bawah minimum.</p>
                ) : (
                  <ul aria-label="Di bawah minimum" className="m-0 grid list-none overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0 shadow-xs">
                    {r.map((i) => (
                      <li key={i.itemId} data-item={i.itemId} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-[var(--separator)] px-4 py-2 last:border-b-0 [border-bottom-width:0.5px]">
                        <div className="grid min-w-0 gap-0.5">
                          <Link href={d.item(i.itemId)} className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--label)] [overflow-wrap:anywhere]">{i.name}</Link>
                          <span className={muted}>Sisa {quantity(i.onHand)} {i.unit} · minimum {quantity(i.minQty)} {i.unit}</span>
                        </div>
                        <Link href={d.reorder} className={linkCls} aria-label={`Buat PO untuk ${i.name}`}>Buat PO</Link>
                      </li>
                    ))}
                  </ul>
                )
              }
            </ListUnavailable>
          </Section>
          <Section id="staf" title="Staf bulan ini" action={d.staff ? <Link className={linkCls} href={d.staff}>Target & Scorecard</Link> : undefined}>
            <ListUnavailable rows={s.staff}>
              {(r) => (
                <StaffTable
                  caption="Staf cabang bulan ini"
                  empty="Belum ada staf bertugas bulan ini."
                  columns={[
                    { id: "nama", label: "Nama" }, { id: "peran", label: "Peran" }, { id: "selesai", label: "Layanan selesai", numeric: true },
                    { id: "k19", label: "Target BC (K19)", numeric: true }, { id: "k17", label: "Komisi terutang (K17)", numeric: true },
                  ]}
                  rows={r.map((x) => ({ nama: x.name, peran: ROLE_LABEL[x.role], selesai: show(x.completions), k19: k19Text(x), k17: show(x.k17) }))}
                />
              )}
            </ListUnavailable>
          </Section>
        </>
      )}
    </>
  );
}

function Header({ s }: { s?: BranchSummary }) {
  return <PageTitle title={TITLE} subtitle={s ? `${s.branch.name} · ${dayLabel(s.today)}` : undefined} />;
}

export function BranchSummaryView({ state }: { state: ViewState }) {
  switch (state.kind) {
    case "loading":
      return <Root><Header /><LoadingList rows={4} label="Memuat Ringkasan Cabang" /></Root>;
    case "permission":
      return <Root><Header /><PermissionState object="Ringkasan Cabang" /></Root>;
    case "no-branch":
      return <Root><Header /><BlockedState reason="Belum ada cabang aktif" unblock="Pilih cabang di Saya › Ganti Cabang" /></Root>;
    case "error":
      return (
        <Root>
          <Header />
          <div role="alert" className="grid gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
            <p className="m-0 text-[var(--danger)]">Ringkasan cabang belum bisa dimuat.</p>
            <Link href={filterHref("semua")} className={linkCls}>Coba Lagi</Link>
          </div>
        </Root>
      );
    case "empty":
      return (
        <Root>
          <Header s={state.summary} />
          <div role="status" className="grid gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
            <p className="m-0 text-[var(--label-2)]">Belum ada aktivitas di cabang ini.</p>
            <Link href={drill(state.summary.today).today} className={linkCls}>Buka Hari Ini</Link>
          </div>
        </Root>
      );
    case "filtered-empty":
      return (
        <Root>
          <Header s={state.summary} />
          <div role="status" className="grid gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
            <p className="m-0 text-[var(--label-2)]">Tidak ada yang perlu ditangani untuk filter ini.</p>
            <Link href={filterHref("semua")} className={linkCls}>Hapus Filter</Link>
          </div>
        </Root>
      );
    case "ok":
      return <Root><Header s={state.summary} /><Summary s={state.summary} filter={state.filter} /></Root>;
  }
}
