// Rekap untuk Dinas (migration 0397): what a branch did in a month and its B3 waste of a half year, counted from what the clinic already recorded. Totals only. For a reader
// without record access a small number comes as null ("disamarkan"). Nothing is sent: the clinic copies the figures into the form its office uses.
import type pg from "pg";
import { read, type WasteCategory } from "./safety";

export type Count = { key: string; n: number | null };
export type Activity = {
  role: string; today: string; masked: boolean; visits: number; arrival: Count[]; sex: Count[]; age: Count[]; treatments: Count[]; diagnoses: Count[]; referrals: number | null; incidents: Count[];
};
export type WasteRow = { month: string; category: WasteCategory; opening: number; in: number; out: number; closing: number };
export type WasteRecap = { role: string; today: string; rows: WasteRow[] };
export const activityRecap = (db: pg.ClientBase, branchId: string, month: string) => read<Activity>(db, `select recap_activity($1, $2::date) as r`, [branchId, month]);
export const wasteRecap = (db: pg.ClientBase, branchId: string, from: string) => read<WasteRecap>(db, `select recap_waste($1, $2::date) as r`, [branchId, from]);

/** What the scale of the transporter showed more (or less) than the notes of the stored waste. */
export const weighed = (r: Pick<WasteRow, "opening" | "in" | "out" | "closing">) => r.closing - (r.opening + r.in - r.out);
/** One line per kind over the whole half year: the first opening, the last closing, the sums between. */
export function wasteTotals(rows: WasteRow[], first: string): Omit<WasteRow, "month">[] {
  const by = new Map<WasteCategory, WasteRow[]>();
  for (const r of rows) by.set(r.category, [...(by.get(r.category) ?? []), r]);
  return [...by].map(([category, l]) => {
    const s = [...l].sort((a, b) => a.month.localeCompare(b.month));
    const sum = (k: "in" | "out") => s.reduce((n, r) => n + r[k], 0);
    // a kind without a row in the first month had nothing left over then
    return { category, opening: s[0].month === first ? s[0].opening : 0, in: sum("in"), out: sum("out"), closing: s[s.length - 1].closing };
  });
}
