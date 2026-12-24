// Penarikan Batch (N08; migration 0221): the batches the facility head and the pharmacist may trace. Read-only and without patients: the
// people a batch reached come from recallTrace (pharmacy.ts), which writes the audit log.
import type pg from "pg";
import { read } from "./stock";

export const RECALL_MAX = 100; // one more is read, so the page knows whether it shows everything
export type RecallRow = { id: string; name: string; unit: string; batch_no: string; expiry: string; state: "active" | "quarantined" | "temperature_excursion" | "recalled"; quantity: number;
  hold: { reason: string; at: string } | null };
export const recallList = (db: pg.ClientBase, query: string) => read<{ branch_name: string; rows: RecallRow[] }>(db, `select stock_recall_list($1) as r`, [query]);
