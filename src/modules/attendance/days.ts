// The rows of Kehadiran as every page, the export and Rekap Bayaran read them, and the month of one person. Plain values, so a client component may import it.
export type Status = "upcoming" | "missing" | "absent" | "present" | "late" | "leave" | "extra";
export type Entry = { came: Date | null; left: Date | null; by: string | null; as: string | null; reason: string | null; corrected: boolean; at: Date };
export type Stay = { id: string; entries: Entry[] }; // oldest first; the newest counts
export type AttendanceRow = {
  branchId: string; branch: string; timezone: string; staffId: string; staff: string; roles: string[];
  date: string; starts: Date | null; ends: Date | null; came: Date | null; left: Date | null;
  leave: string | null; status: Status; late: number; early: number; tolerance: number;
  open: boolean; forgot: boolean; corrected: boolean; stays: Stay[];
};

const minute = (d: Date) => Math.floor(d.getTime() / 60_000);
/** Minutes between Datang and Pulang of every stay of a row, from the hours as the pages show them; a stay without Pulang counts nothing. */
export const minutesOf = (r: Pick<AttendanceRow, "stays">) => r.stays.reduce((sum, s) => {
  const e = s.entries.at(-1);
  return e?.came && e.left ? sum + minute(e.left) - minute(e.came) : sum;
}, 0);

export type Counts = { shifts: number; attended: number; late: number; lateMinutes: number; absent: number; leave: number; forgot: number; extra: number; corrected: number; minutes: number; /** came and not left yet: the hours still run, so they are not in `minutes` */ here: number };
export type Person = { staffId: string; staff: string; roles: string[] } & Counts;
const none = (): Counts => ({ shifts: 0, attended: 0, late: 0, lateMinutes: 0, absent: 0, leave: 0, forgot: 0, extra: 0, corrected: 0, minutes: 0, here: 0 });
export const totals = (people: readonly Counts[]): Counts => people.reduce((a, p) => { for (const k of Object.keys(a) as (keyof Counts)[]) a[k] += p[k]; return a; }, none());
/** One line for each person: what of the roster was due until now, and how it went. Upcoming and still awaited shifts are not counted: they have no answer yet. */
export function perPerson(rows: readonly AttendanceRow[]): Person[] {
  const by = new Map<string, Person>();
  for (const r of rows) {
    const p = by.get(r.staffId) ?? { staffId: r.staffId, staff: r.staff, roles: r.roles, ...none() };
    by.set(r.staffId, p);
    if (r.status === "upcoming" || r.status === "missing") continue;
    if (r.status === "extra") p.extra += 1;
    else p.shifts += 1;
    if (r.status === "present" || r.status === "late") p.attended += 1;
    if (r.status === "late") { p.late += 1; p.lateMinutes += r.late; }
    if (r.status === "absent") p.absent += 1;
    if (r.status === "leave") p.leave += 1;
    if (r.forgot) p.forgot += 1;
    if (r.corrected) p.corrected += 1;
    if (r.open && !r.forgot && r.came) p.here += 1;
    p.minutes += minutesOf(r);
  }
  return [...by.values()].sort((a, b) => a.staff.localeCompare(b.staff, "id") || (a.staffId < b.staffId ? -1 : 1));
}
