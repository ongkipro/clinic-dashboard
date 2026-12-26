// Ringkasan Shift on Hari Ini (UX-6, PR-33c; T-111). Presentational server component: props in, markup out; no data access (page.tsx wires
// the loader). Order: header (branch, day, the shift's state, cashier and opening time), "Belum dibayar" as a strip (first on UX-6; absent at
// zero, said when unreadable: a missing answer is not an empty queue), the five figures, then the totals per tender with balance shown
// apart (not new money) beside the branch's other open shifts. Every figure links to the records behind it through a caller-supplied href
// (PR-33); unavailable reads "Belum tersedia" with its reason, never Rp0. No clinical content.
import { CalendarDays, ChevronRight } from "lucide-react";
import Link from "next/link";
import { AttentionStrip } from "../../../../components/dashboard/attention-strip";
import { KpiCard, KpiGrid } from "../../../../components/dashboard/kpi-card";
import { DashboardCell, DashboardGrid, DashboardHeader, DashboardPage, fillRows } from "../../../../components/dashboard/page";
import { CardNote, SectionCard } from "../../../../components/dashboard/section-card";
import { TableCard } from "../../../../components/dashboard/table-card";
import { PersonName } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import type { LinkTabItem } from "../../../../components/ui/link-tabs";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";
import { SHIFT_CELLS } from "./cells";
import { type Amount, type Count, count, money, net, qty, rp, SHIFT_STATE, type ShiftState, type ShiftSummaryData, type ShiftSummaryProps, sortTenders, tenderLabel, UNAVAILABLE } from "./model";

const TONE: Record<ShiftState, StatusTone> = { open: "neutral", pending_approval: "warning", recount: "danger", closed: "success" };
const figure = (a: Amount) => (a.state === "value" ? { value: rp(a.rp) } : { unavailable: a.reason });
const total = (c: Count) => (c.state === "value" ? { value: count(c.n) } : { unavailable: c.reason });

const NOT_YET = <span className="text-muted-foreground"><span aria-hidden="true">-</span><span className="sr-only">Belum tersedia</span></span>;
function Tenders({ d }: { d: ShiftSummaryData }) {
  const card = { id: "tender", title: "Total per metode" }; // alone in its row it fills it (ADAPTIVE.md section 13)
  if (d.tenders.state !== "value") return <SectionCard {...card}><CardNote>{`${UNAVAILABLE}. ${d.tenders.reason}`}</CardNote></SectionCard>;
  return (
    <TableCard {...card} caption="Total per metode pembayaran pada shift ini" from="40em" empty="Belum ada pembayaran pada shift ini."
      columns={[{ id: "m", label: "Metode" }, { id: "n", label: "Pembayaran", numeric: true }, { id: "in", label: "Diterima", numeric: true }, { id: "out", label: "Dikembalikan", numeric: true }, { id: "net", label: "Bersih", numeric: true }]}
      rows={sortTenders(d.tenders.rows).map((t) => ({
        key: t.method, href: t.href,
        cells: {
          m: <span className="grid"><span>{tenderLabel(t.method)}</span>{t.method === "balance" && <span className="text-xs font-normal text-muted-foreground">Bukan uang masuk</span>}</span>,
          // cash is not told before the cashier has counted: once in words, not "Belum tersedia" in each cell
          n: count(t.payments), ...(t.received.state !== "value" && t.paidOut.state !== "value"
            ? { in: <span className="text-muted-foreground">{t.received.reason}</span>, out: NOT_YET, net: NOT_YET }
            : { in: money(t.received), out: money(t.paidOut), net: <strong className="font-semibold">{money(net(t))}</strong> }),
        },
      }))} />
  );
}

