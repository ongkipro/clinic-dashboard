// Pemakaian Bahan (GF-4, 0502): what the treatments of a branch used against their recipe. Used and thrown away are the stock movements themselves; bulk goods are an estimate
// until the room count. The value is missing for the pharmacist.
import type pg from "pg";
import { read } from "./stock";

export type UsageRow = {
  service_id: string | null; service: string | null; item_id: string; item: string; unit: string; bulk: boolean;
  /** treatments counted by their chosen quantity; `cases`: visits in which it was done */ times: number; cases: number;
  /** null: the item is in no recipe of this treatment */ standard: number | null; used: number; wasted: number; estimated: number; /** a part had no purchase price */ uncosted: boolean; value: number | null;
  /** the middle of one treatment, from five visits on */ median: number | null; recipe: { row: number; now: number; unit: string; proposed: number } | null;
};
export type UsageReport = { money: boolean; rows: UsageRow[]; /** done in the period, without a recipe */ bare: { service_id: string; service: string; times: number }[] };
export type UsageCases = { item: string; unit: string; service: string | null; money: boolean; cases: { at: string; performer: string | null; times: number; standard: number | null; used: number; wasted: number; estimated: number; value: number | null }[] };
export const usageReport = (db: pg.ClientBase, branchId: string | null, from: string, to: string) => read<UsageReport>(db, `select material_usage_report($1, $2, $3) as r`, [branchId, from, to]);
/** null: no such item in this clinic. */
export const usageCases = (db: pg.ClientBase, branchId: string | null, from: string, to: string, serviceId: string | null, itemId: string) =>
  read<UsageCases | null>(db, `select material_usage_cases($1, $2, $3, $4, $5) as r`, [branchId, from, to, serviceId, itemId]);

const round = (n: number) => Math.round(n * 10_000) / 10_000;
/** More (above zero) or less than the recipe; thrown away stands apart. Null without a recipe. */
export const difference = (r: Pick<UsageRow, "standard" | "used" | "estimated">) => (r.standard === null ? null : round(r.used + r.estimated - r.standard));
/** The recipe asks a look: at least a tenth away from what one treatment really took. */
export const recipeOff = (r: UsageRow) => (r.recipe && r.recipe.now > 0 && r.recipe.proposed > 0 && Math.abs(r.recipe.proposed - r.recipe.now) / r.recipe.now >= 0.1 ? r.recipe : null);
