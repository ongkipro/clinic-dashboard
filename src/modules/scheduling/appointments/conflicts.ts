// The live appointments a schedule change would leave unserved, for the screen that was refused or that must say so (UX-33 "list the
// affected appointments"; HYG-AUDIT-117). Read-only, inside withTenantContext: names and services only, no clinical content.
import type pg from "pg";
import { calendar } from "./appointments";

// href: the appointment's page, on Ubah Jadwal while it can still be moved.
export type Conflict = { id: string; day: string; time: string; patient: string; service: string; staff: string; href: string };
// The branch and days touched; `staff` narrows to those performers, `closed` to a closure's hours ("HH:MM", null = the whole day).
export type Scope = { branch: string; staff?: string[]; from: string; to: string; closed?: { from: string | null; until: string | null } };
const LIVE = ["held", "booked", "confirmed", "arrived"];
const ZONE: Record<string, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };
const dayLabel = (tz: string) => new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: tz });

// Through the calendar reader the roster and branch writers may call (appointments_window, at most 62 days).
export async function conflictsOf(db: pg.ClientBase, s: Scope): Promise<Conflict[]> {
  const tz = ((await db.query(`select timezone from branches where id = $1`, [s.branch])).rows[0]?.timezone as string | undefined) ?? "Asia/Jakarta";
  const clock = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz });
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: tz });
  const label = dayLabel(tz);
  const hhmm = (d: Date) => clock.format(d).replace(".", ":");
  // A closure as branch_closure_add reads it: an overlap of branch-local date and time, so an appointment that began the evening before
  // or ends after midnight counts too ("YYYY-MM-DD HH:MM" sorts as time).
  const at = (d: Date) => `${day.format(d)} ${hhmm(d)}`;
  const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const closed = s.closed && { from: `${s.from} ${s.closed.from ?? "00:00"}`, until: s.closed.until ? `${s.to} ${s.closed.until}` : `${shift(s.to, 1)} 00:00` };
  return (await calendar(db, s.branch, closed ? shift(s.from, -1) : s.from, s.to)).appointments
    .filter((a) => (!s.staff || s.staff.includes(a.performerId)) && LIVE.includes(a.state)
      && (!closed || a.endsAt > new Date() && at(a.startsAt) < closed.until && at(a.endsAt) > closed.from))
    .slice(0, 20)
    .map((a) => ({ id: a.id, day: label.format(a.startsAt), time: `${clock.format(a.startsAt)}–${clock.format(a.endsAt)} ${ZONE[tz] ?? ""}`.trim(),
      patient: a.patientName, service: a.serviceName, staff: a.performerName,
      href: a.state === "booked" || a.state === "confirmed" ? `/jadwal/${a.id}?aksi=ubah` : `/jadwal/${a.id}` }));
}

// Upcoming live appointments still in the name of a staff member who no longer works there: membership ended, or no clinical role at the
// appointment's branch. Null when none.
export async function leftBehind(db: pg.ClientBase, staffId: string): Promise<{ count: number; first: string } | null> {
  const r = (await db.query(
    `select count(*) over ()::int as n, ap.starts_at, b.name, b.timezone
       from appointments ap join branches b on b.id = ap.branch_id
      where ap.performer_staff_id = $1 and ap.ends_at > now()
        and (ap.state in ('booked', 'confirmed', 'arrived') or ap.state = 'held' and ap.hold_until > now())
        and not exists (select 1 from staff s join memberships m on m.id = s.membership_id join staff_branches sb on sb.staff_id = s.id
                         where s.id = ap.performer_staff_id and sb.branch_id = ap.branch_id and sb.role in ('doctor', 'nurse', 'therapist')
                           and (m.effective_to is null or m.effective_to > now()))
      order by ap.starts_at limit 1`, [staffId])).rows[0] as { n: number; starts_at: Date; name: string; timezone: string } | undefined;
  return r ? { count: r.n, first: `${dayLabel(r.timezone).format(r.starts_at)} di ${r.name}` } : null;
}
