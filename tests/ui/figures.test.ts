// Figure cards and charts (components/dashboard; DESIGN.md Subjects): what the server sends before any script runs. Pointer, press and focus
// are in the browser specs.
import { createElement as h, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AttentionStrip } from "../../src/components/dashboard/attention-strip";
import { ChartCard } from "../../src/components/dashboard/chart-card";
import { FigureShares, FigureTrend, realPeriods } from "../../src/components/dashboard/figure-trend";
import { KpiCard } from "../../src/components/dashboard/kpi-card";
import type { ChartSeries } from "../../src/components/dashboard/series";
import { TrendChart, type TrendChartProps } from "../../src/components/dashboard/trend-chart";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const SOON = "Tren tampil mulai periode kedua.";

describe("the trend of a figure", () => {
  it("starts with the first period that had a value; a zero or a gap after it counts as it is", () => {
    expect(realPeriods([0, 0, 5, 0, 3])).toEqual([5, 0, 3]);
    expect(realPeriods([null, 0, 0])).toEqual([]);
  });
  it("needs two real periods, and says so instead of drawing one point", () => {
    for (const values of [[], [0, 0, 0], [0, 0, 12], [null, 12, null]]) expect(html(h(FigureTrend, { id: "k1", values })), String(values)).toContain(SOON);
    const two = html(h(FigureTrend, { id: "k1", values: [0, 5, 12] }));
    expect(two).not.toContain(SOON);
    expect(two).toMatch(/<svg data-trend="line"[^>]*aria-hidden="true"/);
  });
  it("breaks at a period without an answer, stays inside its box and shows no end where the last period has none", () => {
    const out = html(h(FigureTrend, { id: "k1", values: [4, 9, null, -3, 6] }));
    expect(out.match(/figure-stroke/g)).toHaveLength(2);
    expect(out).not.toMatch(/NaN|Infinity/);
    for (const m of out.matchAll(/class="figure-stroke" d="([^"]+)"/g)) for (const [, , y] of m[1].matchAll(/(-?[\d.]+) (-?[\d.]+)/g)) { expect(Number(y)).toBeGreaterThanOrEqual(4); expect(Number(y)).toBeLessThanOrEqual(24); }
    expect(html(h(FigureTrend, { id: "k1", values: [4, 9, null] }))).not.toContain("figure-end");
  });
  it("shares are one bar; a part of nothing stays as an empty piece", () => {
    const out = html(h(FigureShares, { values: [3, 0, 1, 0] }));
    expect(out.match(/<i/g)).toHaveLength(4);
    expect(out.match(/data-has/g)).toHaveLength(2);
  });
});

describe("a figure card", () => {
  const card = (p: Partial<Parameters<typeof KpiCard>[0]>) => html(h(KpiCard, { id: "k1", label: "Uang masuk", value: "Rp5", ...p }));
  it("wears the colour of its figure; another figure is neutral", () => {
    expect(card({})).toMatch(/<section[^>]*class="figure f1|<section[^>]*class="[^"]*\bf1\b/);
    expect(card({ id: "k3" })).toMatch(/<section[^>]*class="[^"]*\bf0\b/);
    expect(card({})).not.toContain("tile-host"); // without a target it answers to nothing
  });
  it("the plate is a button of its own only where the parts were sent, and only when the figure is known", () => {
    const open = card({ href: "/a", detail: "ISI" });
    expect(open).toMatch(/<button[^>]*aria-label="Rincian cepat Uang masuk"/);
    expect(open).toContain('aria-haspopup="dialog"');
    expect(open.match(/<a /g)).toHaveLength(1);
    expect(open).not.toMatch(/<a [^>]*>(?:(?!<\/a>).)*<button/); // never one inside the other
    expect(card({ href: "/a" })).not.toContain("<button");
    expect(card({ href: "/a", value: undefined, unavailable: "Belum dihitung", detail: "ISI", trend: "TREN" })).not.toMatch(/<button|TREN/);
  });
});

describe("a chart is read above its plot", () => {
  const SERIES: ChartSeries[] = [{ key: "a", label: "Uang masuk", color: 1 }, { key: "b", label: "Layanan selesai", color: 2, dashed: true }];
  const DATA = [{ label: "1 Des–7 Des", a: 100, b: 40 }, { label: "8 Des–14 Des", a: 900, b: null }, { label: "15 Des–21 Des", a: 300, b: 70 }];
  const chart = (p: Partial<TrendChartProps> = {}, more: object = {}) => {
    const props = { series: SERIES, data: DATA, format: "rupiah", label: "Grafik mingguan", ...p } as TrendChartProps;
    return html(h(ChartCard as FunctionComponent<Record<string, unknown>>, {
      id: "t", title: "Judul", kind: p.kind, series: props.series, table: { caption: "Angka", columns: [{ id: "w", label: "Minggu" }, { id: "a", label: "Uang masuk", numeric: true }], rows: [] }, ...more,
    }, h(TrendChart, props)));
  };
  const read = (out: string) => [...out.matchAll(/data-read="[^"]+"[^>]*>([^<]*)</g)].map((m) => m[1]);

  it("at rest it reads the last period, in the page's own words where it sent them", () => {
    expect(read(chart())).toEqual(["Rp300", "15 Des–21 Des", "Rp70", "15 Des–21 Des"]);
    expect(read(chart({}, { values: { of: "minggu ini", by: { a: "Rp300", b: "Rp70" } } }))).toEqual(["Rp300", "minggu ini", "Rp70", "minggu ini"]);
  });
  it("bars rest at the fullest period", () => expect(read(chart({ kind: "bar", format: "jumlah" }))).toEqual(["900", "8 Des–14 Des", "Belum tersedia", "8 Des–14 Des"]));
  it("is one slider, spoken with its period and values; a gap is no zero", () => {
    expect(chart()).toMatch(/role="slider" tabindex="0" aria-label="Grafik mingguan" aria-valuemin="0" aria-valuemax="2" aria-valuenow="2" aria-valuetext="15 Des–21 Des: Uang masuk Rp300, Layanan selesai Rp70"/);
    expect(chart({ data: DATA.slice(0, 2) })).toContain('aria-valuetext="8 Des–14 Des: Uang masuk Rp900, Layanan selesai Belum tersedia"');
  });
  it("two series differ by colour and stroke, and each can be put in front; one alone needs no button", () => {
    const out = chart();
    expect(out).toContain('stroke="var(--chart-1)"');
    expect(out).toMatch(/stroke="var\(--chart-2\)"[^>]*stroke-dasharray="4 2"/);
    expect(out.match(/class="chart-key/g)).toHaveLength(2);
    expect(chart({ series: [SERIES[0]] })).not.toContain("chart-key");
  });
  it("the table head of a series wears its colour", () => expect(chart()).toMatch(/class="figure-mark[^"]*bg-chart-1"><\/span>Uang masuk/));
  it("without data it draws nothing", () => expect(chart({ data: [] })).not.toContain("slider"));
});

describe("Perlu ditangani", () => {
  it("an item that leads somewhere has the plate of that area; one that does not stays plain words", () => {
    const out = html(h(AttentionStrip, { items: [{ key: "a", count: "3", label: "resep menunggu", href: "/stok/item" }, { key: "b", count: "1", label: "selisih kas" }] }));
    expect(out.match(/data-slot="tile"/g)).toHaveLength(1);
    expect(out).toMatch(/data-size="sm" class="tile f4"/);
  });
});
