// Presentational view for /keuangan/mutasi (zero patient identity): the total once, then the transactions, then what they add up to per
// method and per branch.
import Link from "next/link";
import { type DataColumn, pageOf, Pager } from "../../../../components/templates/data-table";
import { type AppliedFilter, FILTER_FORM, FilterFields } from "../../../../components/templates/list-toolbar";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows } from "../../../../components/templates/rows";
import { ListPage, Row } from "../../../../components/templates/templates";
import { Figures } from "../figures";
import type { SettlementDesk } from "../../../../modules/accounting/cash/bank";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { SettlementForm } from "../kewajiban/forms";
import { Payouts } from "./payouts";
import { PlainRow } from "../plain-row";
import type { MutasiData } from "./data";
import {
  EMPTY_MUTASI,
  formatDay,
  methodLabel,
  MUTASI_SUBTITLE,
  MUTASI_TITLE,
  rp,
  sourceLabel,
} from "./labels";
import { FormDateRangePicker } from "../../../../components/ui/form-date";
import { FormSelect } from "../../../../components/ui/form-select";
import { definitionHref } from "../../../../modules/reporting/reports/dictionary";

const panel = "grid min-w-0 content-start gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:p-6";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

type MutasiRow = MutasiData["rows"][number];
const COLUMNS: [DataColumn<MutasiRow>, ...DataColumn<MutasiRow>[]] = [
  { id: "ref", label: "Referensi dan cabang", cell: (r) => <ItemCell name={r.sourceRef} code={r.branchName} href={r.href ?? undefined} /> },
  { id: "tanggal", label: "Tanggal", cell: (r) => <span className="whitespace-nowrap">{formatDay(r.day)}</span> },
  { id: "jenis", label: "Jenis", cell: (r) => sourceLabel(r.sourceKind) },
  { id: "metode", label: "Metode", cell: (r) => methodLabel(r.dim) },
  { id: "nominal", label: "Jumlah", numeric: true, cell: (r) => rp(r.amount) },
];
const Sums = ({ title, rows, note }: { title: string; rows: [string, number][]; note?: string }) => (
  <section aria-label={title} className={panel}>
    <h2 className="m-0 text-base font-semibold text-foreground">{title}</h2>
    <dl className="m-0 grid min-w-0 gap-1.5 text-sm">
      {rows.map(([k, a]) => (
        <div key={k} className="flex min-w-0 flex-wrap justify-between gap-x-3">
          <dt className="min-w-0 [overflow-wrap:anywhere]">{k}</dt>
          <dd className="m-0 ml-auto font-medium tabular-nums">{rp(a)}</dd>
        </div>
      ))}
    </dl>
    {note && <p className={muted}>{note}</p>}
  </section>
);

// settlement: the recorded payouts and the form to record one (N10 point 2)
export function MutasiView({ data, today, hal, settlement }: { data: MutasiData; today: string; hal?: string | string[]; settlement?: { ctx: RenderedContext; desk: SettlementDesk } }) {
  const hasRows = data.rows.length > 0;
  const shown = pageOf(data.rows, hal); // the sums beside it are of every row
  // This month to today is what the page opens with, so it is no applied filter.
  const monthStart = `${today.slice(0, 8)}01`;
  const month = data.from === monthStart && data.to === today;
  const applied: AppliedFilter[] = [];
  if (!month) applied.push({ label: `Periode: ${formatDay(data.from)} – ${formatDay(data.to)}`, clearHref: data.branchId ? `/keuangan/mutasi?cabang=${data.branchId}` : "/keuangan/mutasi" });
  if (data.branchId) applied.push({ label: `Cabang: ${data.branches.find((b) => b.id === data.branchId)?.name ?? "Cabang"}`, clearHref: month ? "/keuangan/mutasi" : `/keuangan/mutasi?dari=${data.from}&sampai=${data.to}` });
  const toolbar = (
    <form
      method="get"
      action="/keuangan/mutasi"
      aria-label="Filter periode mutasi"
      className={FILTER_FORM}
    >
      <FilterFields applied={applied} resetHref="/keuangan/mutasi">
        <label className="grid min-w-0 content-start gap-1.5 text-sm font-medium">
          Periode
          <FormDateRangePicker defaultFrom={data.from} defaultTo={data.to} max={today} />
        </label>
        <label className="grid min-w-0 content-start gap-1.5 text-sm font-medium">
          Cabang
          <FormSelect name="cabang" defaultValue={data.branchId ?? ""}>
            <option value="">Semua Cabang</option>
            {data.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </FormSelect>
        </label>
      </FilterFields>
    </form>
  );
  return (
    <ListPage as="section" title={MUTASI_TITLE} subtitle={MUTASI_SUBTITLE} toolbar={toolbar} state={{ kind: "rows" }}
      actionSlot={settlement && <SettlementForm ctx={settlement.ctx} branches={data.branches} today={today} open={settlement.desk.open} at={data.branchId} />}>
      <Figures
        items={[
          {
            id: "k1",
            label: "Total uang masuk bersih",
            value: rp(data.total),
            note: data.from === data.to ? formatDay(data.from) : `${formatDay(data.from)} – ${formatDay(data.to)}`,
          },
          {
            id: "transaksi",
            label: "Jumlah transaksi",
            value: String(data.rows.length),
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
        // from t4 the sums stand beside the transactions
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t4/page:grid-cols-[minmax(0,1fr)_24em]">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
          <h2 className="m-0 text-base font-semibold text-foreground">Rincian transaksi</h2>
          <TableOrRows label="Rincian transaksi" columns={COLUMNS} rows={shown.rows} rowKey={(r) => `${r.sourceKind}-${r.sourceId}-${r.day}-${r.dim}`} row={(r) => {
            const key = `${r.sourceKind}-${r.sourceId}-${r.day}-${r.dim}`;
            const title = `${formatDay(r.day)} · ${methodLabel(r.dim)}`;
            const subtitle = [r.sourceRef, sourceLabel(r.sourceKind), data.branchId ? null : r.branchName].filter(Boolean).join(" · ");
            return r.href
              ? <Row key={key} href={r.href} title={title} subtitle={subtitle} trailing={<span className="text-sm font-medium tabular-nums">{rp(r.amount)}</span>} />
              : <PlainRow key={key} title={title} subtitle={subtitle} trailing={rp(r.amount)} />;
          }} />
          {shown.text && <Pager text={shown.text} pages={{ current: shown.current, count: shown.count, href: (n) => `/keuangan/mutasi?${new URLSearchParams({ dari: data.from, sampai: data.to, ...(data.branchId ? { cabang: data.branchId } : {}), hal: String(n) })}` }} />}
          </div>
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t2/page:@max-t4/page:grid-cols-2">
            <Sums title="Per metode" rows={data.byMethod.map((m) => [methodLabel(m.dim), m.amount])} note="Refund uang dan refund DP tampil sebagai baris tersendiri." />
            <Sums title="Per cabang" rows={data.byBranch.map((b) => [b.branchName, b.amount])} />
          </div>
        </div>
      )}
      <Payouts desk={settlement?.desk ?? null} branches={data.branches} />
    </ListPage>
  );
}
