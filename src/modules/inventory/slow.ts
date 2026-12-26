// Lambat dan Hampir Kedaluwarsa (GF-8, 0522): goods that stand still or will not be used up before they expire, and what was decided about each batch.
import type pg from "pg";
import { command, read } from "./stock";

export const SLOW_ACTIONS = ["first", "send", "return", "promo", "leave"] as const;
export type SlowAction = (typeof SLOW_ACTIONS)[number];
export type SlowRow = {
  batch_id: string; item_id: string; name: string; unit: string; batch_no: string; expiry: string; days_left: number; quantity: number; /** days without use, or since the last delivery */ idle: number; weekly: number | null;
  /** of this batch on its last day, when the earlier ones go first; 0 further than a year away */ left_over: number; cosmetic: boolean; /** rupiah; null for who may not read stock value, or without a cost */ value: number | null;
  supplier: string | null; /** the last day the supplier takes it back */ return_until: string | null; decision: { action: SlowAction; until: string; note: string | null; at: string; by: string } | null;
};
export type SlowList = { role: string; branch_id: string; today: string; may_decide: boolean; rows: SlowRow[] };
export const slowGoods = (db: pg.ClientBase, branchId: string | null) => read<SlowList>(db, `select stock_slow_list($1) as r`, [branchId]);
/** What can be done with this batch; the database judges the same. */
export const slowActions = (r: SlowRow): SlowAction[] => SLOW_ACTIONS.filter((a) => (a === "return" ? r.return_until !== null : a !== "promo" || r.cosmetic));
export const tiedUp = (rows: SlowRow[]) => rows.reduce((n, r) => n + (r.value ?? 0), 0);

export async function decideBatch(db: pg.ClientBase, key: string, d: { batchId: string; action: SlowAction; until: string; note: string | null }) {
  const out = await command<string>(db, "stock_batch_decide", key, d, `select stock_batch_decide($1, $2, $3, $4::date, $5) as r`, [key, d.batchId, d.action, d.until, d.note]);
  return { decisionId: out.result!, replayed: out.replayed };
}
export type PromoWish = { id: string; catalog_item_id: string; name: string; unit: string; branch: string; quantity: number; expiry: string; note: string | null; at: string };
export const promoWishes = (db: pg.ClientBase) => read<PromoWish[]>(db, `select stock_promo_wishes() as r`, []);
