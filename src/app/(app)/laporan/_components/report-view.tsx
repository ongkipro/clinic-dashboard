// Laporan report frame (UX-38, PR-95, 19 §2.13): title, what the report shows, Unduh (role-gated: omitted when the role may not export) →
// one toolbar (report-filter.tsx) with the period and "Terakhir dibuat" → KPI header (each value with its basis and a link to its Kamus KPI
// definition) → tables (DataTable: a list in a narrow container). The states are ListPage's, exactly one at a time. A metric the
// reader cannot give renders "Belum tersedia" / "Belum ada data", never 0 or Rp0. Server component; rows hold codes, counts, money and
// staff or item names only — never patient names or clinical text (pseudonymous patient keys only where a report ranks patients).
import { cn } from "cn";
import { ChevronRight, CircleHelp, Download } from "lucide-react";
import Link from "next/link";
import { type DataColumn, DataTable, Pager, type SortDir, type Tier, UntilTier } from "../../../../components/templates/data-table";
import { FIGURE_SUBJECT, KPI_ICON } from "../../../../components/dashboard/kpi-icons";
import { PersonCell } from "../../../../components/templates/person";
import { TablePart } from "../../../../components/templates/table-part";
import { ListPage, type ListState } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { FormNotice } from "../../../../components/ui/form-notice";
import { Tile } from "../../../../components/ui/tile";
import { BY_ID, definitionHref, type KpiId } from "../../../../modules/reporting/reports/dictionary";
import { type Metric, show } from "../../../../modules/reporting/reports/metrics";
import { BACK } from "../notes";
import { SUBJECT_CLASS } from "../../../../styles/tokens";
import { ReportFilter, type ReportFilterProps } from "./report-filter";

export type ReportKpi = { id: KpiId; label?: string; metric: Metric; unit?: string; basis: string };
export type Cell = string | Metric;
export type ReportTableData = {
  caption: string;
  columns: { id: string; label: string; numeric?: boolean; at?: Tier; sort?: { href: string; dir?: SortDir } }[]; // at: stands under the name until that width
  rows: Record<string, Cell>[];
  total?: Record<string, Cell>; // the KPI's own value by column id; the first column reads "Total"
  note?: string; // what the table leaves out, under it
  pages?: { total: number; current: number; count: number; href: (page: number) => string }; // rows holds one page
};
export type ReportProps = {
  title: string;
  subtitle?: string; // what the report shows
  period: { label: string; from: string; to: string }; // the applied period
  filter: ReportFilterProps; // `branches` for tenant-wide roles; a branch role sees its branch only
  generatedAt?: string; // ISO; "Terakhir dibuat"
  exportHref?: string; // role-gated by the page
  kpis: ReportKpi[];
  table?: ReportTableData;
  more?: ReportTableData[]; // breakdowns of the KPI answers (per branch / per method), under the main table
  tabs?: { label: string; href: string; active: boolean }[]; // the parts of a report that has more than one page
  tabsLabel?: string; // absent: Bagian laporan
  links?: { label: string; href: string }[]; // drill-downs to the pages that list what is counted
  clearHref: string;
};
export type ReportState =
  | { kind: "loading" }
  | { kind: "permission"; object: string; page?: string } // page: its menu address (whom it is for)
  | { kind: "blocked"; reason: string; unblock: string }
  | { kind: "error"; retryHref: string }
  | { kind: "empty" }
  | { kind: "filtered-empty" }
  | { kind: "ok" };

const at = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const cell = (c: Cell) => (typeof c === "string" ? c : show(c));
const off = (c: Cell) => typeof c !== "string" && c.kind === "unavailable";
// Columns that hold a person: the avatar and name of every other list. The column says "Dokter", so the name's own "(Dokter)" is not drawn.
const PERSON: Record<string, { role?: string }> = { doctor: { role: "Dokter" }, name: {} };

// Phones: two across (one with enlarged text); the last card of an odd number fills its row. From a tablet on the cards of a row
// share it whole, whatever their number, so the figures end where the table under them ends.
const COLS: Record<number, string> = { 1: "@min-[20em]:grid-cols-1", 2: "", 3: "@min-[40em]:grid-cols-3", 5: "@min-[40em]:grid-cols-3 @min-[60em]:grid-cols-5", 6: "@min-[40em]:grid-cols-3",
  7: "@min-[40em]:@max-[52em]:[&>li:last-child]:col-span-2 @min-[52em]:grid-cols-12 @min-[52em]:[&>li]:col-span-3 @min-[52em]:[&>li:nth-child(n+5)]:col-span-4" }; // four, then three wider ones

