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

// Testers and how long an item keeps once opened (GF-7).
/** The months after opening, per stock item; an item that is not there has none. */
export const keepOpen = async (db: pg.ClientBase, items: string[]) => new Map((await db.query<{ id: string; m: number }>(`select id, keep_open_months as m from stock_items where id = any($1::uuid[]) and keep_open_months is not null`, [items])).rows.map((x) => [x.id, x.m]));
export const setKeepOpen = (db: pg.ClientBase, key: string, itemId: string, months: number | null) =>
  command<null>(db, "stock_keep_open_set", key, { item_id: itemId, months }, `select stock_keep_open_set($1, $2) as r`, [itemId, months]);
/** The vial limit in hours that follows from the months; never more than the year the vial field allows. */
export const hoursOf = (months: number) => Math.min(8760, months * 730);

export type Tester = { id: string; sample_id: string; branch_id: string; item_id: string; item: Item; batch_no: string; opened_on: string; use_before: string; days_left: number; note: string | null; used_by: string };
export const testers = (db: pg.ClientBase, branchId: string | null) => read<Tester[]>(db, `select stock_tester_list($1) as r`, [branchId]);
export async function openTester(db: pg.ClientBase, key: string, t: { batchId: string; depotId: string; usedBy: string; note?: string | null; replaces?: string | null }) {
  const out = await command<string>(db, "stock_tester_out", key, { ...t, note: t.note || null, replaces: t.replaces || null }, `select stock_tester_out($1, $2, $3, $4, $5, $6) as r`, [key, t.batchId, t.depotId, t.usedBy, t.note || null, t.replaces || null]);
  return { testerId: out.result!, replayed: out.replayed };
}
export const closeTester = (db: pg.ClientBase, key: string, testerId: string, reason: string) =>
  command<null>(db, "stock_tester_close", key, { tester_id: testerId, reason }, `select stock_tester_close($1, $2) as r`, [testerId, reason]);
