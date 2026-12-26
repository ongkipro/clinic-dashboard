// Racik Persediaan (GF-10, 0548): the clinic's pharmacist makes a small stock ahead from a released formula, for prescriptions and rooms. Off until the owner switches it on.
// The result is a batch of a "compounded" item, so the counter never sells it, and it is worth exactly what its ingredients were.
import type pg from "pg";
import type { CompoundForm } from "../pharmacy/compounding";
import { command, type Qty, qty, read } from "./stock";

export type Storage = "ruang" | "sejuk" | "dingin";
type ItemRef = { stock_item_id: string; name: string; code: string; unit: string };
export type FormulaLine = { item_id?: string; name: string; unit: string; quantity: number };
export type FormulaState = "draft" | "released" | "replaced" | "withdrawn";
export type Formula = {
  id: string; item: ItemRef; version: number; state: FormulaState; form: CompoundForm; yield: number; steps: string; use_by_days: number; use_by_reason: string | null; storage: Storage; ingredients: FormulaLine[];
  created_at: string; created_by: string | null; released_at: string | null; released_by: string | null; ended_at: string | null; ended_by: string | null; end_reason: string | null;
};
/** `weekly`: null while the branch never used the item. */
export type Need = { weekly: number | null; stock: number };
export type Making = {
  id: string; formula_id: string; version: number; item: ItemRef; batch_id: string; batch_no: string; planned: number; quantity: number; left: number; unfit: string | null; use_by: string; storage: Storage; at: string; by: string | null;
  week_need: number | null; branch: string; depot: string;
};
export type MakingHome = { role: string; on: boolean; today: string; switched: { at: string; by: string | null; note: string | null } | null; formulas: (Formula & { need: Need })[]; makings: Making[] };
export type FormulaPage = { role: string; on: boolean; formula: Formula; versions: { id: string; version: number; state: FormulaState; released_at: string | null }[] };
export type FormulaOptions = { forms: { form: CompoundForm; proposal: number; maximum: number }[]; results: (ItemRef & { draft: string | null })[]; items: ItemRef[] };
export type MakePlan = { on: boolean; formula: Formula; today: string; need: Need; depots: { id: string; name: string; lines: { name: string; unit: string; quantity: number; free: number; expiry: string | null }[] }[] };
export type MakingPage = {
  role: string; making: Making; formula: Formula; clinic: string; reader: string | null; /** rupiah, for who may read stock value; null without a cost */ value: number | null; extras: { name: string; unit: string; quantity: number }[];
  lines: { name: string; unit: string; item_id: string; batch_no: string; expiry: string; state: string; quantity: number }[];
};
export const makingHome = (db: pg.ClientBase, branchId: string | null) => read<MakingHome>(db, `select stock_making_home($1) as r`, [branchId]);
export const formulaPage = (db: pg.ClientBase, id: string) => read<FormulaPage>(db, `select stock_formula_get($1) as r`, [id]);
export const formulaOptions = (db: pg.ClientBase) => read<FormulaOptions>(db, `select stock_formula_options() as r`, []);
export const makePlan = (db: pg.ClientBase, formulaId: string, quantity: Qty) => read<MakePlan>(db, `select stock_make_plan($1, $2) as r`, [formulaId, quantity]);
export const makingPage = (db: pg.ClientBase, id: string) => read<MakingPage>(db, `select stock_making_get($1) as r`, [id]);
/** What is in the made items a room asked for, so an allergy is seen before use. */
export const madeNames = (db: pg.ClientBase, items: string[]) => read<{ item_id: string; name: string; ingredients: string[] }[]>(db, `select stock_made_names($1::uuid[]) as r`, [items]);

export const enoughIn = (d: MakePlan["depots"][number]) => d.lines.every((l) => Number(l.free) >= Number(l.quantity));
/** More than seven days of use together with what is there; the database asks the same. */
export const overWeek = (n: Need, made: number) => n.weekly !== null && Number(n.stock) + made > Number(n.weekly);

export const switchMaking = (db: pg.ClientBase, key: string, on: boolean, note: string | null) => command<string>(db, "stock_making_switch", key, { on, note }, `select stock_making_switch($1, $2, $3) as r`, [key, on, note]);
export type FormulaInput = { itemId: string; form: CompoundForm; yield: Qty; steps: string; useByDays: number; reason: string | null; storage: Storage; ingredients: ({ itemId: string; quantity: Qty } | { name: string; unit: string; quantity: Qty })[] };
export async function saveFormula(db: pg.ClientBase, key: string, id: string | null, f: FormulaInput) {
  const p = { item_id: f.itemId, form: f.form, yield: qty(f.yield), steps: f.steps, use_by_days: String(f.useByDays), ...(f.reason ? { use_by_reason: f.reason } : {}), storage: f.storage,
    ingredients: f.ingredients.map((i): Record<string, string> => ("itemId" in i ? { item_id: i.itemId, quantity: qty(i.quantity) } : { name: i.name, unit: i.unit, quantity: qty(i.quantity) })) };
  const out = await command<string>(db, "stock_formula_save", key, { id, formula: p }, `select stock_formula_save($1, $2, $3::jsonb) as r`, [key, id, JSON.stringify(p)]);
  return { formulaId: out.result!, replayed: out.replayed };
}
export const decideFormula = (db: pg.ClientBase, key: string, id: string, action: "release" | "withdraw", reason: string | null = null) =>
  command<null>(db, "stock_formula_decide", key, { id, action, reason }, `select stock_formula_decide($1, $2, $3) as r`, [id, action, reason]);
export async function makeStock(db: pg.ClientBase, key: string, formulaId: string, m: { quantity: Qty; made?: Qty | null; depotId: string; overWeek?: boolean }) {
  const p = { quantity: qty(m.quantity), ...(m.made ? { made: qty(m.made) } : {}), depot_id: m.depotId, ...(m.overWeek ? { over_week: true } : {}) };
  const out = await command<string>(db, "stock_make", key, { formula_id: formulaId, making: p }, `select stock_make($1, $2, $3::jsonb) as r`, [key, formulaId, JSON.stringify(p)]);
  return { makingId: out.result!, replayed: out.replayed };
}
/** One prescription filled from what was made ahead; stock leaves at the hand-over. */
export async function fillFromMaking(db: pg.ClientBase, key: string, dispensingId: string, batchId: string) {
  const out = await command<string>(db, "medicine_from_making", key, { dispensing_id: dispensingId, batch_id: batchId }, `select medicine_from_making($1, $2, $3) as r`, [key, dispensingId, batchId]);
  return { compoundingId: out.result!, replayed: out.replayed };
}
