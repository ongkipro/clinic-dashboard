// Laporan report frame (UX-38, PR-95, 19 §2.13): filter bar (periode, cabang) → KPI header (each value with its basis and a link to its
// Kamus KPI definition) → table (cards on compact, table from 700 px) → Unduh (role-gated: omitted when the role may not export) and
// "Terakhir dibuat". Exactly one state at a time: loading / permission / blocked / error / empty / filtered-empty / ok. A metric the
// reader cannot give renders "Belum tersedia" / "Belum ada data", never 0 or Rp0. Server component; rows hold codes, counts, money and
// staff or item names only — never patient names or clinical text (pseudonymous patient keys only where a report ranks patients).
import { cn } from "cn";
import { BookOpen, ChevronRight, Download } from "lucide-react";
import Link from "next/link";
import { PageTitle } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { FormDateRangePicker } from "../../../../components/ui/form-date";
import { LinkTabs } from "../../../../components/ui/link-tabs";
import { BlockedState, LoadingList, PermissionState } from "../../../../components/ui/states";
import { Table as UiTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../../components/ui/table";
import { BY_ID, definitionHref, type KpiId } from "../../../../modules/reporting/reports/dictionary";
import { type Metric, show } from "../../../../modules/reporting/reports/metrics";

export type Chip = { label: string; href: string; active?: boolean };
export type ReportKpi = { id: KpiId; label?: string; metric: Metric; basis: string };
export type Cell = string | Metric;
export type ReportTableData = { caption: string; columns: { id: string; label: string; numeric?: boolean }[]; rows: Record<string, Cell>[] };
export type ReportProps = {
  title: string;
  // range: the free period control (FormDateRangePicker → ?dari=&sampai=, F1-02); `keep` carries the branch through the GET form
  period: { label: string; chips: Chip[]; range?: { action: string; from: string; to: string; max: string; keep?: Record<string, string> } };
  branches?: Chip[]; // tenant-wide roles; a branch role sees its branch only
  generatedAt?: string; // ISO; "Terakhir dibuat"
  exportHref?: string; // role-gated by the page
  kpis: ReportKpi[];
  table?: ReportTableData;
  more?: ReportTableData[]; // breakdowns of the KPI answers (per branch / per method), under the main table
  links?: { label: string; href: string }[]; // drill-downs to the pages that list what is counted
  clearHref: string;
};
export type ReportState =
  | { kind: "loading" }
  | { kind: "permission"; object: string }
  | { kind: "blocked"; reason: string; unblock: string }
  | { kind: "error"; retryHref: string }
  | { kind: "empty" }
  | { kind: "filtered-empty" }
  | { kind: "ok" };

const at = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const cell = (c: Cell) => (typeof c === "string" ? c : show(c));
const off = (c: Cell) => typeof c !== "string" && c.kind === "unavailable";

function Chips({ label, items }: { label: string; items: Chip[] }) {
  return <LinkTabs label={label} items={items} ariaCurrent="true" />;
}

// KPI header: value, basis, and "Definisi" → Kamus KPI anchor (Scenario PR-95: the definition of churn opens its dictionary entry).
export function KpiHeader({ items }: { items: ReportKpi[] }) {
  return (
    // auto-fill (not auto-fit): a report with one or two KPIs keeps tile-sized cards instead of one card across the whole width (R2 066);
    // 12 rem lets five tiles share one row at 1440 (R2 062)
    <ul aria-label="Angka utama" className="m-0 grid min-w-0 list-none grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] gap-3 p-0">
      {items.map((k) => {
        const name = k.label ?? BY_ID.get(k.id)!.label;
        const u = k.metric.kind === "unavailable";
        return (
          <li
            key={k.id + name}
            data-kpi={k.id}
            data-state={u ? "unavailable" : "value"}
            className="grid min-w-0 content-between gap-1.5 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs"
          >
            <div className="grid gap-1">
              <span className="text-xs font-medium text-muted-foreground [overflow-wrap:anywhere]">{name}</span>
              <span className={cn("[overflow-wrap:anywhere]", u ? "text-sm font-medium text-muted-foreground" : "tabular text-2xl font-bold leading-tight tracking-tight text-foreground")}>{show(k.metric)}</span>
              <span className="text-xs text-muted-foreground">{k.basis}</span>
            </div>
            {/* H-09 (WCAG 2.5.3): the accessible name starts with the visible word "Definisi"; the KPI name and code follow for screen readers.
                The code stays out of the visible text (codes live in the Kamus KPI entry). */}
            <Link href={definitionHref(k.id)} className="inline-flex min-h-[var(--target)] items-center gap-1.5 self-start text-xs font-semibold text-primary no-underline hover:underline" aria-label={`Definisi ${name} (${k.id})`}>
              <BookOpen aria-hidden="true" className="size-3.5" /> Definisi
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Table({ t }: { t: ReportTableData }) {
  const [first, ...rest] = t.columns;
  return (
    <section aria-label={t.caption} className="@container grid min-w-0 gap-3">
      <div tabIndex={0} role="region" aria-label={t.caption} className="hidden min-w-0 overflow-hidden rounded-[var(--radius-group)] border border-border bg-card shadow-xs focus-visible:outline-2 focus-visible:outline-ring @min-[48em]:block">
        <UiTable>
          <caption className="sr-only">{t.caption}</caption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {t.columns.map((c) => <TableHead key={c.id} scope="col" className={cn(c.numeric && "text-right")}>{c.label}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {t.rows.map((r, i) => (
              <TableRow key={i}>
                <th scope="row" className="px-3 py-2.5 text-left text-sm font-medium text-foreground [overflow-wrap:anywhere]">{cell(r[first.id])}</th>
                {rest.map((c) => (
                  <TableCell key={c.id} data-state={off(r[c.id]) ? "unavailable" : undefined} className={cn(c.numeric && "tabular text-right", off(r[c.id]) && "text-muted-foreground")}>{cell(r[c.id])}</TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </UiTable>
      </div>
      <ul aria-label={t.caption} className="m-0 grid list-none gap-2.5 p-0 @min-[48em]:hidden">
        {t.rows.map((r, i) => (
          <li key={i} className="grid gap-2 rounded-[var(--radius-group)] border border-border bg-card p-3.5 shadow-xs">
            <p className="m-0 text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{cell(r[first.id])}</p>
            <dl className="m-0 grid gap-y-1">
              {rest.map((c) => (
                <div key={c.id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                  <dt className="min-w-0 text-xs text-muted-foreground">{c.label}</dt>
                  <dd className={cn("m-0 min-w-0 text-right text-sm [overflow-wrap:anywhere]", c.numeric && "tabular", off(r[c.id]) && "text-muted-foreground")}>{cell(r[c.id])}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ReportView({ props: p, state }: { props: ReportProps; state: ReportState }) {
  const root = "mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4";
  // No access: the title and the message only; no filter, export or data (NAV-1).
  if (state.kind === "permission") return <main className={root}><PageTitle title={p.title} /><PermissionState object={state.object} /></main>;
  return (
    <main className={root}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <PageTitle title={p.title} />
        {state.kind === "ok" && p.exportHref && (
          // A plain link, never next/link: the CSV route writes an export audit row, so it must not be prefetched.
          <a href={p.exportHref} download className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>
            <Download aria-hidden="true" className="size-4 text-muted-foreground" /> Unduh
          </a>
        )}
      </div>
      <p className="m-0 text-sm text-muted-foreground">
        Periode {p.period.label}
        {p.generatedAt && <> · Terakhir dibuat <time dateTime={p.generatedAt}>{at.format(new Date(p.generatedAt))}</time></>}
      </p>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Chips label="Periode" items={p.period.chips} />
        {p.branches && p.branches.length > 0 && <Chips label="Cabang" items={p.branches} />}
      </div>
      {p.period.range && (
        <form method="get" action={p.period.range.action} aria-label="Pilih rentang periode" className="flex min-w-0 flex-wrap items-end gap-2">
          {Object.entries(p.period.range.keep ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <label className="grid w-full min-w-0 max-w-[22rem] content-start gap-1.5 text-sm font-medium">
            Rentang tanggal
            <FormDateRangePicker defaultFrom={p.period.range.from} defaultTo={p.period.range.to} max={p.period.range.max} />
          </label>
          <button type="submit" className={buttonVariants({ variant: "secondary", size: "default" })}>Terapkan</button>
        </form>
      )}
      {state.kind === "loading" && <LoadingList rows={4} label={`Memuat ${p.title}`} />}
      {state.kind === "blocked" && <BlockedState reason={state.reason} unblock={state.unblock} />}
      {state.kind === "error" && (
        <div role="alert" className="grid justify-items-start gap-3 rounded-[var(--radius-group)] border border-destructive/30 bg-danger-soft/55 p-4 shadow-xs">
          <p className="m-0 text-sm font-medium text-destructive">Laporan belum bisa dimuat.</p>
          <Link href={state.retryHref} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Coba Lagi</Link>
        </div>
      )}
      {state.kind === "empty" && (
        <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm text-muted-foreground shadow-xs">Belum ada data untuk periode ini.</p>
      )}
      {state.kind === "filtered-empty" && (
        <div role="status" className="grid justify-items-start gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
          <p className="m-0 text-sm text-muted-foreground">Tidak ada data untuk filter ini.</p>
          <Link href={p.clearHref} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Hapus Filter</Link>
        </div>
      )}
      {state.kind === "ok" && (
        <>
          <KpiHeader items={p.kpis} />
          {p.table && <Table t={p.table} />}
          {p.more?.map((t) => (
            <section key={t.caption} aria-label={t.caption} className="grid min-w-0 gap-2">
              <h2 className="m-0 text-base font-semibold text-foreground">{t.caption}</h2>
              <Table t={t} />
            </section>
          ))}
          {p.links && p.links.length > 0 && (
            <ul aria-label="Rincian" className="m-0 flex min-w-0 list-none flex-wrap gap-x-5 gap-y-1 p-0">
              {p.links.map((l) => (
                <li key={l.href}><Link href={l.href} className="inline-flex min-h-[var(--target)] items-center gap-1 text-sm font-semibold text-primary no-underline hover:underline">{l.label}<ChevronRight aria-hidden="true" className="size-4" /></Link></li>
              ))}
            </ul>
          )}
        </>
      )}
    </main>
  );
}

// State from the read result: an all-unavailable report is not "empty" (unknown is not nothing); empty means a successful read with
// no rows and every KPI a real zero or "no data".
export function reportState(i: { allowed: boolean; ok: boolean; filtered: boolean; kpis: ReportKpi[]; rows: number; retryHref: string; object: string }): ReportState {
  if (!i.allowed) return { kind: "permission", object: i.object };
  if (!i.ok) return { kind: "error", retryHref: i.retryHref };
  const nothing = i.rows === 0 && i.kpis.every((k) => (k.metric.kind === "unavailable" && k.metric.reason === "no_data")
    || (k.metric.kind === "count" && k.metric.value === 0) || (k.metric.kind === "money" && k.metric.rupiah === 0));
  if (nothing) return { kind: i.filtered ? "filtered-empty" : "empty" };
  return { kind: "ok" };
}
