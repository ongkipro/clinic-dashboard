// Words of Rekap Bayaran, for the pages, the forms, the slip and the export (WORDS.md). A plain module.
import type { StatusTone } from "../../../../components/ui/status-badge";
import type { Basis, Block, ItemKind, PayMonth, SheetState } from "../../../../modules/pay/pay";
import { monthName } from "../kehadiran/labels";

export { addMonths, MONTH, monthName } from "../kehadiran/labels";
export const READERS: ReadonlySet<string> = new Set(["owner", "finance", "auditor"]); // pay_reader
export const RATE_WRITERS: ReadonlySet<string> = new Set(["owner", "finance"]); // pay_rate_set
export const STATE: Record<SheetState, [string, StatusTone]> = {
  draft: ["Draf", "draft"], pending_approval: ["Menunggu persetujuan", "warning"], approved: ["Disetujui, belum dibayar", "locked"], paid: ["Dibayar", "success"],
};
export const KIND: Record<ItemKind, string> = { bonus: "Bonus", addition: "Tambahan", deduction: "Potongan", tax: "Pajak dipotong" };
export const BASIS: Record<Basis, string> = { plus: "Ditambah komisi", higher: "Yang lebih besar: uang duduk atau komisi" };
export const less = (n: number) => (n === 0 ? 0 : -n); // never "−Rp0"

/** What still has to happen before the sheet can be sent, and where. */
export const blockText = (b: Block, d: Pick<PayMonth, "period" | "last_day" | "batch">, day: (s: string) => string): { text: string; href?: string; label?: string } => ({
  period_open: { text: `Bulan ini dihitung sampai ${day(d.last_day)}. Rekap bisa diajukan sesudahnya, angkanya masih bertambah.` },
  earlier_sheet_open: { text: "Rekap bulan sebelumnya masih menunggu keputusan Owner. Selesaikan itu dulu." },
  commission_open: { text: `Komisi ${monthName(d.period)} belum masuk batch. Buat batchnya, lalu tunggu Owner menyetujui.`, href: "/komisi", label: "Buka Rekap Komisi" },
  commission_not_approved: { text: `Batch komisi ${monthName(d.period)} belum disetujui Owner, jadi komisinya belum ikut di sini.`, href: d.batch ? `/komisi/batch/${d.batch.id}` : "/komisi", label: "Buka Batch Komisi" },
}[b]);
