// Koreksi Metode (0356): why a payment's method stays as it is, and the lines a corrected receipt carries on the screen and in the PDF. Pure.
import type { CorrectionState } from "../../../../modules/cashier/corrections/corrections";
import type { Receipt, TenderMethod } from "../../../../modules/cashier/kasir/kasir";
import type { StatusTone } from "../../../../components/ui/status-badge";
import { rp, TENDER, when } from "../labels";

export const CORRECTION_BLOCKED: Record<string, string> = {
  cancelled: "Pembayaran ini sudah dibatalkan atau sedang diajukan pembatalannya, jadi metodenya tidak dikoreksi.",
  online: "Pembayaran online dicatat oleh sistem pembayaran, jadi metodenya tidak dikoreksi.",
  method_fixed: "Pembayaran dari saldo atau paylater tidak dikoreksi di sini.",
  shift_not_open: "Uang shift ini sudah dihitung, jadi metodenya tidak bisa dikoreksi lagi. Jelaskan selisihnya di Shift Kasir.",
  refunded: "Pembayaran ini sudah direfund atau sedang diajukan refund, jadi metodenya tidak bisa dikoreksi.",
  settled: "Pembayaran ini sudah masuk setoran yang dicatat Keuangan, jadi metodenya tidak bisa dikoreksi.",
  drawer_short: "Uang di laci menurut sistem lebih kecil dari pembayaran ini. Periksa dulu pengeluaran tunai di shift ini.",
};
export const CORRECTION_STATE: Record<CorrectionState, { label: string; tone: StatusTone }> = {
  pending: { label: "Menunggu persetujuan", tone: "warning" }, approved: { label: "Disetujui", tone: "success" }, rejected: { label: "Ditolak", tone: "danger" },
  cancelled: { label: "Ditarik", tone: "neutral" }, replaced: { label: "Diganti koreksi berikutnya", tone: "neutral" },
};
// Batalkan Pembayaran (0490): why a receipt cannot be taken back any more, and what to do then.
export const CANCEL_BLOCKED: Record<string, string> = {
  is_deposit: "Ini DP janji temu. Kembalikan lewat janji temunya.", is_top_up: "Ini Isi Saldo. Kembalikan uangnya lewat Paket & Saldo.", is_receivable: "Ini pelunasan piutang. Bila hanya metodenya yang salah, pilih Salah Metode di struknya.",
  online: "Pembayaran online dicatat oleh sistem pembayaran. Kembalikan uangnya lewat refund.", cancelled: "Pembayaran ini sudah dibatalkan.",
  from_balance: "Sebagian dibayar dengan Saldo. Ajukan refund supaya uangnya kembali ke Saldo pasien.",
  shift_not_open: "Uang shift ini sudah dihitung. Kembalikan uangnya lewat refund.", correction_pending: "Koreksi metode struk ini belum diputuskan. Tunggu keputusannya atau tarik pengajuannya dulu.",
  invoice_not_issued: "Tagihannya sudah dibatalkan.", refunded: "Pembayaran ini sudah direfund atau sedang diajukan refund.",
  session_used: "Sesi paketnya sudah dipakai atau disiapkan untuk kunjungan, atau paketnya sudah ditutup. Ajukan refund.", goods_handed: "Produknya sudah diserahkan ke pasien. Ajukan refund.",
  treatment_started: "Tindakannya sudah dimulai. Ajukan refund.", needs_refund: "Pajak atau komisi tagihan ini sudah dicatat dengan cara lain. Ajukan refund.",
  settled: "Uangnya sudah masuk setoran yang dicatat Keuangan. Ajukan refund.", drawer_short: "Uang di laci menurut sistem lebih kecil dari pembayaran ini. Periksa dulu pengeluaran tunai di shift ini.",
};
export const REFUND_INSTEAD = new Set(["online", "from_balance", "shift_not_open", "session_used", "goods_handed", "treatment_started", "needs_refund", "settled"]);
export const CANCEL_STATE = { pending: CORRECTION_STATE.pending, approved: { label: "Pembayaran dibatalkan", tone: "danger" as StatusTone }, rejected: CORRECTION_STATE.rejected, cancelled: CORRECTION_STATE.cancelled };
/** The mark a cancelled receipt carries above its frozen text, on the screen, on paper and in the PDF. */
export const cancelLines = (r: Pick<Receipt, "cancel">, tz: string): string[] => (r.cancel?.state === "approved" ? [`DIBATALKAN ${when(r.cancel.decided_at!, tz)}`, "Struk ini bukan bukti pembayaran.", ""] : []);
/** A simulated payment (AR-DEMO). Its frozen text ends with "Total dibayar"; what that total is not stands right under it, on the screen, on paper and in the PDF. */
export const simulatedLines = (r: { is_simulated?: boolean }): string[] => (r.is_simulated ? ["", "Pembayaran simulasi. Uangnya belum diterima.", "Struk ini bukan bukti pembayaran."] : []);
/** No proof of a payment: a cancelled receipt and a simulated one leave the sentence "Simpan struk ini sebagai bukti pembayaran" out. */
export const noProof = (r: Pick<Receipt, "cancel"> & { is_simulated?: boolean }): boolean => r.cancel?.state === "approved" || !!r.is_simulated;
export const tenderName = (m: string) => TENDER[m as TenderMethod] ?? m;

/** Cash handed over and given back. The frozen text has the amount paid only, and "Kembalian" beside it does not add up without the cash received. */
export const changeLines = (r: Pick<Receipt, "payments"> & { is_simulated?: boolean }): string[] => {
  if (r.is_simulated) return []; // no cash was taken
  const cash = r.payments.filter((x) => x.method === "cash" && (x.change ?? 0) > 0), change = cash.reduce((t, x) => t + x.change!, 0);
  return change === 0 ? [] : ["", `Uang diterima ${rp(cash.reduce((t, x) => t + x.amount, 0) + change)}`, `Kembalian ${rp(change)}`];
};

/** The frozen text of the receipt stays; what was corrected stands under it. Empty when nothing was. */
export const correctionLines = (r: Pick<Receipt, "payments">, tz: string): string[] => {
  const c = r.payments.filter((x) => x.first_method);
  return c.length === 0 ? [] : ["", ...c.map((x) => `Metode dikoreksi${x.corrected_at ? ` ${when(x.corrected_at, tz)}` : ""}: ${rp(x.amount)} dibayar dengan ${tenderName(x.method)}, bukan ${tenderName(x.first_method!)}`)];
};
