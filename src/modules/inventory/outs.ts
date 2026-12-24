// Barang keluar (0388): goods that broke or that the clinic used itself leave stock without a patient. Never medicine, toxin or high value: those take Pemusnahan
// with a witness, or a count. The amounts stay under the limits of SET-43 from which a disposal needs a second person.
import type pg from "pg";
import { command, type Qty, read } from "./stock";

export const OUT_REASONS = ["broken", "clinic_use"] as const;
export type OutReason = (typeof OUT_REASONS)[number];
export async function takeOut(db: pg.ClientBase, key: string, o: { batchId: string; depotId: string; quantity: Qty; reason: OutReason; note?: string | null }) {
  const body = { batch_id: o.batchId, depot_id: o.depotId, quantity: o.quantity, reason: o.reason, note: o.note || null };
  const out = await command<string>(db, "stock_take_out", key, body, `select stock_take_out($1, $2, $3, $4, $5, $6) as r`, [key, o.batchId, o.depotId, o.quantity, o.reason, o.note || null]);
  return { outId: out.result, replayed: out.replayed };
}
export type OutOptions = { allowed: boolean; batches: { batch_id: string; depot_id: string; depot: string; batch_no: string; expiry: string; held: number }[] };
/** What of one item may leave this way at the active branch; null for everyone but the pharmacist. */
export const outOptions = (db: pg.ClientBase, itemId: string) => read<OutOptions | null>(db, `select stock_out_options($1) as r`, [itemId]);
