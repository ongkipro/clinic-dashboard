// The dashboard kit follows the page's own width (ADAPTIVE.md): the grid of twelfths, what happens when a block is missing, the loading page in
// the shape of the page, and the limits where growing stops. Markup only; positions in a browser are proved by the browser specs.
import { readdirSync, readFileSync } from "node:fs";
import { createElement as h, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { cellsOf, BRANCH_LOADING, OWNER_LOADING } from "../../src/app/(app)/ringkasan/owner/cells";
import type { Amount, OwnerSummaryData, Period } from "../../src/app/(app)/ringkasan/owner/model";
import { BranchDetail, OwnerSummary } from "../../src/app/(app)/ringkasan/owner/view";
import { BarList } from "../../src/components/dashboard/bar-list";
import { KpiGrid } from "../../src/components/dashboard/kpi-card";
import { DashboardCell, DashboardGrid, fillRows, type Span } from "../../src/components/dashboard/page";
import { DashboardSkeleton } from "../../src/components/dashboard/skeleton";
import { TableCard } from "../../src/components/dashboard/table-card";
import { ChartContainer } from "../../src/components/ui/chart";
import { rowsOf, spansOf } from "./support/grid.ts";

const html = renderToStaticMarkup;
const TIERS = ["t2", "t3", "t4", "t5", "t6"];
const cls = (out: string, slot: string) => out.match(new RegExp(`data-slot="${slot}"[^>]*class="([^"]*)"`))?.[1].replaceAll("&amp;", "&").replaceAll("&gt;", ">").split(" ") ?? [];

describe("DashboardGrid and DashboardCell", () => {
  it("a cell states its span on every step; a missing wider step keeps the one before, t2 is the full row", () => {
    const out = html(h(DashboardGrid, null, h(DashboardCell, { span: { t3: 6, t5: 4 }, children: "x" })));
    expect(cls(out, "dashboard-grid")).toEqual(expect.arrayContaining(["grid-cols-[minmax(0,1fr)]", "@t2/page:grid-cols-12"])); // one column on a phone
    expect(spansOf(out)).toEqual([[12, 6, 6, 4, 4]]);
    expect(cls(out, "dashboard-cell")).toEqual(expect.arrayContaining(["@container", "@t2/page:col-span-12", "@t3/page:col-span-6", "@t4/page:col-span-6", "@t5/page:col-span-4", "@t6/page:col-span-4"]));
  });

  it("every class of every span is written out in the source: Tailwind does not see one put together at run time", () => {
    const src = readFileSync("src/components/dashboard/page.tsx", "utf8");
    for (const t of TIERS) for (let n = 2; n <= 12; n++) expect(src).toContain(`"@${t}/page:col-span-${n}"`);
  });

  it("a pair stands side by side only on its own steps, and an odd last card fills its row", () => {
    const pair = (p: "t2" | "t2-t4" | "t3-t4" | "all") => cls(html(h(DashboardCell, { span: { t3: 6 }, pair: p, children: "x" })), "dashboard-cell");
    expect(pair("t2")).toContain("@t2/page:@max-t3/page:grid-cols-2");
    expect(pair("t2-t4")).toContain("@t2/page:@max-t5/page:grid-cols-2");
    expect(pair("t3-t4")).toContain("@t3/page:@max-t5/page:grid-cols-2");
    expect(pair("all")).toContain("@t2/page:grid-cols-2");
    for (const p of ["t2", "t2-t4", "t3-t4", "all"] as const) expect(pair(p).filter((c) => c.endsWith("[&>:last-child:nth-child(odd)]:col-span-2"))).toHaveLength(1);
  });

  it("figures end at the lower edge of their row: only the space under the values grows, so a value never moves", () => {
    expect(cls(html(h(DashboardCell, { span: { t3: 6 }, figures: true, children: "x" })), "dashboard-cell")).toContain("[&_[role=group]]:auto-rows-[min-content_min-content_auto]");
  });

  it("a figures cell of two twelfths of the widest page draws its cards one above the other", () => {
    const stacked = "@t6/page:[&_[role=group]]:grid-cols-[minmax(0,1fr)]";
    expect(cls(html(h(DashboardCell, { span: { t3: 6, t6: 2 }, figures: true, children: "x" })), "dashboard-cell")).toContain(stacked);
    expect(cls(html(h(DashboardCell, { span: { t3: 6, t6: 3 }, figures: true, children: "x" })), "dashboard-cell")).not.toContain(stacked);
  });

  it("fillRows leaves full rows as they are, and where a block is missing the last one of that row fills it", () => {
    const cells = (...spans: Span[]) => fillRows(spans.map((span) => ({ span }))).map((c) => TIERS.map((t) => c.span[t as keyof Span]));
    expect(cells({ t3: 6, t5: 4 }, { t3: 6, t5: 4 }, { t3: 6, t5: 4 }, { t3: 6, t5: 12 })).toEqual([[12, 6, 6, 4, 4], [12, 6, 6, 4, 4], [12, 6, 6, 4, 4], [12, 6, 6, 12, 12]]);
    expect(cells({ t3: 6, t5: 4 }, { t3: 6, t5: 4 }, { t3: 6, t5: 12 })).toEqual([[12, 6, 6, 4, 4], [12, 6, 6, 8, 8], [12, 12, 12, 12, 12]]);
    expect(cells({ t3: 4 })).toEqual([[12, 12, 12, 12, 12]]);
    expect(cells()).toEqual([]);
  });
});

const v = (rp: number): Amount => ({ state: "value", rp });
const no = { state: "unavailable", reason: "belum ada" } as const;
const period: Period = { label: "Minggu ini", basis: "Tanggal bayar", previousLabel: "minggu lalu" };
const data = (over: Partial<OwnerSummaryData>): OwnerSummaryData => ({
  attention: [], k1: { amount: v(1), previous: v(1), href: "/a" }, k2: { amount: v(1), previous: v(1), href: "/a" }, k3: { amount: v(1), previous: v(1), href: "/a" },
  k4: { amount: v(1), href: "/a", aging: { d0_30: v(1), d31_60: v(0), d61_90: v(0), d90: v(0) } }, k5: { amount: v(1), href: "/a", packageExpiry30: v(0) }, k6: { amount: v(0), href: "/a" },
  k10: { state: "value", newPatients: 1, returning: 1 }, k20: { state: "value", average: 1, invoices: 1 },
  k17: { amount: v(1), href: "/a" }, k18: { belowMin: 0, expiring30: 0, countVariance: 0, href: "/a" }, trend: [{ label: "M1", k1: v(1), k2: v(1) }], mix: no,
  funnel: { state: "value", lead: 1, booked: 0, arrived: 0, paid: 0, sources: { state: "rows", rows: [] }, href: "/lead" }, ...over,
});
const MIX: Partial<OwnerSummaryData> = { mix: { state: "rows", rows: [{ category: "Facial", k2: v(1), k7: { amount: v(1) }, href: "/a" }] } };
const NO_AGING: Partial<OwnerSummaryData> = { k4: { amount: no, href: "/a", aging: { d0_30: no, d31_60: no, d61_90: no, d90: no } } };
const NO_FUNNEL: Partial<OwnerSummaryData> = { funnel: no };
const league = [{ branchId: "a", name: "Cabang A", href: "/a", k1: v(1), k2: v(1) }] as unknown as React.ComponentProps<typeof OwnerSummary>["league"];
const home = (over: Partial<OwnerSummaryData>) => html(h(OwnerSummary, { scope: { label: "Semua Cabang", filtered: false }, period, league, leagueHref: "/c", state: { kind: "ready", data: data(over) } }));
const branch = (over: Partial<OwnerSummaryData>) => html(h(BranchDetail, { branch: "Cabang A", backHref: "/c", period, state: { kind: "ready", data: data(over) } }));

describe("Ringkasan Owner", () => {
  const STATES: [string, Partial<OwnerSummaryData>][] = [["full", {}], ["with mix", MIX], ["no aging", NO_AGING], ["no funnel", NO_FUNNEL], ["mix, no funnel", { ...MIX, ...NO_FUNNEL }],
    ["mix, no aging", { ...MIX, ...NO_AGING }], ["neither", { ...NO_AGING, ...NO_FUNNEL }], ["only mix", { ...MIX, ...NO_AGING, ...NO_FUNNEL }]];
  it.each(STATES)("fills every row on every step: %s", (_, over) => {
    for (const out of [home(over), branch(over)]) {
      const spans = spansOf(out);
      expect(spans.length).toBeGreaterThan(1);
      TIERS.forEach((t, i) => expect(rowsOf(spans, i).every((r) => r === 12), `${t}: ${rowsOf(spans, i)}`).toBe(true));
    }
  });

  it("stands as ADAPTIVE.md 4.1 draws it (one branch: 7 | 5 beside the chart, cells.ts)", () => {
    expect(spansOf(home({}))).toEqual([[12, 6, 6, 4, 4], [12, 6, 6, 4, 3], [12, 12, 12, 4, 3], [12, 12, 12, 12, 2]]);
    expect(spansOf(home(MIX))).toEqual([[12, 6, 6, 4, 4], [12, 6, 6, 4, 4], [12, 6, 6, 4, 4], [12, 6, 6, 4, 4], [12, 12, 12, 8, 8]]);
    expect(spansOf(branch({}))).toEqual([[12, 7, 7, 5, 5], [12, 5, 5, 3, 3], [12, 12, 12, 4, 4], [12, 12, 12, 12, 12]]);
    expect(spansOf(branch(MIX))).toEqual([[12, 7, 7, 5, 5], [12, 5, 5, 3, 3], [12, 6, 6, 4, 4], [12, 6, 6, 4, 4], [12, 12, 12, 8, 8]]);
    expect(cellsOf({ branches: true, mix: false }).side).not.toHaveProperty("pair"); // Cabang above Umur piutang: half an upright tablet broke the branch names over three lines
  });

  it("the loading page has the shape of the page", () => {
    const loading = (cells: typeof OWNER_LOADING) => html(h(DashboardSkeleton, { title: "T", cells }));
    expect(spansOf(loading(OWNER_LOADING))).toEqual(spansOf(home({})));
    expect(spansOf(loading(BRANCH_LOADING))).toEqual(spansOf(branch({})));
    expect(html(h(DashboardSkeleton, { title: "T" }))).toContain('data-slot="dashboard-grid"'); // also without cells of its own
  });
});

describe("where growing stops", () => {
  it("a group of figures fills the frame, whatever stands around it (ADAPTIVE.md 14)", () => {
    expect(html(h(KpiGrid, { label: "Angka", cols: 4, children: null }))).not.toContain("max-w-");
  });
  it("a bar list puts three or more items in two columns when its card is wide; a pair of label and value is at most 35em", () => {
    const list = (n: number) => html(h(BarList, { label: "L", items: Array.from({ length: n }, (_, i) => ({ key: `${i}`, label: `l${i}`, value: "1", amount: 1 })) }));
    expect(list(4)).toContain("@min-[34em]:grid-cols-2");
    expect(list(2)).not.toContain("grid-cols-2");
    expect(list(2).match(/<li [^>]*max-w-\[35em\]/g)).toHaveLength(2);
  });
  it("dense reaches the table, so a list without links is shorter", () => {
    const table = (dense?: boolean) => html(h(TableCard, { id: "t", title: "T", caption: "T", from: "22em", dense, empty: "-", columns: [{ id: "a", label: "A" }, { id: "b", label: "B" }], rows: [{ key: "1", cells: { a: "x", b: "y" } }] }));
    expect(table(true)).toMatch(/<td[^>]*class="[^"]*\bh-10\b/);
    expect(table()).not.toMatch(/<td[^>]*class="[^"]*\bh-10\b/);
  });
  it("a chart without a height of its own stops growing taller; the plot of a card fills its card", () => {
    const chart = (className?: string) => html(h(ChartContainer, { config: {}, className, children: h(Fragment) })).match(/data-slot="chart"[^>]*class="([^"]*)"/)?.[1].split(" ") ?? [];
    expect(chart()).toEqual(expect.arrayContaining(["aspect-video", "max-h-96", "w-full", "min-w-0"]));
    const plot = readFileSync("src/components/dashboard/trend-plot.tsx", "utf8").match(/<ChartContainer config=\{config\} className="([^"]*)"/)?.[1] ?? "";
    expect(chart(plot)).toEqual(expect.arrayContaining(["aspect-auto", "h-full", "max-h-none"]));
    expect(chart(plot)).not.toContain("max-h-96");
  });
  it("the kit arranges by the page's steps, never by the window, the orientation or a changed order", () => {
    for (const f of readdirSync("src/components/dashboard")) {
      const src = readFileSync(`src/components/dashboard/${f}`, "utf8").replace(/low:[^\s"]*order-\d/g, ""); // the head on a low window (DECIDED-q-ux UX-2)
      expect(src, f).not.toMatch(/(?<![@\w-])min-\[\d+px\]:grid-cols|orientation:|\border-(first|last|\d)|@container\/page/);
    }
  });
});
