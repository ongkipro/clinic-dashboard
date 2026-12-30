// Ringkasan Keuangan (UX-22 ▸ Ringkasan, PR-33f; T-114). Presentational server component: props in, markup out; no data access (body.tsx
// wires the readers through data.ts and load.ts). Order: header with branch and period at the right of the title, the cues in one strip (open shifts, shift variance,
// reconciliation differences, gateway settlements pending; absent at zero), the four balances that matter first (money in, receivables,
// prepaid liability, commission owed), what they are made of (per method, aging, batches) with supplier payables, the other figures with
// refunds and write-offs, then the roll-forwards, each checked opening + movements = closing. Every figure links through a caller-supplied href.
// What stands beside what per page width: cells.ts. One state per screen; what the page cannot answer is one line at the end, never Rp0. Layout follows the container, never the viewport.
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { AttentionStrip, type AttentionItem } from "../../../../components/dashboard/attention-strip";
import { BarList } from "../../../../components/dashboard/bar-list";
import { KpiCard, KpiGrid } from "../../../../components/dashboard/kpi-card";
import { type CellLayout, DashboardCell, DashboardGrid, DashboardPage, fillRows } from "../../../../components/dashboard/page";
import { CardNote, SectionCard, UnavailableLine } from "../../../../components/dashboard/section-card";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { day, month } from "../../komisi/labels";
import { PATH as ROUTINE } from "../biaya-rutin/labels";
import { CashOutCard } from "../biaya-rutin/out-card";
import { PeriodBar } from "../period-bar";
import { cellsOf } from "./cells";
import {
  type Amount, BATCH, count, type FinanceSummaryData, type FinanceSummaryProps, k1Total, k5Total, ledgerLabel, methodLabel, money, PREPAID, rollCheck,
  type Roll, rp, sum, termLabel, UNAVAILABLE,
} from "./model";

const muted = "m-0 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]";
const button = cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1 no-underline"); // as SectionCard's link
const line = "flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 text-sm";
const amt = "tabular m-0 ml-auto text-right"; // an amount that wraps under its label stays in the right-hand column

const figure = (a: Amount) => (a.state === "value" ? { value: rp(a.rp) } : { unavailable: a.reason });
const amount = (a: Amount) => (a.state === "value" ? a.rp : null);

function cues(d: FinanceSummaryData): AttentionItem[] {
  const c = d.cues, g = d.gatewayPending;
  const items: AttentionItem[] = [];
  if (c.openShifts) items.push({ key: "shift", count: count(c.openShifts), label: "shift kasir belum ditutup", href: c.shiftHref });
  if (c.shiftVariance) items.push({ key: "selisih", count: count(c.shiftVariance), label: "selisih kas menunggu persetujuan", href: c.shiftHref });
  if (c.refundsToPay?.n) items.push({ key: "refund", count: count(c.refundsToPay.n), label: "refund siap dibayar", href: c.refundsToPay.href });
  if (c.reconStuck && c.reconHref) items.push({ key: "tertahan", count: count(c.reconStuck), label: "transaksi gagal masuk buku besar", detail: "tidak akan masuk sendiri, hubungi KlinikMu", href: c.reconHref });
  if (c.reconDiffs && c.reconHref) items.push({ key: "rekon", count: count(c.reconDiffs), label: "selisih dengan buku besar", href: c.reconHref });
  if (c.reconQueued && c.reconHref) items.push({ key: "antrean", count: count(c.reconQueued), label: "transaksi menunggu masuk buku besar", detail: "biasanya masuk sendiri, bukan selisih", href: c.reconHref });
  if (c.reconFailed && c.reconHref) items.push({ key: "rekon", label: "Rekonsiliasi", unavailable: "gagal dibaca", href: c.reconHref });
  const routine = d.cashOut?.routine.filter((r) => r.due_on <= d.cashOut!.today).length;
  if (routine) items.push({ key: "biaya-rutin", count: count(routine), label: "biaya rutin siap dicatat", href: ROUTINE });
  // T1b (0349): two reminders, from the first of the month until each due day has passed
  if (c.tax && !c.tax.deposit_late) items.push({ key: "setor-pph", count: rp(Number(c.tax.amount)), label: `PPh 21 komisi ${month(c.tax.month)} disetor paling lambat ${day(c.tax.deposit_by)}`, href: "/komisi" });
  if (c.tax) items.push({ key: "lapor-pph", count: "Lapor", label: `SPT PPh 21 ${month(c.tax.month)} paling lambat ${day(c.tax.return_by)}`, detail: "di Coretax", href: "/komisi" });
  for (const r of c.reviews ?? []) items.push({ key: `tinjau-${r.key}`, count: "Tinjau", label: r.label, detail: r.why === "version" ? "ada usulan baru" : "sudah ganti tahun", href: `/kepatuhan/${r.key}` });
  // a gateway figure is a cue only with a page to open (Panel 2); else it is said under the money per method or in the last line
  if (g.href && g.amount.state === "unavailable") items.push({ key: "gateway", label: "Pencairan tertunda", unavailable: g.amount.reason });
  else if (g.href && g.amount.state === "value" && (g.amount.rp !== 0 || (g.count ?? 0) > 0))
    items.push({ key: "gateway", count: rp(g.amount.rp), label: "pencairan tertunda", detail: g.count === null ? undefined : `${count(g.count)} transaksi`, href: g.href });
  return items;
}

