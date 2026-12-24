// Ringkasan Owner (UX-20) and Cabang league / branch detail (UX-37), PR-33a (T-109). Presentational server components: props in, markup out;
// no data access. Order: compact header, "Perlu ditangani" strip, main figures, setup line, trend beside league and aging, funnel, the
// remaining figures (kit: components/dashboard; the arrangement per page width: cells.ts). Every figure links to the records behind it through a caller-supplied href (PR-33); an
// unavailable figure reads "Belum tersedia" with its reason, never Rp0. States other than ready are the ListPage template's.
import { BranchTargetCard } from "../../../../components/dashboard/branch-target";
import type { BranchTargets } from "../../../../modules/commission/targets/targets";
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { AttentionStrip } from "../../../../components/dashboard/attention-strip";
import { BarList } from "../../../../components/dashboard/bar-list";
import { ChartCard } from "../../../../components/dashboard/chart-card";
import { DetailPart } from "../../../../components/dashboard/figure-detail";
import { FigureShares, FigureTrend } from "../../../../components/dashboard/figure-trend";
import { KpiCard, KpiGrid } from "../../../../components/dashboard/kpi-card";
import { FIGURE_SUBJECT } from "../../../../components/dashboard/kpi-icons";
import { type CellLayout, DashboardCell, DashboardGrid, DashboardHeader, DashboardPage, fillRows, type HeaderAction } from "../../../../components/dashboard/page";
import { CardNote, SectionCard, UnavailableLine } from "../../../../components/dashboard/section-card";
import type { ChartSeries } from "../../../../components/dashboard/series";
import { SetupDisclosure } from "../../../../components/dashboard/setup-disclosure";
import { TableCard } from "../../../../components/dashboard/table-card";
import { TrendChart } from "../../../../components/dashboard/trend-chart";
import { BackLink, ListPage } from "../../../../components/templates/templates";
import { TabMenu } from "../../../../components/dashboard/tab-menu";
import { LinkTabs } from "../../../../components/ui/link-tabs";
import { Skeleton } from "../../../../components/ui/skeleton";
import {
  type Amount, amountShown, ATTENTION_LABEL, type Attention, type BranchDetailProps, type Contribution, count, delta, K7_NOTE, K9_WINDOWS, LEAGUE_KEYS, LEAGUE_LABEL,
  type LeagueKey, type LeagueProps, type LeagueRow, money, moneyWithReason, NO_RECOMMENDATION, NO_RECOMMENDED_VALUE, openAttention, type OwnerSummaryData, type OwnerSummaryProps,
  type Period, type Ratio, ratioShown, type Shown, rp, sortLeague, TREND_H, trendDomain, trendFinding, trendY, UNAVAILABLE,
} from "./model";
import { cellsOf } from "./cells";
import type { GoLiveRow } from "./go-live";
import { GoLiveCard } from "./go-live-card";
import { setupGroups, type SetupItem } from "./setup";

const muted = "m-0 max-w-[65ch] text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]";

type Filter = { label: string; href: string; active?: boolean };
type Missing = { label: string; reason?: string };

// An Amount as the card's value or its reason.
const shown = (a: Amount) => (a.state === "value" ? { value: rp(a.rp) } : { unavailable: a.reason });
const compared = (k: { amount: Amount; previous: Amount }, period: Period) => delta(k.amount, k.previous, period.previousLabel, period.whole) ?? undefined;

function contribution(c: Contribution) {
  return c.note && c.amount.state === "value" ? `${money(c.amount)} · ${K7_NOTE[c.note]}` : c.note ? K7_NOTE[c.note] : money(c.amount);
}

// "Perlu ditangani" (UX-20 section 1): measured zeros are dropped by openAttention; a count nobody could read stays, with its reason.
function Attention({ items }: { items: Attention[] }) {
  return (
    <AttentionStrip items={openAttention(items).map((a) => ("state" in a
      ? { key: a.key, label: ATTENTION_LABEL[a.key], unavailable: a.reason }
      : { key: a.key, count: count(a.count), label: ATTENTION_LABEL[a.key], href: a.href, area: a.key === "stok_klinis" ? "/stok" : undefined }))} />
  );
}

