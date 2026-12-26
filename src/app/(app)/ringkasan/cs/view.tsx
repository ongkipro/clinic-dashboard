// Ringkasan CS (UX-36, PR-33e; T-113). Presentational server component: props in, markup out; no data access (body.tsx wires the
// readers). Order: header with the branch tabs, the "Perlu ditangani" strip (leads past the SET-20 target, unassigned, reservations not
// confirmed per branch, own reported complaints, survey), the response figures, then the weekly K14 trend, the overdue leads by name beside it and K13 by source (cells.ts). The list of
// people has any length, so it shows SHOWN of them and opens the rest in place. A card exists only when it has something to say: without a lead in
// opening hours there is no chart, and the table takes the row. Unavailable reads "Belum tersedia", never 0. No clinical content.
import Link from "next/link";
import { AttentionStrip, type AttentionItem } from "../../../../components/dashboard/attention-strip";
import { ChartCard } from "../../../../components/dashboard/chart-card";
import { KpiCard, KpiGrid } from "../../../../components/dashboard/kpi-card";
import { DashboardCell, DashboardGrid, DashboardHeader, DashboardPage, fillRows } from "../../../../components/dashboard/page";
import { CardNote, SectionCard, UnavailableLine } from "../../../../components/dashboard/section-card";
import type { ChartSeries } from "../../../../components/dashboard/series";
import { TableCard } from "../../../../components/dashboard/table-card";
import { TrendChart } from "../../../../components/dashboard/trend-chart";
import { ListPage } from "../../../../components/templates/templates";
import type { LinkTabItem } from "../../../../components/ui/link-tabs";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { csCells } from "./cells";
import {
  conversion, count, type Count, type CsSummaryData, type CsSummaryProps, inbox, minutes, mixText, only15, percent, rate, type Ratio, sortFunnel, sourceLabel, UNAVAILABLE, type WaitingLead,
} from "./model";

const sameShare = (a: Ratio, b?: Ratio) => a.state === "value" && b?.state === "value" && a.num === b.num && a.den === b.den;
const NO_LEADS = "Belum ada lead pada jam buka";

// A reader that FAILED stays in the strip: an unread queue is not an empty one.
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function attention(d: CsSummaryData): AttentionItem[] {
  const { overdue, unassigned } = inbox(d);
  const late = `lead lewat ${count(d.slaMinutes)} menit`;
  const of = (key: string, label: string, c: Count, href?: string, detail?: string): AttentionItem[] =>
    c.state === "unavailable" ? [{ key, label: capital(label), unavailable: c.reason }] : c.n > 0 ? [{ key, count: count(c.n), label, href, detail }] : [];
  return [
    ...of("lewat", late, d.waitingUnavailable ? { state: "unavailable", reason: d.waitingUnavailable } : { state: "value", n: overdue.length + (d.afterHours ?? 0) }, d.inboxHref.overdue,
      d.afterHours ? `${count(d.afterHours)} masuk di luar jam buka` : undefined), // one number, the rows of the list behind it
    ...of("belum", "lead belum ditugaskan", unassigned, d.inboxHref.unassigned),
    ...d.unconfirmed.flatMap((u) => of(u.key, "janji belum dikonfirmasi (7 hari)", u.count, u.href, u.detail)),
    ...(d.complaints ? of("complaints", "keluhan yang Anda laporkan lewat target", d.complaints.count, d.complaints.href) : []),
    ...of("survei", "skor kunjungan rendah belum ditindaklanjuti", d.lowSurveys.count, d.lowSurveys.href),
  ];
}

