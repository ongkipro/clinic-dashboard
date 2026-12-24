// The refund deadline (rulebook 29): the day of the request is day 0, decide by day 3, pay by day 7, late from day 8. Calendar days of the branch.
// A constant, not a setting: an earlier refund keeps its own day 0.
export const DECIDE_DAYS = 3;
export const PAY_DAYS = 7;
export type Deadline = { decideBy: string; payBy: string; state: "berjalan" | "ingatkan" | "terlambat" };

const localDay = (at: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export function refundDeadline(requestedAt: string, now: Date, timeZone = "Asia/Jakarta"): Deadline {
  const day0 = localDay(new Date(requestedAt), timeZone);
  const today = localDay(now, timeZone);
  const decideBy = plus(day0, DECIDE_DAYS);
  const payBy = plus(day0, PAY_DAYS);
  return { decideBy, payBy, state: today > payBy ? "terlambat" : today >= decideBy ? "ingatkan" : "berjalan" };
}