// GAP-17 "Persiapan klinik": what is missing before go-live, one closed line; nothing renders when complete.
export function SetupCard({ items }: { items: SetupItem[] }) {
  return <SetupDisclosure groups={setupGroups(items)} />;
}

const SERIES: readonly ChartSeries[] = [{ key: "k1", label: "Uang masuk", color: 1 }, { key: "k2", label: "Layanan selesai", color: 2, dashed: true }];

// Weekly money in vs completed services. The static SVG stands in until the plot hydrates; the card's data table carries every value.
function Trend({ weeks }: { weeks: OwnerSummaryData["trend"] }) {
  const finding = trendFinding(weeks);
  const known = weeks.flatMap((w) => [w.k1, w.k2]).filter((a): a is { state: "value"; rp: number } => a.state === "value").map((a) => a.rp);
  if (known.length === 0) return <SectionCard id="tren" title="Tren mingguan"><CardNote>{`${finding}.`}</CardNote></SectionCard>;
  const dom = trendDomain(known); // contains Rp0 and every known SIGNED value: money in is net of cash refunds, so a week can be negative and must stay in the plot
  const negative = known.some((v) => v < 0);
  const W = 320;
  const H = TREND_H;
  const x = (i: number) => (weeks.length < 2 ? W / 2 : 8 + (i * (W - 16)) / (weeks.length - 1));
  const y = (v: number) => trendY(v, dom);
  const base = y(0); // the Rp0 baseline: the bottom edge for non-negative data, the top edge for all-negative, in between for mixed
  // a gap in the data breaks the line instead of drawing to zero
  const path = (k: "k1" | "k2") => weeks.reduce((acc, w, i) => {
    const a = w[k];
    if (a.state !== "value") return `${acc} `;
    const prevKnown = i > 0 && weeks[i - 1][k].state === "value";
    return `${acc}${prevKnown ? "L" : "M"}${x(i).toFixed(1)},${y(a.rp).toFixed(1)}`;
  }, "").trim();
  const chartLabel = `Grafik mingguan uang masuk dan layanan selesai. ${finding}.${negative ? " Garis dasar grafik adalah Rp0; ada minggu di bawah garis dasar." : ""}`;
  const fallback = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={chartLabel} className="absolute inset-0 h-full w-full">
      <line data-baseline="rp0" x1="0" x2={W} y1={base} y2={base} stroke="var(--separator)" strokeWidth="1" />
      <path d={path("k1")} fill="none" stroke="var(--chart-1)" strokeWidth="2" />
      <path d={path("k2")} fill="none" stroke="var(--chart-2)" strokeWidth="2" strokeDasharray="4 4" />
    </svg>
  );
  return (
    <ChartCard id="tren" title={finding} description="Per minggu, dalam rupiah" series={SERIES}
      values={{ of: "minggu ini", by: { k1: money(weeks[weeks.length - 1].k1), k2: money(weeks[weeks.length - 1].k2) } }}
      note={negative ? "Garis dasar grafik adalah Rp0. Minggu di bawah garis dasar berarti pengembalian melebihi uang yang masuk pada minggu itu." : undefined}
      table={{
        caption: "Uang masuk dan layanan selesai per minggu",
        columns: [{ id: "minggu", label: "Minggu" }, { id: "k1", label: "Uang masuk", numeric: true }, { id: "k2", label: "Layanan selesai", numeric: true }],
        rows: weeks.map((w) => ({ key: w.label, cells: { minggu: w.label, k1: money(w.k1), k2: money(w.k2) } })),
      }}>
      <TrendChart series={SERIES} format="rupiah" label={chartLabel} fallback={fallback}
        data={weeks.map((w) => ({ label: w.label, k1: w.k1.state === "value" ? w.k1.rp : null, k2: w.k2.state === "value" ? w.k2.rp : null }))} />
    </ChartCard>
  );
}