function Figures({ d }: { d: CsSummaryData }) {
  const k = d.k14;
  const off = "state" in k ? k.reason : undefined;
  const same = !("state" in k) && only15(k.slaMix.map((m) => m.minutes)) && sameShare(k.within, k.within15); // every lead was held to 15 minutes: the fixed 15-minute share is the same figure
  const share = (r?: Ratio) => (r?.state === "value" && r.den > 0 ? { value: rate(r) } : { unavailable: off ?? (r?.state === "unavailable" ? r.reason : NO_LEADS) });
  return (
    <KpiGrid label="Angka utama" cols={same ? 3 : 4}>
      {/* the reader counts today's leads still without a first response */}
      <KpiCard id="lead-baru" label="Lead hari ini belum dibalas" {...(d.newToday.state === "value" ? { value: count(d.newToday.n) } : { unavailable: d.newToday.reason })} />
      <KpiCard id="k14" label="Dibalas tepat waktu" {...share("state" in k ? undefined : k.within)} note={"state" in k ? undefined : mixText(k.slaMix)} />
      {!same && <KpiCard id="k14-15" label="Dibalas ≤ 15 menit" {...share("state" in k ? undefined : k.within15)}
        note={!("state" in k) && k.within15.state === "value" ? `${count(k.within15.num)} dari ${count(k.within15.den)} lead` : undefined} />}
      <KpiCard id="k14-median" label="Waktu balas (nilai tengah)"
        {...(!("state" in k) && k.median !== null ? { value: minutes(k.median) } : { unavailable: off ?? (share("state" in k ? undefined : k.within).value ? "Belum ada lead yang dibalas" : NO_LEADS) })} />
    </KpiGrid>
  );
}

const SERIES: readonly ChartSeries[] = [{ key: "within", label: "Dibalas tepat waktu", color: 1 }];

// The weekly trend, or the reason there is no chart (drawn only from a week that has leads; a week without them is a gap, not 0 %).
function trend(k: CsSummaryData["k14"]): { card: React.ReactNode } | { missing: string } {
  if ("state" in k) return { missing: k.reason };
  const known = k.trend.flatMap((w) => (w.within.state === "value" && w.within.den > 0 ? [w.within] : []));
  if (known.length === 0) {
    const refused = k.trend.find((w) => w.within.state === "unavailable")?.within;
    return { missing: refused?.state === "unavailable" ? refused.reason : `${NO_LEADS.toLowerCase()} dalam 8 minggu terakhir` };
  }
  const meeting = known.filter((r) => r.num * 100 >= 90 * r.den).length; // PRD target ≥ 90%
  const finding = `Target 90% tercapai di ${meeting} dari ${known.length} minggu`;
  return {
    card: (
      <ChartCard id="respons" title={finding} description="Lead dibalas dalam batas waktu yang berlaku saat lead masuk, pada jam buka, per minggu" series={SERIES}
        values={{ of: "minggu ini", by: { within: rate(k.trend[k.trend.length - 1].within) } }}
        table={{ caption: "Persentase lead dibalas dalam batas waktu yang berlaku saat lead masuk, per minggu", columns: [{ id: "w", label: "Minggu" }, { id: "p", label: "Tepat waktu", numeric: true }],
          rows: k.trend.map((w) => ({ key: w.label, cells: { w: w.label, p: rate(w.within) } })) }}>
        <TrendChart series={SERIES} format="persen" label={`Lead dibalas dalam batas waktu per minggu. ${finding}.`} data={k.trend.map((w) => ({ label: w.label, within: percent(w.within) }))} />
      </ChartCard>
    ),
  };
}

// The contact is the link; the wait stays under it, so a long name is never squeezed at 390 px or 200 % text.
function LeadRows({ leads }: { leads: readonly WaitingLead[] }) {
  return (
    <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
      {leads.map((l) => (
        <li key={l.id} className="grid min-w-0 justify-items-start gap-0.5 py-2.5 first:pt-0 last:pb-0">
          <Link href={l.href} className="inline-flex min-h-[var(--target)] min-w-0 items-center text-sm font-medium text-primary no-underline [overflow-wrap:anywhere] hover:underline">{l.contact}</Link>
          <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <span className="min-w-0 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
              {[sourceLabel(l.source), l.branch ?? "Belum diarahkan ke cabang", l.assigned ? null : "Belum ditugaskan"].filter(Boolean).join(" · ")}
            </span>
            <StatusBadge tone="warning">{`Menunggu ${minutes(l.waitingMinutes)}`}</StatusBadge>
          </span>
        </li>
      ))}
    </ul>
  );
}

