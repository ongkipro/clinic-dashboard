// Sampel (P03, rulebook 26; migration 0233): testers and sachets leave stock with the item and who used it, and stand in a monthly list. Never a medicine.
import type pg from "pg";
import { command, type Qty, read } from "./stock";

export async function takeSample(db: pg.ClientBase, key: string, s: { batchId: string; depotId: string; quantity: Qty; usedBy: string; note?: string | null }) {
  const body = { batch_id: s.batchId, depot_id: s.depotId, quantity: s.quantity, used_by: s.usedBy, note: s.note || null };
  const out = await command<string>(db, "stock_sample_out", key, body, `select stock_sample_out($1, $2, $3, $4, $5, $6) as r`, [key, s.batchId, s.depotId, s.quantity, s.usedBy, s.note || null]);
  return { sampleId: out.result, replayed: out.replayed };
}

type Item = { stock_item_id: string; name: string; code: string; unit: string };
export type SampleList = {
  branch: { id: string; name: string }; role: string; month: string; today: string;
  rows: { id: string; at: string; item: Item; batch_no: string; quantity: number; note: string | null; used_by: string; recorded_by: string }[];
  // the pharmacist only: what may be given now, and the staff of the branch
  options: { batches: { batch_id: string; depot_id: string; depot: string; item: Item; batch_no: string; expiry: string; held: number }[]; staff: { id: string; name: string }[] } | null;
};
/** One branch and one month (any day of it); branch null = the pharmacist's or manager's own. */
export const sampleList = (db: pg.ClientBase, branchId: string | null, month: string | null = null) => read<SampleList>(db, `select stock_sample_list($1, $2::date) as r`, [branchId, month]);
