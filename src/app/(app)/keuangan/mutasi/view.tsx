// Presentational view for /keuangan/mutasi (zero patient identity): the total once, then the transactions, then what they add up to per
// method and per branch.
import { cn } from "cn";
import Link from "next/link";
import { type DataColumn, pageOf, Pager } from "../../../../components/templates/data-table";
import { type AppliedFilter, FILTER_FORM, FilterFields } from "../../../../components/templates/list-toolbar";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows } from "../../../../components/templates/rows";
import { TablePart } from "../../../../components/templates/table-part";
import { ListPage, Row } from "../../../../components/templates/templates";
import { Figures } from "../figures";
import type { SettlementDesk } from "../../../../modules/accounting/cash/bank";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { SettlementForm } from "../kewajiban/forms";
import { Payouts } from "./payouts";
import type { Clearing } from "./server";
import { PlainRow } from "../plain-row";
import { type FoundReceipt, type MutasiData, type MutasiNarrow, narrowRows } from "./data";
import {
  EMPTY_MUTASI,
  formatDay,
  methodLabel,
  MUTASI_SUBTITLE,
  MUTASI_TITLE,
  rp,
  sourceLabel,
} from "./labels";
import { FormDateRangePicker } from "../../../../components/ui/form-date-range";
import { PeriodNotice } from "../../../../components/ui/period-notice";
import { buttonVariants } from "../../../../components/ui/button";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { definitionHref } from "../../../../modules/reporting/reports/dictionary";

const panel = "grid min-w-0 content-start gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:p-6";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

type MutasiRow = MutasiData["rows"][number];
const columns = (machine: (id?: string) => string | undefined): [DataColumn<MutasiRow>, ...DataColumn<MutasiRow>[]] => [
  { id: "ref", label: "Referensi dan cabang", cell: (r) => <ItemCell name={r.sourceRef} code={r.branchName} href={r.href ?? undefined} /> },
  { id: "tanggal", label: "Tanggal", cell: (r) => <span className="whitespace-nowrap">{formatDay(r.day)}</span> },
  { id: "jenis", label: "Jenis", cell: (r) => sourceLabel(r.sourceKind) },
  { id: "metode", label: "Metode", cell: (r) => (machine(r.machineId) ? <span className="grid min-w-0"><span>{methodLabel(r.dim)}</span><span className="text-xs text-muted-foreground">{machine(r.machineId)}</span></span> : methodLabel(r.dim)) },
  { id: "nominal", label: "Jumlah", numeric: true, cell: (r) => rp(r.amount) },
];
const Sums = ({ title, rows, note }: { title: string; rows: { key: string; label: string; amount: number; href?: string; on?: boolean }[]; note?: string }) => (
  <section aria-label={title} className={panel}>
    <h2 className="m-0 text-base font-semibold text-foreground">{title}</h2>
    <dl className="m-0 grid min-w-0 gap-1.5 text-sm">
      {rows.map((r) => (
        <div key={r.key} className={cn("flex min-w-0 flex-wrap items-center justify-between gap-x-3", r.on && "-mx-2 rounded-md bg-tint-select px-2 text-tint-ink")}>
          <dt className="min-w-0 [overflow-wrap:anywhere]">{r.href ? <Link href={r.href} prefetch={false} aria-current={r.on ? "true" : undefined} className="inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center underline underline-offset-2">{r.label}</Link> : r.label}</dt>
          <dd className="m-0 ml-auto font-medium tabular-nums">{rp(r.amount)}</dd>
        </div>
      ))}
    </dl>
    {note && <p className={muted}>{note}</p>}
  </section>
);

