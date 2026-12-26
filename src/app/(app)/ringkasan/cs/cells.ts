// Where each block of Ringkasan CS stands, in twelfths per step of the page width (ADAPTIVE.md 4.1); the view and the loading page read it.
// The people who wait stand beside the trend from t3 on, so the first screen of a laptop shows who to answer and not only how fast.
import type { CellLayout } from "../../../../components/dashboard/page";
import type { SkeletonCell } from "../../../../components/dashboard/skeleton";

export function csCells({ chart, people }: { chart: boolean; people: boolean }) {
  return {
    trend: { span: people ? { t3: 7, t5: 5 } : { t3: 6 } },
    late: { span: chart ? { t3: 5, t5: 3 } : { t3: 5 } },
    sources: { span: !people ? { t3: 6 } : chart ? { t3: 12, t5: 4 } : { t3: 7 } },
  } as const satisfies Record<string, CellLayout>;
}

const at = csCells({ chart: true, people: true });
export const CS_LOADING: readonly SkeletonCell[] = [{ ...at.trend, h: "chart" }, { ...at.late, h: "chart" }, { ...at.sources, h: "table" }];
