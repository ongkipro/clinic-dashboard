// Words of an unpaid online booking and of a late patient (P08). Pure; tests/ui/hold-text.test.ts runs these.
import type { HoldNote, LateOutcome } from "../../../modules/cashier/deposits/holds";
import { moment } from "./janji-text";
import { rupiah } from "./labels";

const CHOICE: Record<LateOutcome, string> = { same_time: "pasien tetap di jam yang sama", other_time: "pasien pindah ke jam lain", balance: "disimpan sebagai saldo", refund: "uang dikembalikan" };
/** What to do with the money that came too late: where it enters the books. The list finds the payment by its reference or its sum (booking_hold_desk). */
export const NEXT_STEP: Record<LateOutcome, string> = {
  same_time: "Terima DP di Kasir untuk janji yang dipesan ulang.",
  other_time: "Buat janji baru di jam yang dipilih pasien, lalu terima DP di Kasir.",
  balance: "Catat uangnya di Kasir lewat Isi Saldo, metode Transfer.",
  refund: "Catat uangnya di Kasir lewat Isi Saldo, metode Transfer, lalu ajukan pencairan saldonya lewat transfer.",
};
/** What a row of late money still needs, in the list of Booking Online Masuk. */
export const stepText = (x: { step: "lapsed" | "receive" | "refund"; outcome: LateOutcome | null }): string =>
  x.step === "refund" ? "Uangnya sudah masuk saldo. Ajukan pencairan saldo agar kembali ke pasien." : x.step === "receive" && x.outcome ? NEXT_STEP[x.outcome] : "";
export function noteText(n: HoldNote, tz: string): string {
  const by = `Dicatat ${moment(new Date(n.at), tz)} oleh ${n.by}.`;
  switch (n.kind) {
    case "proof": return `Bukti bayar ${n.reference} diterima, slot ditahan sampai jam janji. ${by}`;
    case "ended": return `Tahanan dilepas: ${n.reason}. ${by}`;
    case "waived": return `Tanpa DP: ${n.reason}. ${by}`;
    case "rebooked": return `Jam yang sama dipesan ulang. ${by}`;
    case "late_money": return `Uang ${rupiah(n.amount ?? 0)} (${n.reference}) dikirim ${n.sent_at ? moment(new Date(n.sent_at), tz) : ""}, ${n.on_time ? "sebelum" : "setelah"} batas DP; ${n.outcome ? CHOICE[n.outcome] : ""}. ${by}`;
  }
}
