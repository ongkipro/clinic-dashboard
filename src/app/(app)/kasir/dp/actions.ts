"use server";
// Commands of DP Perlu Diputuskan, also used on the visit's bill page and Paket & Saldo (P07, 0262). The database decides role, branch, state and money.
import { revalidatePath } from "next/cache";
import {
  chooseDeposit, correctForfeit, type PayoutAccount, settleDeposit, type StopCause, stopVisit, undoCorrection, withdrawStop,
} from "../../../../modules/cashier/deposits/outcomes";
import { type PaperState, runPaper, stay, str, UUID } from "../../pelimpahan/run";

const REASONS: Record<string, string> = {
  stop_unconfirmed: "Dokter belum memastikan alasannya. Minta dokter membuka lembar pemeriksaan kunjungan ini.",
  deposit_decided: "DP ini sudah diputuskan. Muat ulang halaman.", already_asked: "Pengembalian uangnya sudah diajukan. Muat ulang halaman.",
  correction_pending: "Koreksi metode pembayaran ini belum diputuskan. Tunggu keputusannya di Persetujuan, lalu kembalikan uangnya.",
  nothing_left: "Saldo dari DP ini sudah terpakai, jadi tidak ada uang yang bisa dikembalikan.", patient_chooses: "Pasien harus memilih dulu: saldo atau uang kembali.",
  owner_payout: "Pengembalian uang diajukan staf lain, lalu Owner menyetujui.", held_for_refund: "Saldo ini sedang ditahan untuk pengembalian uang.",
  account: "Isi bank, nama pemilik dan nomor rekening (5 sampai 30 angka), atau kosongkan ketiganya.",
  manager_settles: "Hanya manajer cabang atau Owner yang dapat memutuskan DP ini.", opening_kept: "DP dari data awal tidak bisa hangus. Pindahkan ke saldo.",
  not_arrived: "Pasien belum datang untuk janji ini.", visit_open: "Kunjungan masih terbuka. Pindahkan DP ke saldo, atau tutup kunjungannya dulu.",
  discount_pending: "Diskon di tagihan ini masih menunggu persetujuan. DP diputuskan sendiri setelah itu.", patient_was_seen: "Pasien sudah dilayani pada kunjungan itu, jadi DP tidak bisa hangus.",
  deposit_on_bill: "DP sudah dipakai di tagihan. Ajukan refund dari tagihannya.", clinic_cause: "Kendala klinik hanya dicatat manajer cabang atau Owner.",
  stop_not_open: "Alasannya sudah dipastikan atau catatannya sudah ditarik. Muat ulang halaman.",
  own_forfeit: "Anda sendiri yang menandainya. Minta manajer lain atau Owner yang mengoreksi.", emergency_owner: "Pasien ini sudah pernah dibantu karena keadaan darurat dalam 12 bulan terakhir. Hanya Owner yang dapat mengulang.",
  already_corrected: "DP ini sudah pernah dikoreksi. Muat ulang halaman.", already_reversed: "Koreksi ini sudah ditarik. Muat ulang halaman.", not_forfeited: "DP ini tidak hangus. Muat ulang halaman.",
  no_forfeit: "Syarat DP ini tidak punya aturan hangus. Pindahkan DP ke saldo pasien.",
  reason: "Tulis alasannya, 3 sampai 500 huruf.", "deposit not found": "DP tidak ditemukan di cabang ini. Muat ulang halaman.",
  insufficient: "Saldo pasien sudah terpakai, jadi koreksi ini tidak bisa ditarik.",
};
// Every page of the Kasir that shows the DP: the desk, the visit, Paket & Saldo.
async function send(...[p, f, ok, fn]: [PaperState, FormData, string, Parameters<typeof runPaper>[4]]): Promise<PaperState> {
  const s = await runPaper(p, f, ok, { path: "/kasir/dp", reasons: REASONS }, fn);
  if (s.ok) revalidatePath("/kasir", "layout");
  return s;
}
const LOST = "DP tidak ditemukan. Muat ulang halaman.";
const reasonOf = (f: FormData) => { const r = str(f, "reason"); return r.length >= 3 && r.length <= 500 ? r : null; };

