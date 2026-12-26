// Rekap Harian and Operan Shift (MF-3, migration day_recap_handover). Server code over the definers: they decide who reads which branch and day, and hide the cash of an
// open drawer from whoever may still count it. The figures come from the fact functions of the reports, so nothing is added up here.
import type pg from "pg";
import { refusals } from "../../refusals";
import { ShiftError } from "./shifts";
import type { DayRecap } from "./recap-text";

const { call, command } = refusals(ShiftError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]));
// The ways to pay other than cash are in view while the drawer is counted blind (0197), so the value of what was delivered would let the cashier work out the cash: it waits too.
// The manager keeps it, as in the reports they read anyway.
export const dayRecap = (db: pg.ClientBase, branchId: string | null, day: string | null = null) =>
  call(async () => {
    const r = (await db.query(`select branch_day_recap($1, $2::date) as r`, [branchId, day])).rows[0].r as DayRecap;
    return r.blind && r.role === "fo_cashier" ? { ...r, delivered: null } : r;
  });

export type ShiftNote = {
  id: string; body: string; state: "open" | "done"; created_at: string; by: string; mine: boolean; for: string | null; for_me: boolean | null; read: boolean; readers: string[]; done_by: string | null; done_at: string | null;
};
export type Handover = {
  branch_id: string; staff_id: string; can_write: boolean; people: { id: string; name: string; role: string }[]; notes: ShiftNote[];
  matters: { open_bills: number; unbilled: number; to_hand: number; corrections: number; recount: number; unconfirmed_tomorrow: number };
};
export const shiftHandover = (db: pg.ClientBase, branchId: string | null = null) =>
  call(async () => (await db.query(`select shift_handover($1) as r`, [branchId])).rows[0].r as Handover);

export async function addShiftNote(db: pg.ClientBase, key: string, branchId: string | null, n: { body: string; forStaffId?: string | null }) {
  const p = { body: n.body, ...(n.forStaffId ? { for_staff_id: n.forStaffId } : {}) };
  const out = await command<string>(db, "shift_note_add", key, { branch_id: branchId, note: p }, `select shift_note_add($1, $2, $3::jsonb) as r`, [key, branchId, JSON.stringify(p)]);
  return out.result;
}
// Notes of the branch the reader has not marked "Sudah dibaca"; RLS keeps it to the readers of the cashier.
export const unreadNotes = async (db: pg.ClientBase, branchId: string) =>
  (await db.query<{ n: number }>(`select count(*)::int as n from shift_notes where branch_id = $1 and state = 'open' and created_by <> app_staff_id() and not app_staff_id() = any(read_by)`, [branchId])).rows[0].n;
// Both may be pressed twice: the second time changes nothing.
export const readShiftNotes = (db: pg.ClientBase, branchId: string | null, ids: string[]) =>
  call(async () => (await db.query(`select shift_note_read($1, $2::uuid[]) as r`, [branchId, ids])).rows[0].r as number);
export const finishShiftNote = (db: pg.ClientBase, id: string) => call(async () => (await db.query(`select shift_note_done($1) as r`, [id])).rows[0].r as string);
