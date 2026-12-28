// Words of Biaya Rutin and Uang Keluar 30 Hari (migration 0372).
import type { OutGroup, OutKind } from "../../../../modules/expenses/routine";

export const TITLE = "Biaya Rutin";
export const PATH = "/keuangan/biaya-rutin";
const MONTH = new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
export const monthName = (m: string) => MONTH.format(new Date(`${m}-01T00:00:00Z`));
/** The day of the month something falls due, as options. */
export const MONTH_DAYS = Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));
export const shift = (month: string, by: number) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + by, 1)).toISOString().slice(0, 7);
const SHORT = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" });
export const shortDay = (iso: string) => SHORT.format(new Date(`${iso}T00:00:00Z`));
export const KIND: Record<OutKind, string> = { routine: "Biaya rutin", invoice: "Faktur pemasok", commission: "Komisi disetujui" };
export const groupName = (g: OutGroup) =>
  g.key === "late" ? "Lewat jatuh tempo" : g.key === "undated" ? "Belum ada tanggal bayar" : g.key === "w1" ? `7 hari ini, sampai ${shortDay(g.to!)}` : `${shortDay(g.from!)} sampai ${shortDay(g.to!)}`;
export const dueText = (late: number) => (late > 0 ? `Lewat ${late} hari` : late === 0 ? "Jatuh tempo hari ini" : `${-late} hari lagi`);
