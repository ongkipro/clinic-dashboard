"use server";
// Tes spot (CF-10, 0543): what was tried and the day to look, then the result. The settings are read as on the device sheet (device-areas.ts).
import { addSpot, recordSpot, type SpotResult } from "../../../modules/treatment/test-spots";
import { DATE, type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";
import { areasOf } from "./device-areas";

const reasons = { service: "Pilih layanan laser atau IPL.", device: "Pilih alat laser atau IPL yang aktif di cabang ini.", look_on: "Pilih hari melihat hasilnya, mulai besok sampai 90 hari lagi.", area: "Tulis area yang dites, 2 sampai 120 huruf.",
  settings: "Periksa setelan alat. Isi paling sedikit satu angka.", visit_closed: "Kunjungan ini sudah ditutup.", result: "Pilih hasilnya.", note: "Tulis keterangannya, 3 sampai 300 huruf.", result_changed: "Hasilnya sudah dicatat petugas lain. Muat ulang halaman." };
// The page the sheet was opened on is the one drawn again.
const PATHS: Record<string, string> = { exam: "/pemeriksaan/[visitId]", call: "/keluhan/telepon/[id]" };
const pathOf = (f: FormData) => PATHS[str(f, "page")] ?? "/ruang/[visitId]";
const photo = (f: FormData) => (UUID.test(str(f, "photo")) ? { mediaId: str(f, "photo") } : {});

export async function spotAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [visit, versionId, deviceId, lookOn] = ["visit", "service", "device", "look_on"].map((k) => str(f, k));
  if (!UUID.test(visit)) return stay(p, "Kunjungan tidak ditemukan. Muat ulang halaman.");
  if (!UUID.test(versionId)) return stay(p, reasons.service);
  if (!UUID.test(deviceId)) return stay(p, "Pilih alat yang dipakai.");
  const r = areasOf(str(f, "type"), str(f, "areas"));
  if ("error" in r) return stay(p, r.error.replace(/^Area 1: /, ""));
  if (!DATE.test(lookOn)) return stay(p, reasons.look_on);
  const { area, ...set } = r.areas[0];
  return runPaper(p, f, "Tes spot dicatat. Pasien masuk Telepon Pasien pada hari itu.", { path: pathOf(f), reasons },
    (db, key) => addSpot(db, key, visit, { versionId, deviceId, area, lookOn, ...photo(f), ...("fields" in set && set.fields ? { fields: set.fields } : { settings: (set as { settings: string }).settings }) }));
}
const RESULTS = ["safe", "other_settings", "postponed", "void"];
export async function spotResultAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [spot, result, note, seen] = ["spot", "result", "note", "seen"].map((k) => str(f, k));
  if (!UUID.test(spot)) return stay(p, "Tes spot tidak ditemukan. Muat ulang halaman.");
  if (!RESULTS.includes(result)) return stay(p, reasons.result);
  if (note ? note.length < 3 || note.length > 300 : ["other_settings", "void"].includes(result)) return stay(p, result === "other_settings" ? "Tulis setelan berikutnya, 3 sampai 300 huruf." : result === "void" ? "Tulis apa yang keliru, 3 sampai 300 huruf." : reasons.note);
  return runPaper(p, f, result === "void" ? "Tes spot ditandai salah catat." : "Hasil tes spot dicatat.", { path: pathOf(f), reasons }, (db, key) => recordSpot(db, key, spot, { result: result as SpotResult, note, seen, ...photo(f) }));
}
