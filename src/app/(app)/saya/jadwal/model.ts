// Jadwal Saya model (HYG-NAV-1): groups the caller's own shifts, leave and appointments per day (pure; tested in tests/ui/hyg-nav-1.test.ts).
import { localDate } from "../../jadwal/labels";

export type Shift = { date: string; starts: string; ends: string; kind: string; branch: string; timezone: string };
export type Leave = { from: string; to: string; kind: string; branch: string };
export type Appt = { id: string; branch: string; timezone: string; startsAt: Date; endsAt: Date; service: string; patient: string; state: string };
export type MyDay = { date: string; shifts: Shift[]; leave: { kind: string; branch: string } | null; out: string[]; appointments: Appt[] }; // out: "13.00 sampai 15.00", what was recorded for the person (0495)

export const LEAVE: Record<string, string> = { leave: "Cuti", sick: "Sakit", absent: "Tidak hadir" };

export function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

// Every day of the window, in order; an appointment stands on the day of its own branch; a day with leave shows the leave (its shifts and appointments stay listed: the manager resolves them).
export function mySchedule(x: { from: string; to: string; shifts: Shift[]; leave: Leave[]; appointments: Appt[]; out?: { date: string; text: string }[] }): MyDay[] {
  return days(x.from, x.to).map((date) => {
    const l = x.leave.find((v) => v.from <= date && v.to >= date);
    return {
      date,
      shifts: x.shifts.filter((s) => s.date === date && s.kind === "work"),
      leave: l ? { kind: l.kind, branch: l.branch } : null,
      out: (x.out ?? []).filter((o) => o.date === date).map((o) => o.text),
      appointments: x.appointments.filter((a) => localDate(a.startsAt, a.timezone) === date).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()),
    };
  });
}
