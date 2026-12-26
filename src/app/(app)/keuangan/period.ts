// The period of the Keuangan pages (UX4C-06), pure: this month to today, the last calendar month, or a free range of at most 366 days
// (the readers' bound). ?dari / ?sampai carry it in every link, so the page, its branch chips and its exports hold the same period.
import { isCalendarDate } from "../../../modules/accounting/ledger/ledger";

export type Period = { from: string; to: string };
export const jakartaToday = (now: Date = new Date()) => now.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const check = (today: string) => { if (!isCalendarDate(today)) throw new RangeError("date"); };
// The current calendar month up to today.
export function monthToDate(today: string): Period {
  check(today);
  return { from: `${today.slice(0, 7)}-01`, to: today };
}
// The whole calendar month before today's.
export function lastMonth(today: string): Period {
  check(today);
  const [y, m] = today.split("-").map(Number);
  const iso = (d: number) => new Date(Date.UTC(y, d === 0 ? m - 1 : m - 2, d)).toISOString().slice(0, 10); // day 0 of this month = the last day before it
  return { from: iso(1), to: iso(0) };
}
// ?dari / ?sampai when both are calendar days, in order and at most 366 days apart; else this month to today.
export function periodOf(q: { dari?: string; sampai?: string }, today: string): Period {
  const ok = !!q.dari && !!q.sampai && isCalendarDate(q.dari) && isCalendarDate(q.sampai) && q.sampai >= q.dari
    && (Date.parse(q.sampai) - Date.parse(q.dari)) / 86_400_000 <= 366;
  return ok ? { from: q.dari!, to: q.sampai! } : monthToDate(today);
}
// Catat Setoran QRIS/EDC (HYG-AUDIT-37): the finance-only payout form of Kewajiban, at its anchor. Every other reader gets the clearing card.
export const SETTLEMENT_FORM = "/keuangan/mutasi#setoran"; // the form there names what still waits per branch and method, and the payout is listed below it
export const periodHref = (path: string, p: Period, keep: Record<string, string> = {}) => `${path}?${new URLSearchParams({ dari: p.from, sampai: p.to, ...keep })}`;
