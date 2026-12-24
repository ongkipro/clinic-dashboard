"use server";
// Perpanjang Paket and Pulihkan Sesi (P18; RULEBOOK nos. 34 and 36). The database decides who, how many days and the money.
import { extendPackage, type ExtendInput, restorePackage } from "../../../../modules/packages/extension";
import { day, rp } from "../labels";
import type { PaketState } from "./actions";
import { UUID } from "./data";
import { runPaket, stay, str } from "./run";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const WHY = "Tulis alasan (3–500 karakter).";
const REASON: Record<string, string> = {
  reason: WHY,
  days: "Isi jumlah hari (angka bulat, paling sedikit 1).",
  days_over_limit: "Jumlah hari melebihi batas di Pengaturan › Uang & Kasir.",
  extension_off: "Perpanjangan atas permintaan pasien dimatikan di Pengaturan › Uang & Kasir.",
  already_extended: "Paket ini sudah pernah diperpanjang atas permintaan pasien. Hanya satu kali per paket.",
  lost_days: "Periksa tanggal: mulai setelah paket dibeli, sampai paling akhir hari ini.",
  days_already_counted: "Sebagian tanggal itu sudah pernah diganti. Pilih tanggal lain.",
  doctor: "Pilih dokter yang memberi alasan.",
  beyond_max: "Melebihi batas masa berlaku paling lama sejak paket dibeli.",
  restored: "Paket hasil pemulihan tidak dapat diperpanjang lagi.",
  not_expired: "Paket ini tidak sedang kedaluwarsa. Muat ulang halaman.",
  already_restored: "Sesi paket ini sudah pernah dipulihkan.",
  taxed: "Paket ini kena PPN, jadi belum dapat dipulihkan di sini. Hubungi bagian keuangan.",
  restore: "Saldo pasien tidak cukup untuk satu sesi pun.",
  restore_changed: "Saldo pasien baru saja berubah. Periksa jumlah sesinya, lalu kirim lagi.",
};

export async function extendAction(p: PaketState, f: FormData): Promise<PaketState> {
  const pkg = str(f, "package"); const kind = str(f, "kind"); const reason = str(f, "reason"); const days = str(f, "days");
  if (!UUID.test(pkg)) return stay(p, "Paket tidak ditemukan. Muat ulang halaman.");
  let x: ExtendInput;
  if (kind === "clinic") {
    const from = str(f, "from"); const until = str(f, "until");
    if (!DATE.test(from) || !DATE.test(until)) return stay(p, "Isi tanggal mulai dan tanggal terakhir pasien tidak dapat dilayani.");
    if (until < from) return stay(p, "Tanggal terakhir tidak boleh sebelum tanggal mulai.");
    x = { kind, from, until, reason };
  } else {
    if (!/^[1-9]\d{0,3}$/.test(days)) return stay(p, REASON.days);
    const doctorStaffId = str(f, "doctor");
    if (kind === "medical" && !UUID.test(doctorStaffId)) return stay(p, REASON.doctor);
    if (kind !== "medical" && kind !== "patient") return stay(p, "Pilih sebab perpanjangan.");
    x = kind === "medical" ? { kind, days: Number(days), doctorStaffId, reason } : { kind, days: Number(days), reason };
  }
  if (reason.length < 3) return stay(p, WHY);
  return runPaket(p, f, REASON, (db, key) => extendPackage(db, key, pkg, x), (r) => `Paket diperpanjang ${r.days} hari. Hari terakhir sekarang ${day(r.last_day)}.`);
}

export async function restoreAction(p: PaketState, f: FormData): Promise<PaketState> {
  const pkg = str(f, "package"); const from = str(f, "from"); const until = str(f, "until"); const reason = str(f, "reason");
  const sessions = Number(str(f, "sessions")); const value = Number(str(f, "value"));
  if (!UUID.test(pkg) || !Number.isSafeInteger(sessions) || !Number.isSafeInteger(value)) return stay(p, "Paket tidak ditemukan. Muat ulang halaman.");
  if (!DATE.test(from) || !DATE.test(until)) return stay(p, "Isi tanggal mulai dan tanggal terakhir pasien tidak dapat dilayani.");
  if (until < from) return stay(p, "Tanggal terakhir tidak boleh sebelum tanggal mulai.");
  if (reason.length < 3) return stay(p, WHY);
  return runPaket(p, f, { ...REASON, lost_days: "Periksa tanggal: mulai setelah paket dibeli, sampai paling akhir hari terakhir paket." }, (db, key) => restorePackage(db, key, pkg, { from, until, reason, sessions, value }),
    (r) => `${r.sessions} sesi dipulihkan dari saldo ${rp(r.value)}. Berlaku sampai ${day(r.last_day)}.`);
}
