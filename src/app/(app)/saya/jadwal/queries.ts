// Jadwal Saya reads (HYG-NAV-1): the caller's own shifts and leave, every branch, under RLS (staff_shifts_read / staff_leave_read allow
// staff_id = app_staff_id() for every role, migration 0060). Shared by data.ts and the isolation case (tests/isolation/cases/hyg-nav-1).
import type pg from "pg";
import { calendar } from "../../../../modules/scheduling/appointments/appointments";
import type { Appt, Leave, Shift } from "./model";

// The caller's own appointments at each of the given branches, in the days of that branch; a branch where the role ended meanwhile refuses and stops the page as elsewhere.
export async function myAppointments(db: pg.ClientBase, staffId: string, branches: readonly { id: string; name: string; timezone: string }[], from: string, to: string): Promise<Appt[]> {
  const out: Appt[] = [];
  for (const b of branches)
    for (const a of (await calendar(db, b.id, from, to)).appointments)
      if (a.performerId === staffId && !["cancelled", "rescheduled"].includes(a.state))
        out.push({ id: a.id, startsAt: a.startsAt, endsAt: a.endsAt, service: a.serviceName, patient: a.patientName, state: a.state, branch: b.name, timezone: b.timezone });
  return out;
}

export async function myShifts(db: pg.ClientBase, from: string, to: string): Promise<Shift[]> {
  return (await db.query<Shift>(
    `select to_char(s.shift_date, 'YYYY-MM-DD') as date, to_char(s.starts, 'HH24:MI') as starts,
            case when s.ends = time '23:59:59.999999' then '24:00' else to_char(s.ends, 'HH24:MI') end as ends, s.kind, b.name as branch, b.timezone
       from staff_shifts s join branches b on b.tenant_id = s.tenant_id and b.id = s.branch_id
      where s.staff_id = app_staff_id() and s.shift_date between $1::date and $2::date order by s.shift_date, s.starts`, [from, to])).rows;
}
/** The last day on which the caller has work hours at any branch; null without one from `from` on. */
export async function myLastShift(db: pg.ClientBase, from: string): Promise<string | null> {
  return (await db.query<{ d: string | null }>(`select to_char(max(shift_date), 'YYYY-MM-DD') as d from staff_shifts where staff_id = app_staff_id() and kind = 'work' and shift_date >= $1::date`, [from])).rows[0]?.d ?? null;
}
export async function myLeave(db: pg.ClientBase, from: string, to: string): Promise<Leave[]> {
  return (await db.query<Leave>(
    `select to_char(l.from_date, 'YYYY-MM-DD') as "from", to_char(l.to_date, 'YYYY-MM-DD') as "to", l.kind, b.name as branch
       from staff_leave l join branches b on b.tenant_id = l.tenant_id and b.id = l.branch_id
      where l.staff_id = app_staff_id() and l.cancelled_at is null and l.from_date <= $2::date and l.to_date >= $1::date order by l.from_date`, [from, to])).rows;
}
