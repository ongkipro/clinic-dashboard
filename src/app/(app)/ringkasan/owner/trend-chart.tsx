"use client";
// Interactive Recharts weekly trend (K1 vs K2) for Ringkasan Owner (UX-20, admin-dashboard §3).
// Renders crisp SSR SVG fallback initially (zero CLS, satisfies static-markup tests) and
// enhances to interactive Recharts LineChart with shadcn ChartTooltip on mount.
import { useSyncExternalStore } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "../../../../components/ui/chart";
import type { OwnerSummaryData } from "./model";
import { rp } from "./model";

const emptySubscribe = () => () => {};

const chartConfig = {
  k1: { label: "Uang masuk (K1)", color: "var(--chart-1)" },
  k2: { label: "Layanan selesai (K2)", color: "var(--chart-2)" },
} satisfies ChartConfig;

// Axis labels in Indonesian number style: decimal comma ("Rp10,5 jt"), as the page writes Rp13.245.000 (H-21).
const one = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 });
function compactRp(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (abs >= 1_000_000_000) return `${sign}Rp${one.format(abs / 1_000_000_000)} M`;
  if (abs >= 1_000_000) return `${sign}Rp${one.format(abs / 1_000_000)} jt`;
  if (abs >= 1_000) return `${sign}Rp${one.format(Math.round(abs / 1_000))} rb`;
  return `${sign}Rp${abs}`;
}

export function OwnerTrendChart({
  weeks,
  fallback,
  negative,
  label,
}: {
  weeks: OwnerSummaryData["trend"];
  fallback: React.ReactNode;
  negative: boolean;
  label: string; // the same accessible name as the fallback image (the chart is focusable for its keyboard tooltip)
}) {
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);

  if (!mounted) return <>{fallback}</>;

  const data = weeks.map((w) => ({
    label: w.label,
    k1: w.k1.state === "value" ? w.k1.rp : null,
    k2: w.k2.state === "value" ? w.k2.rp : null,
  }));

  return (
    <ChartContainer config={chartConfig} className="aspect-auto h-[240px] w-full min-w-0 max-w-[760px]">
      <LineChart data={data} margin={{ top: 10, right: 16, left: 4, bottom: 4 }} aria-label={label}>
        <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--border)" />
        <XAxis
          dataKey="label"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          fontSize="0.75rem"
        />
        <YAxis
          tickLine={false}
          axisLine={false}
          tickMargin={6}
          width="auto"
          fontSize="0.75rem"
          niceTicks="snap125"
          tickFormatter={(v) => compactRp(Number(v))}
        />
        {negative && <ReferenceLine y={0} stroke="var(--separator)" strokeWidth={1.25} />}
        <ChartTooltip
          content={
            <ChartTooltipContent
              formatter={(value, name) => (
                <div className="flex w-full items-center justify-between gap-4">
                  <span className="text-muted-foreground">
                    {name === "k1" ? "Uang masuk (K1)" : "Layanan selesai (K2)"}
                  </span>
                  <span className="tabular font-semibold text-foreground">
                    {typeof value === "number" ? rp(value) : String(value)}
                  </span>
                </div>
              )}
            />
          }
        />
        <Line
          type="monotone"
          dataKey="k1"
          stroke="var(--chart-1)"
          strokeWidth={2.5}
          dot={{ r: 3.5, fill: "var(--chart-1)", strokeWidth: 0 }}
          activeDot={{ r: 5 }}
          connectNulls={false}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="k2"
          stroke="var(--chart-2)"
          strokeWidth={2.5}
          strokeDasharray="6 4"
          dot={{ r: 3.5, fill: "var(--chart-2)", strokeWidth: 0 }}
          activeDot={{ r: 5 }}
          connectNulls={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ChartContainer>
  );
}
