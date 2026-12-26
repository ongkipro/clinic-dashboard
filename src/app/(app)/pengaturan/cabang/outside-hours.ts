// The live appointments of the next 60 days that weekly opening hours leave outside, for the answer of a saved Jam Buka: the database
// saves shorter hours over them. Read-only, inside withTenantContext.
import type pg from "pg";
import type { Interval } from "../../../../modules/org/branches/branches";
import { calendar, type CalendarRow } from "../../../../modules/scheduling/appointments/appointments";
import type { Conflict } from "../../../../modules/scheduling/appointments/conflicts";
import { TZ_LABEL } from "./labels";

const LIVE = ["held", "booked", "confirmed", "arrived"];
const SHOWN = 20;

// Outside = not wholly within one interval of its branch-local day; an end at midnight is 24:00 of the day it began.
export function outside(rows: CalendarRow[], weekly: Interval[], tz: string, now = new Date()): CalendarRow[] {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: tz });
  const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz });
  return rows.filter((a) => {
    if (!LIVE.includes(a.state) || a.endsAt <= now || (a.state === "held" && a.holdUntil && a.holdUntil <= now)) return false;
    const day = date.format(a.startsAt);
    const from = clock.format(a.startsAt);
    const last = clock.format(a.endsAt);
    const until = date.format(a.endsAt) === day ? last : last === "00:00" ? "24:00" : "24:01";
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    return !weekly.some((i) => i.weekday === weekday && i.opens <= from && until <= i.closes);
  });
}

export async function outsideHours(db: pg.ClientBase, branch: string, weekly: Interval[]): Promise<{ total: number; first: Conflict[] }> {
  const b = (await db.query(
    `select timezone, to_char(now() at time zone timezone, 'YYYY-MM-DD') as d, to_char((now() at time zone timezone) + interval '60 days', 'YYYY-MM-DD') as e
       from branches where id = $1`, [branch])).rows[0] as { timezone: string; d: string; e: string };
  const rows = outside((await calendar(db, branch, b.d, b.e)).appointments, weekly, b.timezone);
  const day = new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: b.timezone });
  const clock = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: b.timezone });
  return {
    total: rows.length,
    first: rows.slice(0, SHOWN).map((a) => ({
      id: a.id, day: day.format(a.startsAt), time: `${clock.format(a.startsAt)}–${clock.format(a.endsAt)} ${(TZ_LABEL[b.timezone] ?? "").split(" ")[0]}`.trim(),
      patient: a.patientName, service: a.serviceName, staff: a.performerName,
      href: a.state === "booked" || a.state === "confirmed" ? `/jadwal/${a.id}?aksi=ubah` : `/jadwal/${a.id}`,
    })),
  };
}
