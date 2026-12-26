// Labels of Piutang & Kewajiban Layanan (UX-22 ▸ Kewajiban; T-104). Clinic glossary; no store words.
import { momentAt } from "../../branch-time";
import { LIMIT_REACHED } from "../export-refusal";
import type { AnyLedger } from "../../../../modules/accounting/subledgers/subledgers";

export const LEDGER: Record<AnyLedger, string> = {
  paid_not_delivered: "Kewajiban layanan (dibayar belum diberikan)",
  package_liability: "Kewajiban paket",
  patient_balance: "Saldo pasien",
  booking_dp: "DP booking",
  receivables: "Piutang pasien",
  commission_payable: "Komisi terutang",
  staff_receivable: "Piutang staf",
  vat: "PPN terutang",
  cash_bank: "Kas & Bank",
  gateway_clearing: "Kliring gateway",
  inter_branch: "Kliring antarcabang",
};
export const TERM: Record<string, string> = {
  settlement: "Pembayaran masuk", dp_applied: "DP diterapkan", receivable_convert: "Dialihkan ke piutang", performance: "Layanan diberikan",
  refund: "Refund", interrupted: "Tindakan terhenti ke saldo", redemption: "Sesi ditebus", substitution: "Selisih substitusi ke saldo", close: "Paket ditutup ke saldo",
  received: "Diterima", applied: "Diterapkan", moved: "Pindah ke saldo", forfeited: "Hangus", refunded: "Dikembalikan",
  created: "Piutang dibuat", collected: "Dilunasi", written_off: "Dihapusbukukan",
  taken_back: "Komisi dibayar lalu dibatalkan", recovered: "Dipotong dari komisi", waived: "Dihapuskan Owner", decided_before: "Diputuskan sebelum dicatat di sini", staff_debt_collected: "Pengembalian dari staf", commission_tax_corrected: "Selisih pajak komisi",
  accrued: "Komisi didapat", adjusted: "Penyesuaian", paid: "Dibayar",
  receipt: "Penerimaan", method_corrected: "Metode pembayaran dikoreksi", refund_dp: "Pengembalian DP", commission_paid: "Komisi dibayar", pay_sheet_paid: "Rekap Bayaran dibayar", expense: "Biaya", expense_reversed: "Biaya dibatalkan",
  supplier_payment: "Bayar pemasok", supplier_payment_reversed: "Bayar pemasok dibatalkan", cash_moved: "Uang dipindahkan", cash_difference: "Selisih kas shift", petty_difference: "Selisih kas kecil", gateway_settlement: "Setoran QRIS/EDC", gateway_settlement_reversed: "Setoran QRIS/EDC dibatalkan",
  payment_vat: "PPN atas pembayaran", dp_vat: "PPN atas DP", dp_reversal: "Pembalikan PPN DP", refund_reversal: "Pembalikan PPN refund",
  session_delivery: "PPN saat sesi diberikan", package_sync_reversal: "Pembalikan PPN paket", package_close_line: "Pembalikan PPN selisih (paket ditutup)",
  package_close_package: "Pembalikan PPN paket ditutup", deposit_apply: "PPN DP diterapkan", deposit_correction: "PPN koreksi DP hangus", cutover_residue: "Selisih sebelum PPN dicatat di sini",
  session_attribution: "PPN paket ke sesi yang diberikan", refund_reversal_delivered: "Pembalikan PPN refund (sudah diberikan)",
  input_credited: "PPN masukan dikreditkan", line_delivery: "PPN saat layanan diberikan (sebelum bayar)", line_void: "Pembalikan PPN tagihan dibatalkan", balance_vat: "PPN tetap dibayar atas saldo pasien",
  balance_used: "Saldo dipakai di cabang lain", top_up: "Isi saldo", use: "Dipakai", from_expiry: "Dari paket kedaluwarsa", from_cancel: "Dari paket dibatalkan", from_interrupted_treatment: "Dari tindakan terhenti",
  from_substitution: "Dari substitusi", from_refund: "Dari refund", dp_transfer: "Dari DP", cash_refund: "Dikembalikan ke pasien", opening_balance: "Saldo awal",
  session_reversed: "Sesi dikoreksi", session_reversed_balance: "Sesi dikoreksi ke saldo", restore: "Sesi dipulihkan dari saldo",
  to_package_restore: "Dipakai memulihkan sesi", from_session_reversal: "Dari koreksi sesi",
  merge_undo_out: "Ke pasien asalnya (data dipisah)", merge_undo_in: "Kembali ke pasien asalnya (data dipisah)", merge_restore: "Kekurangan diganti klinik", dp_correction_undo: "Koreksi DP dibatalkan",
  opening_import: "Saldo awal dari impor", opening_import_reversed: "Impor saldo awal dibatalkan", opening_reversal: "Impor saldo awal dibatalkan", opening_reversed: "Impor saldo awal dibatalkan",
  supplier_refund: "Pengembalian dari pemasok", supplier_refund_reversed: "Pengembalian dari pemasok dibatalkan",
};
export const DIM: Record<string, string> = { cash: "Tunai", petty_cash: "Kas kecil", transit: "Dalam perjalanan ke bank", bank: "Bank", qris: "QRIS Online", qris_manual: "QRIS", edc: "EDC", va: "Virtual account", payment_link: "Tautan bayar", paylater: "Paylater", voucher: "Voucher Platform" };
export const CHECK: Record<string, string> = { stored_stock: "dicocokkan dengan saldo tercatat", object: "dicocokkan satu per satu", identity: "tanpa saldo pembanding" };
// the liabilities' VAT component terms ("vat_" + the VAT term)
// the same word in two ledgers
const OWN: Partial<Record<AnyLedger, Record<string, string>>> = {
  commission_payable: { moved: "Dialihkan ke piutang staf" }, staff_receivable: { moved: "Koreksi saat batch dibayar", collected: "Diterima dari staf" },
};
export const termLabel = (t: string, l?: AnyLedger) => (l && OWN[l]?.[t]) ?? TERM[t] ?? (t.startsWith("vat_") ? `PPN: ${TERM[t.slice(4)] ?? t.slice(4)}` : t);
export const rp = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n).replace(/\s/g, "").replace("-", "−");
export const day = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
export const instant = (iso: string) => momentAt(iso, "Asia/Jakarta"); // an office page: Jakarta time, and it says WIB
// Why an export brought the reader back here (kewajiban/ekspor/route.ts puts the code in ?ekspor=).
export const EXPORT_REFUSAL: Record<string, string> = {
  isian: "Ekspor tidak dibuat: periode atau pilihannya tidak benar. Pilih periode paling lama 366 hari, lalu coba lagi.",
  akses: "Ekspor tidak dibuat: peran Anda tidak dapat mengunduh data ini.",
  data: "Ekspor tidak dibuat: cabang atau penerima yang dipilih tidak ditemukan.",
  batas: LIMIT_REACHED,
};