const SHOWN = 4; // about the height of the chart beside it; the rest opens in place
function Overdue({ d, leads }: { d: CsSummaryData; leads: readonly WaitingLead[] }) {
  return (
    <SectionCard id="lead-lewat" title={`Lead lewat ${count(d.slaMinutes)} menit`} description="Menunggu paling lama di atas">
      <LeadRows leads={leads.slice(0, SHOWN)} />
      {leads.length > SHOWN && (
        <details className="min-w-0 border-t border-border pt-1">
          <summary className="inline-flex min-h-[var(--target)] cursor-pointer items-center text-sm font-medium text-primary">{`${count(leads.length - SHOWN)} lead lainnya`}</summary>
          <LeadRows leads={leads.slice(SHOWN)} />
        </details>
      )}
    </SectionCard>
  );
}

function Sources({ d }: { d: CsSummaryData }) {
  const k = d.k13;
  // six short columns: a tighter gutter lets the table fit a 390 px phone without scrolling
  const card = { id: "sumber", title: "Konversi lead per sumber", link: { label: "Lihat lead", href: d.k14.href }, className: "[&_:is(th,td):not(:first-child)]:pl-1 [&_:is(th,td):not(:last-child)]:pr-1 @t3/page:[&_th:first-child]:w-[14%]" };
  if ("state" in k) return <SectionCard {...card}><CardNote>{`${UNAVAILABLE}. ${k.reason}.`}</CardNote></SectionCard>;
  return (
    <TableCard {...card} description={k.period} caption="Lead, booking, datang dan bayar per sumber" from="24em" empty="Belum ada lead pada periode ini."
      columns={[{ id: "s", label: "Sumber" }, ...["Lead", "Booking", "Datang", "Bayar", "Konversi"].map((label) => ({ id: label, label, numeric: true }))]}
      rows={sortFunnel(k.rows).map((r) => ({ key: r.source, href: r.href,
        cells: { s: sourceLabel(r.source), Lead: count(r.lead), Booking: count(r.booked), Datang: count(r.arrived), Bayar: count(r.paid), Konversi: rate(conversion(r)) } }))} />
  );
}

export function CsSummary(p: CsSummaryProps & { tabs?: readonly LinkTabItem[] }) {
  const title = "Ringkasan CS";
  if (p.state.kind !== "ready") return <ListPage as={p.as} title={title} state={p.state} />;
  const d = p.state.data;
  const { overdue } = inbox(d);
  const t = trend(d.k14);
  const chart = "card" in t ? t.card : null;
  const people = overdue.length > 0 ? <Overdue d={d} leads={overdue} /> : null;
  const at = csCells({ chart: chart !== null, people: people !== null });
  const cells = fillRows([
    { key: "tren", ...at.trend, body: chart },
    { key: "lewat", ...at.late, body: people },
    { key: "sumber", ...at.sources, body: <Sources d={d} /> },
  ].filter((c) => c.body));
  const tabs = p.tabs?.length ? { label: "Cabang", items: p.tabs } : undefined;
  return (
    <DashboardPage as={p.as}>
      {/* the branch name is hidden where every tab is in view; on a phone the tab row scrolls and may hide the active one */}
      <DashboardHeader title={title} tabs={tabs}
        scope={<><span className={tabs && "@min-[48em]:hidden"}>{`${p.scope} · `}</span>{p.period && `${p.period} · `}Respons dihitung pada jam buka cabang</>} />
      <AttentionStrip items={attention(d)} />
      <Figures d={d} />
      <DashboardGrid>{cells.map(({ key, body, ...cell }) => <DashboardCell key={key} {...cell}>{body}</DashboardCell>)}</DashboardGrid>
      <UnavailableLine items={"missing" in t ? [{ label: "Tren respons lead per minggu", reason: t.missing }] : []} />
    </DashboardPage>
  );
}
