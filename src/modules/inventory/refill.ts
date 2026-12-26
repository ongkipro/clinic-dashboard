// Lama pakai (P27, rulebook 147; migration 0243): how many days one unit of a cosmetic lasts. Without it no refill reminder is made; a medicine or a
// device never gets one. Append-only: a change counts from the next handover.
import type pg from "pg";
import { command, read } from "./stock";

export type RefillDays = { allowed: boolean; can_set: boolean; days: number | null };
export const refillDays = (db: pg.ClientBase, itemId: string) => read<RefillDays>(db, `select stock_refill_days_get($1) as r`, [itemId]);
/** days null = no reminder for this product any more. */
export async function setRefillDays(db: pg.ClientBase, key: string, itemId: string, days: number | null) {
  const out = await command<string>(db, "stock_refill_days", key, { item_id: itemId, days }, `select stock_refill_days_set($1, $2, $3) as r`, [key, itemId, days]);
  return { id: out.result, replayed: out.replayed };
}
