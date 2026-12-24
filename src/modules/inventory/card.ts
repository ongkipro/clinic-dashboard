// Kartu Stok between two dates (N08; migration 0221): the movements, the balance before and after the period and the other side of a transfer.
import type pg from "pg";
import { type CardRow, read } from "./stock";

export type PeriodRow = CardRow & { depot: string | null; other: string | null; returned: boolean };
export type PeriodCard = { opening: number | null; closing: number; rows: PeriodRow[] };
export const cardPeriod = (db: pg.ClientBase, itemId: string, branchId: string | null, from: string | null, to: string | null, limit: number) =>
  read<PeriodCard>(db, `select stock_card_period($1, $2, $3, $4, $5) as r`, [itemId, branchId, from, to, limit]);
