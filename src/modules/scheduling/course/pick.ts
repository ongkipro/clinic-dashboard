// Jadwalkan Rangkaian (FF-8): which day and hour a session gets, from the free starts of a stretch of days. Pure, for server and browser.
// A session never comes before its target day (the clinic's days between two sessions). In the first week from that day on the wished weekday wins, then
// the first day with a time close to the wished hour, then the first day with any time.
export type CourseStart = { at: string; day: string; min: number; staff: string[] }; // day and min: the branch's clock; staff: who is free, the one with the fewest appointments first
export type Want = { hour: number | null; weekday: number | null }; // hour in minutes; weekday 0 is Sunday
export const NEAR = 60; // minutes that still count as the wished hour
export const MOST_SESSIONS = 20;

const DAY = 86_400_000;
export const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
export const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
/** The start of a day that is nearest to the wished hour (the earliest one without a wish, or of two that are as near). */
export const nearest = (starts: readonly CourseStart[], hour: number | null): CourseStart | undefined =>
  starts.reduce<CourseStart | undefined>((best, x) => (!best || (hour !== null && Math.abs(x.min - hour) < Math.abs(best.min - hour)) ? x : best), undefined);

export function pickDay(starts: readonly CourseStart[], target: string, w: Want): string | null {
  const days = new Map<string, CourseStart[]>();
  for (const x of starts) if (x.day >= target) (days.get(x.day) ?? days.set(x.day, []).get(x.day)!).push(x);
  const all = [...days.keys()].sort();
  const near = (d: string) => w.hour === null || Math.abs(nearest(days.get(d)!, w.hour)!.min - w.hour) <= NEAR;
  const week = all.filter((d) => daysBetween(target, d) < 7);
  if (w.weekday !== null) {
    const right = week.find((d) => weekdayOf(d) === w.weekday);
    if (right) return right;
  }
  const from = week.length ? week : all;
  return from.find(near) ?? from[0] ?? null;
}
