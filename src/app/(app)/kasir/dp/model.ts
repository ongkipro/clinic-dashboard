// DP Perlu Diputuskan (P07, 0262): the words of the page, and which row belongs where. Pure; tests/ui/dp-model.test.ts runs it.
import type { DeskDeposit, DeskGroup, StopCause } from "../../../../modules/cashier/deposits/outcomes";

export const GROUPS: { id: DeskGroup; title: string; note: string }[] = [
  { id: "waiting", title: "Pasien perlu memilih", note: "DP ini tidak hangus. Tanyakan ke pasien: disimpan sebagai saldo atau uangnya dikembalikan." },
  { id: "missed", title: "Pasien tidak datang, janji belum ditutup", note: "Janji ini sudah lewat harinya. Buka janjinya, lalu tandai tidak datang atau tutup sebagai datang." },
  { id: "unconfirmed", title: "Menunggu dokter memastikan", note: "Dokter memastikan alasannya di lembar pemeriksaan kunjungan ini, lalu pasien memilih. Salah catat? Tarik catatannya." },
  { id: "asked", title: "Uang akan dikembalikan", note: "Jumlahnya ditahan sampai dibayar, jadi tidak bisa dipakai di cabang mana pun." },
  { id: "arrived", title: "Pasien sudah datang, DP belum terpakai", note: "DP terpakai sendiri bila layanan yang dipesan ditagih. Bila layanan lain yang ditagih, pindahkan DP ke saldo." },
  { id: "stuck", title: "Tertinggal setelah kunjungan ditutup", note: "Manajer cabang atau owner yang memutuskan, dengan alasan." },
  { id: "imported", title: "DP dari data awal klinik", note: "Pasangkan ke janji pasien, atau pindahkan ke saldo. DP ini tidak pernah hangus." },
  { id: "balance", title: "Sudah jadi saldo, uangnya masih bisa diminta", note: "Pasien boleh meminta uang selama saldonya belum dipakai." },
];
export const CAUSE: Record<StopCause, string> = { clinic: "Kendala klinik", doctor: "Keputusan dokter", declined: "Pasien tidak jadi setelah penjelasan dokter" };
export const PAID_BY: Record<string, string> = { cash: "tunai", edc: "EDC", transfer: "transfer", balance: "saldo", qris_manual: "QRIS" };
/** What a role may do with a row; the database decides again. */
export function mayDo(role: string, d: Pick<DeskDeposit, "group" | "care"> & { forfeits?: boolean }) {
  const cashier = ["owner", "manager", "fo_cashier", "finance"].includes(role);
  const lead = role === "owner" || role === "manager";
  return {
    toBalance: (cashier && d.group === "waiting") || (cashier && d.group === "arrived") || (lead && (d.group === "stuck" || d.group === "imported")),
    money: cashier && role !== "owner" && (d.group === "waiting" || d.group === "balance"),
    askOther: role === "owner" && (d.group === "waiting" || d.group === "balance"),
    stop: (["owner", "manager", "fo_cashier"].includes(role) && d.group === "arrived") || (lead && d.group === "unconfirmed"),
    withdraw: ["owner", "manager", "fo_cashier"].includes(role) && d.group === "unconfirmed",
    forfeit: lead && d.group === "stuck" && d.care === false && d.forfeits !== false, // never against the terms of the DP (0283)
  };
}
// While a stop waits for the doctor, a manager may still say it was the clinic: that needs no doctor.
export const causesFor = (role: string, group?: DeskGroup): StopCause[] => (group === "unconfirmed" ? ["clinic"] : role === "owner" || role === "manager" ? ["doctor", "declined", "clinic"] : ["doctor", "declined"]);
export const FORFEIT: Record<string, string> = {
  no_show: "tidak datang", arrived_without_care: "datang tanpa dilayani", patient_cancel_after_cutoff: "batal lewat batas waktu", patient_reschedule_after_cutoff: "pindah jadwal lewat batas waktu",
};
