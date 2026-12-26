// Pure, used by the server and the Batalkan Item form.
/** What `quantity` units of a line are worth now, as invoice_line_take_off counts them, split into what is cancelled and what was already paid. */
export function takeOffValue(l: { line_total: number; quantity: number; cancelled: number; moved: number; paid: number }, quantity: number): { cancelled: number; paid: number } {
  const left = l.line_total === 0 ? 0 : Math.ceil(((l.line_total - l.cancelled - l.moved) * l.quantity) / l.line_total); // no unit of a taken-off or refunded part
  const rest = l.line_total - l.cancelled - l.moved;
  const value = quantity >= left ? rest : Math.max(0, rest - Math.floor((l.line_total * (left - quantity)) / l.quantity));
  const cancelled = Math.min(value, l.line_total - l.cancelled - l.paid);
  return { cancelled, paid: value - cancelled };
}
