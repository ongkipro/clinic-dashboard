// Obat racikan (P17, rulebook STOCK-21; migration 0253): made by the clinic's own pharmacy for one paid, waiting hand-over of one patient's prescription. The record
// keeps date, prescription, ingredients, quantity and who; the ingredients leave stock, the result is a batch only this hand-over may take.
import type pg from "pg";
import { command, type ItemRef, read } from "./pharmacy";

export type Ingredient = { batchId: string; depotId: string; quantity: string } | { name: string; quantity: string; unit: string };
/** P8 (0329): what decides how long it keeps. */
export type CompoundForm = "setengah_padat" | "salep_tanpa_air" | "kering" | "cair" | "cair_pengawet";
export type CompoundingOptions = {
  today: string; wait_days: number; supply_days: number | null; forms: { form: CompoundForm; proposal: number; maximum: number }[];
  batches: { batch_id: string; depot_id: string; depot: string; item: ItemRef; batch_no: string; expiry: string; held: number }[];
  /** made ahead and enough for this patient (GF-10) */ made: { batch_id: string; batch_no: string; use_by: string; held: number; depot: string; ingredients: string[] }[];
};
export const compoundingOptions = (db: pg.ClientBase, dispensingId: string) => read<CompoundingOptions>(db, `select compounding_options($1) as r`, [dispensingId]);
export async function compound(db: pg.ClientBase, key: string, dispensingId: string, r: { useBy: string; storage: "ruang" | "sejuk" | "dingin"; form: CompoundForm; reason?: string | null; ingredients: Ingredient[] }) {
  const p = { use_by: r.useBy, storage: r.storage, form: r.form, ...(r.reason ? { use_by_reason: r.reason } : {}), ingredients: r.ingredients.map((i): Record<string, string> => ("batchId" in i ? { batch_id: i.batchId, depot_id: i.depotId, quantity: i.quantity } : { name: i.name, quantity: i.quantity, unit: i.unit })) };
  const out = await command<string>(db, "medicine_compound", key, { dispensing_id: dispensingId, compounding: p }, `select medicine_compound($1, $2, $3::jsonb) as r`, [key, dispensingId, JSON.stringify(p)]);
  return { compoundingId: out.result, replayed: out.replayed };
}
