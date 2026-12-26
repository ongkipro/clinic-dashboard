// What the visit's next bill holds (P03, rulebook 26 and 27): the chosen items and the prescription's medicines that no bill has yet. Pure.
import type { VisitLines, VisitProduct } from "../../../modules/cashier/kasir/kasir";

export type BillRow = { item_id: string; name: string; price: number | null; price_today?: number | null; /** service or product, for the terms of a promo code */ kind?: string; quantity: number; selection_item_id?: string | null; dispensing_id?: string | null };

// A line keeps its link only when it bills the whole row. Part of a chosen product goes on the bill without a link; a medicine always goes whole.
const row = (p: VisitProduct): BillRow => {
  const whole = p.open === p.quantity;
  return {
    item_id: p.item_id, name: p.name, price: p.price, kind: "product", quantity: p.open,
    ...(whole && p.selection_item_id ? { selection_item_id: p.selection_item_id } : whole || p.source === "prescription" ? { dispensing_id: p.dispensing_id } : {}),
  };
};
/** Waiting for a bill, with a price: an item without one is named in the list, never billed at Rp0. */
export const waitingRows = (products: VisitProduct[]): BillRow[] => products.filter((p) => p.state === "unbilled" && p.price !== null).map(row);

/** The first bill: the chosen treatments, a chosen product without a stock row (as before), and every product and medicine that waits. What the patient did not
 * take, or the pharmacist cancelled, is no part of it. */
export function firstRows(v: Pick<VisitLines, "lines" | "products">): BillRow[] {
  const known = new Set(v.products.filter((p) => p.source === "selection").map((p) => p.item_id));
  const chosen = v.lines.filter((l) => !l.billed && !l.session && !l.free && !l.dropped && !(l.kind === "product" && known.has(l.item_id)));
  return [...chosen.map((l) => ({ item_id: l.item_id, name: l.name, price: l.price, kind: l.kind, quantity: Math.max(1, l.quantity), selection_item_id: l.selection_item_id,
    ...(l.price != null && l.price_today != null && l.price < l.price_today ? { price_today: l.price_today } : {}) })), ...waitingRows(v.products)];
}
