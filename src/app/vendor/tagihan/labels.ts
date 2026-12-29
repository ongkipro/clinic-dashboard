// Konsol Vendor › Tagihan Server labels (UX-43; T-103). Codes from the database mapped to Indonesian; an unknown code shows as itself.
import type { StatusTone } from "../../../components/ui/status-badge";
import type { BillingDetail, BillingRequest, BillingTenantRow } from "../../../modules/vendor/billing/console";

// UI-3: colour + symbol + word (StatusBadge tones).
export const INVOICE: Record<string, { label: string; badgeTone: StatusTone }> = {
  issued: { label: "Belum lunas", badgeTone: "warning" }, paid: { label: "Lunas", badgeTone: "success" },
  waived: { label: "Dibebaskan", badgeTone: "neutral" }, credited: { label: "Dikreditkan", badgeTone: "neutral" },
};
export const ATTEMPT: Record<string, string> = {
  creating: "Sedang dibuat", pending: "Menunggu pembayaran", unknown: "Hasil belum pasti", paid: "Terbayar", expired: "Kedaluwarsa", failed: "Gagal",
};
export const ADVICE: Record<string, string> = {
  pending: "Belum dibayar", settled: "Lunas (aturan terkonfirmasi)", settled_unconfirmed: "Tampak lunas, aturan belum dikonfirmasi",
  expired: "Kedaluwarsa (aturan terkonfirmasi)", expired_unconfirmed: "Tampak kedaluwarsa, aturan belum dikonfirmasi", failed: "Gagal (aturan terkonfirmasi)",
  failed_unconfirmed: "Tampak gagal, aturan belum dikonfirmasi", amount_mismatch: "Nominal berbeda", envelope_error: "Jawaban bukan sukses",
  unrecognized: "Status tidak dikenal", transport_error: "Tidak ada jawaban",
};
export const REVIEW: Record<string, string> = {
  advice_unconfirmed: "Pembayaran tampak lunas, tetapi aturan lunas AutoLaris belum dikonfirmasi", amount_mismatch: "Nominal pembayaran di AutoLaris berbeda dari tagihan",
  attempt_unknown: "Hasil pembuatan pembayaran belum pasti", tax_status_unknown: "Tagihan tertahan: keputusan pajak belum lengkap", total_mismatch: "AutoLaris menagih klinik lebih atau kurang dari tagihan; pembayaran itu ditutup",
  attempt_overdue: "Pembayaran belum pasti setelah kedaluwarsa",
};
// Why a review cannot be closed yet (vendor_billing_review_stands, 0661).
export const STANDS: Record<string, string> = {
  review_held: "Bisa ditutup setelah status PKP dan cara menghitung PPN disetujui.", review_checking: "Pembayaran masih dicek tiap jam ke AutoLaris. Bisa ditutup 24 jam setelah batas bayarnya lewat, atau lebih cepat bila sudah terbayar.",
  // No command ends such an attempt; only settling its bill another way does.
  review_holds_bill: "Klinik belum bisa membayar tagihan ini lewat QRIS atau VA karena pembayaran ini belum berakhir. Pastikan ke AutoLaris dananya tidak masuk, lalu minta klinik membayar lewat transfer bank dan catat transfernya, atau ajukan pembebasan. Tinjauan bisa ditutup setelah tagihannya selesai.",
};
export const CREDIT: Record<string, string> = { waiver: "Pembebasan", credit: "Kredit", overpayment: "Kelebihan bayar", exit_remainder: "Sisa periode keluar", withholding: "PPh 23 dipotong klinik" };
export const TRANSFER: Record<string, { label: string; badgeTone: StatusTone }> = {
  recorded: { label: "Menunggu konfirmasi", badgeTone: "warning" }, confirmed: { label: "Dikonfirmasi", badgeTone: "success" }, rejected: { label: "Ditolak", badgeTone: "neutral" },
};
export const SLIP: Record<string, { label: string; badgeTone: StatusTone }> = {
  submitted: { label: "Perlu diperiksa", badgeTone: "warning" }, accepted: { label: "Diterima", badgeTone: "success" }, rejected: { label: "Ditolak", badgeTone: "danger" },
};
export const REQUEST: Record<string, string> = { server_fee_change: "Perubahan biaya server", invoice_waiver: "Pembebasan / kredit tagihan" };
export const REQUEST_STATE: Record<string, { label: string; badgeTone: StatusTone }> = {
  pending: { label: "Menunggu persetujuan", badgeTone: "warning" }, approved: { label: "Disetujui", badgeTone: "success" },
  rejected: { label: "Ditolak", badgeTone: "danger" }, cancelled: { label: "Dibatalkan", badgeTone: "neutral" },
};
export const REMINDER: Record<string, string> = { due: "jatuh tempo", plus7: "+7 hari", plus14: "+14 hari", slip_ended: "bukti potong belum datang" };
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