export async function toBalanceAction(p: PaperState, f: FormData): Promise<PaperState> {
  const id = str(f, "deposit"), group = str(f, "group");
  if (!UUID.test(id)) return stay(p, LOST);
  if (group === "waiting") return send(p, f, "DP masuk saldo pasien. Beri tahu pasien.", (db, key) => chooseDeposit(db, key, id, "balance"));
  const reason = str(f, "reason");
  if (group === "stuck" && !reasonOf(f)) return stay(p, REASONS.reason);
  return send(p, f, "DP masuk saldo pasien. Beri tahu pasien.", (db, key) => settleDeposit(db, key, id, "balance", reason || undefined));
}
export async function forfeitAction(p: PaperState, f: FormData): Promise<PaperState> {
  const id = str(f, "deposit"), reason = reasonOf(f);
  if (!UUID.test(id)) return stay(p, LOST);
  if (!reason) return stay(p, REASONS.reason);
  return send(p, f, "DP dicatat hangus.", (db, key) => settleDeposit(db, key, id, "forfeit", reason));
}
export async function moneyBackAction(p: PaperState, f: FormData): Promise<PaperState> {
  const id = str(f, "deposit");
  if (!UUID.test(id)) return stay(p, LOST);
  const a: PayoutAccount = { bank: str(f, "acc_bank"), holder: str(f, "acc_holder"), number: str(f, "acc_number").replace(/[\s-]/g, "") };
  const some = a.bank || a.holder || a.number;
  if (some && (a.bank.length < 2 || a.holder.length < 2 || !/^\d{5,30}$/.test(a.number))) return stay(p, REASONS.account);
  return send(p, f, "Pengembalian uang diajukan. Menunggu persetujuan manajer cabang atau Owner.", (db, key) => chooseDeposit(db, key, id, "money", some ? a : undefined));
}
export async function stopAction(p: PaperState, f: FormData): Promise<PaperState> {
  const visit = str(f, "visit"), cause = str(f, "cause");
  if (!UUID.test(visit)) return stay(p, LOST);
  if (cause !== "doctor" && cause !== "declined" && cause !== "clinic") return stay(p, "Pilih alasannya.");
  return send(p, f, cause === "clinic" ? "Tercatat. Tanyakan ke pasien: saldo atau uang kembali." : "Tercatat. Dokter memastikan alasannya di lembar pemeriksaan.",
    (db, key) => stopVisit(db, key, visit, cause as StopCause));
}
export async function withdrawStopAction(p: PaperState, f: FormData): Promise<PaperState> {
  const visit = str(f, "visit");
  if (!UUID.test(visit)) return stay(p, LOST);
  return send(p, f, "Catatan ditarik. DP kembali seperti sebelumnya.", (db, key) => withdrawStop(db, key, visit));
}
export async function correctAction(p: PaperState, f: FormData): Promise<PaperState> {
  const id = str(f, "deposit"), kind = str(f, "kind"), reason = reasonOf(f);
  if (!UUID.test(id)) return stay(p, LOST);
  if (kind !== "mistake" && kind !== "emergency") return stay(p, "Pilih jenis koreksinya.");
  if (!reason) return stay(p, REASONS.reason);
  return send(p, f, "DP dikembalikan ke saldo pasien. Catatan hangusnya tetap tersimpan.", (db, key) => correctForfeit(db, key, id, kind, reason));
}
export async function undoAction(p: PaperState, f: FormData): Promise<PaperState> {
  const id = str(f, "correction"), reason = reasonOf(f);
  if (!UUID.test(id)) return stay(p, "Koreksi tidak ditemukan. Muat ulang halaman.");
  if (!reason) return stay(p, REASONS.reason);
  return send(p, f, "Koreksi ditarik. DP kembali tercatat hangus.", (db, key) => undoCorrection(db, key, id, reason));
}
