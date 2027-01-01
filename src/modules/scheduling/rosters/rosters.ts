// Staff schedules (PR-48, UX-33; T-043, DEC-053). Every call runs inside withTenantContext. Writes go
// through roster_set_week / leave_add / leave_cancel / leave_return (migrations 0060, 0341) and the leave_request_* functions (0384: a leave asked by the
// person, decided by the manager of the branch, Owner or Admin Pusat, never by themselves); booking (T-044) reads through
// staff_available and roster_window. Dates are branch-local "YYYY-MM-DD", times "HH:MM" ("24:00" allowed).
import type pg from "pg";
import { CommandError, type ErrorCode } from "../../../lib/command";

const CODE = /^(ERR_[A-Z_]+):\s*(.*)$/;
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT"]);

export class RosterError extends CommandError {}
async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const m = CODE.exec((e as { message?: string }).message ?? "");
    if (m && KNOWN.has(m[1])) throw new RosterError(m[1] as ErrorCode, m[2]);
    throw e;
  }
}

export const LEAVE_KINDS = ["leave", "sick", "absent"] as const;
export type LeaveKind = (typeof LEAVE_KINDS)[number];
export type ShiftRow = { staffId: string; date: string; starts: string; ends: string; kind: "work" | "break" };
export type Leave = { id: string; staffId: string; kind: LeaveKind; from: string; to: string; reason: string; cancelledAt: Date | null };

// Saves the week (a Monday) from today on for the listed staff only (the ones the editor shows); other
// staff at the branch keep their shifts. Returns the number of rows written.
export async function setWeek(db: pg.ClientBase, branchId: string, weekStart: string, staffIds: string[], rows: ShiftRow[]): Promise<number> {
  const body = rows.map((r) => ({ staff_id: r.staffId, date: r.date, starts: r.starts, ends: r.ends, kind: r.kind }));
  const r = await call(() => db.query(`select roster_set_week($1, $2::date, $3::uuid[], $4::jsonb) as n`, [branchId, weekStart, staffIds, JSON.stringify(body)]));
  return r.rows[0].n as number;
}

export async function addLeave(db: pg.ClientBase, i: { branchId: string; staffId: string; kind: LeaveKind; from: string; to: string; reason: string; overAppointments?: boolean }): Promise<string> {
  const r = await call(() => db.query(`select leave_add($1, $2, $3, $4::date, $5::date, $6, $7) as id`, [i.branchId, i.staffId, i.kind, i.from, i.to, i.reason, i.overAppointments ?? false]));
  return r.rows[0].id as string;
}

export async function cancelLeave(db: pg.ClientBase, id: string, reason: string): Promise<void> {
  await call(() => db.query(`select leave_cancel($1, $2)`, [id, reason]));
}

// Back at work before the leave ends (0341): from today the person can be planned again; the days already taken stay.
export async function returnFromLeave(db: pg.ClientBase, id: string): Promise<void> {
  await call(() => db.query(`select leave_return($1)`, [id]));
}

export type LeaveRequest = {
  id: string; staffId: string; name: string; role: string; kind: LeaveKind; from: string; to: string; note: string | null; requestedAt: Date;
  appointments: number; // live appointments of this person at the branch in those days: leave_add refuses while there are any
  own: boolean; past: boolean;
};
/** Asks for one branch, for oneself (0384). The same days asked twice are refused, so a second press makes no second request. */
export async function sendLeaveRequest(db: pg.ClientBase, i: { branchId: string; kind: LeaveKind; from: string; to: string; note?: string | null }): Promise<string> {
  const r = await call(() => db.query(`select leave_request_send($1, $2, $3::date, $4::date, $5) as id`, [i.branchId, i.kind, i.from, i.to, i.note ?? null]));
  return r.rows[0].id as string;
}
export async function withdrawLeaveRequest(db: pg.ClientBase, id: string): Promise<void> {
  await call(() => db.query(`select leave_request_withdraw($1)`, [id]));
}
/** Approving records the leave through leave_add and returns its id; declining needs a reason. */
export async function decideLeaveRequest(db: pg.ClientBase, id: string, approve: boolean, reason?: string | null, overAppointments = false): Promise<string | null> {
  const r = await call(() => db.query(`select leave_request_decide($1, $2, $3, $4) as id`, [id, approve, reason ?? null, overAppointments]));
  return (r.rows[0].id as string | null) ?? null;
}
export async function openLeaveRequests(db: pg.ClientBase, branchId: string): Promise<LeaveRequest[]> {
  const r = await call(() => db.query(`select * from leave_request_list($1)`, [branchId]));
  return r.rows.map((x) => ({ id: x.id, staffId: x.staff_id, name: x.staff_name, role: x.requested_as, kind: x.kind, from: x.from_date, to: x.to_date, note: x.note,
    requestedAt: x.requested_at, appointments: x.appointments, own: x.own, past: x.past }));
}
/** The branches where the signed-in person works, for the request. */
export async function myWorkBranches(db: pg.ClientBase): Promise<{ id: string; name: string }[]> {
  return (await db.query<{ id: string; name: string }>(`select distinct b.id, b.name from staff_branches sb join branches b on b.tenant_id = sb.tenant_id and b.id = sb.branch_id
    where sb.staff_id = app_staff_id() order by b.name`)).rows;
}

/** The other branches where this person works: a leave counts at its own branch only (PR-48). */
export async function otherBranches(db: pg.ClientBase, staffId: string, branchId: string): Promise<string[]> {
  const r = await db.query<{ name: string }>(`select distinct b.name from staff_branches sb join branches b on b.tenant_id = sb.tenant_id and b.id = sb.branch_id
    where sb.staff_id = $1 and sb.branch_id <> $2 order by 1`, [staffId, branchId]);
  return r.rows.map((x) => x.name);
}

