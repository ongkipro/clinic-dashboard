// Pencairan on Mutasi Pembayaran (N10 point 2): the payouts finance recorded in this period and what the providers still have to pay, per branch and method.
import { type DataColumn, type pageOf, Pager } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows } from "../../../../components/templates/rows";
import { Disclosure } from "../../../../components/ui/disclosure";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { SettlementDesk } from "../../../../modules/accounting/cash/bank";
import { openGroups } from "../../../../modules/cashier/machines/model";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { SettlementReverseForm } from "../kewajiban/forms";
import { PlainRow } from "../plain-row";
import type { Clearing } from "./server";
import { formatDay, methodLabel, rp, SETTLEMENT_NOTE } from "./labels";

const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
type Payout = SettlementDesk["rows"][number];
// What still has to arrive stands in view; what was recorded is closed under its count, 25 a page (`page`, `href`), open once a page of it was asked for.
export function Payouts({ desk, branches, ctx, clearing, page, open, href }: { page: ReturnType<typeof pageOf<Payout>>; open: boolean; href: (n: number) => string; clearing?: Clearing; desk: SettlementDesk | null; ctx?: RenderedContext; branches: { id: string; name: string }[] }) {
  const name = (id: string) => branches.find((b) => b.id === id)?.name ?? "Cabang";
  const machine = (id: string | null | undefined) => clearing?.machines.find((m) => m.id === id)?.name;
  const groups = openGroups(clearing?.days ?? []);
  type Group = (typeof groups)[number];
  // One day: its amount is the whole one, which stands beside it already.
  const perDay = (g: Group) => `${g.days.slice(0, 3).map((d) => `${formatDay(d.day)}${g.days.length > 1 ? ` ${rp(d.amount)}` : ""}${d.late ? " (lewat)" : ""}`).join(", ")}${g.days.length > 3 ? `, ${g.days.length - 3} hari lain` : ""}`;
  const state = (g: Group) => (g.late > 0 ? <StatusBadge tone="warning">{`${rp(g.late)} lewat hari biasanya`}</StatusBadge> : <StatusBadge tone="neutral">{g.oldest === 0 ? "Hari ini" : `Paling lama ${g.oldest} hari`}</StatusBadge>);
  const waiting: [DataColumn<Group>, ...DataColumn<Group>[]] = [
    { id: "dari", label: "Dari", fill: true, cell: (g) => <ItemCell name={[methodLabel(g.method as Payout["method"]), machine(g.machine_id)].filter(Boolean).join(" · ")} code={name(g.branch_id)} /> },
    { id: "hari", label: "Hari bayar", cell: (g) => <span className="text-sm tabular-nums">{perDay(g)}</span> },
    { id: "jumlah", label: "Menunggu cair", numeric: true, cell: (g) => <span className="whitespace-nowrap font-medium">{rp(g.amount)}</span> },
    { id: "keadaan", label: "Keadaan", cell: state },
  ];
  const off = (r: Payout) => `Dibatalkan${r.reversed_by ? ` oleh ${r.reversed_by}` : ""}: ${r.reverse_reason ?? ""}`;
  const back = (r: Payout) => (r.locked ? <span className="text-xs text-muted-foreground">Bulan sudah dikunci</span>
    : ctx ? <SettlementReverseForm ctx={ctx} id={r.id} name={r.reference} gross={r.gross} reversed={r.reversed_at !== null} /> : null);
  const columns: [DataColumn<Payout>, ...DataColumn<Payout>[]] = [
    { id: "ref", label: "Referensi dan cabang", fill: true, cell: (r) => <ItemCell name={r.reference} code={r.reversed_at ? `${name(r.branch_id)} · ${off(r)}` : name(r.branch_id)} /> },
    { id: "tanggal", label: "Masuk rekening", cell: (r) => <span className="whitespace-nowrap">{formatDay(r.day)}</span> },
    { id: "metode", label: "Metode", cell: (r) => (machine(clearing?.of.get(r.id)) ? <span className="grid min-w-0"><span>{methodLabel(r.method)}</span><span className="text-xs text-muted-foreground">{machine(clearing?.of.get(r.id))}</span></span> : methodLabel(r.method)) },
    { id: "bruto", label: "Dicairkan", numeric: true, cell: (r) => rp(r.gross) },
    { id: "biaya", label: "Biaya", numeric: true, cell: (r) => rp(r.fee) },
    { id: "bersih", label: "Diterima", numeric: true, cell: (r) => <span className="font-medium">{rp(r.received)}</span> },
    { id: "aksi", label: "Status", cell: (r) => <span className="flex flex-wrap items-center gap-2">{r.reversed_at && <StatusBadge tone="locked">Dibatalkan</StatusBadge>}{back(r)}</span> },
  ];
  return (
    <section aria-labelledby="h-settlement" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      <div className="grid gap-0.5">
        <h2 id="h-settlement" className="m-0 text-base font-semibold text-foreground">Pencairan dari penyedia pembayaran</h2>
        <p className={muted}>{SETTLEMENT_NOTE}</p>
      </div>
      {groups.length > 0 && (
        <TableOrRows label="Uang yang menunggu cair" columns={waiting} rows={groups} rowKey={(g) => g.key} row={(g) => (
          <PlainRow key={g.key} title={[methodLabel(g.method as Payout["method"]), machine(g.machine_id)].filter(Boolean).join(" · ")} subtitle={`${name(g.branch_id)} · ${perDay(g)}`} trailing={rp(g.amount)}>{state(g)}</PlainRow>
        )} />
      )}
      {desk && groups.length === 0 && desk.open.length > 0 && (
        <p className={`${muted} tabular-nums`}>{`Menunggu cair hari ini: ${desk.open.map((o) => `${methodLabel(o.method)} ${name(o.branch_id)} ${rp(o.amount)}`).join(", ")}.`}</p>
      )}
      {!!desk?.split?.length && (
        <p className={`${muted} tabular-nums`}>{`Diterima pada periode ini: ${desk.split.map((x) => `${x.method === "edc" ? `EDC cicilan kartu ${x.label} bulan` : `${x.method === "voucher" ? "Voucher" : "Paylater"} ${x.label}`} ${name(x.branch_id)} ${rp(x.amount)} (${x.count} pembayaran)`).join(", ")}.`}</p>
      )}
      {desk && (desk.rows.length === 0
        ? <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">Belum ada pencairan yang dicatat pada periode ini.</p>
        : <Disclosure id="pencairan" summary="Pencairan yang sudah dicatat" count={desk.rows.length} open={open || undefined}>
          <div className="grid min-w-0 gap-3 pt-2">
          <TableOrRows label="Pencairan dari penyedia pembayaran" columns={columns} rows={page.rows} rowKey={(r) => r.id} row={(r) => (
          <PlainRow key={r.id} title={`${formatDay(r.day)} · ${methodLabel(r.method)}`} subtitle={`${r.reference} · ${name(r.branch_id)} · dicairkan ${rp(r.gross)}, biaya ${rp(r.fee)}${r.reversed_at ? ` · ${off(r)}` : ""}`} trailing={rp(r.received)}>
            {r.reversed_at && <StatusBadge tone="locked">Dibatalkan</StatusBadge>}{back(r)}
          </PlainRow>
        )} />
          <Pager text={page.text} pages={{ current: page.current, count: page.count, href }} />
          </div>
        </Disclosure>)}
    </section>
  );
}
