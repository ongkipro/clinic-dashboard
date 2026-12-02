// Konsol Vendor › Tagihan Server labels (UX-43; T-103). Codes from the database mapped to Indonesian; an unknown code shows as itself.
import type { StatusTone } from "../../../components/ui/status-badge";

// UI-3: colour + symbol + word (StatusBadge tones).
export const INVOICE: Record<string, { label: string; badgeTone: StatusTone }> = {
  issued: { label: "Belum lunas", badgeTone: "warning" }, paid: { label: "Lunas", badgeTone: "success" },
  waived: { label: "Dibebaskan", badgeTone: "neutral" }, credited: { label: "Dikreditkan", badgeTone: "neutral" },
};
export const ATTEMPT: Record<string, string> = {
  creating: "Sedang dibuat", pending: "Menunggu pembayaran", unknown: "Hasil belum pasti", paid: "Terbayar", expired: "Kedaluwarsa", failed: "Gagal dibuat",
};
export const ADVICE: Record<string, string> = {
  pending: "Belum dibayar", settled: "Lunas (aturan terkonfirmasi)", settled_unconfirmed: "Tampak lunas — aturan belum dikonfirmasi",
  expired: "Kedaluwarsa (aturan terkonfirmasi)", expired_unconfirmed: "Tampak kedaluwarsa — aturan belum dikonfirmasi", failed: "Gagal (aturan terkonfirmasi)",
  failed_unconfirmed: "Tampak gagal — aturan belum dikonfirmasi", amount_mismatch: "Nominal berbeda", envelope_error: "Jawaban bukan sukses",
  unrecognized: "Status tidak dikenal", transport_error: "Tidak ada jawaban",
};
export const REVIEW: Record<string, string> = {
  advice_unconfirmed: "Jawaban rekonsiliasi AutoLaris perlu konfirmasi pemetaan status lunas", amount_mismatch: "Nominal rekonsiliasi AutoLaris berbeda dari tagihan",
  attempt_unknown: "Hasil pembuatan pembayaran belum pasti", tax_status_unknown: "Tagihan tertahan: status pajak vendor belum dikonfirmasi",
};
export const CREDIT: Record<string, string> = { waiver: "Pembebasan", credit: "Kredit", overpayment: "Kelebihan bayar", exit_remainder: "Sisa periode keluar" };
export const REQUEST: Record<string, string> = { server_fee_change: "Perubahan biaya server", invoice_waiver: "Pembebasan / kredit tagihan" };
export const REQUEST_STATE: Record<string, { label: string; badgeTone: StatusTone }> = {
  pending: { label: "Menunggu persetujuan", badgeTone: "warning" }, approved: { label: "Disetujui", badgeTone: "success" },
  rejected: { label: "Ditolak", badgeTone: "danger" }, cancelled: { label: "Dibatalkan", badgeTone: "neutral" },
};
export const REMINDER: Record<string, string> = { due: "jatuh tempo", plus7: "+7 hari", plus14: "+14 hari" };
// House money format "Rp13.245.000" (integer rupiah, no space after Rp).
const idr = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
export const rupiah = (n: number) => idr.format(n).replace(/\s/g, "");
// The monthly fee when no fee version exists (the issuer's coalesce(…, 1000000), drizzle/0120_vendor_billing_console.sql).
export const DEFAULT_MONTHLY_FEE = 1_000_000;
const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" });
const fmtT = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
export const day = (v: string) => fmt.format(new Date(v));
export const when = (v: string) => `${fmtT.format(new Date(v))} WIB`;
const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
export const period = (p: string) => `${MONTHS[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;
