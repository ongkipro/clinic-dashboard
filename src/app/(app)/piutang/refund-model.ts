// Words and small rules of the refund pages (P02, P05; rulebook 24, 28 to 32). The database decides money, limits and approval; this only says it.
import type { RefundCause, RefundLine } from "../../../modules/cashier/receivables/receivables";
import type { RefundKind } from "../../../modules/cashier/refunds/refunds";
import type { Deadline } from "../../../modules/cashier/refunds/deadline";
import type { StatusTone } from "../../../components/ui/status-badge";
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
export const TENDER: Record<string, string> = { cash: "Tunai", qris: "QRIS", qris_manual: "QRIS", edc: "EDC", transfer: "Transfer", va: "VA", payment_link: "Link Bayar", balance: "Saldo pasien", paylater: "Paylater" };
export const paidWith = (methods: Record<string, number>) => Object.entries(methods).map(([m, a]) => `${TENDER[m] ?? "Lainnya"} ${rp(a)}`).join(" + ");
export const bankPaid = (methods: Record<string, number>) => Object.keys(methods).some((m) => m !== "cash" && m !== "balance" && m !== "paylater");

export const PAY = { cash: "Tunai", transfer: "Transfer", split: "Tunai dan transfer", paylater: "Lewat penyedia paylater" } as const;
/** money and cash: what leaves and the part that came in cash; null on a refund from before the rule (0249), which keeps any method. */
export const payWays = (money: number | null, cash: number | null, byPaylater = false): (keyof typeof PAY)[] =>
  byPaylater ? ["paylater"] : money === null || cash === null ? ["cash", "transfer"] : cash <= 0 ? ["transfer"] : cash >= money ? ["cash", "transfer"] : ["split", "transfer"];

const day = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric" });
const local = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" });
/** Only for money, never beside a refund to the balance: the patient would be paid twice. What the machine or the bank may still undo itself: a card payment of today, a QRIS payment of the last 7 days (about a week, not every bank). */
export function reversible(l: Pick<RefundLine, "methods" | "last_paid_at">, now: string): string | null {
  if (!l.last_paid_at) return null;
  if (l.methods.edc && local.format(new Date(l.last_paid_at)) === local.format(new Date(now))) return "Dibayar dengan EDC hari ini. Bila seluruhnya dikembalikan, batalkan di mesin EDC sebelum tutup dan catat nomornya sebagai referensi. Jangan ditransfer lagi.";
  const last = Date.parse(l.last_paid_at) + 7 * 86_400_000;
  return (l.methods.qris || l.methods.qris_manual) && last > Date.parse(now) ? `Beberapa bank masih bisa membatalkan pembayaran QRIS sampai ${day.format(new Date(last))}. Tanyakan ke bank klinik dulu, jangan sampai uangnya kembali dua kali.` : null;
}
export const DEADLINE: Record<Deadline["state"], { label: string; tone: StatusTone } | null> = {
  berjalan: null, ingatkan: { label: "Ingatkan", tone: "warning" }, terlambat: { label: "Terlambat", tone: "danger" },
};
/** A plain date (2027-01-11) in words. */
export const plainDay = (d: string) => day.format(new Date(`${d}T00:00:00+07:00`));

/** The question of Refund ke Saldo. Null for what the server refuses for certain (no cause, no reason, more than the item cost): no question first. */
export function refundQuestion({ cause, reason, asked, price, name, whole, given = 0 }: { cause: string; reason: string; asked: number; price: number; name: string; whole: boolean; /** given away on this item before: measured again against what stays (0357) */ given?: number }): string | null {
  if (!cause || reason.trim().length < 3 || !(asked > 0) || asked > price) return null;
  return whole
    ? `Refund ${rp(asked)} untuk ${name} langsung masuk saldo pasien dan tidak dapat dibatalkan.${given > 0 ? " Bila potongan yang pernah diberikan terlalu besar untuk sisa item, menunggu persetujuan Owner dulu." : ""} Lanjutkan?`
    : `Refund ${rp(asked)} untuk ${name} dihitung sebagai potongan. Bila masih dalam batas Anda, langsung masuk saldo pasien. Bila tidak, menunggu persetujuan. Lanjutkan?`;
}
