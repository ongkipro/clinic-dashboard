// Akan Habis (GF-5, 0503): how long the stock of a branch lasts at the rate of the last 90 days, what the next 14 days of appointments need, and proposed limits.
import type pg from "pg";
import { command, qty, read } from "./stock";

export type RunOutItem = {
  item_id: string; name: string; unit: string; /** usable and not promised to anybody */ free: number; /** null: nothing used in 90 days */ weekly: number | null; /** days the rate looks back */ days: number;
  /** days the free stock lasts */ lasts: number | null; /** the appointments of the next 14 days, by recipe */ need: number | null; min: number | null; target: number | null;
  /** of the last receipt */ supplier: string | null; delivery_weeks: number | null; /** null under four weeks of data */ min_new: number | null; target_new: number | null;
};
export type RunOut = { role: string; branch_id: string; may_set: boolean; items: RunOutItem[]; /** no patient: the time and the service say which */ appointments: { starts_at: string; service: string; lacks: { item_id: string; name: string; unit: string; quantity: number }[] }[] };
export const runOut = (db: pg.ClientBase, branchId: string | null) => read<RunOut>(db, `select stock_run_out($1) as r`, [branchId]);

/** A new limit worth a look: none set, or at least a tenth away from what is set. */
export const proposal = (i: RunOutItem) => (i.min_new === null || i.target_new === null || (i.min !== null && Math.abs(i.min_new - i.min) < Math.max(1, i.min * 0.1)) ? null : { min: i.min_new, target: i.target_new });
/** Which way a proposal moves the limits of an item. "down" when either one falls: it cuts the buffer, so it is never taken over without a question. */
export const direction = (p: { min: number | null; target: number | null; minNew: number; targetNew: number }): "new" | "up" | "down" =>
  p.min !== null && (p.minNew < p.min || (p.target !== null && p.targetNew < p.target)) ? "down" : p.min === null ? "new" : "up";
/** Runs out before a new order can be there, or an appointment already lacks it. */
export const urgent = (i: RunOutItem) => i.free <= 0 || (i.need ?? 0) > i.free || (i.lasts !== null && i.lasts < ((i.delivery_weeks ?? 1) + 1) * 7);

/** What to ask for: up to the target, or five weeks of use when no target stands, and never less than the appointments need. */
export const toAsk = (i: RunOutItem) => Math.max(0, Math.ceil(Math.max(i.target ?? i.target_new ?? (i.weekly ?? 0) * 5, i.need ?? 0) - i.free));
/** Items the clinic makes itself from a released formula (GF-10): made again, not ordered. Item to formula. */
export const madeHere = async (db: pg.ClientBase) => new Map((await db.query<{ item_id: string; id: string }>(`select item_id, id from stock_formulas where state = 'released'`)).rows.map((r) => [r.item_id, r.id]));

export async function setLevels(db: pg.ClientBase, key: string, branchId: string | null, lines: { itemId: string; min: string; target: string }[]) {
  const body = lines.map((l) => ({ item_id: l.itemId, min_qty: qty(l.min), target_qty: qty(l.target) }));
  const out = await command<number>(db, "stock_levels_set", key, { branch_id: branchId, lines: body }, `select stock_levels_set($1, $2::jsonb) as r`, [branchId, JSON.stringify(body)]);
  return { count: out.result, replayed: out.replayed };
}
/** Beside saveSupplier: how long an order takes, and until when goods can go back. */
export const setSupply = (db: pg.ClientBase, supplierId: string, deliveryWeeks: number | null, returnDays: number | null) => read<null>(db, `select supplier_supply_set($1, $2, $3) as r`, [supplierId, deliveryWeeks, returnDays]);
export type Supply = { delivery_weeks: number | null; return_days: number | null };
export const supplyOf = async (db: pg.ClientBase, supplierId: string): Promise<Supply> => (await db.query<Supply>(`select delivery_weeks, return_days from suppliers where id = $1`, [supplierId])).rows[0] ?? { delivery_weeks: null, return_days: null };
