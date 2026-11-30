// Presentational view for /keuangan/mutasi (Apple light-only HIG, zero patient identity).
import { KpiRow, ListPage } from "../../../../components/templates/templates";
import { StatusBadge } from "../../../../components/ui/status-badge";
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
import { NativeSelect } from "../../../../components/ui/native-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";

const panel = "grid min-w-0 content-start gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";
const input = FIELD_INPUT;
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

export function MutasiView({ data, today }: { data: MutasiData; today: string }) {
  const hasRows = data.rows.length > 0;
  return (
    <ListPage as="section" title={MUTASI_TITLE} state={{ kind: "rows" }}>
      <form
        method="get"
        action="/keuangan/mutasi"
        aria-label="Filter periode mutasi"
        className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 min-[700px]:grid-cols-[repeat(3,minmax(0,1fr))_auto] min-[700px]:items-end"
      >
        <label className="grid min-w-0 content-start gap-1">
          Dari
          <input name="dari" type="date" defaultValue={data.from} max={today} className={input} />
        </label>
        <label className="grid min-w-0 content-start gap-1">
          Sampai
          <input name="sampai" type="date" defaultValue={data.to} max={today} className={input} />
        </label>
        <label className="grid min-w-0 content-start gap-1">
          Cabang
          <NativeSelect name="cabang" defaultValue={data.branchId ?? ""}>
            <option value="">Semua Cabang</option>
            {data.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </NativeSelect>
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
            label: "Total uang masuk bersih (K1)",
            value: hasRows ? rp(data.total) : "—",
            basis: `${formatDay(data.from)} – ${formatDay(data.to)} · tanpa pemakaian saldo & transaksi simulasi`,
          },
          {
            label: "Jumlah baris mutasi",
            value: String(data.rows.length),
            basis: data.branchId ? "Filter satu cabang" : "Semua cabang",
          },
        ]}
      />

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
                  <dt>Total K1</dt>
                  <dd className="m-0 tabular-nums">{rp(data.total)}</dd>
                </div>
              </dl>
              <p className={muted}>
                Refund tunai dan refund DP ditampilkan sebagai baris tersendiri sesuai definisi K1.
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

          <section aria-labelledby="h-rincian-mutasi" className={panel}>
            <h2 id="h-rincian-mutasi" className="m-0 text-base font-semibold text-foreground">
              Rincian baris mutasi
            </h2>
            <div className="w-full overflow-x-auto rounded-lg border border-border">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="h-10 border-b border-border bg-muted/45 text-xs font-semibold text-muted-foreground">
                    <th className="px-3 py-2 font-semibold">Tanggal</th>
                    <th className="px-3 py-2 font-semibold">Cabang</th>
                    <th className="px-3 py-2 font-semibold">Jenis</th>
                    <th className="px-3 py-2 font-semibold">Metode</th>
                    <th className="px-3 py-2 font-semibold">Referensi</th>
                    <th className="px-3 py-2 text-right font-semibold">Nominal</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row) => (
                    <tr
                      key={`${row.sourceKind}-${row.sourceRef}-${row.day}-${row.dim}`}
                      className="border-b border-border transition-colors hover:bg-muted/35 last:border-b-0"
                    >
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">{formatDay(row.day)}</td>
                      <td className="px-3 py-2.5">{row.branchName}</td>
                      <td className="px-3 py-2.5">{sourceLabel(row.sourceKind)}</td>
                      <td className="px-3 py-2.5">{methodLabel(row.dim)}</td>
                      <td className="px-3 py-2.5 font-mono text-xs text-muted-foreground">{row.sourceRef}</td>
                      <td className="px-3 py-2.5 text-right font-medium tabular-nums">{rp(row.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <section aria-labelledby="h-settlement" className={panel}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h2 id="h-settlement" className="m-0 text-base font-semibold text-foreground">
            Settlement gateway
          </h2>
          <StatusBadge tone="neutral">Belum tersedia</StatusBadge>
        </div>
        <p role="status" className={muted}>
          {SETTLEMENT_UNAVAILABLE}
        </p>
      </section>
    </ListPage>
  );
}
