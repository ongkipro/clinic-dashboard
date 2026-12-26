// Where each block of Ringkasan Keuangan stands, in twelfths per step of the page width (ADAPTIVE.md 4.1). The view and the loading page read
// the same numbers, so the loading page has the shape of the page.
import type { CellLayout } from "../../../../components/dashboard/page";
import type { SkeletonCell } from "../../../../components/dashboard/skeleton";

export function cellsOf({ aged }: { aged: boolean }) { // aged: something is owed, and its age is known
  return {
    methods: { span: aged ? { t2: 6, t3: 4, t5: 3 } : { t2: 6, t3: 6, t5: 4 } },
    aging: { span: { t2: 6, t3: 4, t5: 3 } },
    owed: aged ? { span: { t3: 4, t5: 3 }, pair: "t2" } : { span: { t2: 6, t3: 6, t5: 4 } }, // Batch komisi and Utang pemasok
    figures: { span: aged ? { t3: 12, t5: 3 } : { t3: 12, t5: 4 }, figures: true },
  } as const satisfies Record<string, CellLayout>;
}

const at = cellsOf({ aged: true });
export const LOADING: readonly SkeletonCell[] = [
  { ...at.methods, h: "table" }, { ...at.aging, h: "table" }, { ...at.owed, h: "card", n: 2 }, { ...at.figures, h: "card", n: 4 },
];
