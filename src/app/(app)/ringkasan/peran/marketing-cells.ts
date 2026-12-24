// Where each block of Ringkasan Marketing stands, in twelfths per step of the page width (ADAPTIVE.md 4.1). The view and the loading page read
// the same numbers. Different from the drawing at t5 and t6: 5 | 5 | 2 with the two figures one above the other, so they fill the height of the
// row (side by side they left half of it empty).
import type { CellLayout } from "../../../../components/dashboard/page";
import type { SkeletonCell } from "../../../../components/dashboard/skeleton";

export const MARKETING = {
  sources: { span: { t3: 6, t5: 5 } },
  side: { span: { t3: 6, t5: 5 }, pair: "t2" }, // Respons lead and Kode promo
  figures: { span: { t3: 12, t5: 2 }, figures: true },
} as const satisfies Record<string, CellLayout>;

export const MARKETING_LOADING: readonly SkeletonCell[] = [
  { ...MARKETING.sources, h: "chart" }, { ...MARKETING.side, h: "card", n: 2 }, { ...MARKETING.figures, h: "card", n: 2 },
];
