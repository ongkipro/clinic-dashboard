// Pencairan on Mutasi Pembayaran (N10 point 2): the payouts finance recorded in this period and what the providers still have to pay, per branch and method.
import type { DataColumn } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows } from "../../../../components/templates/rows";
import type { SettlementDesk } from "../../../../modules/accounting/cash/bank";
import { PlainRow } from "../plain-row";
import { formatDay, methodLabel, rp, SETTLEMENT_NOTE } from "./labels";

const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
type Payout = SettlementDesk["rows"][number];
export function Payouts({ desk, branches }: { desk: SettlementDesk | null; branches: { id: string; name: string }[] }) {
  const name = (id: string) => branches.find((b) => b.id === id)?.name ?? "Cabang";
  const columns: [DataColumn<Payout>, ...DataColumn<Payout>[]] = [
    { id: "ref", label: "Referensi dan cabang", fill: true, cell: (r) => <ItemCell name={r.reference} code={name(r.branch_id)} /> },
    { id: "tanggal", label: "Masuk rekening", cell: (r) => <span className="whitespace-nowrap">{formatDay(r.day)}</span> },
    { id: "metode", label: "Metode", cell: (r) => methodLabel(r.method) },
    { id: "bruto", label: "Dicairkan", numeric: true, cell: (r) => rp(r.gross) },
    { id: "biaya", label: "Biaya", numeric: true, cell: (r) => rp(r.fee) },
    { id: "bersih", label: "Diterima", numeric: true, cell: (r) => <span className="font-medium">{rp(r.received)}</span> },
  ];
  return (
    <section aria-labelledby="h-settlement" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      <div className="grid gap-0.5">
        <h2 id="h-settlement" className="m-0 text-base font-semibold text-foreground">Pencairan dari penyedia pembayaran</h2>
        <p className={muted}>{SETTLEMENT_NOTE}</p>
      </div>
      {desk && desk.open.length > 0 && (
        <p className={`${muted} tabular-nums`}>{`Menunggu cair hari ini: ${desk.open.map((o) => `${methodLabel(o.method)} ${name(o.branch_id)} ${rp(o.amount)}`).join(", ")}.`}</p>
      )}
      {!!desk?.split?.length && (
        <p className={`${muted} tabular-nums`}>{`Diterima pada periode ini: ${desk.split.map((x) => `${x.method === "edc" ? `EDC cicilan kartu ${x.label} bulan` : `Paylater ${x.label}`} ${name(x.branch_id)} ${rp(x.amount)} (${x.count} pembayaran)`).join(", ")}.`}</p>
      )}
      {desk && (desk.rows.length === 0
        ? <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">Belum ada pencairan yang dicatat pada periode ini.</p>
        : <TableOrRows label="Pencairan dari penyedia pembayaran" columns={columns} rows={desk.rows} rowKey={(r) => r.id} row={(r) => (
          <PlainRow key={r.id} title={`${formatDay(r.day)} · ${methodLabel(r.method)}`} subtitle={`${r.reference} · ${name(r.branch_id)} · dicairkan ${rp(r.gross)}, biaya ${rp(r.fee)}`} trailing={rp(r.received)} />
        )} />)}
    </section>
  );
}
