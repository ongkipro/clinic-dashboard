// What a cash refund of an undelivered line holds back while it waits (0188): a product always (dispensing_blocker); a treatment only once
// refunds reach the price of a whole unit after its discount (line_units_left), with what was given back before counted;
// the price difference of a dearer package session holds nothing back, since the session covers the start (package_covering_session).
import type { RefundLine } from "../../../modules/cashier/receivables/receivables";
import { rp } from "../kasir/labels";

/** The smallest refund that takes one more unit of the line, and the units still there. `room` is what was paid and not given back yet. As units_paid (0634): less than Rp100 left is rounding, no unit. */
export function unitLimit({ quantity, line_total, room }: Pick<RefundLine, "quantity" | "line_total" | "room">) {
  const units = Math.ceil(((room - Math.min(99, line_total / quantity / 10)) * quantity) / line_total);
  return { amount: room - Math.ceil(((units - 1) * line_total) / quantity), units };
}
/** Money for something never given: the whole room, or the price of whole units that were not given yet (refund_request, 0249). Else it counts as a discount. */
export function neverGiven(l: Pick<RefundLine, "substitution" | "delivered" | "quantity" | "line_total" | "room" | "units_left">, asked: number): boolean {
  if (asked === l.room && !l.delivered) return true;
  if (l.substitution || l.line_total <= 0) return false;
  const units = Math.round((asked * l.quantity) / l.line_total);
  const price = (l.line_total * units) / l.quantity;
  return units >= 1 && units <= l.units_left && asked >= Math.floor(price) && asked <= Math.ceil(price);
}
export function cashRefundHold(line: Pick<RefundLine, "kind" | "substitution" | "quantity" | "line_total" | "room">): string | null {
  if (line.substitution) return null;
  if (line.kind !== "service") return "Selama refund ini menunggu, produk tidak dapat diserahkan.";
  const { amount, units } = unitLimit(line);
  return `Jika refund mencapai ${rp(amount)}, ${units > 1 ? `tidak semua dari ${units} tindakan ini dapat dimulai` : "tindakan ini tidak dapat dimulai"} sampai refund ditolak.`;
}