function Others({ items }: { items: ShiftSummaryData["others"] }) {
  return (
    <SectionCard id="shift-lain" title="Shift lain yang terbuka">
      <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
        {items.map((o) => (
          <li key={o.href} className="min-w-0">
            <Link href={o.href} className="flex min-h-[var(--target)] min-w-0 items-center justify-between gap-2 py-1.5 text-sm font-medium text-foreground no-underline underline-offset-2 hover:underline focus-visible:underline">
              <span className="min-w-0 [overflow-wrap:anywhere]">{o.label}</span><ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

export function ShiftSummary({ tabs, back = "/hari-ini?tampilan=semua", ...p }: ShiftSummaryProps & { tabs?: readonly LinkTabItem[]; back?: string }) {
  const title = "Ringkasan Shift";
  if (p.state.kind !== "ready") return <ListPage as={p.as} title={title} filters={p.state.kind === "permission" || !tabs?.length ? undefined : [...tabs]} state={p.state} />;
  const d = p.state.data;
  const s = d.shift;
  const cells = fillRows([
    { key: "tender", ...SHIFT_CELLS.tenders, body: <Tenders d={d} /> },
    ...(d.others.length > 0 ? [{ key: "lain", ...SHIFT_CELLS.others, body: <Others items={d.others} /> }] : []),
  ]);
  return (
    <DashboardPage as={p.as}>
      <DashboardHeader title={title} tabs={tabs?.length ? { label: "Cabang", items: tabs } : undefined} actions={[{ label: "Hari Ini", href: back, icon: CalendarDays }]} primary={{ label: "Lihat shift", href: s.href }}
        scope={
          <span className="inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1">
            <span>{`${p.branch} · ${p.day}`}</span>
            <span id="shift" className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-1">{`${s.label} `}<span className="-my-0.5 inline-flex"><StatusBadge tone={TONE[s.state]}>{SHIFT_STATE[s.state]}</StatusBadge></span></span>
            <span><PersonName name={s.cashier} role="FO/Kasir" />{" · dibuka "}<span className="whitespace-nowrap">{s.openedAt}</span></span>
          </span>
        } />
      <AttentionStrip id="belum-bayar" title="Belum dibayar" items={d.unpaid.count.state === "unavailable"
        ? [{ key: "tagihan", label: "Tagihan terbuka", unavailable: d.unpaid.count.reason }]
        : d.unpaid.count.n > 0 ? [{ key: "tagihan", count: qty(d.unpaid.count), label: "tagihan terbuka (semua hari)", detail: `Sisa ${money(d.unpaid.total)}`, href: d.unpaid.href }] : []} />

      <KpiGrid label="Angka utama" cols={5}>
        {/* five cards on two or three columns: the first takes two, so no row is left short */}
        <div className="min-w-0 @min-[20em]:col-span-2 @min-[60em]:col-span-1">
          <KpiCard id="uang" label="Uang masuk shift ini" {...figure(d.moneyIn)} note="Semua metode kecuali saldo pasien, dikurangi pengembalian tunai" href={d.moneyIn.href} />
        </div>
        <KpiCard id="jual" label="Penjualan shift ini" {...figure(d.sales)} note="Tagihan terbit pada shift ini, tanpa PPN" href={d.sales.href} />
        {/* the next three count the day's board, not the shift */}
        <KpiCard id="datang" label="Pasien datang" {...total(d.arrivals.count)} note="Hari ini" href={d.arrivals.href} />
        <KpiCard id="tidak-datang" label="Tidak datang" {...total(d.noShows.count)} note="Hari ini" href={d.noShows.href} />
        <KpiCard id="terbuka" label="Kunjungan belum ditutup" {...total(d.openVisits.count)} note={d.openVisits.older ? `Hari ini, ditambah ${d.openVisits.older} dari hari sebelumnya` : "Hari ini"} href={d.openVisits.href} />
      </KpiGrid>

      <DashboardGrid>{cells.map(({ key, body, ...cell }) => <DashboardCell key={key} {...cell}>{body}</DashboardCell>)}</DashboardGrid>
    </DashboardPage>
  );
}
