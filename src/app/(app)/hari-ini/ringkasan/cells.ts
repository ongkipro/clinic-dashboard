// Ringkasan Shift in twelfths per step of the page width (ADAPTIVE.md): the totals per method, beside them the other open shifts when there
// are some. The view and the loading page read the same numbers.
import type { CellLayout } from "../../../../components/dashboard/page";
import type { SkeletonCell } from "../../../../components/dashboard/skeleton";

export const SHIFT_CELLS = { tenders: { span: { t3: 8 } }, others: { span: { t3: 4 } } } as const satisfies Record<string, CellLayout>;
export const SHIFT_LOADING: readonly SkeletonCell[] = [{ span: { t3: 12 }, h: "table" }]; // one open shift is the usual day
