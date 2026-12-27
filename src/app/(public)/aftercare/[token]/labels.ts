// The shared names and words of the Halaman Pasien: the API route, the server page and its client parts read them.
import type { AnswerKind, Can, PageAppointment, PagePayment, PageSlot, RequestKind } from "../../../../modules/crm/patient-page/page";

// `at` orders the two actions' answers: the page shows the latest one (review r1 P3-1).
export type OtpState = { step: "send" | "code" | "done"; message?: string; error?: string; blocked?: boolean; at?: number };
/** The answer to a command of the page. `again`: the page as shown is out of date, read it again. `unsure`: it may have been saved; the same press may be repeated. */
export type PageAnswer = { ok: boolean; error?: string; again?: boolean; unsure?: boolean; slots?: PageSlot[] };

export const rp = (n: number) => `${n < 0 ? "-" : ""}Rp${Math.abs(n).toLocaleString("id-ID")}`;
/** What happens to a held DP when this appointment is changed now, before the patient asks for it. The clinic decides it, not the page. */
export function depositText(d: NonNullable<PageAppointment["deposit"]>): string {
  const dp = `DP ${rp(Number(d.amount))}`;
  if (d.result === "moved_to_balance") return `Bila jadwal ini diubah sekarang, ${dp} masuk ke saldo Anda di klinik. Klinik yang mengubahnya untuk Anda.`;
  if (d.result === "forfeited") return `Batas mengubah jadwal sudah lewat. Bila dibatalkan atau dipindah sekarang, ${dp} menjadi hak klinik sesuai ketentuan saat Anda membayar. Kirim permintaan supaya klinik bisa memeriksanya dulu.`;
  return `Jadwal ini memakai ${dp}. Klinik memeriksa DP itu dulu, lalu memberi tahu Anda.`;
}
/** What was paid here, in words; a payment that came too late or twice is for the clinic to look at. */
export function paidText(c: NonNullable<PagePayment["charge"]>): string {
  const dp = `DP ${rp(Number(c.amount))}`;
  if (c.flag === "paid_after_expiry") return `${dp} masuk setelah batasnya, jadi jamnya sudah dilepas. Hubungi klinik untuk memilih jam lain. Ini pembayaran latihan, tidak ada uang yang berpindah.`;
  if (c.flag === "paid_after_cash") return `${dp} masuk dua kali. Hubungi klinik. Ini pembayaran latihan, tidak ada uang yang berpindah.`;
  return `${dp} sudah dibayar, jam ini pasti untuk Anda. Ini pembayaran latihan, tidak ada uang yang berpindah.`;
}
export const CAN_TEXT: Record<Exclude<Can, "self" | "deposit">, (hours: number) => string> = {
  held: () => "Jam ini masih ditahan sampai DP dibayar. Untuk mengubahnya, hubungi klinik.",
  late: (h) => `Jadwal ini kurang dari ${h} jam lagi, jadi perubahan lewat klinik. Kirim permintaan di bawah. Bila mendesak, hubungi klinik langsung.`,
};
export const STATE_TEXT: Record<PageAppointment["state"], string> = { held: "Menunggu DP", booked: "Terjadwal", confirmed: "Anda sudah memastikan datang" };
export const REQUEST_TEXT: Record<RequestKind, string> = { pindah: "Minta pindah jadwal", batal: "Minta batal", tanya: "Pertanyaan", keluhan: "Keluhan", datang: "Dokter meminta Anda datang", produk: "Minta produk" };
export const PARTS = [{ value: "pagi", label: "Pagi" }, { value: "siang", label: "Siang" }, { value: "sore", label: "Sore" }];

/** The questions before a visit, in the kinds of the intake (PR-9). `no`: the text that is stored for "Tidak", as the intake writes it. */
export const QUESTIONS: { kind: AnswerKind; ask: string; detail: string; no: string; female?: true }[] = [
  { kind: "allergy", ask: "Punya alergi?", detail: "Alergi apa? Obat, makanan, atau bahan kosmetik", no: "Tidak ada alergi" },
  { kind: "medication", ask: "Sedang memakai obat?", detail: "Nama obatnya, termasuk obat jerawat, pengencer darah, dan krim racikan", no: "Tidak" },
  { kind: "pregnancy", ask: "Sedang hamil atau menyusui?", detail: "Contoh: hamil 3 bulan, atau menyusui", no: "Tidak", female: true },
  { kind: "condition", ask: "Punya penyakit yang sedang dirawat dokter?", detail: "Penyakitnya apa", no: "Tidak ada" },
  { kind: "skincare", ask: "Memakai krim atau serum tertentu di rumah?", detail: "Nama produknya", no: "Tidak ada" },
  { kind: "prior_treatment", ask: "Ada perawatan wajah di tempat lain dalam sebulan terakhir?", detail: "Perawatan apa dan kapan", no: "Tidak ada" },
];
export const UNKNOWN = "Tidak tahu";
