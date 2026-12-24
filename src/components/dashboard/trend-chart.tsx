"use client";
// The plot of a ChartCard, filling the card. A null value is a gap, never a zero. No animation. Recharts (about 120 KB gzip) is loaded on
// demand after hydration. Until then, and if it cannot be loaded, `fallback` (a static SVG when the page has one) or a still block fills the
// same box, so nothing moves; the card's data table carries the numbers.
import { createContext, lazy, Suspense, useSyncExternalStore } from "react";
import { Skeleton } from "../ui/skeleton";
import type { CHART_FORMAT } from "./chart-format";
import type { ChartSeries } from "./series";

export type TrendPoint = { label: string } & Record<string, string | number | null>;

export type TrendChartProps = {
  kind?: "line" | "bar"; // bar: counts per hour or per stage; line: a run of weeks
  series: readonly ChartSeries[];
  data: readonly TrendPoint[];
  format: keyof typeof CHART_FORMAT;
  label: string; // the accessible name, stating what is plotted and the finding
  fallback?: React.ReactNode;
};

// The period being read (chart-reader.tsx), and how the plot tells the reader the place of each period, in px from its left edge.
export const Reading = createContext<{ at: number; placed: (places: readonly number[]) => void } | null>(null);

const noSubscribe = () => () => {};
// A lost connection or a new release must cost the plot only, not the page through its error boundary.
const TrendPlot = lazy(() => import("./trend-plot").catch(() => ({ default: PlotFailed })));

function Still({ fallback }: Pick<TrendChartProps, "fallback">) {
  return <div className="absolute inset-0 grid content-center">{fallback ?? <Skeleton className="h-full w-full" />}</div>;
}
function PlotFailed({ fallback }: TrendChartProps) {
  if (fallback) return <Still fallback={fallback} />;
  return <p role="status" className="absolute inset-0 m-0 grid place-content-center text-center text-sm text-muted-foreground">Grafik tidak dapat dimuat. Angkanya ada di Tabel data.</p>;
}

export function TrendChart(props: TrendChartProps) {
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false);
  const still = <Still fallback={props.fallback} />;
  return mounted ? <Suspense fallback={still}><TrendPlot {...props} /></Suspense> : still;
}