const Facts = ({ rows }: { rows: [string, Amount][] }) => (
  <dl className="m-0 grid min-w-0 gap-1.5">
    {rows.map(([k, a]) => <div key={k} className={line}><dt>{k}</dt><dd className={cn(amt, "font-medium")}>{a.state === "value" ? money(a) : a.reason}</dd></div>)}
  </dl>
);

function Methods({ d, settlement }: { d: FinanceSummaryData; settlement: FinanceSummaryProps["settlement"] }) {
  const { methods, refundsCash } = d.k1;
  const g = d.gatewayPending;
  return (
    <SectionCard id="metode" title="Uang masuk per metode">
      {methods.length === 0 && refundsCash.state === "value" && <CardNote>Belum ada pembayaran pada periode ini.</CardNote>}
      {methods.length > 0 && <BarList label="Uang masuk per metode" items={methods.map((m) => ({ key: m.method, label: methodLabel(m.method), value: money(m.amount), amount: amount(m.amount), href: m.href }))} />}
      <p className={cn(line, "m-0 text-muted-foreground")}>
        <span>Refund uang</span><span className={amt}>{refundsCash.state !== "value" ? UNAVAILABLE : refundsCash.rp === 0 ? rp(0) : `−${rp(refundsCash.rp)}`}</span>
      </p>
      <p className={muted}>Refund uang termasuk DP dan saldo yang dicairkan. Pemakaian saldo pasien bukan uang masuk.</p>
      {!g.href && g.amount.state === "value" && g.amount.rp !== 0 && <p className={muted} data-gateway>{`QRIS, EDC, dan pembayaran online yang belum cair: ${rp(g.amount.rp)}`}</p>}
      {settlement && <Link href={settlement.href} className={cn(button, "mt-auto justify-self-start self-start")}>{settlement.label}<ChevronRight aria-hidden="true" className="size-4" /></Link>}
    </SectionCard>
  );
}