function League({ rows, href }: { rows: LeagueRow[]; href: string }) {
  return (
    <TableCard id="liga" title="Cabang" link={{ label: "Buka Cabang", href }} caption="Cabang menurut uang masuk" from="22em" empty="Belum ada cabang aktif."
      columns={[{ id: "nama", label: "Cabang" }, { id: "k1", label: "Uang masuk", numeric: true, mark: 1 }, { id: "k2", label: "Layanan selesai", numeric: true, mark: 2 }]}
      rows={sortLeague(rows, "k1").map((r) => ({ key: r.branchId, href: r.href, cells: { nama: r.name, k1: moneyWithReason(r.k1), k2: moneyWithReason(r.k2) } }))} />
  );
}

// The quick detail of a figure: what the page has read anyway, split per branch and per week.
const amountOf = (a: Amount) => (a.state === "value" ? a.rp : null);
function perBranchAndWeek(k: "k1" | "k2", weeks: OwnerSummaryData["trend"], league: LeagueRow[] | undefined, period: Period) {
  const subject = FIGURE_SUBJECT[k];
  const known = weeks.filter((w) => w[k].state === "value");
  const branches = league && league.length > 1 ? sortLeague(league, k) : [];
  if (branches.length === 0 && known.length === 0) return undefined;
  return (
    <>
      {branches.length > 0 && <DetailPart title={`Per cabang, ${period.label.toLowerCase()}`}><BarList label="Per cabang" subject={subject} items={branches.map((r) => ({ key: r.branchId, label: r.name, value: money(r[k]), amount: amountOf(r[k]) }))} /></DetailPart>}
      {known.length > 0 && <DetailPart title={`${weeks.length} minggu terakhir`}><BarList label="Per minggu" subject={subject} items={[...weeks].reverse().map((w) => ({ key: w.label, label: w.label, value: money(w[k]), amount: amountOf(w[k]) }))} /></DetailPart>}
    </>
  );
}

const BUCKETS = [["d0_30", "0–30 hari"], ["d31_60", "31–60 hari"], ["d61_90", "61–90 hari"], ["d90", "Lebih dari 90 hari"]] as const;

// Funnel lead by source (PR-33a "channel funnel"): the sources are those of the SAME scope as the total row above them (clinic, or this branch).
function Funnel({ f }: { f: Extract<OwnerSummaryData["funnel"], { state: "value" }> }) {
  const cells = (label: string, r: { lead: number; booked: number; arrived: number; paid: number }) =>
    ({ sumber: label, lead: count(r.lead), booking: count(r.booked), datang: count(r.arrived), bayar: count(r.paid) });
  const sources = f.sources.state === "rows" ? f.sources.rows : null;
  return (
    <TableCard id="funnel" title="Funnel lead" description="Dari lead sampai bayar, per sumber" link={f.href ? { label: "Lihat lead", href: f.href } : undefined}
      caption="Funnel lead per sumber" from="22em" dense empty="Belum ada lead pada periode ini."
      columns={[{ id: "sumber", label: "Sumber" }, { id: "lead", label: "Lead", numeric: true }, { id: "booking", label: "Booking", numeric: true }, { id: "datang", label: "Datang", numeric: true }, { id: "bayar", label: "Bayar", numeric: true }]}
      rows={sources?.length === 0 ? [] : [{ key: "semua", cells: cells("Semua sumber", f) }, ...(sources ?? []).map((r) => ({ key: r.source, cells: cells(r.label, r) }))]}>
      {f.sources.state === "unavailable" && <p className={muted}>{`Per sumber: ${UNAVAILABLE}. ${f.sources.reason}`}</p>}
    </TableCard>
  );
}

