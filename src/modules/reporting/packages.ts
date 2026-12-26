// Laporan Paket (PF-8, 0544): what became of the packages sold, per package and month of sale. The database decides who reads (owner; the manager his own branch) and
// takes the value owed from the package liability of the ledger pages.
import type pg from "pg";
import { call } from "../accounting/subledgers/subledgers";

export const FATES = ["running", "asleep", "ended", "finished", "cancelled"] as const;
export type Fate = (typeof FATES)[number];
/** month null: the packages of the old system, which were not sold here. sold, price, used and sessions leave out the cancelled ones; owed has everything. */
export type PackageMonth = { item_id: string; name: string; month: string | null; sold: number; price: number; cancelled: number; used: number; sessions: number; running: number; asleep: number; ended: number; finished: number; again: number; owed: number };
export type PackagePerson = { id: string; month: string | null; patient_id: string; name: string; mrn: string; branch: string; sold_on: string; used: number; sessions: number; last_on: string | null; last_day: string; fate: Fate; again: boolean; owed: number; next_on: string | null };
export const packageReport = (db: pg.ClientBase, branchId: string | null) => call(async () => (await db.query(`select report_packages($1) as r`, [branchId])).rows[0].r as { branch_id: string | null; rows: PackageMonth[] });
export const packagePeople = (db: pg.ClientBase, itemId: string, branchId: string | null) => call(async () => (await db.query(`select report_package_people($1, $2) as r`, [itemId, branchId])).rows[0].r as PackagePerson[]);

const SUMS = ["sold", "price", "cancelled", "used", "sessions", "running", "asleep", "ended", "finished", "again", "owed"] as const;
export type Sums = Record<(typeof SUMS)[number], number>;
export const total = (rows: readonly PackageMonth[]): Sums => Object.fromEntries(SUMS.map((k) => [k, rows.reduce((n, r) => n + Number(r[k]), 0)])) as Sums;
/** One line per package over all months of sale, the most sold first. */
export function perPackage(rows: readonly PackageMonth[]) {
  const by = Map.groupBy(rows, (r) => r.item_id);
  return [...by].map(([item_id, xs]) => ({ item_id, name: xs[0].name, ...total(xs) })).sort((a, b) => b.sold - a.sold || a.name.localeCompare(b.name, "id"));
}
