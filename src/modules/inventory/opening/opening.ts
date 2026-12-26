// The total of opening stock per branch (STOCK-30; migration 0217), for the owner and the accountant to confirm.
import type pg from "pg";
import { read } from "../stock";

export type OpeningTotal = { branch_id: string; name: string; first_on: string; closes_on: string; closed: boolean; items: number; batches: number; value: number; uncosted: number };
export const openingTotals = (db: pg.ClientBase) => read<OpeningTotal[]>(db, `select stock_opening_totals() as r`, []);
