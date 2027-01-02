// Jadwal Saya model (HYG-NAV-1): groups the caller's own shifts, leave and appointments per day (pure; tested in tests/ui/hyg-nav-1.test.ts).
import { localDate } from "../../jadwal/labels";

export type Shift = { date: string; starts: string; ends: string; kind: string; branch: string; timezone: string };
export type Leave = { from: string; to: string; kind: string; branch: string };
export type Appt = { id: string; branch: string; timezone: string; startsAt: Date; endsAt: Date; service: string; patient: string; state: string };
export type Out = { text: string; branch: string; by: string }; // what was recorded for the person (0495): "Dicatat tidak bisa bertugas 13.00 sampai 15.00"
export type MyDay = { date: string; shifts: Shift[]; leave: { kind: string; branch: string }[]; out: Out[]; appointments: Appt[]; planned: boolean }; // planned: this person has hours in that week, so a day without them is a day off; leave: one per branch

export const LEAVE: Record<string, string> = { leave: "Cuti", sick: "Sakit", absent: "Tidak hadir" };

export function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const mondayOf = (d: string) => plus(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));
/** The whole weeks around the window, Monday to Sunday: what `mySchedule` needs to know whether a week is planned. */
export const wholeWeeks = (from: string, to: string) => [mondayOf(from), plus(mondayOf(to), 6)] as const;
/** The days by week, Monday first. */
export function weeksOf(list: readonly MyDay[]): MyDay[][] {
  return [...new Set(list.map((d) => mondayOf(d.date)))].map((m) => list.filter((d) => mondayOf(d.date) === m));
}

// `shifts` may reach past the window (wholeWeeks). Every day of the window, in order; an appointment stands on the day of its own branch; a day with leave shows the leave (its shifts and appointments stay listed: the manager resolves them).
export function mySchedule(x: { from: string; to: string; shifts: Shift[]; leave: Leave[]; appointments: Appt[]; out?: (Out & { date: string })[] }): MyDay[] {
  const planned = new Set(x.shifts.filter((s) => s.kind === "work").map((s) => mondayOf(s.date)));
  return days(x.from, x.to).map((date) => ({
    date,
    planned: planned.has(mondayOf(date)),
    shifts: x.shifts.filter((s) => s.date === date && s.kind === "work"),
    leave: x.leave.filter((v) => v.from <= date && v.to >= date).map(({ kind, branch }) => ({ kind, branch })),
    out: (x.out ?? []).filter((o) => o.date === date).map(({ text, branch, by }) => ({ text, branch, by })),
    appointments: x.appointments.filter((a) => localDate(a.startsAt, a.timezone) === date).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()),
  }));
}
