// The invoice against its receipts, as typed (Catat Faktur). Pure; tested in tests/purchasing/labels.test.ts.
// tax: the VAT added under the lines (0256); VAT inside the prices changes no total.
import { notWhole, typedAmount } from "../../../../lib/form";
export function invoiceTotals(rows: { receipt_id: string; grni: number }[], typed: Record<string, string>, tax = 0) {
  const received = rows.reduce((n, r) => n + r.grni, 0);
  const invoice = rows.reduce((n, r) => n + typedAmount(typed[r.receipt_id] ?? String(r.grni)), 0);
  return { received, invoice: invoice + tax, difference: invoice - received };
}
/** An amount of the invoice that is no whole rupiah ("100,5"): the total would leave it out, so no figure is shown until it is right. */
export const unreadable = (rows: { receipt_id: string }[], typed: Record<string, string>, tax = "") => notWhole(tax) || rows.some((r) => notWhole(typed[r.receipt_id] ?? ""));

/** Nothing to pay, to record or to deduct at all: Utang Pemasok says so once instead of drawing empty figures. */
export const nothing = (o: Record<"invoices" | "uninvoiced" | "expected_credits" | "credit_notes" | "payments", readonly unknown[]>) =>
  [o.invoices, o.uninvoiced, o.expected_credits, o.credit_notes, o.payments].every((x) => x.length === 0);
