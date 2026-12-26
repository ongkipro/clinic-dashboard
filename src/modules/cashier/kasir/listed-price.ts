// The old price of a list that still hangs in the clinic (P09, rulebook BILLING-PRICE-CHANGE; migration 0284). Which prices may be charged comes from the price
// history of the branch; invoice_issue checks it again.
import type pg from "pg";
import { call } from "../deposits/deposits";

export type FormerPrice = { price: number; until: string };
export type ListedPrice = { price: number; note: string };
/** Per item the lower prices this branch had, ended in the last 90 days, newest first. An item without one is not in the answer. */
export const formerPrices = (db: pg.ClientBase, branchId: string, items: string[]): Promise<Record<string, FormerPrice[]>> =>
  call(async () => (await db.query(`select kasir_former_prices($1, $2::uuid[]) as r`, [branchId, items])).rows[0].r as Record<string, FormerPrice[]>);
/** As invoice_issue reads them on a line. */
export const listedFields = (x: ListedPrice | undefined): Record<string, string | number> => (x ? { listed_price: x.price, listed_note: x.note } : {});