// settlement: the recorded payouts and the form to record one (N10 point 2)
const ALL: MutasiNarrow = { method: null, machine: null, receipt: null };
export function MutasiView({ data, today, hal, cair, narrow = ALL, elsewhere = [], settlement }: { data: MutasiData; today: string; narrow?: MutasiNarrow; elsewhere?: FoundReceipt[]; hal?: string | string[]; cair?: string | string[]; settlement?: { ctx: RenderedContext; desk: SettlementDesk; clearing?: Clearing } }) {
  const header = settlement?.ctx.b ?? "";
  const picked = data.branchId && data.branchId !== header ? data.branchId : undefined; // chosen here, not in the header
  const hasRows = data.rows.length > 0;
  const rows = narrowRows(data.rows, narrow);
  const shown = pageOf(rows, hal, 25); // the sums beside it are of every row
  const payouts = pageOf(settlement?.desk?.rows ?? [], cair, 25); // a page of its own; its figures come from the reader
  const machines = settlement?.clearing?.machines ?? [];
  const machineName = (id?: string | null) => machines.find((m) => m.id === id)?.name;
  const choices = machines.filter((m) => !data.branchId || !m.branch_id || m.branch_id === data.branchId);
  // This month to today is what the page opens with, so it is no applied filter.
  const monthStart = `${today.slice(0, 8)}01`;
  const month = data.from === monthStart && data.to === today;
  const applied: AppliedFilter[] = [];
  // the page with these filters, some of them changed
  const at = (o: Partial<MutasiNarrow> & { period?: false; hal?: number; cair?: number } = {}) => {
    const n = { ...narrow, ...o }, p = new URLSearchParams();
    if (!month && o.period !== false) { p.set("dari", data.from); p.set("sampai", data.to); }
    for (const [k, v] of [["cabang", picked], ["metode", n.method], ["mesin", n.machine], ["struk", n.receipt], ["hal", o.hal && o.hal > 1 && String(o.hal)], ["cair", o.cair && String(o.cair)]] as const) if (v) p.set(k, v);
    return p.size ? `/keuangan/mutasi?${p}` : "/keuangan/mutasi";
  };
  if (!month) applied.push({ label: `Periode: ${formatDay(data.from)} – ${formatDay(data.to)}`, clearHref: at({ period: false }) });
  if (narrow.method) applied.push({ label: `Metode: ${methodLabel(narrow.method)}`, clearHref: at({ method: null }) });
  if (narrow.machine) applied.push({ label: `Mesin: ${machineName(narrow.machine) ?? "tidak dikenal"}`, clearHref: at({ machine: null }) });
  if (narrow.receipt) applied.push({ label: `Nomor struk: ${narrow.receipt}`, clearHref: at({ receipt: null }) });
  const narrowed = !!(narrow.method || narrow.machine || narrow.receipt);
  const toolbar = (
    <form
      method="get"
      action="/keuangan/mutasi"
      aria-label="Filter periode mutasi"
      className={FILTER_FORM}
    >
      {picked && <input type="hidden" name="cabang" value={picked} />}
      <FilterFields applied={applied} resetHref="/keuangan/mutasi">
        <label className="grid min-w-0 content-start gap-1.5 text-sm font-medium">
          Periode
          <FormDateRangePicker defaultFrom={data.from} defaultTo={data.to} max={today} />
        </label>
        <label className="grid min-w-0 content-start gap-1.5 text-sm font-medium">Nomor struk
          <input name="struk" defaultValue={narrow.receipt ?? ""} maxLength={40} autoComplete="off" placeholder="Nomor atau bagian akhirnya" className={FIELD_INPUT} />
        </label>
        <label className="grid min-w-0 content-start gap-1.5 text-sm font-medium">Metode
          <FormSelect name="metode" defaultValue={narrow.method ?? ""}>
            <option value="">Semua metode</option>
            {[...new Set([...data.byMethod.map((m) => m.dim), ...(narrow.method ? [narrow.method] : [])])].map((m) => <option key={m} value={m}>{methodLabel(m)}</option>)}
          </FormSelect>
        </label>
        {choices.length > 0 && (
          <label className="grid min-w-0 content-start gap-1.5 text-sm font-medium">Mesin
            <FormSelect name="mesin" defaultValue={narrow.machine ?? ""}>
              <option value="">Semua mesin</option>
              {choices.map((m) => <option key={m.id} value={m.id}>{[m.name, !data.branchId && m.branch].filter(Boolean).join(" · ")}</option>)}
            </FormSelect>
          </label>
        )}
      </FilterFields>
      <PeriodNotice from={data.from} to={data.to} />
    </form>
  );
  return (
    <ListPage as="section" title={MUTASI_TITLE} subtitle={MUTASI_SUBTITLE} toolbar={toolbar}
      branch={<BranchSelect all={header === ""} ctx={{ b: header }} branches={data.branches} active={data.branchId ?? ""} path="/keuangan/mutasi" keep={{ ...(month ? {} : { dari: data.from, sampai: data.to }), metode: narrow.method ?? undefined, struk: narrow.receipt ?? undefined }} />} state={{ kind: "rows" }}
      actionSlot={settlement && <SettlementForm ctx={settlement.ctx} branches={data.branches} today={today} open={settlement.desk.open} at={data.branchId} machines={settlement.clearing?.machines} days={settlement.clearing?.days} />}>
      <Figures
        items={[
          {
            id: "k1",
            label: narrowed ? "Total yang tampil" : "Total uang masuk bersih",
            value: rp(narrowed ? rows.reduce((s, r) => s + r.amount, 0) : data.total),
            note: data.from === data.to ? formatDay(data.from) : `${formatDay(data.from)} – ${formatDay(data.to)}`,
          },
          {
            id: "transaksi",
            label: "Jumlah transaksi",
            value: String(rows.length),
            note: data.branchId ? "Satu cabang" : "Semua cabang",
          },
        ]}
      />
      <p className={muted}>
        Pemakaian saldo pasien dan transaksi simulasi tidak dihitung.{" "}
        <Link href={definitionHref("K1")} className="font-medium text-primary underline underline-offset-2">Cara menghitung uang masuk</Link>
      </p>

      {!hasRows ? (
        <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">{EMPTY_MUTASI}</p>
      ) : (
        // the sums stand above the transactions, from t4 beside them: they are the filter by method
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t4/page:grid-cols-[minmax(0,1fr)_24em]">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t2/page:@max-t4/page:grid-cols-2 @t4/page:col-start-2 @t4/page:row-start-1">
            <Sums title="Per metode" rows={data.byMethod.map((m) => ({ key: m.dim, label: methodLabel(m.dim), amount: m.amount, on: m.dim === narrow.method, href: at({ method: m.dim === narrow.method ? null : m.dim }) }))} note="Pilih satu metode untuk melihat transaksinya saja." />
            <Sums title="Per cabang" rows={data.byBranch.map((b) => ({ key: b.branchId, label: b.branchName, amount: b.amount }))} />
          </div>
          <TablePart id="rincian" title="Rincian transaksi" className="@t4/page:col-start-1 @t4/page:row-start-1">
          {rows.length === 0 && (
            <div role="status" className="grid justify-items-center gap-2 px-4 py-6 text-center text-sm text-muted-foreground">
              <p className="m-0">Tidak ada transaksi untuk filter ini.</p>
              {elsewhere.map((r) => <p key={r.id} className="m-0">{`Struk ${r.number} dibayar ${formatDay(r.day)}, di luar filter ini. `}<Link href={`/kasir/struk/${r.id}`} prefetch={false} className="font-medium text-primary underline underline-offset-2">Buka struk</Link></p>)}
              <Link href={at(ALL)} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Hapus Filter</Link>
            </div>
          )}
          {rows.length > 0 && <TableOrRows label="Rincian transaksi" columns={columns(machineName)} rows={shown.rows} rowKey={(r) => `${r.sourceKind}-${r.sourceId}-${r.day}-${r.dim}`} row={(r) => {
            const key = `${r.sourceKind}-${r.sourceId}-${r.day}-${r.dim}`;
            const title = `${formatDay(r.day)} · ${methodLabel(r.dim)}`;
            const subtitle = [r.sourceRef, sourceLabel(r.sourceKind), machineName(r.machineId), data.branchId ? null : r.branchName].filter(Boolean).join(" · ");
            return r.href
              ? <Row key={key} href={r.href} title={title} subtitle={subtitle} trailing={<span className="text-sm font-medium tabular-nums">{rp(r.amount)}</span>} />
              : <PlainRow key={key} title={title} subtitle={subtitle} trailing={rp(r.amount)} />;
          }} />}
          {shown.text && <Pager text={shown.text} pages={{ current: shown.current, count: shown.count, href: (n) => at({ hal: n, cair: cair === undefined ? undefined : payouts.current }) }} />}
          </TablePart>
        </div>
      )}
      <Payouts desk={settlement?.desk ?? null} ctx={settlement?.ctx} branches={data.branches} clearing={settlement?.clearing} page={payouts} open={cair !== undefined} href={(n) => `${at({ hal: shown.current, cair: n })}#pencairan`} />
    </ListPage>
  );
}