// What the check proves is the arithmetic (saldo awal + mutasi = saldo akhir), not a comparison with an outside balance (Kewajiban's
// "Tanpa saldo pembanding" / "Cocok per objek" badge): the word says so, so the two pages never seem to contradict each other.
function RollCard({ r }: { r: Roll }) {
  const c = rollCheck(r);
  const badge = c.state === "balanced" ? <StatusBadge tone="success">Cocok dengan mutasi</StatusBadge>
    : c.state === "mismatch" ? <StatusBadge tone="danger">{`Tidak cocok ${c.diff < 0 ? "−" : "+"}${rp(Math.abs(c.diff))}`}</StatusBadge>
    : <StatusBadge tone="neutral">Belum dapat dicocokkan</StatusBadge>;
  return (
    <section aria-labelledby={`roll-${r.ledger}`} data-roll={r.ledger} data-check={c.state} className="flex h-full min-w-0 flex-col gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 @t4/page:p-6">
      <h3 id={`roll-${r.ledger}`} className="m-0 min-w-0 text-base font-semibold leading-6 [overflow-wrap:anywhere]">{ledgerLabel(r.ledger)}</h3>
      <dl className="m-0 flex min-w-0 flex-1 flex-col gap-1.5">
        <div className={line}><dt className="text-muted-foreground">Saldo awal</dt><dd className={amt}>{money(r.opening)}</dd></div>
        {r.movements.filter((m) => m.rp !== 0).map((m) => (
          <div key={m.term} className={line}><dt className="min-w-0 [overflow-wrap:anywhere]">{termLabel(m.term)}</dt><dd className={amt}>{rp(m.rp)}</dd></div>
        ))}
        {/* closing balances line up across a row whatever the number of movements */}
        <div className={cn(line, "mt-auto border-t border-border pt-3 font-semibold")}><dt>Saldo akhir</dt><dd className={amt}>{money(r.closing)}</dd></div>
      </dl>
      {c.state === "unchecked" && <p className={muted}>{c.reason}</p>}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <Link href={r.href} className={button}>Lihat mutasi<span className="sr-only"> {ledgerLabel(r.ledger)}</span><ChevronRight aria-hidden="true" className="size-4" /></Link>
        {badge}
      </div>
    </section>
  );
}