// KPI header, the dashboard's card (components/dashboard/kpi-card.tsx) with a link of its own at the right of the label: the figure's entry in
// Kamus KPI (Scenario PR-95: the definition of churn opens its dictionary entry).
export function KpiHeader({ items }: { items: ReportKpi[] }) {
  return (
    <div className="@container min-w-0">
    <ul aria-label="Angka utama" className={cn("m-0 grid min-w-0 list-none grid-cols-[minmax(0,1fr)] gap-3 p-0 @min-[20em]:grid-cols-2 @max-[40em]:[&>li:last-child:nth-child(odd)]:col-span-full @min-[40em]:gap-4", COLS[items.length] ?? "@min-[52em]:grid-cols-4", items.length === 5 && "@min-[40em]:@max-[60em]:[&>li:last-child]:col-span-2")}>
      {items.map((k) => {
        const name = k.label ?? BY_ID.get(k.id)!.label;
        const u = k.metric.kind === "unavailable";
        const value = show(k.metric);
        // The four figures with a subject look as on every home; the others stay neutral.
        const fig = k.id.toLowerCase();
        const subject = FIGURE_SUBJECT[fig];
        const Icon = subject && KPI_ICON[fig];
        return (
          <li
            key={k.id + name}
            data-kpi={k.id}
            data-state={u ? "unavailable" : "value"}
            className={cn("figure row-span-3 grid min-w-0 grid-rows-subgrid gap-0 rounded-[var(--radius-group)] border p-4 @min-[40em]:p-5", subject ? SUBJECT_CLASS[subject] : "f0")}
          >
            <div className="flex min-w-0 items-start justify-between gap-1 pb-2">
              <span className="min-w-0 text-sm font-medium leading-5 text-foreground [overflow-wrap:anywhere]">{name}</span>
              {/* the icon stands on the label's line; its target reaches into the card's padding */}
              <Link href={definitionHref(k.id)} aria-label={`Definisi ${name}`} title="Arti angka ini"
                className="-my-[calc((var(--target)-20px)/2)] ml-auto -mr-[calc((var(--target)-1.25rem)/2)] inline-grid size-[var(--target)] shrink-0 place-items-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
                <CircleHelp aria-hidden="true" className="size-4" />
              </Link>
              {Icon && <Tile icon={Icon} subject={subject} />}
            </div>
            <div className="@container min-w-0">
              <span className={cn("[overflow-wrap:anywhere]", u ? "block py-1.5 text-sm font-semibold leading-5 text-muted-foreground" : "tabular font-bold tracking-tight text-foreground", !u && (value.length <= 9 ? "text-2xl leading-8" : "text-[clamp(1.125rem,14cqi,1.5rem)] leading-8"))}>
                {value}
                {!u && k.unit && <span className="text-sm font-medium tracking-normal text-muted-foreground"> {k.unit}</span>}
              </span>
            </div>
            <p className="m-0 mt-1 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{k.basis}</p>
          </li>
        );
      })}
    </ul>
    </div>
  );
}

function Table({ t }: { t: ReportTableData }) {
  // a list of patients: one cell with the name and the record number under it, as every other list of people
  const patients = t.columns.some((c) => c.id === "mrn") && t.columns.some((c) => c.id === "name");
  const [first, ...rest] = (patients ? t.columns.filter((c) => c.id !== "mrn") : t.columns).map((c): DataColumn<Record<string, Cell>> => ({
    ...c, cell: (r) => patients && c.id === "name" ? <PersonCell name={cell(r.name ?? r.mrn)} detail={cell(r.mrn)} />
      : PERSON[c.id] && !off(r[c.id]) ? <PersonCell name={cell(r[c.id])} {...PERSON[c.id]} /> : cell(r[c.id]), off: (r) => off(r[c.id]), total: t.total?.[c.id] === undefined ? undefined : cell(t.total[c.id]),
  }));
  // up to three columns stay a table in a narrow card, four in half a page (three money columns do not fit in 32em); from t5 a name keeps its line where long column heads beside it can take two
  const later = t.columns.filter((c) => c.at);
  const name = first.cell;
  if (later.length > 0) first.cell = (r) => <span className="grid min-w-0">{name(r)}{later.map((c) => <UntilTier key={c.id} at={c.at!}>{`${c.label}: ${cell(r[c.id])}`}</UntilTier>)}</span>;
  return <div data-rows="" className="min-w-0 @t5/page:[&_tbody_th]:min-w-60"><DataTable caption={t.caption} from={rest.length < 3 ? "32em" : later.length > 0 ? "48em" : undefined} columns={[first, ...rest]} rows={t.rows} /></div>;
}

