// Jadwal Dokter: the reader's shifts as days with a word per day, and the plain text the staff paste into a chat. No database, no React.
import type { DoctorSchedule, ScheduleBranch, ScheduleDoctor } from "../../../../modules/scheduling/rosters/doctors";
import { practiceHours } from "../../jadwal-staf/week-copy";
import { ZONE } from "../../antrean/labels";
import { dateText, dayLabel } from "../labels";

export const READERS = ["fo_cashier", "central_cs", "bc"];
export type DayState = "work" | "off" | "closed" | "unknown"; // unknown: the branch entered no hours for that day
export type Day = { date: string; state: DayState; hours: string };

const plus = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
export const STATE_TEXT: Record<Exclude<DayState, "work">, string> = { off: "Tidak praktik", closed: "Klinik libur", unknown: "Jadwal belum diisi" };

export const branchDays = (b: ScheduleBranch, n: number) => Array.from({ length: n }, (_, i) => plus(b.today, i));

export function doctorDay(d: ScheduleDoctor, b: ScheduleBranch, date: string): Day {
  const zone = ZONE[b.timezone] ?? "";
  const said = practiceHours({
    staffId: d.id, date, leave: [], closures: b.closures,
    shifts: d.shifts.filter((s) => s.branch === b.id).map((s) => ({ staffId: d.id, date: s.date, starts: s.starts, ends: s.ends, kind: s.kind })),
  });
  if (said === "Klinik libur") return { date, state: "closed", hours: said };
  if (said !== "Tidak praktik") return { date, state: "work", hours: `${said} ${zone}`.trim() };
  const state = b.rostered.includes(date) ? "off" : "unknown";
  return { date, state, hours: STATE_TEXT[state] };
}

export type DoctorPlace = { branch: ScheduleBranch; days: Day[] };
export const doctorPlaces = (p: DoctorSchedule, d: ScheduleDoctor): DoctorPlace[] =>
  p.branches.filter((b) => d.branches.includes(b.id)).map((b) => ({ branch: b, days: branchDays(b, p.days).map((x) => doctorDay(d, b, x)) }));

const CLOSING = "Jam praktik bisa berubah. Pastikan waktunya dulu dengan kami sebelum datang.";

// What the staff send to a patient: days with practice only. What is not entered yet is not called "tidak praktik".
export function doctorText(d: ScheduleDoctor, places: DoctorPlace[]): string {
  const at = places.map((x) => ({ ...x, days: x.days.filter((y) => y.state === "work") })).filter((x) => x.days.length > 0);
  if (at.length === 0) return `Jadwal praktik ${d.name} untuk dua minggu ke depan belum tersedia.`;
  return [`Jadwal praktik ${d.name}`, ...at.flatMap((x) => ["", x.branch.name, ...x.days.map((y) => `${dayLabel(y.date)}: ${y.hours}`)]), "", CLOSING].join("\n");
}

export function branchText(b: ScheduleBranch, doctors: ScheduleDoctor[], days: string[]): string {
  const lines = days.flatMap((date) => {
    const on = doctors.map((d) => ({ d, day: doctorDay(d, b, date) }));
    if (b.closures.some((c) => c.date === date && !c.from)) return [`${dayLabel(date)}: klinik libur`];
    const work = on.filter((x) => x.day.state === "work");
    return work.length > 0 ? [`${dayLabel(date)}: ${work.map((x) => `${x.d.name} ${x.day.hours}`).join("; ")}`] : [];
  });
  if (!lines.some((l) => !l.endsWith("klinik libur"))) return `Jadwal dokter di ${b.name} untuk dua minggu ke depan belum tersedia.`;
  return [`Jadwal dokter di ${b.name}`, ...lines, "", CLOSING].join("\n");
}

export const period = (days: string[]) => `${dateText(days[0])} sampai ${dateText(days[days.length - 1])}`;
export const bookHref = (branch: string, date: string, doctor: string) => `/jadwal/baru?${new URLSearchParams({ cabang: branch, tanggal: date, dokter: doctor })}`;
