// Whether a PO can be edited on one form without losing anything: po_save replaces the whole set of lines, so every active line and its
// price must be on the form. Pure; tested in tests/purchasing/po-approval.test.ts.
import type { PoDetail } from "../../../../../../modules/purchasing/payables/payables";
import { formatQtyId, parseQtyId } from "../../../../../../modules/import/sheet";

export const MAX_LINES = 20; // poSaveAction reads 20 rows
export type EditLine = { item: string; quantity: string; price: string };
export function editable(po: Pick<PoDetail, "state" | "lines">): { ok: true; lines: EditLine[] } | { ok: false; reason: string; unblock: string } {
  if (po.state !== "draft") return { ok: false, reason: "PO ini sudah dikirim atau dibatalkan, jadi isinya tidak dapat diubah", unblock: "Buat PO baru bila perlu barang lain" };
  const lines = po.lines.filter((l) => l.active);
  if (lines.some((l) => l.unit_price == null)) return { ok: false, reason: "Peran ini tidak melihat harga satuan, jadi tidak dapat mengubah PO", unblock: "Minta bagian Pembelian mengubahnya" };
  if (lines.length > MAX_LINES) return { ok: false, reason: `PO ini berisi lebih dari ${MAX_LINES} item`, unblock: "Batalkan PO ini, lalu buat ulang menjadi beberapa PO" };
  return { ok: true, lines: lines.map((l) => ({ item: l.item_id, quantity: formatQtyId(Number(l.ordered)), price: String(l.unit_price) })) };
}

/** What the filled lines come to, each rounded as the order itself is; null while no line has both a quantity and a price. */
export function linesTotal(rows: readonly { quantity: string; price: string }[]): number | null {
  const sums = rows.flatMap((r) => {
    const q = parseQtyId(r.quantity);
    const price = r.price.replace(/\D/g, "");
    return q === null || price === "" ? [] : [Math.round(Number(q) * Number(price))];
  });
  return sums.length === 0 ? null : sums.reduce((a, b) => a + b, 0);
}
