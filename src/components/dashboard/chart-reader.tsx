"use client";
// A chart that is read by hand: the values stand above the plot in fixed columns, at rest those of the last period (of bars: the fullest), and
// follow the period nearest to the pointer or finger, or the arrow keys (one slider, spoken with its period and values). A finger that moves
// up or down still scrolls the page. Every value is also in the card's data table, without JavaScript.
import { cn } from "cn";
import { useMemo, useRef, useState } from "react";
import { CHART_FORMAT } from "./chart-format";
import { type ChartSeries, SERIES_COLOR } from "./series";
import { Reading, TrendChart, type TrendChartProps } from "./trend-chart";

const NONE = "Belum tersedia";

function Key({ s, bar }: { s: ChartSeries; bar: boolean }) {
  return bar
    ? <svg aria-hidden="true" width="12" height="12"><rect x="1" y="1" width="10" height="10" rx="2" fill={SERIES_COLOR[s.color]} fillOpacity={s.dashed ? 0.35 : 1} stroke={SERIES_COLOR[s.color]} /></svg>
    : <svg aria-hidden="true" width="16" height="6"><line x1="1" x2="15" y1="3" y2="3" stroke={SERIES_COLOR[s.color]} strokeWidth="2.5" strokeLinecap={s.dashed ? undefined : "round"} strokeDasharray={s.dashed ? "4 2" : undefined} /></svg>;
}

export function ChartReader({ chart, values }: { chart: TrendChartProps; values?: { of: string; by: Record<string, string> } }) {
  const { series, data, format, label } = chart;
  const bar = chart.kind === "bar";
  const end = data.length - 1;
  // at rest: the last period; of a day in bars the fullest hour, which is what its title says
  const rest = useMemo(() => {
    if (!bar) return end;
    const of = data.map((d) => Number(d[series[0].key] ?? 0));
    return of.indexOf(Math.max(...of));
  }, [bar, data, series, end]);
  const [read, setRead] = useState<number | null>(null);
  const [kept, setKept] = useState<ChartSeries["color"] | null>(null); // the series that stays in front (styles/figures.css)
  const places = useRef<readonly number[]>([]);
  const at = Math.max(0, Math.min(end, read ?? rest));
  const reading = useMemo(() => ({ at, placed: (p: readonly number[]) => { places.current = p; } }), [at]);
  if (end < 0) return null;

  const period = String(data[at].label);
  const full = (s: ChartSeries) => {
    const v = data[at][s.key];
    return typeof v === "number" ? CHART_FORMAT[format].full(v) : NONE;
  };
  const still = at === end && values !== undefined; // the page's own words for the last period ("minggu ini")
  const nearest = (e: React.PointerEvent<HTMLElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    let best = -1;
    places.current.forEach((p, i) => { if (!Number.isNaN(p) && (best < 0 || Math.abs(p - x) < Math.abs(places.current[best] - x))) best = i; });
    if (best >= 0 && best !== at) setRead(best);
    else if (best >= 0 && read === null) setRead(best);
  };
  const step: Record<string, number> = { ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, Home: 0, End: end };

  return (
    <div data-slot="chart-reader" data-front={kept ?? undefined} className="chart-reader flex min-w-0 flex-1 flex-col gap-2">
      <ul aria-label="Keterangan grafik" className={cn("m-0 -mx-2 grid list-none gap-y-2 p-0 text-xs text-muted-foreground", series.length > 1 ? "@min-[18em]:grid-cols-2" : "grid-cols-1", series.length > 2 && "@min-[40em]:grid-cols-4")}>
        {series.map((s) => {
          const text = (
            <>
              <span className="flex min-w-0 items-center gap-1.5"><Key s={s} bar={bar} /><span className="min-w-0 [overflow-wrap:anywhere]">{s.label}</span></span>
              <span className="block min-w-0">
                <strong data-read={s.key} className="tabular text-lg font-bold leading-7 text-foreground">{still ? values.by[s.key] : full(s)}</strong>{" "}
                <span data-read="period" className="whitespace-nowrap @max-[30em]:block">{still ? values.of : period}</span>
              </span>
            </>
          );
          return (
            <li key={s.key} data-series={s.key} className="grid min-w-0">
              {series.length > 1
                ? <button type="button" data-c={s.color} aria-pressed={kept === s.color} onClick={() => setKept((k) => (k === s.color ? null : s.color))} className="chart-key -my-1 grid min-w-0 max-w-full cursor-pointer gap-0.5 rounded-md px-2 py-1 text-left">{text}</button>
                : <span className="grid min-w-0 gap-0.5 px-2">{text}</span>}
            </li>
          );
        })}
      </ul>
      <div role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={end} aria-valuenow={at}
        aria-valuetext={`${period}: ${series.map((s) => `${s.label} ${full(s)}`).join(", ")}`}
        className="chart-plot relative min-h-60 min-w-0 flex-1 rounded-md"
        onPointerDown={nearest} onPointerMove={nearest}
        onPointerLeave={(e) => { if (e.pointerType === "mouse") setRead(null); }}
        onBlur={() => setRead(null)}
        onKeyDown={(e) => {
          const to = step[e.key];
          if (to === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
          e.preventDefault();
          setRead(Math.max(0, Math.min(end, to)));
        }}>
        <Reading value={reading}><TrendChart {...chart} /></Reading>
      </div>
    </div>
  );
}
