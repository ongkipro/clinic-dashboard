// Where each block of Ringkasan Admin Pusat stands, in twelfths per step of the page width (ADAPTIVE.md 4.1). The view and the loading page
// read the same numbers. Without a pending list the figures stand at the left of the branch cards
// on a wide page, two by two, so the row is full with one or two branches as with five.
import type { CellLayout } from "../../../../components/dashboard/page";
import type { SkeletonCell } from "../../../../components/dashboard/skeleton";

export const CELLS = {
  figures: { span: { t3: 12, t5: 4 } }, // only without a pending list
  branches: { span: { t3: 12, t5: 8 } },
  lists: { span: { t3: 12, t5: 4 }, pair: "t2-t4" }, // Konfigurasi tertunda and Menunggu Owner
} as const satisfies Record<string, CellLayout>;

export const LOADING: readonly SkeletonCell[] = [{ span: { t3: 12 }, pair: "all", h: "card", n: 2 }]; // the usual day: branches, nothing pending