// `id`: where the page links of a table under the main one land
const Part = ({ t, id, className }: { t: ReportTableData; id?: string; className?: string }) => (
  <TablePart id={id} title={t.caption} className={className}>
    {t.rows.length > 0 ? <Table t={t} /> : <p className="m-0 text-sm text-muted-foreground">Tidak ada yang tercatat pada periode ini.</p>}
    {t.pages && t.pages.total > 0 && <Pager text={`Menampilkan ${t.rows.length} dari ${t.pages.total} baris`} pages={t.pages} />}
    {t.note && <p className="m-0 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{t.note}</p>}
  </TablePart>
);
const MORE = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t4/page:grid-cols-2";
const WIDER = "@t4/page:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]"; // the first table has more columns: it gets the room to stay a table

// notice: why a download brought the reader back here.
export function ReportView({ props: p, state, notice }: { props: ReportProps; state: ReportState; notice?: string }) {
  const more = p.more ?? [];
  const broad = (t: ReportTableData) => t.columns.length > 5; // in half a page it would fall into a list of six lines a row, so it takes the whole one
  const small = more.filter((t) => !broad(t));
  const rest = more.map((t, i) => <Part key={t.caption} id={`rincian${i + 1}`} t={t} className={broad(t) || (t === small.at(-1) && small.length % 2 === 1) ? "@t4/page:col-span-full" : undefined} />);
  return (
    <ListPage
      title={p.title}
      subtitle={p.subtitle}
      back={BACK}
      tabs={p.tabs}
      tabsLabel={p.tabsLabel ?? "Bagian laporan"}
      // download: a plain link, never next/link (the CSV route writes an export audit row, so nothing may prefetch it)
      secondary={state.kind === "ok" && p.exportHref ? [{ label: "Unduh", href: p.exportHref, icon: <Download aria-hidden="true" />, download: true }] : []}
      toolbar={<ReportFilter {...p.filter} note={
        <><span className="hidden print:inline">Periode {p.period.label}{p.generatedAt && " · "}</span>{p.generatedAt && <>Terakhir dibuat <time dateTime={p.generatedAt}>{at.format(new Date(p.generatedAt))}{"\u00a0"}WIB</time></>}</>
      } />}
      state={listState(p, state)}
    >
      {notice && <FormNotice answer={{ error: notice }} />}
      <KpiHeader items={p.kpis} />
      {/* the breakdowns two beside each other from t4 (one alone keeps the whole row); from t5 in a column beside the main table, which they fill */}
      {p.table && more.some(broad)
        ? <><Part t={p.table} /><div className={MORE}>{rest}</div></>
        : p.table && more.length > 0
        ? <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t5/page:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]"><Part t={p.table} /><div className={cn(MORE, more.length === 1 && "@t4/page:grid-cols-1", "@t5/page:grid-cols-1 @t5/page:[&_[role=region]]:w-full")}>{more.map((t, i) => <Part key={t.caption} id={`rincian${i + 1}`} t={t} />)}</div></div>
        : p.table ? <Part t={p.table} /> : more.length > 0 && <div className={more[0].columns.length > 5 || (more.length === 1 && more[0].columns.length > 4) ? "grid min-w-0 gap-6" : cn(MORE, more.length === 2 && more[0].columns.length > more[1].columns.length + 1 && WIDER)}>{more.map((t, i) => <Part key={t.caption} id={`rincian${i + 1}`} t={t} />)}</div>}
      {p.links && p.links.length > 0 && (
        <ul aria-label="Rincian" className="m-0 flex min-w-0 list-none flex-wrap gap-2 p-0">
          {p.links.map((l) => (
            <li key={l.href}><Link href={l.href} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1 no-underline")}>{l.label}<ChevronRight aria-hidden="true" className="size-4" /></Link></li>
          ))}
        </ul>
      )}
    </ListPage>
  );
}

function listState(p: ReportProps, s: ReportState): ListState {
  switch (s.kind) {
    case "error": return { ...s, message: "Laporan belum bisa dimuat." };
    case "empty": return { kind: "empty", message: "Belum ada data untuk periode ini." };
    case "filtered-empty": return { kind: "filtered-empty", message: "Tidak ada data untuk filter ini.", clearHref: p.clearHref };
    case "ok": return { kind: "rows" };
    case "permission": return { ...s, page: s.page ?? "/laporan" };
    default: return s;
  }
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