export function FinanceSummary(p: FinanceSummaryProps) {
  const title = "Ringkasan Keuangan";
  const s = p.scope;
  const period = <PeriodBar action={s.action} from={s.from} to={s.to} today={s.today} branches={s.branches} branch={s.branch} />;
  if (p.state.kind !== "ready") return <ListPage as={p.as} title={title} toolbar={period} state={p.state} />;
  const d = p.state.data;
  const rolls = [...PREPAID.flatMap((l) => d.rolls.filter((r) => r.ledger === l)), ...d.rolls.filter((r) => !PREPAID.includes(r.ledger))];
  const aging: [string, Amount][] = [["0–30 hari", d.k4.aging.d0_30], ["31–60 hari", d.k4.aging.d31_60], ["61–90 hari", d.k4.aging.d61_90], ["Lebih dari 90 hari", d.k4.aging.d90]];
  const aged = aging.some(([, a]) => a.state === "value" && a.rp !== 0); // else the Piutang figure above says it once: nothing owed, or why it is not known
  const batches = d.commission.batchesUnavailable === undefined;
  const scopeName = s.branch ? s.branches.find((b) => b.id === s.branch)?.name ?? "Cabang" : "Semua Cabang";
  const { refunds } = d.refundsWriteOffs;
  const writtenOff = `Dihapusbukukan: ${money(d.refundsWriteOffs.writeOffs)}`;
  const missing = [
    ...(!d.gatewayPending.href && d.gatewayPending.amount.state === "unavailable" ? [{ label: "Pencairan tertunda", reason: d.gatewayPending.amount.reason }] : []),
    ...(d.commission.batchesUnavailable !== undefined ? [{ label: "Batch komisi", reason: d.commission.batchesUnavailable }] : []),
  ];
  const agingCard = aged && (
    <SectionCard id="umur" title="Umur piutang" link={{ label: "Lihat piutang", href: d.k4.href }}>
      <BarList label="Umur piutang" aging subject="office" items={aging.map(([k, a]) => ({ key: k, label: k, value: money(a), amount: amount(a) }))} />
    </SectionCard>
  );
  const owed = (
    <>
      {batches && (
        <SectionCard id="batch" title="Batch komisi" link={{ label: "Lihat komisi", href: d.commission.href }}>
          {d.commission.batches.length === 0 ? <CardNote>Belum ada batch komisi.</CardNote>
            : <Facts rows={d.commission.batches.map((b) => [`${BATCH[b.state]} (${count(b.count)})`, b.amount])} />}
        </SectionCard>
      )}
      <SectionCard id="utang" title="Utang pemasok" link={{ label: "Lihat utang", href: d.payables.href }}>
        <Facts rows={[["Jatuh tempo 7 hari ini", d.payables.due7], ["Lewat jatuh tempo", d.payables.overdue]]} />
      </SectionCard>
    </>
  );
  const figures = (
    <KpiGrid label="Angka lain" cols={4}>
      <KpiCard id="k2" label="Layanan selesai" {...figure(d.k2.amount)} note="Dihitung per cabang yang melayani, tanpa PPN" href={d.k2.href} />
      <KpiCard id="k3" label="Penjualan" {...figure(d.k3.amount)} note="Dihitung per cabang yang menjual, tanpa PPN" href={d.k3.href} />
      <KpiCard id="k6" label="Paket kedaluwarsa ke saldo" {...figure(d.k6.amount)} href={d.k6.href} />
      <KpiCard id="refund" label="Refund" {...(refunds.state === "value" ? { value: rp(refunds.rp), note: `Nilai yang sudah dibayar kembali atau masuk ke saldo pasien, tanpa PPN. ${writtenOff}` } : { unavailable: `${refunds.reason}. ${writtenOff}` })} href={d.refundsWriteOffs.href} />
    </KpiGrid>
  );
  const at = cellsOf({ aged });
  const all: { key: string; cell: CellLayout; body: React.ReactNode }[] = [
    { key: "metode", cell: at.methods, body: <Methods d={d} settlement={p.settlement} /> },
    { key: "umur", cell: at.aging, body: agingCard },
    { key: "terutang", cell: at.owed, body: owed },
    { key: "angka", cell: at.figures, body: figures },
  ];
  const cells = fillRows(all.filter((c) => c.body).map(({ cell, ...c }) => ({ ...c, ...cell })));
  return (
    <DashboardPage as={p.as}>
      <PageTitle title={title} subtitle={`${scopeName} · ${s.period}`} />
      {period}
      <AttentionStrip items={cues(d)} />

      <KpiGrid label="Angka utama" cols={4}>
        <KpiCard id="k1" label="Uang masuk" {...figure(k1Total(d.k1))} note="Semua metode, dikurangi refund uang" href={d.k1.href} />
        <KpiCard id="k4" label="Piutang" {...figure(sum(aging.map(([, a]) => a)))} note={`Lebih dari 90 hari: ${money(d.k4.aging.d90)}`} href={d.k4.href} />
        <KpiCard id="k5" label="Kewajiban prabayar" {...figure(k5Total(d.rolls))} note={`Paket yang kedaluwarsa dalam 30 hari: ${money(d.k5.packageExpiry30)}`} href={d.k5.href} />
        <KpiCard id="k17" label="Komisi terutang" {...figure(d.commission.owed)} note={d.commission.staffDebt ? `Piutang staf: ${rp(d.commission.staffDebt)}` : undefined} href={d.commission.href} />
      </KpiGrid>

      <DashboardGrid>{cells.map(({ key, body, ...cell }) => <DashboardCell key={key} {...cell}>{body}</DashboardCell>)}</DashboardGrid>

      {d.cashOut && <CashOutCard out={d.cashOut} link />}

      <section aria-labelledby="roll" className="grid min-w-0 gap-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 id="roll" className="m-0 text-base font-semibold text-foreground">Mutasi saldo</h2>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Link href={p.ledgerHref} className={button}>Jurnal & Buku Besar<ChevronRight aria-hidden="true" className="size-4" /></Link>
            {p.closeHref && <Link href={p.closeHref} className={button}>Tutup Bulan<ChevronRight aria-hidden="true" className="size-4" /></Link>}
            {p.taxHref && <Link href={p.taxHref} className={button}>Pajak<ChevronRight aria-hidden="true" className="size-4" /></Link>}
          </div>
        </div>
        {rolls.length === 0 ? <CardNote>Belum ada transaksi pada periode ini.</CardNote> : (
          // six ledgers: two, three or six across, never a row that is not full
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-stretch gap-4 @t2/page:grid-cols-2 @t3/page:grid-cols-3 @t6/page:grid-cols-6">
            {rolls.map((r) => <RollCard key={r.ledger} r={r} />)}
          </div>
        )}
      </section>
      <UnavailableLine items={missing} />
    </DashboardPage>
  );
}
