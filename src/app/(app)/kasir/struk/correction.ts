// Koreksi Metode (0356): why a payment's method stays as it is, and the lines a corrected receipt carries on the screen and in the PDF. Pure.
import type { CorrectionState } from "../../../../modules/cashier/corrections/corrections";
import type { Receipt, TenderMethod } from "../../../../modules/cashier/kasir/kasir";
import type { StatusTone } from "../../../../components/ui/status-badge";
import { rp, TENDER, when } from "../labels";

export const CORRECTION_BLOCKED: Record<string, string> = {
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
export const tenderName = (m: string) => TENDER[m as TenderMethod] ?? m;

/** The frozen text of the receipt stays; what was corrected stands under it. Empty when nothing was. */
export const correctionLines = (r: Pick<Receipt, "payments">): string[] => {
  const c = r.payments.filter((x) => x.first_method);
  return c.length === 0 ? [] : ["", ...c.map((x) => `Metode dikoreksi${x.corrected_at ? ` ${when(x.corrected_at)}` : ""}: ${rp(x.amount)} dibayar dengan ${tenderName(x.method)}, bukan ${tenderName(x.first_method!)}`)];
};
