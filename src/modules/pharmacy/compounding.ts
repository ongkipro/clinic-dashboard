// Obat racikan (P17, rulebook STOCK-21; migration 0253): made by the clinic's own pharmacy for one paid, waiting hand-over of one patient's prescription. The record
// keeps date, prescription, ingredients, quantity and who; the ingredients leave stock, the result is a batch only this hand-over may take.
import type pg from "pg";
import { command, type ItemRef, read } from "./pharmacy";

export type Ingredient = { batchId: string; depotId: string; quantity: string } | { name: string; quantity: string; unit: string };
export type CompoundingOptions = {
  today: string; wait_days: number;
  batches: { batch_id: string; depot_id: string; depot: string; item: ItemRef; batch_no: string; expiry: string; held: number }[];
};
export const compoundingOptions = (db: pg.ClientBase, dispensingId: string) => read<CompoundingOptions>(db, `select compounding_options($1) as r`, [dispensingId]);
export async function compound(db: pg.ClientBase, key: string, dispensingId: string, r: { useBy: string; storage: "ruang" | "sejuk" | "dingin"; ingredients: Ingredient[] }) {
  const p = { use_by: r.useBy, storage: r.storage, ingredients: r.ingredients.map((i): Record<string, string> => ("batchId" in i ? { batch_id: i.batchId, depot_id: i.depotId, quantity: i.quantity } : { name: i.name, quantity: i.quantity, unit: i.unit })) };
  const out = await command<string>(db, "medicine_compound", key, { dispensing_id: dispensingId, compounding: p }, `select medicine_compound($1, $2, $3::jsonb) as r`, [key, dispensingId, JSON.stringify(p)]);
  return { compoundingId: out.result, replayed: out.replayed };
}
