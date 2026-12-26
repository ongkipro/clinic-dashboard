// Penarikan Batch (N08; migrations 0221, 0558): the batches of all branches the facility head and the pharmacist may see. Read-only and without patients: the
// people a batch reached come from recallTrace (pharmacy.ts), which writes the audit log.
import type pg from "pg";
import { command, read } from "./stock";

export const RECALL_MAX = 100; // one more is read, so the page knows whether it shows everything
export type RecallRow = { id: string; name: string; unit: string; batch_no: string; expiry: string; state: "active" | "quarantined" | "temperature_excursion" | "recalled"; quantity: number;
  hold: { reason: string; at: string; /** the other branch that recalled it */ from: string | null } | null; letter: RecallLetter | null;
  /** false: only other branches have this batch, and `branch` is one of them */ here: boolean; branch: string; elsewhere: RecallReach["branches"]; near: RecallReach["near"] };
/** Where else a batch lies. `near`: the same number with another expiry, which a recall leaves alone. */
export type RecallReach = { branches: { branch: string; quantity: number; state: "active" | "quarantined" | "recalled" }[]; near: { branch: string; quantity: number; expiry: string }[] };
export type RecallClass = "I" | "II" | "III";
/** P14 (0330): the letter behind a recall. `contact_by`: when its patients should have been called (house rule); `outer_by`: the outer limit counted from the letter. */
export type RecallLetter = { class: RecallClass | null; letter_no: string | null; letter_date: string | null; return_by: string | null; returned_on: string | null; note: string | null;
  contact_by: string | null; outer_by: string | null };
export type RecallLetterInput = { class?: RecallClass | null; letterNo?: string | null; letterDate?: string | null; returnBy?: string | null; returnedOn?: string | null; note?: string | null };
/** All of it is optional, one of it is needed. A save is a new row; only for a batch that is recalled. */
export async function saveRecallLetter(db: pg.ClientBase, key: string, batchId: string, l: RecallLetterInput) {
  const p = Object.fromEntries(Object.entries({ class: l.class, letter_no: l.letterNo, letter_date: l.letterDate, return_by: l.returnBy, returned_on: l.returnedOn, note: l.note }).filter(([, v]) => v)) as Record<string, string>;
  const out = await command<string>(db, "stock_recall_letter_save", key, { batch_id: batchId, letter: p }, `select stock_recall_letter_save($1, $2, $3::jsonb) as r`, [key, batchId, JSON.stringify(p)]);
  return { id: out.result, replayed: out.replayed };
}
export const recallList = (db: pg.ClientBase, query: string) => read<{ today: string; branch_name: string; rows: RecallRow[] }>(db, `select stock_recall_list($1) as r`, [query]);
/** For the pharmacist's item page: per batch of the active branch, what a recall would touch. */
export const recallReach = (db: pg.ClientBase, itemId: string) => read<Record<string, RecallReach>>(db, `select stock_recall_reach($1) as r`, [itemId]);
