// The months and half years of Mutu Layanan and Rekap untuk Dinas: read from the address, never in the future, and their names.
const FIRST = 2020;
const pad = (n: number) => String(n).padStart(2, "0");
/** "2026-12" of the address, else the month of today. */
export function monthOf(q: string | undefined, today: string): string {
  const now = today.slice(0, 7);
  return q && /^\d{4}-(0[1-9]|1[0-2])$/.test(q) && q <= now && Number(q.slice(0, 4)) >= FIRST ? q : now;
}
export function monthStep(m: string, by: number): string {
  const n = Number(m.slice(0, 4)) * 12 + Number(m.slice(5)) - 1 + by;
  return `${Math.floor(n / 12)}-${pad((n % 12) + 1)}`;
}
export const monthOk = (m: string, today: string) => m <= today.slice(0, 7) && Number(m.slice(0, 4)) >= FIRST;
export const halfOfMonth = (m: string) => `${m.slice(0, 4)}-${Number(m.slice(5)) <= 6 ? 1 : 2}`;
/** "2026-2" of the address, else the half year of today. */
export function halfOf(q: string | undefined, today: string): string {
  const now = halfOfMonth(today.slice(0, 7));
  return q && /^\d{4}-[12]$/.test(q) && q <= now && Number(q.slice(0, 4)) >= FIRST ? q : now;
}
export function halfStep(h: string, by: number): string {
  const n = Number(h.slice(0, 4)) * 2 + Number(h.slice(5)) - 1 + by;
  return `${Math.floor(n / 2)}-${(n % 2) + 1}`;
}
export const halfOk = (h: string, today: string) => h <= halfOfMonth(today.slice(0, 7)) && Number(h.slice(0, 4)) >= FIRST;
/** The first day of a half year. */
export const halfStart = (h: string) => `${h.slice(0, 4)}-${h.endsWith("1") ? "01" : "07"}-01`;
export const monthName = (m: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m.slice(0, 7)}-01T00:00:00Z`));
/** "Sementara, sampai 25 Des" while the month or the half year still runs (its last day included); null once it is over. */
export function interim(period: string, today: string): string | null {
  const now = period.length === 6 ? halfOfMonth(today.slice(0, 7)) : today.slice(0, 7);
  if (period !== now) return null;
  return `Sementara, sampai ${new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${today}T00:00:00Z`))}`;
}
export const halfName = (h: string) => `Semester ${h.slice(5)} ${h.slice(0, 4)}`;
export const halfMonths = (h: string) => (h.endsWith("1") ? `Januari sampai Juni ${h.slice(0, 4)}` : `Juli sampai Desember ${h.slice(0, 4)}`);
