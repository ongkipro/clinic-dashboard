// Labels & formatting helpers for /keuangan/mutasi (UX-22 ▸ Mutasi, PR-33f).
export const MUTASI_TITLE = "Mutasi Pembayaran";
export const MUTASI_SUBTITLE = "Uang yang masuk dan keluar dari kasir, per transaksi, metode dan cabang.";

// A payout from the payment provider (Setoran QRIS/EDC, 0174) is recorded and listed here since 0273 (N10); Kewajiban keeps its form too.
export const SETTLEMENT_NOTE =
  "Dana QRIS, EDC, VA, link pembayaran, paylater dan voucher platform yang sudah masuk rekening. Catat setiap pencairan dengan Catat Setoran QRIS/EDC.";

export const EMPTY_MUTASI = "Belum ada mutasi pada periode ini.";

const nf = new Intl.NumberFormat("id-ID");

export function rp(amount: number): string {
  return `${amount < 0 ? "−" : ""}Rp${nf.format(Math.abs(amount))}`;
}

export function formatDay(iso: string): string {
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${iso}T00:00:00Z`));
}

export const METHOD_LABELS: Record<string, string> = {
  cash: "Tunai",
  transfer: "Transfer Bank",
  qris: "QRIS Online",
  qris_manual: "QRIS",
  edc: "EDC",
  card: "Kartu",
  va: "Virtual Account",
  ewallet: "Dompet Digital",
  payment_link: "Link Bayar",
  paylater: "Paylater",
  voucher: "Voucher Platform",
  cash_refund: "Refund Uang",
  dp_refund: "Refund DP Booking",
};

export function methodLabel(dim: string): string {
  return METHOD_LABELS[dim] ?? dim;
}

export const SOURCE_LABELS: Record<string, string> = {
  payment: "Pembayaran",
  refund: "Refund Uang",
  booking_deposit: "Refund DP Booking",
};

export function sourceLabel(kind: string): string {
  return SOURCE_LABELS[kind] ?? kind;
}
