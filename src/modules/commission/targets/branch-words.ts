// What a branch target says in words (q-market-6). Pure: the summaries and Target & Scorecard use the same sentence, and the tests read it.
import type { BranchTarget } from "./targets";

const nf = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
const rp = (n: number) => `${n < 0 ? "−" : ""}Rp${nf.format(Math.abs(n))}`;
export const SALES_BASIS = "Penjualan setelah diskon, tanpa PPN";
/** Share of the target, 0 to 100 (whole, rounded down so 100 is only said when it is reached); null without a target. */
export const targetShare = (t: Pick<BranchTarget, "target" | "actual">) =>
  t.target === null ? null : Math.max(0, Math.min(100, Math.floor((t.actual * 100) / t.target)));
export function targetWords(t: BranchTarget, over: boolean): string {
  if (t.target === null) return "Belum ada target";
  if (t.actual >= t.target) return "Target tercapai";
  const left = `${over ? "Kurang" : "Sisa"} ${rp(t.remaining ?? t.target - t.actual)}`;
  if (over) return left;
  if (t.days_left === null) return `${left}. Jam buka cabang belum diisi`;
  if (t.days_left === 0 || t.per_day === null) return `${left}. Tidak ada hari buka lagi bulan ini`;
  return `${left}, sekitar ${rp(t.per_day)} per hari buka (${t.days_left} hari lagi, termasuk hari ini)`;
}
