// Presentational view for /keuangan/mutasi (Apple light-only HIG, zero patient identity).
import Link from "next/link";
import { KpiRow, ListPage } from "../../../../components/templates/templates";
import type { MutasiData } from "./data";
import {
  EMPTY_MUTASI,
  formatDay,
  methodLabel,
  MUTASI_TITLE,
  rp,
  SETTLEMENT_UNAVAILABLE,
  sourceLabel,
} from "./labels";
import { FormDateRangePicker } from "../../../../components/ui/form-date";
import { FormSelect } from "../../../../components/ui/form-select";
import { definitionHref } from "../../../../modules/reporting/reports/dictionary";

const panel = "grid min-w-0 content-start gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

export function MutasiView({ data, today }: { data: MutasiData; today: string }) {
  const hasRows = data.rows.length > 0;
  return (
    <ListPage as="section" title={MUTASI_TITLE} state={{ kind: "rows" }}>
      <form
        method="get"
        action="/keuangan/mutasi"
        aria-label="Filter periode mutasi"
        className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs min-[700px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] min-[700px]:items-end"
      >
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
        <button
          type="submit"
          className="inline-flex min-h-[var(--target)] cursor-pointer items-center justify-center rounded-lg border border-border bg-secondary px-4 text-sm font-medium text-secondary-foreground shadow-xs hover:bg-secondary-pressed"
        >
          Terapkan
        </button>
      </form>

      <KpiRow
        items={[
          {
            label: "Total uang masuk bersih",
            value: hasRows ? rp(data.total) : "—",
            basis: data.from === data.to ? formatDay(data.from) : `${formatDay(data.from)} – ${formatDay(data.to)}`,
          },
          {
            label: "Jumlah transaksi",
            value: String(data.rows.length),
            basis: data.branchId ? "Satu cabang" : "Semua cabang",
          },
        ]}
      />
      <p className={muted}>
        Pemakaian saldo pasien dan transaksi simulasi tidak dihitung.{" "}
        <Link href={definitionHref("K1")} className="font-semibold text-[var(--tint)]">Cara menghitung uang masuk</Link>
      </p>

      {!hasRows ? (
        <div className={panel} role="status">
          <p className="m-0 text-[var(--label-2)]">{EMPTY_MUTASI}</p>
        </div>
      ) : (
        <>
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 min-[900px]:grid-cols-2 items-start">
            <section aria-labelledby="h-per-metode" className={panel}>
              <h2 id="h-per-metode" className="m-0 text-base font-semibold text-foreground">
                Ringkasan per metode
              </h2>
              <dl className="m-0 grid min-w-0 gap-1.5">
                {data.byMethod.map((m) => (
                  <div key={m.dim} className="flex min-w-0 flex-wrap justify-between gap-x-3">
                    <dt className="min-w-0 [overflow-wrap:anywhere]">{methodLabel(m.dim)}</dt>
                    <dd className="m-0 font-medium tabular-nums">{rp(m.amount)}</dd>
                  </div>
                ))}
                <div className="flex min-w-0 flex-wrap justify-between gap-x-3 border-t border-[var(--separator)] pt-1.5 font-semibold">
                  <dt>Total uang masuk</dt>
                  <dd className="m-0 tabular-nums">{rp(data.total)}</dd>
                </div>
              </dl>
              <p className={muted}>
                Refund tunai dan refund DP ditampilkan sebagai baris tersendiri.
              </p>
            </section>

            <section aria-labelledby="h-per-cabang" className={panel}>
              <h2 id="h-per-cabang" className="m-0 text-base font-semibold text-foreground">
                Ringkasan per cabang
              </h2>
              <dl className="m-0 grid min-w-0 gap-1.5">
                {data.byBranch.map((b) => (
                  <div key={b.branchId} className="flex min-w-0 flex-wrap justify-between gap-x-3">
                    <dt className="min-w-0 [overflow-wrap:anywhere]">{b.branchName}</dt>
                    <dd className="m-0 font-medium tabular-nums">{rp(b.amount)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </div>

          {/* F1-18 / H-10 (NAV-7): a table only when the page's own container holds it (48 em), as a keyboard-reachable region; one card per
              row below it (date · method, amount trailing), so nothing scrolls sideways at 390 px or 200 % text */}
          <section aria-labelledby="h-rincian-mutasi" className={`${panel} @container`}>
            <h2 id="h-rincian-mutasi" className="m-0 text-base font-semibold text-foreground">
              Rincian transaksi
            </h2>
            <div tabIndex={0} role="region" aria-label="Rincian transaksi" className="hidden w-full overflow-x-auto rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-ring @min-[48em]:block">
              <table className="w-full border-collapse text-left text-sm">
                <caption className="sr-only">Rincian transaksi uang masuk</caption>
                <thead>
                  <tr className="h-10 border-b border-border bg-muted/45 text-xs font-semibold text-muted-foreground">
                    <th scope="col" className="px-3 py-2 font-semibold">Tanggal</th>
                    <th scope="col" className="px-3 py-2 font-semibold">Cabang</th>
                    <th scope="col" className="px-3 py-2 font-semibold">Jenis</th>
                    <th scope="col" className="px-3 py-2 font-semibold">Metode</th>
                    <th scope="col" className="px-3 py-2 font-semibold">Referensi</th>
                    <th scope="col" className="px-3 py-2 text-right font-semibold">Nominal</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row) => (
                    <tr
                      key={`${row.sourceKind}-${row.sourceId}-${row.day}-${row.dim}`}
                      className="border-b border-border transition-colors hover:bg-muted/35 last:border-b-0"
                    >
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">{formatDay(row.day)}</td>
                      <td className="px-3 py-2.5">{row.branchName}</td>
                      <td className="px-3 py-2.5">{sourceLabel(row.sourceKind)}</td>
                      <td className="px-3 py-2.5">{methodLabel(row.dim)}</td>
                      <td className="px-3 py-2.5 tabular-nums">
                        {row.href ? <Link href={row.href} className="font-semibold text-[var(--tint)]">{row.sourceRef}</Link> : row.sourceRef}
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium tabular-nums">{rp(row.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul aria-label="Rincian transaksi" className="m-0 grid list-none gap-0 p-0 @min-[48em]:hidden">
              {data.rows.map((row) => (
                <li key={`${row.sourceKind}-${row.sourceId}-${row.day}-${row.dim}`} className="grid min-w-0 gap-0.5 border-b border-[var(--separator)] py-2.5 last:border-b-0 [border-bottom-width:0.5px]">
                  <div className="flex min-w-0 items-baseline justify-between gap-3">
                    <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{`${formatDay(row.day)} · ${methodLabel(row.dim)}`}</span>
                    <span className="shrink-0 font-semibold tabular-nums">{rp(row.amount)}</span>
                  </div>
                  <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    {[sourceLabel(row.sourceKind), data.branchId ? null : row.branchName].filter(Boolean).join(" · ")}
                    {" · "}
                    {row.href ? <Link href={row.href} className="font-semibold text-[var(--tint)]">{row.sourceRef}</Link> : row.sourceRef}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}

      {/* no settlement fact exists yet (G-SETTLE): one plain sentence, no duplicate badge */}
      <section aria-labelledby="h-settlement" className={panel}>
        <h2 id="h-settlement" className="m-0 text-base font-semibold text-foreground">
          Pencairan dari penyedia pembayaran
        </h2>
        <p role="status" className={muted}>
          {SETTLEMENT_UNAVAILABLE}
        </p>
      </section>
    </ListPage>
  );
}
