"use server";
// Jadwalkan Kontrol and Ganti Tanggal (rulebook 25): control_schedule and control_move decide how many are left and until when.
import { moveControl, scheduleControl } from "../../../../../modules/cashier/consultation/consultation";
import { DATE, type PaperState, runPaper, stay, str, UUID } from "../../../pelimpahan/run";

const reasons: Record<string, string> = {
  controls_used: "Semua kontrol gratis dari layanan ini sudah dijadwalkan.",
  no_control: "Layanan ini tidak memberi kontrol gratis.",
  line_refunded: "Layanan ini sudah direfund, jadi tidak ada kontrol gratis.",
  line_not_eligible: "Tagihan layanan ini belum terbit atau sudah dibatalkan.",
  control_date: "Tanggal ini di luar masa kontrol gratis.",
  control_not_open: "Kontrol ini sudah dipakai atau dipindah. Muat ulang halaman.",
  control_expired: "Masa berlaku kontrol ini sudah lewat.",
  same_date: "Tanggal baru sama dengan tanggal lama.",
};
const o = { path: "/jadwal/kontrol/gratis", reasons };
export async function planAction(p: PaperState, f: FormData): Promise<PaperState> {
  const line = str(f, "line"), date = str(f, "date");
  if (!UUID.test(line)) return stay(p, "Layanan tidak ditemukan. Muat ulang halaman.");
  if (!DATE.test(date)) return stay(p, "Pilih tanggal kontrol.");
  return runPaper(p, f, "Kontrol gratis dijadwalkan.", o, (db, key) => scheduleControl(db, key, line, date));
}
export async function moveAction(p: PaperState, f: FormData): Promise<PaperState> {
  const control = str(f, "control"), date = str(f, "date");
  if (!UUID.test(control)) return stay(p, "Kontrol tidak ditemukan. Muat ulang halaman.");
  if (!DATE.test(date)) return stay(p, "Pilih tanggal baru.");
  return runPaper(p, f, "Tanggal kontrol diganti.", o, (db, key) => moveControl(db, key, control, date));
}
