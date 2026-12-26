// Where each block of the owner's home and of one branch stands, in twelfths per step of the page width (ADAPTIVE.md 4.1). The view and the
// loading page read the same numbers, so the loading page has the shape of the page.
import type { CellLayout } from "../../../../components/dashboard/page";
import type { SkeletonCell } from "../../../../components/dashboard/skeleton";

// One branch: Umur piutang stands alone beside the chart, so it is the narrower of the two and its bars fill more of the height (the drawing
// in ADAPTIVE.md has 6 | 6, which left most of that card empty).
// branches: the Cabang table is there (all branches); mix: "Mix perawatan" has data.
export function cellsOf({ branches, mix }: { branches: boolean; mix: boolean }) {
  return {
    trend: { span: branches ? { t3: 6, t5: 4 } : { t3: 7, t5: 5 } },
    side: branches ? { span: { t3: 6, t5: 4, t6: mix ? 4 : 3 } } : { span: { t3: 5, t5: 3 } },
    mix: { span: { t3: 6, t5: 4 } },
    // without a mix each has its own row until t5: two short figures beside a long table were two tall empty boxes
    funnel: { span: { t3: mix ? 6 : 12, t5: 4, t6: branches && !mix ? 3 : 4 } },
    figures: { span: mix ? { t3: 12, t5: 8 } : { t3: 12, t6: branches ? 2 : 12 }, figures: true },
  } as const satisfies Record<string, CellLayout>;
}

const loading = (branches: boolean): readonly SkeletonCell[] => {
  const at = cellsOf({ branches, mix: false }); // no reader gives the mix yet
  return [
    { ...at.trend, h: "chart" },
    { ...at.side, h: "card", n: branches ? 2 : undefined },
    { ...at.funnel, h: "table" },
    { ...at.figures, h: "card", n: 2 },
  ];
};
export const OWNER_LOADING = loading(true);
export const BRANCH_LOADING = loading(false);