// Every card of a row has the same order: label, what the figure covers, value, then at most one short fact. How a figure is counted stands
// once, in the line that ends the page.
// The remaining figures (UX-20 names them last). One nobody could read goes to the quiet line, so the row holds only answers; when fewer
// than two answer, all keep their place and say why.
function moreFigures(d: OwnerSummaryData, period: Period): { cards: React.ComponentProps<typeof KpiCard>[]; missing: Missing[] } {
  const stock: { value: string; note: string } | { unavailable: string } = "state" in d.k18 ? { unavailable: d.k18.reason }
    : { value: `${count(d.k18.belowMin)} item`, note: `${count(d.k18.expiring30)} batch dekat kedaluwarsa · ${count(d.k18.countVariance)}\u00a0selisih hitung stok` };
  const all = [
    { id: "k18", label: "Risiko stok", basis: "Di bawah minimum", href: d.k18.href, ...stock },
    { id: "k6", label: "Paket kedaluwarsa ke saldo", basis: period.label, href: d.k6.href, ...shown(d.k6.amount) },
  ];
  const known = all.filter((k) => !("unavailable" in k));
  if (known.length < 2) return { cards: all, missing: [] };
  return { cards: known, missing: all.flatMap((k) => ("unavailable" in k ? [{ label: k.label, reason: k.unavailable }] : [])) };
}

