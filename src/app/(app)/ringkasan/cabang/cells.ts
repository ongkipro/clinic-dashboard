// Where each block of the manager's home stands, in twelfths per step of the page width (ADAPTIVE.md 4.1). The view and the loading page read
// the same numbers, so the loading page has the shape of the page.
import type { CellLayout } from "../../../../components/dashboard/page";
import type { SkeletonCell } from "../../../../components/dashboard/skeleton";

// Different from the drawing: at t3 the blocks stand as at t4 (Staf hari ini beside Kas, then Risiko stok 4 | Staf bulan ini 8), because three
// cards across broke the names at 1024 px and a staff table over the whole width left wide gaps; the page is shorter this way.
// chart: there are appointments today, else that block is one sentence; now: Staf hari ini and Kas could be read.
export function cellsOf({ chart, now }: { chart: boolean; now: boolean }) {
  return {
    hours: { span: !chart ? { t3: 12 } : now ? { t3: 6, t5: 5 } : { t3: 6, t5: 7 } },
    tomorrow: { span: !now ? { t2: 12, t3: chart ? 6 : 12, t5: chart ? 5 : 8 } : { t2: 6, t3: 6, t5: 4 } },
    today: chart ? { span: { t2: 6, t3: 12, t5: 3 }, pair: "t3-t4" } : { span: { t2: 6, t3: 6, t5: 4 } },
    stock: { span: { t3: 4 } },
    month: { span: chart ? { t3: 8 } : { t3: 8, t5: 12 } },
  } as const satisfies Record<string, CellLayout>;
}

const at = cellsOf({ chart: true, now: true });
export const LOADING: readonly SkeletonCell[] = [
  { ...at.hours, h: "chart" }, { ...at.tomorrow, h: "chart" }, { ...at.today, h: "card", n: 2 }, { ...at.stock, h: "card" }, { ...at.month, h: "table" },
];
