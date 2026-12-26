// Whether a PO can be edited on one form without losing anything: po_save replaces the whole set of lines, so every active line and its
// price must be on the form. Pure; tested in tests/purchasing/po-approval.test.ts.
import { notWhole, typedAmount, wholeOf } from "../../../../../../lib/form";
import type { PoDetail } from "../../../../../../modules/purchasing/payables/payables";
import { formatQtyId, parseQtyId } from "../../../../../../modules/import/sheet";

export const MAX_LINES = 20; // poSaveAction reads 20 rows
export type Off = { kind: "pct" | "rp"; value: string }; // the discount of a line as typed: percent, or rupiah per unit
export type EditLine = { item: string; quantity: string; price: string; off?: Off };
export function editable(po: Pick<PoDetail, "state" | "lines">): { ok: true; lines: EditLine[] } | { ok: false; reason: string; unblock: string } {
  if (po.state !== "draft") return { ok: false, reason: "PO ini sudah dikirim atau dibatalkan, jadi isinya tidak dapat diubah", unblock: "Buat PO baru bila perlu barang lain" };
  const lines = po.lines.filter((l) => l.active);
  if (lines.some((l) => l.unit_price == null)) return { ok: false, reason: "Peran ini tidak melihat harga satuan, jadi tidak dapat mengubah PO", unblock: "Minta bagian Pembelian mengubahnya" };
  if (lines.length > MAX_LINES) return { ok: false, reason: `PO ini berisi lebih dari ${MAX_LINES} item`, unblock: "Batalkan PO ini, lalu buat ulang menjadi beberapa PO" };
  return { ok: true, lines: lines.map((l) => ({ item: l.item_id, quantity: formatQtyId(Number(l.ordered)), price: String(l.list_price ?? l.unit_price),
    ...(l.discount_pct != null ? { off: { kind: "pct" as const, value: formatQtyId(Number(l.discount_pct)) } } : l.discount_rp != null ? { off: { kind: "rp" as const, value: String(l.discount_rp) } } : {}) })) };
}

/** One line in rupiah, rounded as PostgreSQL rounds it: whole numbers, as 1.005 × 11500 is 11557.499… in a float. `quantity` is a plain decimal of at most 4 places. */
export function lineValue(quantity: string | number, price: string | number): number {
  const [whole, frac = ""] = String(quantity).split(".");
  return Number((BigInt(whole + frac.padEnd(4, "0")) * BigInt(price) + BigInt(5_000)) / BigInt(10_000));
}
/** The percent as the database reads it ("12,5" is "12.5"); null when it is not above 0 and at most 100 with two decimals. */
export function percent(text: string): string | null {
  const s = text.trim().replace(",", ".");
  return /^\d{1,3}(\.\d{1,2})?$/.test(s) && Number(s) > 0 && Number(s) <= 100 ? s : null;
}
/** The price after the discount of the line, rounded as po_save does; null when the discount is not usable. */
export function netPrice(price: number, off: Off | undefined): number | null {
  if (!off || off.value.trim() === "") return price;
  if (off.kind === "pct") {
    const p = percent(off.value);
    return p === null ? null : Number((BigInt(price) * BigInt(10_000 - Math.round(Number(p) * 100)) + BigInt(5_000)) / BigInt(10_000));
  }
  const rp = typedAmount(off.value);
  return rp >= 1 && rp <= price ? price - rp : null;
}
/** What the filled lines come to, each rounded as the order itself is; null while no line has both a quantity and a price,
 *  and while a price is no whole rupiah: a total without that line would be a wrong one. */
export function linesTotal(rows: readonly { quantity: string; price: string; off?: Off }[]): number | null {
  if (rows.some((r) => notWhole(r.price))) return null;
  const sums = rows.flatMap((r) => {
    const q = parseQtyId(r.quantity);
    const net = r.price.trim() === "" ? null : netPrice(wholeOf(r.price), r.off);
    return q === null || net === null ? [] : [lineValue(q, net)];
  });
  return sums.length === 0 ? null : sums.reduce((a, b) => a + b, 0);
}