// What to write to a clinic whose bill is late: one text to paste into WhatsApp or an email, with the oldest bill named.
export const lateMessage = (t: BillingTenantRow) => t.oldest && `Halo ${t.contact?.name ?? "Bapak/Ibu"}, kami dari KlinikMu. Tagihan server ${t.oldest.number} untuk ${period(t.oldest.period)} sebesar ${rupiah(t.oldest.payable)} jatuh tempo ${day(t.oldest.due_date)} dan belum kami terima.${
  t.late_bills > 1 ? ` Ada ${t.late_bills} tagihan yang lewat jatuh tempo.` : ""} Rincian dan cara membayarnya ada di aplikasi, menu Tagihan Server. Bila sudah ditransfer, mohon kirim nomor referensinya. Terima kasih.`;
// Late first, the longest late on top; then what falls due soonest; clinics without an open bill last, by name as the database gives them.
export const byDue = (rows: readonly BillingTenantRow[]) => [...rows].sort((a, b) => (a.oldest?.due_date ?? "9999").localeCompare(b.oldest?.due_date ?? "9999"));

type Billing = Pick<BillingDetail, "fee_versions" | "invoices" | "requests">;
const HOUR = 3_600_000; // the worker looks every five minutes; an approval still open after an hour is stuck and takes nothing from the others
// Approved before `q` and not applied yet: the worker takes the oldest approval first.
const ahead = (q: BillingRequest, d: Billing, now: Date) => d.requests.filter((r) => r.id !== q.id && r.kind === q.kind && r.state === "approved" && !r.consumed && r.decided_at
  && now.getTime() - Date.parse(r.decided_at) <= HOUR && (!q.decided_at || Date.parse(r.decided_at) < Date.parse(q.decided_at)) && !notApplied(r, d, now));
// Why the worker leaves a fee change or waiver out: the conditions of vendor_billing_apply_due (drizzle/0208_unrun_jobs.sql) that this page can
// see, in words; undefined when none stands in the way. For a request that waits, the same reasons say that approving it has no effect.
export function notApplied(q: BillingRequest, d: Billing, now: Date): string | undefined {
  const p = q.payload as { amount_rupiah?: number; effective_month?: string; invoice_id?: string };
  if (q.decided_at && now.getTime() - Date.parse(q.decided_at) > 30 * 86_400_000) return "sudah lewat 30 hari sejak disetujui";
  if (q.kind === "server_fee_change") {
    const m = p.effective_month ?? "";
    if (d.fee_versions.some((f) => f.effective_month === m)) return `biaya mulai ${period(m)} sudah diatur oleh perubahan lain`;
    if (d.invoices.some((i) => i.period >= m)) return `tagihan ${period(m)} atau sesudahnya sudah terbit`;
    if (m <= now.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }).slice(0, 7)) return "bulan mulai berlakunya sudah tiba";
    if (ahead(q, d, now).some((r) => r.payload.effective_month === m)) return `perubahan lain mulai ${period(m)} sudah disetujui lebih dulu`;
    return undefined;
  }
  const i = d.invoices.find((x) => x.id === p.invoice_id);
  if (i?.state !== "issued") return "tagihannya sudah tidak terbuka";
  const taken = ahead(q, d, now).reduce((n, r) => n + (r.payload.invoice_id === i.id ? Number(r.payload.amount_rupiah) : 0), 0);
  return (p.amount_rupiah ?? 0) > i.outstanding - taken
    ? `nominalnya lebih besar dari sisa tagihan ${rupiah(i.outstanding - taken)}${taken > 0 ? " setelah kredit lain yang sudah disetujui" : ""}` : undefined;
}
// What the card of a request says about its application; the worker looks every five minutes (WORKER_MAINTENANCE_INTERVAL_MS).
export function applied(q: BillingRequest, d: Billing, now: Date): string | undefined {
  if (q.consumed) return "Sudah diterapkan.";
  const why = q.state === "pending" || q.state === "approved" ? notApplied(q, d, now) : undefined;
  if (q.state === "pending") return why && `Tidak akan diterapkan bila disetujui: ${why}.`;
  if (q.state !== "approved") return undefined;
  if (why) return `Tidak diterapkan: ${why}.`;
  return q.decided_at && now.getTime() - Date.parse(q.decided_at) > HOUR
    ? "Belum diterapkan setelah lebih dari satu jam. Pemilik Platform perlu memastikan penyetujunya masih aktif dan memeriksa Kesehatan Sistem."
    : "Akan diterapkan otomatis dalam beberapa menit.";
}
