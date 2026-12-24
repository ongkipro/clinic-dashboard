// Chart in a card: the title states the finding, the values stand above the plot and are read by hand (chart-reader.tsx), the plot fills the
// card in both directions, and the same numbers are in a native "Tabel data" (never colour alone; works without JavaScript).
import { Disclosure } from "../ui/disclosure";
import { ChartReader } from "./chart-reader";
import { SectionCard, type SectionCardProps } from "./section-card";
import type { ChartSeries } from "./series";
import { DataTable, type TableColumn, type TableRow } from "./table-card";
import type { TrendChartProps } from "./trend-chart";

export function ChartCard({ kind = "line", series, values, table, note, children, ...card }: Omit<SectionCardProps, "children"> & {
  kind?: "line" | "bar"; // as the TrendChart inside
  series: readonly ChartSeries[];
  values?: { of: string; by: Record<string, string> }; // the page's own words for the last period: its value per series, and "minggu ini"
  table: { caption: string; columns: readonly [TableColumn, ...TableColumn[]]; rows: readonly TableRow[] }; // a column with the key of a series wears its colour
  note?: string;
  children: React.ReactElement<TrendChartProps>; // <TrendChart>
}) {
  const [first, ...rest] = table.columns.map((c) => ({ ...c, mark: series.find((s) => s.key === c.id)?.color }));
  return (
    <SectionCard {...card}>
      <ChartReader chart={{ ...children.props, kind }} values={values} />
      {note && <p className="m-0 max-w-[65ch] text-xs leading-relaxed text-muted-foreground">{note}</p>}
      <Disclosure summary="Tabel data"><DataTable {...table} columns={[first, ...rest]} from="22em" dense /></Disclosure>
    </SectionCard>
  );
}
