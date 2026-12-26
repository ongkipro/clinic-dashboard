// Loading state in the shape of the page that follows (UI-5), so nothing jumps: the real title, the KPI row, then the page's own grid
// (`cells`: the same spans the page draws with full data). It holds no figure. `strip` keeps the place of "Perlu ditangani" on a home where a
// day without it is rare; `detail` that of the back link and the page's own tabs. `cells` empty: a home of figures only. Static: no animation (DESIGN.md).
import { Skeleton } from "../ui/skeleton";
import { KpiGrid } from "./kpi-card";
import { type CellLayout, DashboardCell, DashboardGrid, DashboardHeader, DashboardPage } from "./page";

type KpiCount = 2 | 3 | 4 | 5 | 6;
export type SkeletonCell = CellLayout & { h: "chart" | "card" | "table"; n?: KpiCount }; // n: how many cards the cell holds, 1 when absent
const HEIGHT = { chart: "min-h-96", card: "min-h-48", table: "min-h-80" } as const;
// On a phone a label takes two lines more often. With a trend at the foot; lower in a laptop window, as the card (styles/figures.css).
const CARD = "min-h-39 min-[700px]:min-h-[8.625rem]";
const FOOT = "min-h-39 min-[700px]:min-h-[10.75rem] low:min-h-36";
const PLAIN: readonly SkeletonCell[] = [{ span: { t3: 8 }, h: "chart" }, { span: { t3: 4 }, h: "chart" }];

export function DashboardSkeleton({ title, kpis = 4, as = "section", cells = PLAIN, strip, detail, tabs, toolbar, foot, short }: {
  title: string; kpis?: KpiCount; as?: "main" | "section" | "div"; cells?: readonly SkeletonCell[]; strip?: boolean; detail?: boolean;
  tabs?: boolean; // the page's own tabs under the title
  toolbar?: boolean; // a row of choices between the head and the figures
  foot?: boolean; // the main figures have a trend at their foot (KpiCard `trend`)
  short?: boolean; // figures of a label and a value only, no line under them
}) {
  const card = "h-full w-full rounded-[var(--radius-group)]";
  const cards = (n: number, height: string) => Array.from({ length: n }, (_, i) => <Skeleton key={i} className={`${card} ${height}`} />);
  return (
    <DashboardPage as={as}>
      <div className="grid min-w-0">
        {detail && <Skeleton className="mb-4 h-5 w-28" />}
        <DashboardHeader title={title} scope={<Skeleton className="my-0.5 h-4 w-56 max-w-full" />} />
        {(detail || tabs) && <Skeleton className="mt-4 h-[var(--target)] w-44 rounded-[10px]" />}
      </div>
      <div role="status" aria-busy="true" aria-label={`Memuat ${title}`} className="grid min-w-0 gap-4">
        {toolbar && <Skeleton className="h-[var(--target)] w-[34rem] max-w-full rounded-md" />}
        {strip && <Skeleton className="h-[5.375rem] w-full rounded-[var(--radius-group)] @min-[56em]:h-[3.625rem] max-[699px]:h-[52px]" />}
        <KpiGrid label="Memuat angka" cols={kpis}>{cards(kpis, foot ? FOOT : !short ? CARD : kpis > 4 ? "min-h-[6.625rem]" : "min-h-[7.625rem]")}</KpiGrid>
        <DashboardGrid>
          {cells.map(({ h, n = 1, ...cell }, i) => (
            <DashboardCell key={i} {...cell}>{cell.figures && n > 1 ? <KpiGrid label="Memuat angka lain" cols={n as KpiCount}>{cards(n, CARD)}</KpiGrid> : cards(n, HEIGHT[h])}</DashboardCell>
          ))}
        </DashboardGrid>
      </div>
    </DashboardPage>
  );
}
