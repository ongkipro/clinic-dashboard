// Where each block of Pasienku stands, in twelfths per step of the page width (ADAPTIVE.md 4.1). The lists come first, in the contract's order; the
// target and the commission share the row of the LAST lists: as a column beside all lists they would end far above their foot.
import type { CellLayout, Span } from "../../../components/dashboard/page";
import type { SkeletonCell } from "../../../components/dashboard/skeleton";

// `wide` per list, in order (wideLists): false for two neighbours of about one height.
// `side`: the target above the commission; the two beside each other on an upright tablet. Three lists and the side make one row of four from t5.
export function listCells(wide: readonly boolean[]): { lists: Span[]; side: CellLayout } {
  const last = wide.length - (wide[wide.length - 1] ? 1 : 2); // the first list of the last row
  const four = wide.length === 3 ? { t5: 3 as const } : {};
  return {
    lists: wide.map((w, i) => (w ? { t3: i < last ? 12 : 8, ...four } : { t2: 6, t3: i < last ? 6 : 4, ...four })),
    side: { span: { t3: 4, ...four }, pair: "t2" },
  };
}

const at = listCells([false, false]);
export const PASIENKU_LOADING: readonly SkeletonCell[] = [...at.lists.map((span) => ({ span, h: "card" as const })), { ...at.side, h: "card", n: 2 }];