function SummaryBody({ d, period, setup, league, leagueHref, target, one }: { d: OwnerSummaryData; period: Period; target?: BranchTargets | null; one?: boolean; setup?: SetupItem[]; league?: LeagueRow[]; leagueHref?: string }) {
  const more = moreFigures(d, period);
  const aging = BUCKETS.map(([key, label]) => ({ key, label, a: d.k4.aging[key] }));
  const unknownAge = aging.find((b) => b.a.state !== "value")?.a;
  const missing: Missing[] = [
    ...(unknownAge?.state === "unavailable" ? [{ label: "Umur piutang", reason: unknownAge.reason }] : []),
    ...(d.mix.state === "unavailable" ? [{ label: "Mix perawatan", reason: d.mix.reason }] : []),
    ...(d.funnel.state === "unavailable" ? [{ label: "Funnel lead", reason: d.funnel.reason }] : []),
    ...more.missing,
  ];

  const ages = <BarList label="Umur piutang" aging subject={FIGURE_SUBJECT.k4} items={aging.map(({ key, label, a }) => ({ key, label, value: money(a), amount: amountOf(a) }))} />;
  const agingCard = !unknownAge && <SectionCard id="umur" title="Umur piutang">{ages}</SectionCard>;
  const trendOf = (k: "k1" | "k2") => <FigureTrend id={k} values={d.trend.map((w) => amountOf(w[k]))} />;
  const funnelCard = d.funnel.state === "value" && <Funnel f={d.funnel} />;
  const mixCard = d.mix.state === "rows" && (
    <SectionCard id="mix" title="Mix perawatan" description="Layanan selesai per kategori">
      {d.mix.rows.length === 0 ? <CardNote>Belum ada layanan selesai pada periode ini.</CardNote> : (
        <BarList label="Mix perawatan" items={d.mix.rows.map((m) => ({ key: m.category, label: m.category, value: money(m.k2), amount: m.k2.state === "value" ? m.k2.rp : null, note: `Kontribusi: ${contribution(m.k7)}`, href: m.href }))} />
      )}
    </SectionCard>
  );
  const leagueCard = league && leagueHref && <League rows={league} href={leagueHref} />;
  const figures = (
    // an odd last card fills its row while the grid is two across
    <div className={"grid min-w-0 @min-[20em]:@max-[40em]:[&_section:last-child:nth-child(odd)]:col-span-2"}>
      <KpiGrid label="Angka lain" cols={more.cards.length as 2 | 3 | 4}>{more.cards.map((k) => <KpiCard key={k.id} {...k} />)}</KpiGrid>
    </div>
  );
  const at = cellsOf({ branches: Boolean(leagueCard), mix: Boolean(mixCard) });
  // a block nobody could read is absent and its neighbour takes the room
  const all: { key: string; cell: CellLayout; body: React.ReactNode }[] = [
    { key: "tren", cell: at.trend, body: <Trend weeks={d.trend} /> },
    { key: "samping", cell: at.side, body: (leagueCard || agingCard) && <>{leagueCard}{agingCard}</> },
    { key: "mix", cell: at.mix, body: mixCard },
    { key: "funnel", cell: at.funnel, body: funnelCard },
    { key: "angka", cell: at.figures, body: figures },
  ];
  const cells = fillRows(all.filter((c) => c.body).map(({ cell, ...c }) => ({ ...c, ...cell })));

  return (
    <>
      <Attention items={d.attention} />
      <KpiGrid label="Angka utama" cols={4}>
        <KpiCard id="k1" label="Uang masuk" basis={period.label} href={d.k1.href} {...shown(d.k1.amount)} delta={compared(d.k1, period)} trend={trendOf("k1")} detail={perBranchAndWeek("k1", d.trend, league, period)} />
        <KpiCard id="k2" label="Layanan selesai" basis={period.label} href={d.k2.href} {...shown(d.k2.amount)} delta={compared(d.k2, period)} trend={trendOf("k2")} detail={perBranchAndWeek("k2", d.trend, league, period)} />
        {/* K10 counts visits: over a day that is the people who came, over a week somebody may count twice */}
        <KpiCard id="k10" label={period.whole ? "Pasien hari ini" : "Kunjungan pasien"} basis={period.label}
          {...(d.k10.state === "value" ? { value: count(d.k10.newPatients + d.k10.returning), note: `${count(d.k10.newPatients)} baru, ${count(d.k10.returning)} kembali` } : { unavailable: d.k10.reason })} />
        <KpiCard id="k20" label="Rata-rata per tagihan" basis={`${period.label}, dari penjualan`}
          {...(d.k20.state === "unavailable" ? { unavailable: d.k20.reason } : d.k20.average === null ? { value: "Belum ada tagihan" } : { value: rp(d.k20.average), note: `${count(d.k20.invoices)} tagihan` })} />
      </KpiGrid>
      <KpiGrid label="Posisi dan penjualan" cols={4}>
        <KpiCard id="k4" label="Piutang" basis="Posisi hari ini" href={d.k4.href} {...shown(d.k4.amount)} note={`Lebih dari 90 hari: ${money(d.k4.aging.d90)}`}
          trend={!unknownAge && <FigureShares values={aging.map(({ a }) => amountOf(a) ?? 0)} />} detail={!unknownAge && <DetailPart title="Umur piutang">{ages}</DetailPart>} />
        <KpiCard id="k5" label="Kewajiban prabayar" basis="Posisi hari ini" href={d.k5.href} {...shown(d.k5.amount)} note={`Paket kedaluwarsa ≤ 30 hari: ${money(d.k5.packageExpiry30)}`} />
        <KpiCard id="k3" label="Penjualan" basis={period.label} href={d.k3.href} {...shown(d.k3.amount)} delta={compared(d.k3, period)} />
        <KpiCard id="k17" label="Komisi terutang" basis="Posisi hari ini" href={d.k17.href} {...shown(d.k17.amount)} note={d.k17.staffDebt ? `Piutang staf: ${money({ state: "value", rp: d.k17.staffDebt })}` : undefined} />
      </KpiGrid>
      {setup && <SetupCard items={setup} />}
      <BranchTargetCard data={target} one={one} />
      <DashboardGrid>{cells.map(({ key, body, ...cell }) => <DashboardCell key={key} {...cell}>{body}</DashboardCell>)}</DashboardGrid>
      <div className="grid min-w-0 gap-1 @t3/page:grid-cols-2 @t3/page:gap-x-4">
        <p className={muted}>{`Dasar periode: ${period.basis.charAt(0).toLowerCase()}${period.basis.slice(1)}. Layanan selesai menurut cabang pelaksana, penjualan menurut cabang penjual, keduanya tanpa PPN.`}{period.comparison && <span className="hidden max-[699px]:inline">{` ${period.comparison}.`}</span>}</p>
        <UnavailableLine items={missing} />
      </div>
    </>
  );
}

const scopeLine = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ");
// One line on a phone: which days are compared ("pada hari yang sama") is then only in the line that ends the page.
function comparedScope(period: Period, ...before: string[]) {
  const [to, days] = (period.comparison ?? "").split(/(?= pada )/);
  return <>{scopeLine(...before, to)}{days && <span className="max-[699px]:hidden">{days}</span>}</>;
}

