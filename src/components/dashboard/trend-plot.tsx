"use client";
// The Recharts plot itself, in its own chunk: trend-chart.tsx loads it in the browser, only where a chart is drawn. Never import it directly.
// It draws; it answers no pointer or key itself: chart-reader.tsx reads the nearest period and writes its values above the plot, so a finger
// never covers them. The marks of the period being read are the only thing that is drawn again meanwhile.
import { memo, useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { Area, Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, usePlotArea, useXAxisScale, useYAxisScale, XAxis, YAxis } from "recharts";
import { type ChartConfig, ChartContainer } from "../ui/chart";
import { CHART_FORMAT } from "./chart-format";
import { SERIES_COLOR } from "./series";
import { Reading, type TrendChartProps } from "./trend-chart";

// A line has no dots, but a point with a gap on both sides has no line either: that one is drawn.
function Alone({ data, k, index, cx, cy, fill }: { data: TrendChartProps["data"]; k: string; index: number; cx?: number; cy?: number; fill: string }) {
  const has = (i: number) => data[i]?.[k] != null;
  return has(index) && !has(index - 1) && !has(index + 1) && cy !== undefined ? <circle cx={cx} cy={cy} r={3} fill={fill} /> : <g />;
}

const axisLabel = (l: unknown) => String(l).split("–")[0];

// The last label is centred on the last point, at the right edge of the plot: half its width is kept free there. It is measured, because the
// label grows with the user's text size, also after the plot is drawn.
function useLabelRoom() {
  const ref = useRef<HTMLSpanElement>(null);
  const [room, setRoom] = useState(24);
  useLayoutEffect(() => {
    const e = ref.current;
    if (!e) return;
    const measure = () => setRoom(Math.max(8, Math.ceil(e.getBoundingClientRect().width / 2) + 2));
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(e);
    return () => sizes.disconnect();
  }, []);
  return [ref, room] as const;
}

const middle = { position: "middle" } as const;

// Behind bars: the hour being read as a pale band. It also tells the reader where every period stands.
function Band({ data, bar }: Pick<TrendChartProps, "data"> & { bar: boolean }) {
  const read = useContext(Reading);
  const x = useXAxisScale(), area = usePlotArea();
  const placed = read?.placed;
  useLayoutEffect(() => {
    if (x) placed?.(data.map((d) => x(d.label, middle) ?? NaN));
  }, [x, placed, data]);
  const label = read ? data[read.at]?.label : undefined;
  if (!bar || !x || !area || label === undefined) return null;
  const from = x(label, { position: "start" }), to = x(label, { position: "end" });
  return from === undefined || to === undefined ? null : <rect data-mark="band" className="chart-band" x={from} y={area.y} width={Math.max(0, to - from)} height={area.height} rx={4} />;
}

// Over lines: a vertical line at the period being read and one ringed point per series that has a value there.
function Marks({ data, series }: Pick<TrendChartProps, "data" | "series">) {
  const read = useContext(Reading);
  const x = useXAxisScale(), y = useYAxisScale(), area = usePlotArea();
  const d = read ? data[read.at] : undefined;
  const cx = d && x?.(d.label, middle);
  if (!d || !y || !area || cx === undefined) return null;
  return (
    <g data-mark="point" pointerEvents="none">
      <line className="chart-cursor" x1={cx} x2={cx} y1={area.y} y2={area.y + area.height} />
      {/* the dashed series first: where two points meet, the main one stays whole */}
      {[...series].reverse().map((s) => {
        const v = d[s.key], cy = typeof v === "number" ? y(v) : undefined;
        return cy === undefined ? null : <circle key={s.key} data-series={s.key} className="chart-point" cx={cx} cy={cy} r={s.dashed ? 4.5 : 5.5} stroke={SERIES_COLOR[s.color]} />;
      })}
    </g>
  );
}

const Plot = memo(function Plot({ kind = "line", series, data, format }: TrendChartProps) {
  const f = CHART_FORMAT[format];
  const wash = useId();
  const [last, room] = useLabelRoom();
  const config: ChartConfig = Object.fromEntries(series.map((s) => [s.key, { label: s.label, color: SERIES_COLOR[s.color] }]));
  const negative = data.some((d) => series.some((s) => Number(d[s.key] ?? 0) < 0));
  // a day with one or two counts: one tick per count, so the bars fill the plot instead of standing at the foot of an empty scale
  const top = Math.max(1, ...data.flatMap((d) => series.map((s) => Number(d[s.key] ?? 0))));
  const few = format === "jumlah" && top < 4;
  // a clinic without any money yet: only the Rp0 line, no made-up steps of Rp1
  const none = format !== "jumlah" && format !== "persen" && data.every((d) => series.every((s) => !Number(d[s.key] ?? 0)));
  const main = kind === "line" ? series.find((s) => !s.dashed) : undefined;
  return (
    <>
    <span ref={last} aria-hidden="true" className="invisible absolute left-0 top-0 whitespace-nowrap text-xs">{axisLabel(data[data.length - 1]?.label ?? "")}</span>
    <ChartContainer config={config} className="absolute inset-0 aspect-auto h-full max-h-none">
      <ComposedChart data={[...data]} margin={{ top: 8, right: room, left: 0, bottom: 0 }} accessibilityLayer={false}>
        {main && <defs><linearGradient id={wash} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={SERIES_COLOR[main.color]} stopOpacity={0.18} /><stop offset="1" stopColor={SERIES_COLOR[main.color]} stopOpacity={0} /></linearGradient></defs>}
        <Band data={data} bar={kind === "bar"} />
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        {/* a range ("2 Nov–8 Nov") is named by its first day on the axis and in full in the reading and the table */}
        <XAxis dataKey="label" height="auto" tickLine={false} axisLine={false} tickMargin={8} fontSize="0.75rem" interval="equidistantPreserveEnd" minTickGap={8} tickFormatter={axisLabel} />
        <YAxis tickLine={false} axisLine={false} tickMargin={6} width="auto" fontSize="0.75rem" niceTicks="snap125" allowDecimals={format !== "jumlah"}
          domain={format === "persen" ? [0, 100] : few || none ? [0, top] : undefined} ticks={none ? [0] : few ? Array.from({ length: top + 1 }, (_, i) => i) : undefined} tickFormatter={(v) => f.tick(Number(v))} />
        {negative && <ReferenceLine y={0} stroke="var(--separator)" strokeWidth={1.25} />}
        {main && <Area type="monotone" dataKey={main.key} className={`chart-series chart-c${main.color}`} stroke="none" fill={`url(#${wash})`} fillOpacity={1} connectNulls={false} dot={false} activeDot={false} isAnimationActive={false} />}
        {series.map((s) => (kind === "bar"
          ? <Bar key={s.key} dataKey={s.key} className={`chart-series chart-c${s.color}`} fill={SERIES_COLOR[s.color]} fillOpacity={s.dashed ? 0.35 : 1} stroke={SERIES_COLOR[s.color]} radius={[4, 4, 0, 0]} maxBarSize={32} isAnimationActive={false} />
          : <Line key={s.key} type="monotone" dataKey={s.key} className={`chart-series chart-c${s.color}`} stroke={SERIES_COLOR[s.color]} strokeWidth={s.dashed ? 2 : 2.5} strokeDasharray={s.dashed ? "5 5" : undefined} strokeLinecap="round"
              dot={(p) => <Alone key={p.key} data={data} k={s.key} index={p.index} cx={p.cx} cy={p.cy} fill={SERIES_COLOR[s.color]} />} activeDot={false} connectNulls={false} isAnimationActive={false} />))}
        {kind === "line" && <Marks data={data} series={series} />}
      </ComposedChart>
    </ChartContainer>
    </>
  );
});

export default function TrendPlot(p: TrendChartProps) {
  return <Plot {...p} />;
}
