// Readers for finance beside the tax documents (0352): what a PKP gave away in a month (T14) and the debts written off in a year (question 53). Both only
// inform: nothing is posted, and the amounts come from the records of the day.
import type pg from "pg";
import { call } from "./tax";

export type FreeRow = {
  id: string; at: string; branch: string; item: string; kind: string; quantity: number; unit: string | null; reason: string; note: string | null; price: number | null;
  cost: number | null; uncosted: boolean | null; invoice_id: string | null; invoice: string | null;
};
export const freeList = async (db: pg.ClientBase, period: string): Promise<FreeRow[]> => (await call(() => db.query<{ r: FreeRow[] }>(`select tax_free_list($1) as r`, [period]))).rows[0].r;

// Our reading of each reason (decided 2026-12-24): a gift is taxed at cost (PMK 11/2025 Pasal 2 a and b); a repeat that belongs to a paid treatment is part
// of that sale; what the clinic gives for its own mistake finance looks at. Change a reason here.
export type FreeClass = "gift" | "sale" | "error";
const CLASS: Record<string, FreeClass> = { touch_up: "sale", perawatan: "sale", layanan: "error" };
export const freeClass = (reason: string): FreeClass => CLASS[reason] ?? "gift";

export type BadDebt = {
  id: string; kind: "patient" | "supplier"; on: string; branch: string; name: string | null; address: string | null; npwp: string | null; code: string | null; limit: number; unpaid: number; since: string;
};
export const badDebts = async (db: pg.ClientBase, year: number): Promise<BadDebt[]> => (await call(() => db.query<{ r: BadDebt[] }>(`select bad_debt_list($1) as r`, [year]))).rows[0].r;
export const NPWP_FREE = 50_000_000; // PMK 207/PMK.010/2015 Pasal 5: up to this the tax number may be left out
export const SMALL_DEBT = 5_000_000; // Pasal 3 and 4: up to this no court, agreement or publication is needed
/** What the list still lacks for the yearly return. `masked`: the auditor sees no name or address of a patient, which is not the same as missing. */
export const missingOf = (d: BadDebt, masked = false) => [
  !d.name && !(masked && d.kind === "patient") && "nama", !d.address && !(masked && d.kind === "patient") && "alamat", !d.npwp && d.unpaid > NPWP_FREE && "NPWP",
].filter((x): x is string => !!x);
