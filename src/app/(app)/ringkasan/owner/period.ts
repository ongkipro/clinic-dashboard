// Ringkasan Owner (UX-20 / UX-37), T-109: the report periods, pure arithmetic on calendar-date strings (YYYY-MM-DD) — no maths on instants, so the
// reader's branch-local dates are never shifted. "Today" is the clinic's WIB date, as the other finance pages use. The comparison period is the
// tenant's OWN previous period over the SAME number of elapsed days (D-11; no external benchmark): a week-to-date is never set against a full week.
export type Win = { from: string; to: string };
export const addDays = (d: string, n: number): string => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
export const monday = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
export const wibToday = (now: Date = new Date()) => now.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const monthStart = (d: string) => `${d.slice(0, 8)}01`;
const previousMonthStart = (d: string) => monthStart(addDays(monthStart(d), -1));

export type PeriodKind = "hari" | "minggu" | "bulan";
export type Periods = { kind: PeriodKind; cur: Win; prev: Win; label: string; previousLabel: string; comparison: string; basis: string; weeks: Win[]; /** the day beside today is over, today is not: its amount is shown, never a rise or a fall */ whole?: string }; // comparison: which days the deltas set side by side (scope line)
export const WEEKS = 8; // the K1 / K2 trend: this calendar week and the seven before it (bounded: 2 reader calls per week)
export const BASIS = "Tanggal bayar, tanggal layanan, dan tanggal jual, menurut jam cabang";

export const parseKind = (v: unknown): PeriodKind => (v === "minggu" || v === "bulan" ? v : "hari"); // the page opens on today (DECIDED-q-ux UX-5): the one default
// The period buttons of the owner's pages. `to`: the page's own address with that period.
export const periodTabs = (now: PeriodKind, to: (k: PeriodKind) => string) =>
  ([["hari", "Hari ini"], ["minggu", "Minggu ini"], ["bulan", "Bulan ini"]] as const).map(([k, label]) => ({ label, href: to(k), active: k === now }));
const weekday = new Intl.DateTimeFormat("id-ID", { weekday: "long", timeZone: "UTC" });

export function periods(kind: PeriodKind, today: string): Periods {
  const weeks: Win[] = Array.from({ length: WEEKS }, (_, i) => {
    const from = addDays(monday(today), -7 * (WEEKS - 1 - i));
    return { from, to: i === WEEKS - 1 ? today : addDays(from, 6) };
  });
  // One day beside the same weekday a week earlier: a Saturday is never set against a Friday. That day is whole, so before closing time today is behind.
  if (kind === "hari") {
    const day = addDays(today, -7);
    const last = `${weekday.format(new Date(`${day}T12:00:00Z`))} lalu`;
    return { kind, cur: { from: today, to: today }, prev: { from: day, to: day }, weeks, label: "Hari ini", previousLabel: last, whole: `${last} sehari penuh`, comparison: `Dibanding ${last}, sehari penuh`, basis: BASIS };
  }
  if (kind === "minggu") {
    const from = monday(today);
    const prevFrom = addDays(from, -7);
    return { kind, cur: { from, to: today }, prev: { from: prevFrom, to: addDays(prevFrom, daysBetween(from, today)) }, weeks,
      label: "Minggu ini", previousLabel: "minggu lalu", comparison: "Dibanding minggu lalu pada hari yang sama", basis: BASIS };
  }
  const from = monthStart(today);
  const prevFrom = previousMonthStart(today);
  const lastDayOfPrev = addDays(from, -1);
  const same = addDays(prevFrom, daysBetween(from, today)); // 31 March vs February: capped at the previous month's last day
  return { kind, cur: { from, to: today }, prev: { from: prevFrom, to: same > lastDayOfPrev ? lastDayOfPrev : same }, weeks,
    label: "Bulan ini", previousLabel: "bulan lalu", comparison: "Dibanding bulan lalu pada tanggal yang sama", basis: BASIS };
}

const fmt = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" });
export const dayLabel = (d: string) => fmt.format(new Date(`${d}T12:00:00Z`));
export const weekLabel = (w: Win) => (w.from === w.to ? dayLabel(w.from) : `${dayLabel(w.from)}–${dayLabel(w.to)}`);
