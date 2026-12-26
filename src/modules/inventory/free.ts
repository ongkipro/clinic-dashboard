// What may still be sold at a branch, and "Kabari Saat Ada" (GF-1, 0485). One reader of the figure for every way of selling or choosing: fit stock outside the treatment
// rooms, less what is paid or prepared and not handed over yet. A figure only: no batch, no price.
import type pg from "pg";
import { command, read } from "./stock";

/** Per catalogue item; an item without a stock item is not in it. */
export type FreeStock = Record<string, { free: number; unit: string; name?: string }>;
export const freeStock = async (db: pg.ClientBase, branchId: string | null, items: readonly string[]): Promise<FreeStock> =>
  items.length === 0 ? {} : read<FreeStock>(db, `select stock_free_list($1, $2) as r`, [branchId, [...new Set(items)].slice(0, 300)]);

export type Short = { itemId: string; free: number; asked: number; unit: string; name?: string };
/** What of these lines is not there; the same item on two lines counts together. */
export function shortOf(lines: readonly { itemId: string; quantity: number }[], stock: FreeStock): Short[] {
  const asked = new Map<string, number>();
  for (const l of lines) asked.set(l.itemId, (asked.get(l.itemId) ?? 0) + l.quantity);
  return [...asked].flatMap(([itemId, n]) => (stock[itemId] && stock[itemId].free < n ? [{ itemId, asked: n, ...stock[itemId] }] : []));
}

export type StockWait = {
  id: string; state: "waiting" | "arrived"; quantity: number; unit: string; item: string; catalog_item_id: string; patient_id: string; patient: string; mrn: string; created_at: string; arrived_at: string | null;
  /** already paid: the patient only comes to fetch it */ paid: boolean; clinic: string; phone: string | null;
};
export const stockWaits = (db: pg.ClientBase) => read<StockWait[]>(db, `select stock_wait_list() as r`, []);
/** An open wish of the same patient for the same item stays as it is. Returns how many are new. */
export async function addWaits(db: pg.ClientBase, key: string, patientId: string, items: { itemId: string; quantity: number }[]) {
  const list = items.map((x) => ({ item_id: x.itemId, quantity: x.quantity }));
  const out = await command<number>(db, "stock_wait_add", key, { patient_id: patientId, items: list }, `select stock_wait_add($1, $2, $3::jsonb) as r`, [key, patientId, JSON.stringify(list)]);
  return { added: out.result, replayed: out.replayed };
}
export const closeWait = (db: pg.ClientBase, key: string, waitId: string, outcome: "told" | "dropped") =>
  command<string>(db, "stock_wait_close", key, { wait_id: waitId, outcome }, `select stock_wait_close($1, $2) as r`, [waitId, outcome]);
