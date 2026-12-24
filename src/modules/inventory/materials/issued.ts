// Dikeluarkan hari ini (N08; migration 0221): what left for the treatment rooms of the active branch today, per issue with item, amount and batch.
import type pg from "pg";
import { read } from "../stock";

export type IssuedToday = { id: string; request_id: string; at: string; patient: string; from: string; to: string; by: string | null;
  lines: { name: string; unit: string; batch_no: string; expiry: string; quantity: number }[] };
export const issuedToday = (db: pg.ClientBase) => read<IssuedToday[]>(db, `select material_issued_today() as r`, []);