// UX-20: consolidated or one-branch owner summary. `primary` and `actions` are the owner's page actions of 19:46 (Setujui; Ekspor, Kirim Ringkasan).
export function OwnerSummary(p: OwnerSummaryProps & { filters?: Filter[]; primary?: { label: string; href: string }; actions?: HeaderAction[]; setup?: SetupItem[]; goLive?: GoLiveRow[]; target?: BranchTargets | null }) {
  const title = p.title ?? "Ringkasan";
  if (p.state.kind !== "ready") return <ListPage as={p.as} title={title} state={p.state} />;
  return (
    <DashboardPage as={p.as}>
      <DashboardHeader title={title} scope={comparedScope(p.period, p.scope.label)} tabs={p.filters && { label: "Periode", items: p.filters }} actions={p.actions} primary={p.primary} />
      {p.goLive && <GoLiveCard rows={p.goLive} />}
      <SummaryBody d={p.state.data} period={p.period} setup={p.setup} league={p.league} leagueHref={p.leagueHref} target={p.target} one={p.scope.filtered} />
    </DashboardPage>
  );
}

// One league figure as text plus, when it is not a number, the reason AS TEXT: a tooltip is never the only place a reason lives (keyboard, touch, zoom).
function leagueShown(r: LeagueRow, k: LeagueKey): Shown {
  switch (k) {
    case "k1": case "k2": case "k17": return amountShown(r[k]);
    case "k7": return r.k7.amount.state === "value" ? { text: contribution(r.k7), reason: null } : amountShown(r.k7.amount);
    case "k10": return r.k10.state === "value" ? { text: `${count(r.k10.newPatients)} baru / ${count(r.k10.returning)} kembali`, reason: null } : { text: UNAVAILABLE, reason: r.k10.reason };
    case "k9": return ratioShown(r.k9, NO_RECOMMENDATION);
    default: return ratioShown(r[k]);
  }
}
// The card's headline figure (the sorted KPI) with its reason, when it has one, under it.
function LeagueFigure({ s, note }: { s: Shown; note: string | null }) {
  return (
    <div className="grid min-w-0 gap-0.5">
      <p data-figure="" className="tabular m-0 text-[clamp(1.125rem,12cqi,1.5rem)] font-bold leading-8 tracking-tight [overflow-wrap:anywhere]">{s.text}</p>
      {s.reason && <p data-reason="" className={muted}>{s.reason}</p>}
      {note && <p className={muted}>{note}</p>}
    </div>
  );
}
// K12 leaves out what the clinic cancelled itself; the count stands with the rate in every card, zero included.
const leagueNote = (r: LeagueRow, k: LeagueKey) => (k === "k12" && r.k12Clinic !== undefined ? `Dibatalkan klinik: ${count(r.k12Clinic)} janji` : null);

// "x dari y (p %)" for one K9 window, as a count and as a value; a zero denominator has no share and says so.
const share = (r: Ratio, fmt: (n: number) => string, noData: string): Shown => {
  const t = ratioShown(r, noData);
  return r.state === "value" && r.den > 0 ? { text: `${fmt(r.num)} dari ${fmt(r.den)} (${t.text})`, reason: null } : t;
};

