// Words and small rules of the refund pages (P02, P05; rulebook 24, 28 to 32). The database decides money, limits and approval; this only says it.
import type { RefundCause, RefundLine } from "../../../modules/cashier/receivables/receivables";
import type { RefundKind } from "../../../modules/cashier/refunds/refunds";
import type { Deadline } from "../../../modules/cashier/refunds/deadline";
import type { StatusTone } from "../../../components/ui/status-badge";
import { dayAt, todayAt } from "../branch-time";
import { rp } from "../kasir/labels";

export const CAUSES: { value: RefundCause; label: string; note: string }[] = [
  { value: "clinic", label: "Klinik", note: "Alat rusak, jadwal klinik berubah, atau salah tagih." },
  { value: "doctor", label: "Dokter", note: "Dokter menghentikan atau menyarankan tidak dilakukan." },
  { value: "patient", label: "Pasien", note: "Pasien berubah pikiran." },
];
export const causeLabel = (c: RefundCause | null) => CAUSES.find((x) => x.value === c)?.label ?? null;
export const KIND: Record<RefundKind, string> = {
  undelivered: "Belum diberikan", returned: "Barang dikembalikan", goodwill: "Potongan setelah layanan", harm: "Keluhan setelah tindakan", balance: "Pencairan saldo",
};
// An undelivered unit goes back at once; this one waits: a treatment of the same service has no bill of its own (0622).
export const IN_DOUBT = "Pasien pernah mendapat tindakan ini di kunjungan lain, dan tagihannya tidak tercatat. Pastikan item ini memang belum dikerjakan.";
/** One refund for a unit given and one not given (0633): both parts, or null when it is of one kind. */
export const bothParts = (amount: number, unused: number | null | undefined) => (unused && unused < amount ? { unused, given: amount - unused } : null);
export const UNUSED = "Untuk yang belum diberikan";
export const GIVEN = "Untuk yang sudah diberikan";
export const TENDER: Record<string, string> = { cash: "Tunai", qris: "QRIS Online", qris_manual: "QRIS", edc: "EDC", transfer: "Transfer", va: "VA", payment_link: "Link Bayar", balance: "Saldo pasien", paylater: "Paylater", voucher: "Voucher Platform" };
export const paidWith = (methods: Record<string, number>) => Object.entries(methods).map(([m, a]) => `${TENDER[m] ?? "Lainnya"} ${rp(a)}`).join(" + ");
export const bankPaid = (methods: Record<string, number>) => Object.keys(methods).some((m) => m !== "cash" && m !== "balance" && m !== "paylater" && m !== "voucher");

export const PAY = { cash: "Tunai", transfer: "Transfer", split: "Tunai dan transfer", paylater: "Lewat penyedia paylater", voucher: "Lewat platform voucher" } as const;
/** Who sends the money back when the patient paid through a provider: a paylater, or a voucher platform (MF-6). */
export type ProviderWay = "paylater" | "voucher";
export const providerWords = (w: ProviderWay | null | undefined) => (w === "voucher" ? "platform vouchernya" : "penyedia paylater");
/** money and cash: what leaves and the part that came in cash; null on a refund from before the rule (0249), which keeps any method. */
export const payWays = (money: number | null, cash: number | null, provider: ProviderWay | null = null, /** the payer's own drawer holds the cash part (0556) */ held = true): (keyof typeof PAY)[] =>
  provider ? [provider] : !held ? ["transfer"] : money === null || cash === null ? ["cash", "transfer"] : cash <= 0 ? ["transfer"] : cash >= money ? ["cash", "transfer"] : ["split", "transfer"];

const day = new Intl.DateTimeFormat("id-ID", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
/** Only for money, never beside a refund to the balance: the patient would be paid twice. What the machine or the bank may still undo itself: a card payment of today, a QRIS payment of the last 7 days (about a week, not every bank). */
export function reversible(l: Pick<RefundLine, "methods" | "last_paid_at">, now: string, tz: string): string | null {
  const local = (iso: string) => todayAt(tz, new Date(iso)); // the machine undoes a payment of its own day
  if (!l.last_paid_at) return null;
  if (l.methods.edc && local(l.last_paid_at) === local(now)) return "Dibayar dengan EDC hari ini. Bila seluruhnya dikembalikan, batalkan di mesin EDC sebelum tutup dan catat nomornya sebagai referensi. Jangan ditransfer lagi.";
  const last = Date.parse(l.last_paid_at) + 7 * 86_400_000;
  return (l.methods.qris || l.methods.qris_manual) && last > Date.parse(now) ? `Beberapa bank masih bisa membatalkan pembayaran QRIS sampai ${dayAt(new Date(last).toISOString(), tz)}. Tanyakan ke bank klinik dulu, jangan sampai uangnya kembali dua kali.` : null;
}
export const DEADLINE: Record<Deadline["state"], { label: string; tone: StatusTone } | null> = {
  berjalan: null, ingatkan: { label: "Ingatkan", tone: "warning" }, terlambat: { label: "Terlambat", tone: "danger" },
};
/** A plain date (2027-01-11) in words. */
export const plainDay = (d: string) => day.format(new Date(`${d}T00:00:00Z`));

/** The question of Refund ke Saldo. Null for what the server refuses for certain (no cause, no reason, more than the item cost): no question first. */
export function refundQuestion({ cause, reason, asked, price, name, whole, given = 0 }: { cause: string; reason: string; asked: number; price: number; name: string; whole: boolean; /** given away on this item before: measured again against what stays (0357) */ given?: number }): string | null {
  if (!cause || reason.trim().length < 3 || !(asked > 0) || asked > price) return null;
  return whole
    ? `Refund ${rp(asked)} untuk ${name} langsung masuk saldo pasien dan tidak dapat dibatalkan.${given > 0 ? " Bila potongan yang pernah diberikan terlalu besar untuk sisa item, menunggu persetujuan Owner dulu." : ""} Lanjutkan?`
    : `Refund ${rp(asked)} untuk ${name} dihitung sebagai potongan. Bila masih dalam batas Anda, langsung masuk saldo pasien. Bila tidak, menunggu persetujuan. Lanjutkan?`;
}

export const RECEIVABLE_STATE: Record<string, [string, "warning" | "success" | "neutral"]> = {
  open: ["Terbuka", "warning"], collected: ["Lunas", "success"], written_off: ["Dihapus buku", "neutral"],
  opening_reversed: ["Impor dibatalkan", "neutral"],
};
export const REFUND_STATE: Record<string, [string, StatusTone]> = {
  requested: ["Diajukan", "warning"], approved: ["Siap dibayar", "warning"], paid: ["Dibayar", "success"], failed: ["Tidak jadi", "neutral"],
};
/** The state of one refund in the words of its own story (AU-money-13, 14): refused by the approver, withdrawn, or money that never left the clinic. */
export function refundState(f: { state: string; failure_code: string | null; destination: string; amount: number; covered: number }): { label: string; tone: StatusTone } {
  if (f.state === "failed" && f.failure_code === "rejected") return { label: "Ditolak", tone: "danger" };
  if (f.state === "failed" && (f.failure_code === "withdrawn" || f.failure_code === "cancelled")) return { label: "Ditarik", tone: "neutral" };
  if (f.state === "paid" && f.destination === "balance") return { label: f.covered >= f.amount ? "Dipindah" : "Masuk saldo", tone: "success" };
  return { label: REFUND_STATE[f.state][0], tone: REFUND_STATE[f.state][1] };
}
