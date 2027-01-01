// Tutup Kasir (UX-15, PR-19, BILL-18; T-085, migration 0101, DEC-098). Server code over the shift definers; the database decides
// authority (owner, manager, FO/cashier, finance write; the auditor reads masked), the branch, the expectation and the variance
// routing (any non-zero cash variance waits for a manager or the owner; above SET-13 only the owner). Payments are stamped with the
// receiver's open shift by a trigger (a counter payment auto-opens one with an Rp0 float), so no payment writer changes here.
// Blind first count (migration 0197): the cash figures of an open shift are null for whoever may count it, until a count is stored.
import type pg from "pg";
import { CommandError, type Json } from "../../../lib/command";
import { refusals } from "../../refusals";

export class ShiftError extends CommandError {}
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT", "ERR_NOT_AVAILABLE"]); // the last: a corrected method (corrections.ts)
const { call, command } = refusals(ShiftError, KNOWN);
export { call };

export const SHIFT_STATES = ["open", "pending_approval", "recount", "closed"] as const;
export type ShiftState = (typeof SHIFT_STATES)[number];

// Buka Kasir: a branch role at its active branch; owner/finance name one. from: the float the opener goes on with (its hand-over), "last:<shift>" for the own drawer
// of that shift, not divided yet, null for another drawer (0677);
// takeOver: the one drawer a colleague left a float in (0282), from a page rendered before `from`. Neither: the own drawer.
export async function openShift(db: pg.ClientBase, key: string, o: { branchId?: string | null; openingFloat: number; takeOver?: boolean; from?: string | null }) {
  if (!Number.isSafeInteger(o.openingFloat) || o.openingFloat < 0) throw new ShiftError("ERR_INVALID_INPUT", "opening_float");
  if (o.from !== undefined && o.takeOver) throw new ShiftError("ERR_INVALID_INPUT", "drawer"); // two answers to one question
  const p: Record<string, Json> = { opening_float: o.openingFloat, ...(o.from !== undefined ? { from: o.from } : o.takeOver ? { take_over: true } : {}) };
  const out = await command<string>(db, "cash_shift_open", key, { branch_id: o.branchId ?? null, shift: p }, `select cash_shift_open($1, $2, $3::jsonb) as r`,
    [key, o.branchId ?? null, JSON.stringify(p)]);
  return { shiftId: out.result, replayed: out.replayed };
}
// Tutup Kasir / Hitung Ulang: the counted cash; the reason when it differs from the expectation. An open shift's count is stored whatever it
// is: one that differs without a reason leaves the shift in recount, never a refusal, and the count that follows needs a reason and an
// approval even when it matches (BILL-18). `first`: the count was typed blind, so it is refused
// (shift_counted) when a count was stored meanwhile instead of being taken as its correction.
export async function submitShiftCount(db: pg.ClientBase, key: string, shiftId: string, c: { countedCash: number; reason?: string | null; first?: boolean }) {
  if (!Number.isSafeInteger(c.countedCash) || c.countedCash < 0) throw new ShiftError("ERR_INVALID_INPUT", "counted_cash");
  const p: Record<string, Json> = { counted_cash: c.countedCash };
  if (c.reason) p.reason = c.reason;
  if (c.first) p.first = true;
  const out = await command<string>(db, "cash_shift_submit", key, { shift_id: shiftId, count: p }, `select cash_shift_submit($1, $2, $3::jsonb) as r`,
    [key, shiftId, JSON.stringify(p)]);
  return { countId: out.result, replayed: out.replayed };
}

/** May this much cash leave the reader's own drawer at the branch (0556)? Never the amount: the count is blind. */
export const drawerHolds = (db: pg.ClientBase, branchId: string, amount: number) =>
  call(async () => (await db.query(`select cash_drawer_holds($1, $2) as r`, [branchId, amount])).rows[0].r as boolean);

export type ShiftRow = {
  id: string; branch: { id: string; name: string }; cashier: { id: string; name: string }; state: ShiftState; auto_opened: boolean;
  opening_float: number; opened_at: string; closed_at: string | null; settled_at: string | null; escalated: boolean | null;
  difference: number | null; // 0290: counted less expected of the last count, for owner, finance and auditor, and not while a count is still to come; else null
};
export type ShiftList = { role: string; branch_id: string | null; staff_id: string; can_open: boolean; branches: { id: string; name: string }[]; rows: ShiftRow[] };
// null: the cash row of an open shift, for whoever may count it (blind)
export type TenderLine = { method: string; payments: number; received: number | null; paid_out: number | null; expected: number | null; counted?: number | null };
export type ShiftCount = {
  id: string; seq: number; counted_cash: number; expected_cash: number; variance: number; threshold: number; escalated: boolean; reason: string | null;
  counted_at: string; counted_as: string; counted_by: string;
  approval: { id: string; state: "pending" | "approved" | "rejected" | "cancelled"; decided_as: string | null; decided_by: string | null; decision_reason: string | null } | null;
};
export type ShiftDetail = {
  role: string; staff_id: string; blind: boolean; can_count: boolean; manager_decides: boolean; threshold: number;
  undecided: number | null; // the first count's difference while no reviewer has decided on this shift
  shift: Omit<ShiftRow, "escalated" | "difference">; expected: TenderLine[]; counts: ShiftCount[];
  correction_pending?: number; // 0356: method corrections of this shift nobody has decided on; the count waits for them
  payments: { id: string; cancelled?: boolean; method: string; first_method?: string | null; amount: number | null; received_at: string; receipt_id: string; invoice_id: string | null; reference: string | null; received_by?: string | null; // 0677: who took it, when that is not the cashier of the shift
    patient: { id: string; name: string | null; mrn: string } | null }[];
  k23: { received: number | null; sales: number | null }; open_tagihan: { count: number; total: number };
};
export const listShifts = (db: pg.ClientBase, o: { branchId?: string | null; state?: ShiftState | null } = {}) =>
  call(async () => (await db.query(`select cash_shift_list($1, $2) as r`, [o.branchId ?? null, o.state ?? null])).rows[0].r as ShiftList);
export const getShift = (db: pg.ClientBase, shiftId: string) =>
  call(async () => (await db.query(`select cash_shift_get($1) as r`, [shiftId])).rows[0].r as ShiftDetail);
// The open visits of the shift's branch with something finished and no tagihan (0197); empty for a closed shift.
export type UnbilledVisit = { visit_id: string; checked_in_at: string; why: "treatment" | "unselected" | "addition" | "selection" | "product" | "consultation"; draft_id: string | null; patient: { id: string; name: string | null; mrn: string } | null };
export const unbilledVisits = (db: pg.ClientBase, shiftId: string) =>
  call(async () => (await db.query(`select cash_shift_unbilled($1) as r`, [shiftId])).rows[0].r as UnbilledVisit[]);
export const myShift = (db: pg.ClientBase, branchId: string | null = null) =>
  call(async () => (await db.query(`select cash_shift_mine($1) as r`, [branchId])).rows[0].r as { id: string; state: ShiftState; opened_at: string; opening_float: number; auto_opened: boolean } | null);