// K9 Rencana dipilih (Appendix A): the whole result — selected ÷ recommended within 30 / 60 / 90 days, as a count AND as a value — in an expansion a keyboard can open
// (a native <details>: Enter / Space on the summary). The league cell above it is the 30-day COUNT and is labelled so.
function K9Expansion({ d, branch }: { d: LeagueRow["k9Detail"]; branch: string }) {
  return (
    <details data-k9="" className="group min-w-0 pt-2">
      <summary className="flex min-h-[var(--target)] w-fit max-w-full cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-primary hover:underline [&::-webkit-details-marker]:hidden"><ChevronRight aria-hidden="true" className="size-4 shrink-0 group-open:rotate-90" /><span className="min-w-0">Rencana dipilih: 30, 60, 90 hari<span className="sr-only">{` ${branch}`}</span></span></summary>
      {d.state === "unavailable" ? (
        <p className={muted}>{`${UNAVAILABLE}. ${d.reason}`}</p>
      ) : (
        <ul aria-label="Rencana dipilih menurut jangka waktu" className="m-0 grid list-none divide-y divide-border p-0 text-sm">
          {K9_WINDOWS.map((n) => {
            const c = share(d.windows[n].count, count, NO_RECOMMENDATION);
            const v = share(d.windows[n].value, rp, NO_RECOMMENDED_VALUE); // recommended items can exist with no value (Rp0 items): that is a different reason from "no plan"
            return (
              <li key={n} data-k9-window={n} className="grid min-w-0 gap-0.5 py-2">
                <span className="font-semibold">{`${n} hari`}</span>
                <span className="tabular [overflow-wrap:anywhere]">{`Jumlah: ${c.text}${c.reason ? `. ${c.reason}` : ""}`}</span>
                <span className="tabular [overflow-wrap:anywhere]">{`Nilai: ${v.text}${v.reason ? `. ${v.reason}` : ""}`}</span>
              </li>
            );
          })}
        </ul>
      )}
    </details>
  );
}

// Branch cards across, by the number of branches: never more columns than branches, and four go from two to four, so no column stays empty. They end
// with the frame (ADAPTIVE.md 14).
const ACROSS = {
  1: "",
  2: "@t2/page:grid-cols-2",
  3: "@t2/page:grid-cols-2 @t3/page:grid-cols-3",
  4: "@t2/page:grid-cols-2 @t5/page:grid-cols-4",
  5: "@t2/page:grid-cols-2 @t3/page:grid-cols-3 @t5/page:grid-cols-4",
} as const;

const SORT = "Urutkan menurut";
// The loading page of Perbandingan Cabang in its own shape. The sort links are laid out but not drawn, so the cards start where they will stand.
export function LeagueLoading() {
  const title = "Cabang";
  return (
    <DashboardPage as="section">
      <DashboardHeader title={title} scope={<Skeleton className="my-0.5 h-4 w-56 max-w-full" />} />
      <div role="status" aria-busy="true" aria-label={`Memuat ${title}`} className="grid min-w-0 gap-4">
        <div aria-hidden="true" className="invisible grid min-w-0 gap-1.5">
          <p className="m-0 text-xs font-medium">{SORT}</p>
          <span className="hidden h-(--target) @t2/page:@max-t3/page:block" />
          <LinkTabs label="Urutkan" variant="pills" as="div" items={LEAGUE_KEYS.map((k) => ({ label: LEAGUE_LABEL[k], href: "#" }))} className="@t2/page:@max-t3/page:hidden" />
        </div>
        <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4", ACROSS[2])}>
          {[0, 1].map((i) => <Skeleton key={i} className="min-h-[36rem] w-full rounded-[var(--radius-group)]" />)}
        </div>
      </div>
    </DashboardPage>
  );
}

