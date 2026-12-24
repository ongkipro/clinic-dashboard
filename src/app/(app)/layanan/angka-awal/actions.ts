"use server";
// The one press of Angka Awal Klinis: the client form sends what it shows as one JSON value, this reads it into the command's shape and the database checks every row
// again and takes all of them or none.
import { adoptValues } from "../../../../modules/treatment/adopt-values";
import type { AdoptInput } from "../../../../modules/treatment/starting-values";
import { type PaperState, runPaper, stay, str } from "../../pelimpahan/run";

const REASONS = {
  interval_changed: "Angka ini baru diubah orang lain. Muat ulang halaman, lalu periksa lagi.",
  doctor_licence: "Angka klinis dikonfirmasi oleh dokter dengan STR dan SIP yang berlaku.",
  min_days: "Jarak minimal ditulis 1 sampai 730 hari, atau dikosongkan.",
  moments: "Tindak lanjut paling banyak tiga, hari ke-1 sampai ke-365.",
  source: "Tulis sumber angkanya, misalnya manual alat (minimal 3 huruf).",
  sort: "Pilih jenis tindakannya.",
  pairs: "Jarak antar tindakan ditulis 1 sampai 365 hari, atau dikosongkan.",
  from: "Tanggal mulai menunggu surat pelimpahan tidak boleh sebelum hari ini.",
  hold_from: "Pilih tanggal mulai menunggu surat pelimpahan.",
  rescue: "Lengkapi jawaban tentang penawar filler.",
  rescue_cosmetic: "Nomor yang diawali NA sampai NE adalah nomor kosmetik. Penawar filler yang disuntikkan harus punya nomor izin edar obat.",
  rescue_minutes: "Waktu ke rumah sakit ditulis 1 sampai 600 menit.",
  rescue_asked_on: "Tanggal bertanya ke rumah sakit paling lama 6 bulan lalu dan tidak boleh setelah hari ini.",
};
export async function adoptAction(p: PaperState, f: FormData): Promise<PaperState> {
  let values: AdoptInput;
  try {
    values = JSON.parse(str(f, "values")) as AdoptInput;
  } catch {
    return stay(p, "Isian belum terbaca. Muat ulang halaman.");
  }
  if (!values || typeof values !== "object" || !Array.isArray(values.services)) return stay(p, "Isian belum terbaca. Muat ulang halaman.");
  if (str(f, "agree") !== "on") return stay(p, "Centang pernyataan di bagian bawah halaman.");
  return runPaper(p, f, values.services.length || values.pairs ? "Angka dikonfirmasi dan mulai berlaku hari ini." : "Tersimpan. Angka klinik berlaku di cabang ini mulai hari ini.",
    { path: "/layanan/angka-awal", reasons: REASONS }, (db, key, branch) => adoptValues(db, key, branch, values));
}
