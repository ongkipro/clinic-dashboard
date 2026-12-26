"use server";
// An unpaid online booking and a late patient (P08, 0277). The database decides role, branch, time and money; nothing here moves money.
import { redirect } from "next/navigation";
import { arriveLate, bookAgain, endHold, holdProof, type LateOutcome, noRoomToday, recordLateMoney, releaseSlot, waiveDeposit } from "../../../modules/cashier/deposits/holds";
import { isIsoDate } from "../../../modules/import/sheet";
import { rupiahOf } from "../../../modules/settings/spec";
import { type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";

const LOST = "Janji tidak ditemukan. Muat ulang halaman.";
const REASONS: Record<string, string> = {
  before_release_time: "Slot belum bisa dilepas. Tunggu sampai batas terlambatnya lewat.", slot_released: "Slot ini sudah dilepas. Muat ulang halaman.",
  start: "Pilih jam lain hari ini.", start_passed: "Jam janji ini sudah lewat. Buat janji baru untuk pasien.", slot_taken: "Jam itu baru saja terisi. Pilih jam lain.",
  patient_overlap: "Pasien sudah punya janji di jam yang sama.", not_today: "Janji ini bukan untuk hari ini. Pakai Ubah Jadwal.", no_deposit: "Tidak ada DP yang ditahan. Pakai Ubah Jadwal atau Batalkan.",
  visited_here: "Pasien ini sudah dilayani hari ini. Buka janjinya, lalu pilih Gabungkan atau Datang, Layanan Tidak Dilakukan.", still_room: "Masih ada jam kosong hari ini. Tawarkan dulu ke pasien.",
  clinic_cause: "Petugas janji ini tidak ada karena klinik, bukan karena pasien terlambat. Pakai Ubah Jadwal atau Batalkan: DP tidak hangus dan pasien memilih saldo atau uang kembali.",
  not_held: "Janji ini tidak sedang menunggu DP. Muat ulang halaman.", hold_expired: "Batas waktu DP sudah lewat. Muat ulang halaman.", hold_running: "Batas waktu DP belum lewat. Muat ulang halaman.",
  reference: "Isi nomor referensi dari bukti bayar, 6 sampai 60 huruf atau angka tanpa spasi.", reference_used: "Nomor referensi ini sudah dicatat untuk booking lain.",
  already_noted: "Ini sudah dicatat. Muat ulang halaman.", service_gone: "Layanan ini tidak lagi ditawarkan di cabang ini. Buat janji baru untuk layanan lain.",
  sent_at: "Waktu kirim harus setelah booking dibuat dan tidak di masa depan.", late_money: "Periksa lagi jumlah, nomor referensi, dan pilihan pasien.", not_rebooked: "Pesan ulang jam yang sama dulu, lalu catat uangnya.",
  hold_exists: "Pasien ini masih punya booking lain yang menunggu DP.", reason: "Tulis alasannya, minimal 3 huruf.", not_scheduled: "Janji ini sudah tidak terjadwal. Muat ulang halaman.",
  ERR_NOT_FOUND: LOST,
};
type Run = Parameters<typeof runPaper>[4];
const send = (p: PaperState, f: FormData, ok: string, fn: (db: Parameters<Run>[0], key: string, id: string) => Promise<unknown>, path = "/jadwal/[id]") => {
  const id = str(f, "id");
  return UUID.test(id) ? runPaper(p, f, ok, { path, reasons: REASONS }, (db, key) => fn(db, key, id)) : Promise.resolve(stay(p, LOST));
};
const reasonOf = (f: FormData) => { const r = str(f, "reason"); return r.length >= 3 && r.length <= 300 ? r : null; };
const REF = /^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$/;

export async function proofAction(p: PaperState, f: FormData): Promise<PaperState> {
  const ref = str(f, "reference");
  return REF.test(ref) ? send(p, f, "Bukti dicatat. Slot tetap ditahan sampai jam janji. Terima DP di Kasir setelah uangnya masuk.", (db, key, id) => holdProof(db, key, id, ref)) : stay(p, REASONS.reference);
}
export async function endHoldAction(p: PaperState, f: FormData): Promise<PaperState> {
  const r = reasonOf(f);
  return r ? send(p, f, "Tahanan dilepas. Jamnya bisa dipakai pasien lain.", (db, key, id) => endHold(db, key, id, r)) : stay(p, REASONS.reason);
}
export async function waiveAction(p: PaperState, f: FormData): Promise<PaperState> {
  const r = reasonOf(f);
  return r ? send(p, f, "Janji terjadwal tanpa DP.", (db, key, id) => waiveDeposit(db, key, id, r)) : stay(p, REASONS.reason);
}
/** The answer of these two is a page: the new appointment, or the one that has just been closed. */
export async function againAction(p: PaperState, f: FormData): Promise<PaperState> {
  let next = "";
  const s = await send(p, f, "Jam yang sama sudah dipesan lagi.", async (db, key, id) => { next = (await bookAgain(db, key, id)).appointment_id; });
  return s.ok && next ? redirect(`/jadwal/${next}?hasil=dipesan-lagi`) : s;
}
const OUTCOMES: LateOutcome[] = ["same_time", "other_time", "balance", "refund"];
export async function lateMoneyAction(p: PaperState, f: FormData): Promise<PaperState> {
  const amount = rupiahOf(str(f, "amount")), reference = str(f, "reference"), outcome = str(f, "outcome") as LateOutcome;
  const sentAt = new Date(`${str(f, "sent_on")}T${str(f, "sent_time")}:00${{ "Asia/Makassar": "+08:00", "Asia/Jayapura": "+09:00" }[str(f, "tz")] ?? "+07:00"}`);
  if (!(amount >= 1 && amount < 1e12) || !OUTCOMES.includes(outcome)) return stay(p, REASONS.late_money);
  if (!REF.test(reference)) return stay(p, REASONS.reference);
  if (!isIsoDate(str(f, "sent_on")) || Number.isNaN(sentAt.getTime())) return stay(p, "Isi tanggal dan jam kirim dari bukti bayar.");
  return send(p, f, "Uang dicatat. Langkah berikutnya ada di bawah.", (db, key, id) => recordLateMoney(db, key, id, { amount, reference, sentAt, outcome }));
}
export async function releaseAction(p: PaperState, f: FormData): Promise<PaperState> {
  return send(p, f, "Slot dilepas. Janji dan DP pasien tetap.", releaseSlot, "/jadwal/[id]/terlambat");
}
export async function arriveLateAction(p: PaperState, f: FormData): Promise<PaperState> {
  const at = new Date(str(f, "at"));
  return Number.isNaN(at.getTime()) ? stay(p, "Pilih jam datang.") : send(p, f, "Jam datang dicatat. Janji dan DP pasien tetap.", (db, key, id) => arriveLate(db, key, id, at), "/jadwal/[id]/terlambat");
}
export async function noRoomAction(p: PaperState, f: FormData): Promise<PaperState> {
  const s = await send(p, f, "Janji ditutup dan DP masuk saldo pasien.", noRoomToday);
  return s.ok ? redirect(`/jadwal/${str(f, "id")}?hasil=tutup-saldo`) : s;
}