// UX-37 Cabang: league sortable by every PR-33a branch KPI; sort links are supplied by the caller (server-side sort state). F1-22: the
// period tabs (Minggu ini / Bulan ini) are the caller's too, and keep the sort.
export function BranchLeague(p: LeagueProps & { filters?: Filter[] }) {
  const title = "Cabang";
  if (p.state.kind !== "ready") return <ListPage as={p.as} title={title} state={p.state} />;
  const sorts = LEAGUE_KEYS.map((k) => ({ label: LEAGUE_LABEL[k], href: p.sortHrefs[k], active: k === p.sort }));
  const rows = sortLeague(p.state.data, p.sort);
  if (rows.length === 0) return <ListPage as={p.as} title={title} filters={p.filters} state={{ kind: "empty", message: "Belum ada cabang aktif." }} />;
  return (
    <DashboardPage as={p.as}>
      <DashboardHeader title={title} scope={scopeLine(p.scope.label, p.period.basis)} tabs={p.filters && { label: "Periode", items: p.filters }} />
      <div className="grid min-w-0 gap-1.5">
        <p aria-hidden="true" className="m-0 text-xs font-medium text-muted-foreground">{SORT}</p>
        {/* on an upright tablet ten chips take three rows: there one button names the choice and holds the rest */}
        <TabMenu label="Urutkan" items={sorts} className="hidden justify-self-start @t2/page:@max-t3/page:inline-flex" />
        <LinkTabs label="Urutkan" ariaCurrent="true" variant="pills" as="div" items={sorts} className="@t2/page:@max-t3/page:hidden" />
      </div>
      {/* Ten KPI columns never fit one row (≈ 1470 px at 100 %, wider with enlarged text): one card per branch at every width, the sorted KPI first and the rest listed, so
          nothing needs a horizontal scroll (WCAG 1.4.10; Panel 2, 2026-11-19).
          The cards share one set of rows (subgrid: name, sorted KPI, the other nine, expansion), so a KPI is at one height in every card and reads across. */}
      <ul aria-label={`Liga cabang, urut menurut ${LEAGUE_LABEL[p.sort]}`} className={cn("m-0 -mb-4 grid list-none grid-cols-[minmax(0,1fr)] gap-x-4 p-0", ACROSS[Math.min(rows.length, 5) as keyof typeof ACROSS])}>
        {rows.map((r) => (
          <li key={r.branchId} className="row-span-12 mb-4 grid min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-subgrid rounded-[var(--radius-group)] border border-border bg-card p-4 @min-[40em]:p-6">
            <Link href={r.href} className="flex min-h-[var(--target)] items-center justify-between gap-2 text-base font-semibold text-foreground no-underline hover:underline">
              <span className="min-w-0 [overflow-wrap:anywhere]">{r.name}</span><ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </Link>
            <div className="@container grid min-w-0 content-start gap-1 pt-1 pb-4">
              <p className="m-0 text-xs text-muted-foreground">{LEAGUE_LABEL[p.sort]}</p>
              <LeagueFigure s={leagueShown(r, p.sort)} note={leagueNote(r, p.sort)} />
            </div>
            <dl className="row-span-9 m-0 grid grid-cols-[minmax(0,1fr)] grid-rows-subgrid divide-y divide-border border-t border-border">
              {LEAGUE_KEYS.filter((k) => k !== p.sort).map((k) => {
                const v = leagueShown(r, k);
                const note = leagueNote(r, k);
                return (
                  <div key={k} className="flex min-w-0 flex-wrap content-start items-baseline justify-between gap-x-3 py-2 text-sm">
                    <dt className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">{LEAGUE_LABEL[k]}</dt>
                    <dd className={cn("tabular m-0 ml-auto min-w-0 text-right [overflow-wrap:anywhere]", v.reason ? "text-muted-foreground" : "font-medium")}>{v.text}</dd>
                    {/* the reason is its own row of the same group (a <dt> may have several <dd>): full width, plain text — not a tooltip */}
                    {v.reason && <dd data-reason="" className="m-0 w-full basis-full text-xs text-muted-foreground [overflow-wrap:anywhere]">{v.reason}</dd>}
                    {note && <dd className="m-0 w-full basis-full text-xs text-muted-foreground [overflow-wrap:anywhere]">{note}</dd>}
                  </div>
                );
              })}
            </dl>
            <K9Expansion d={r.k9Detail} branch={r.name} />
          </li>
        ))}
      </ul>
    </DashboardPage>
  );
}

// UX-37 branch detail: the same cards as UX-20, for one branch (no strip, setup or league). `filters`: the period tabs of the home page (R4
// 147 P2); the way back comes before the content.
export function BranchDetail(p: BranchDetailProps & { filters?: Filter[]; target?: BranchTargets | null }) {
  const back = { label: "Semua cabang", href: p.backHref };
  if (p.state.kind !== "ready") return <ListPage as={p.as} title={p.branch} back={back} state={p.state} />;
  return (
    <DashboardPage as={p.as}>
      <div className="grid min-w-0">
        <BackLink {...back} />
        <DashboardHeader title={p.branch} scope={p.period.comparison && comparedScope(p.period)} tabs={p.filters && { label: "Periode", items: p.filters }} />
      </div>
      <SummaryBody d={p.state.data} period={p.period} target={p.target} one />
    </DashboardPage>
  );
}
