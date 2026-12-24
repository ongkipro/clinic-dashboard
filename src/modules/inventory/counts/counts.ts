// Counting rules around stock.ts (P16, N08; STOCK-11 to STOCK-13, STOCK-30; migration 0217): the reason of a line that differs, stock found
// while counting, the investigation report, what is due to be counted, and costly items without a mark. The database decides who may.
import type pg from "pg";
import type { Json } from "../../../lib/command";
import { command, type CountState, type Qty, read, StockError, type WaitCode } from "../stock";

export async function noteCountLine(db: pg.ClientBase, key: string, countId: string, lineId: string, note: string) {
  const out = await command<string>(db, "stock_count_line_note", key, { count_id: countId, line_id: lineId, note }, `select stock_count_line_note($1, $2, $3) as r`, [countId, lineId, note]);
  return { noteId: out.result, replayed: out.replayed };
}

export type FoundBatch = { itemId: string; batchNo: string; expiry: string; depotId: string | null; counted: Qty; note: string; sourceKnown: boolean };
/** Stock found while counting: a line at system quantity 0. It always waits for approval; without a known source the batch is held. */
export async function addFoundBatch(db: pg.ClientBase, key: string, countId: string, f: FoundBatch) {
  if (!/^\d{1,10}(\.\d{1,4})?$/.test(f.counted)) throw new StockError("ERR_INVALID_INPUT", "quantity");
  const p: Record<string, Json> = { item_id: f.itemId, batch_no: f.batchNo, expiry: f.expiry, depot_id: f.depotId, counted: f.counted, note: f.note, source_known: f.sourceKnown };
  const out = await command<string>(db, "stock_count_add_batch", key, { count_id: countId, found: p }, `select stock_count_add_batch($1, $2::jsonb) as r`, [countId, JSON.stringify(p)]);
  return { lineId: out.result, replayed: out.replayed };
}

export type CountReport = {
  id: string; state: CountState; blind: boolean; reason: string; threshold_pct: number | null; wait_codes: WaitCode[] | null; clinic: string; branch: string;
  started_at: string; submitted_at: string; closed_at: string | null; started_by: string | null; counted_by: string[]; decided_by: string | null; decided_at: string | null;
  lines_total: number;
  lines: { id: string; name: string; unit: string; toxin: boolean; high_value: boolean; batch_no: string; expiry: string; depot: string | null; system_qty: number; counted_qty: number;
    difference: number; note: string | null; note_by: string | null }[];
  shortage_from: string; shortage_to: string; shortages: { item_id: string; name: string; unit: string; quantity: number; counts: number }[];
};
export const countReport = (db: pg.ClientBase, countId: string) => read<CountReport>(db, `select stock_count_report($1) as r`, [countId]);

export type DueItem = { item_id: string; name: string; why: "toxin" | "open_vial" | "high_value" | "other"; every: "harian" | "mingguan" | "bulanan"; last_counted: string | null; due_on: string; days_late: number };
export const countDue = (db: pg.ClientBase, branchId: string | null) => read<{ today: string; items: DueItem[] }>(db, `select stock_count_due($1) as r`, [branchId]);

export type CostlyItem = { item_id: string; name: string; unit: string; vial_size: number | null; cost: number };
export const unmarkedCostly = (db: pg.ClientBase) => read<{ from_rupiah: number; items: CostlyItem[] }>(db, `select stock_unmarked_costly() as r`, []);
