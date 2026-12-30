// The refunds of a list or of a search, in one table (AU-money-14). No state and no "use client": the page and the search use it.
import { DataTable, UntilTier } from "../../../components/templates/data-table";
import { PersonCell } from "../../../components/templates/person";
import { StatusBadge } from "../../../components/ui/status-badge";
import { refundDeadline } from "../../../modules/cashier/refunds/deadline";
import type { RefundKind, RefundListRow } from "../../../modules/cashier/refunds/refunds";
import { day, rp } from "../kasir/labels";
import { causeLabel, DEADLINE, KIND, plainDay, refundState } from "./refund-model";

const noWrap = (v: string) => <span className="whitespace-nowrap">{v}</span>;
const open = (f: RefundListRow) => f.kind !== "deposit" && (f.state === "requested" || f.state === "approved");
const to = (f: RefundListRow) => (f.kind === "deposit" ? "DP booking dikembalikan (klinik membatalkan)" : f.kind === "payout" ? "Pencairan saldo"
  : f.covered >= f.amount ? "Item lain di tagihan yang sama" : f.covered > 0 ? `${rp(f.covered)} ke item lain, ${rp(f.amount - f.covered)} ke saldo` : f.destination === "balance" ? "Ke saldo pasien" : "Uang ke pasien");
const why = (f: RefundListRow) => [f.type && f.kind === "line" && KIND[f.type as RefundKind], causeLabel(f.cause)].filter(Boolean).join(" · ") || null;

export function RefundTable({ rows, tz, now, branches }: { rows: RefundListRow[]; tz: string; now: string; /** refunds of more than one branch */ branches: boolean }) {
  return (
    <DataTable caption="Refund" from="48em" rows={rows} rowKey={(f) => `${f.kind}-${f.id}`} columns={[
      // A returned booking deposit has no page of its own: plain text, not a link back to this list.
      { id: "pasien", label: "Pasien", cell: (f) => (
        <PersonCell name={f.patient?.name ?? "Pasien"} href={f.kind === "deposit" ? undefined : `/piutang/refund/${f.id}`}
          detail={<>{f.patient && noWrap(f.patient.mrn)}{branches && ` · ${f.branch}`}<UntilTier at="t3">{to(f)}</UntilTier><UntilTier at="t4">{[`Diajukan ${day(f.requested_at, f.timezone ?? tz)}`, why(f)].filter(Boolean).join(" · ")}</UntilTier></>} />
      ) },
      { id: "jumlah", label: "Jumlah", numeric: true, cell: (f) => noWrap(rp(f.amount)) },
      { id: "tujuan", label: "Tujuan", at: "t3", cell: to },
      { id: "sebab", label: "Sebab", at: "t4", cell: (f) => why(f) ?? "Tidak dicatat" },
      { id: "diajukan", label: "Diajukan", at: "t4", cell: (f) => noWrap(day(f.requested_at, f.timezone ?? tz)) },
      { id: "tenggat", label: "Dibayar paling lambat", cell: (f) => {
        const t = refundDeadline(f.requested_at, new Date(now), f.timezone ?? tz);
        const mark = DEADLINE[t.state];
        return open(f) ? <span className="inline-flex min-w-0 flex-wrap items-center gap-2">{noWrap(plainDay(t.payBy))}{mark && <StatusBadge tone={mark.tone}>{mark.label}</StatusBadge>}</span> : "Selesai";
      }, off: (f) => !open(f) },
      { id: "status", label: "Status", cell: (f) => { const s = refundState(f); return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>; } },
    ]} />
  );
}