// The roster as stored between two days, both included (RLS: booking roles at the branch, or the staff themselves).
export async function branchShifts(db: pg.ClientBase, branchId: string, from: string, to: string): Promise<ShiftRow[]> {
  const r = await db.query(
    `select staff_id, to_char(shift_date, 'YYYY-MM-DD') as date, to_char(starts, 'HH24:MI') as starts,
            case when ends = time '23:59:59.999999' then '24:00' else to_char(ends, 'HH24:MI') end as ends, kind
       from staff_shifts where branch_id = $1 and shift_date between $2::date and $3::date
      order by shift_date, staff_id, starts`,
    [branchId, from, to],
  );
  return r.rows.map((x) => ({ staffId: x.staff_id, date: x.date, starts: x.starts, ends: x.ends, kind: x.kind }));
}
export const weekShifts = (db: pg.ClientBase, branchId: string, weekStart: string): Promise<ShiftRow[]> =>
  branchShifts(db, branchId, weekStart, new Date(Date.parse(`${weekStart}T12:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10));

export type Elsewhere = { staffId: string; staff: string; branch: string; date: string; on: string; starts: string; ends: string };
/** Which of these work hours meet a shift of the same person at another branch, as instants, so branches in two time zones compare right. Only branches the
 *  signed-in person may read: the database (staff_shifts_check) still refuses the others. `date`: the day of the row given, `on`: the day at the other branch. */
export async function shiftsElsewhere(db: pg.ClientBase, branchId: string, rows: readonly ShiftRow[]): Promise<Elsewhere[]> {
  return (await db.query<Elsewhere>(
    `select distinct on (x.date, st.display_name, x."staffId") x."staffId" as "staffId", st.display_name as staff, b.name as branch, to_char(x.date, 'YYYY-MM-DD') as date,
            to_char(s.shift_date, 'YYYY-MM-DD') as "on", to_char(s.starts, 'HH24.MI') as starts, case when s.ends = time '23:59:59.999999' then '24.00' else to_char(s.ends, 'HH24.MI') end as ends
       from jsonb_to_recordset($2::jsonb) x("staffId" uuid, date date, starts time, ends time, kind text)
       join branches here on here.id = $1
       join staff_shifts s on s.staff_id = x."staffId" and s.branch_id <> $1 and s.kind = 'work' and s.shift_date between x.date - 1 and x.date + 1
       join branches b on b.id = s.branch_id join staff st on st.id = s.staff_id
      where x.kind = 'work' and (s.shift_date + s.starts) at time zone b.timezone < (x.date + x.ends) at time zone here.timezone
        and (x.date + x.starts) at time zone here.timezone < (s.shift_date + s.ends) at time zone b.timezone
      order by x.date, st.display_name, x."staffId", s.shift_date, s.starts`, [branchId, JSON.stringify(rows)])).rows;
}

export type RosterEnd = { staffId: string; last: string; recent: boolean };
/** Per person the last day with work hours at a branch, for everybody who worked there in the 14 days before `today` or is planned after it. `recent`: had hours in those days or has them today. */
export async function rosterEnds(db: pg.ClientBase, branchId: string, today: string): Promise<RosterEnd[]> {
  return (await db.query<RosterEnd>(
    `select staff_id as "staffId", to_char(max(shift_date), 'YYYY-MM-DD') as last, bool_or(shift_date <= $2::date) as recent
       from staff_shifts where branch_id = $1 and kind = 'work' and shift_date >= $2::date - 14 group by staff_id`, [branchId, today])).rows;
}

// Leave at a branch overlapping a date window (RLS: Owner, Admin Pusat, Manager at the branch, or self).
export async function branchLeave(db: pg.ClientBase, branchId: string, from: string, to: string): Promise<Leave[]> {
  const r = await db.query(
    `select id, staff_id, kind, to_char(from_date, 'YYYY-MM-DD') as f, to_char(to_date, 'YYYY-MM-DD') as t, reason, cancelled_at
       from staff_leave where branch_id = $1 and from_date <= $3::date and to_date >= $2::date order by from_date, staff_id`,
    [branchId, from, to],
  );
  return r.rows.map((x) => ({ id: x.id, staffId: x.staff_id, kind: x.kind, from: x.f, to: x.t, reason: x.reason, cancelledAt: x.cancelled_at }));
}

export async function isStaffAvailable(db: pg.ClientBase, i: { staffId: string; branchId: string; from: Date; until: Date }): Promise<boolean> {
  const r = await call(() => db.query(`select staff_available($1, $2, $3, $4) as ok`, [i.staffId, i.branchId, i.from, i.until]));
  return r.rows[0].ok === true;
}

export type RosterWindow = { shifts: ShiftRow[]; leave: { staffId: string; from: string; to: string }[] };
export async function rosterWindow(db: pg.ClientBase, branchId: string, from: string, to: string): Promise<RosterWindow> {
  const r = await call(() => db.query(`select roster_window($1, $2::date, $3::date) as w`, [branchId, from, to]));
  const w = r.rows[0].w as { shifts: Record<string, string>[]; leave: Record<string, string>[] };
  return {
    shifts: w.shifts.map((x) => ({ staffId: x.staff_id, date: x.date, starts: x.starts, ends: x.ends, kind: x.kind as "work" | "break" })),
    leave: w.leave.map((x) => ({ staffId: x.staff_id, from: x.from, to: x.to })),
  };
}
