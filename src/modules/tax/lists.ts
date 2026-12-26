// Readers for finance beside the tax documents (0352): what a PKP gave away in a month (T14) and the debts written off in a year (question 53). Both only
// inform: nothing is posted, and the amounts come from the records of the day.
import type pg from "pg";
import { call } from "./tax";

export type FreeRow = {
  id: string; at: string; branch: string; item: string; kind: string; quantity: number; unit: string | null; reason: string; note: string | null; price: number | null;
  cost: number | null; uncosted: boolean | null; invoice_id: string | null; invoice: string | null;
};
export const freeList = async (db: pg.ClientBase, period: string): Promise<FreeRow[]> => (await call(() => db.query<{ r: FreeRow[] }>(`select tax_free_list($1) as r`, [period]))).rows[0].r;
/** T14 on the page of a month: null when the clinic was no PKP on any day of it. The history decides, as in tax_pkp_at (0086), not today's flag: a clinic that
 *  left, or came back later, keeps the months it was one. The days are those of the branch. */
export const freeIn = async (db: pg.ClientBase, period: string): Promise<FreeRow[] | null> => {
  const pkp = (await db.query<{ on: boolean }>(`select exists (
      select 1 from (select is_pkp, pkp_effective_from as since, changed_at as at, lead(changed_at) over (order by changed_at, id) as next from tax_profile_changes) c
        cross join (select distinct timezone as tz from branches) b cross join (select ($1 || '-01')::date as first, (($1 || '-01')::date + interval '1 month')::date - 1 as last) m
       where c.is_pkp and greatest(m.first, c.since, (c.at at time zone b.tz)::date) <= least(m.last, (c.next at time zone b.tz)::date)) as "on"`, [period])).rows[0].on;
  return pkp ? freeList(db, period) : null;
};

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
/** What the list still lacks for the yearly return. `masked`: the auditor sees no name or address of a patient, which is not the same as missing. */
export const missingOf = (d: BadDebt, masked = false) => [
  !d.name && !(masked && d.kind === "patient") && "nama", !d.address && !(masked && d.kind === "patient") && "alamat", !d.npwp && d.unpaid > NPWP_FREE && "NPWP",
].filter((x): x is string => !!x);
