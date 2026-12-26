"use server";
// Ubah Rutinitas (patient_routine_save) and "Masih dipakai?" at the intake (routine_check_save), CF-7. The database decides who may change which line.
import { type LineInput, saveRoutine, saveRoutineCheck } from "../../../../modules/clinical/routine/routine";
import { EVERY, STILL } from "../../../../modules/clinical/routine/words";
import { type PaperState, runPaper, stay, str, UUID } from "../../pelimpahan/run";

const reasons = {
  routine_changed: "Rutinitas sudah berubah di layar lain. Muat ulang halaman, lalu ubah lagi.",
  medicine_doctor_only: "Obat hanya diubah dokter. BC mengubah kosmetik dan produk milik pasien.",
  product_stopped: "Salah satu produk sudah ditarik, tidak dipakai lagi atau lewat masa pakainya. Ganti atau hapus barisnya.",
  routine_same: "Belum ada yang berubah.",
  visit_closed: "Kunjungan ini sudah selesai.",
  answers: "Jawab paling sedikit satu produk.",
};
function linesFrom(text: string): { lines: LineInput[] } | { error: string } {
  let rows: unknown;
  try { rows = JSON.parse(text); } catch { rows = null; }
  if (!Array.isArray(rows)) return { error: "Muat ulang halaman, lalu coba lagi." };
  if (rows.length > 30) return { error: "Paling banyak 30 produk." };
  const lines: LineInput[] = [];
  for (const [i, row] of rows.entries()) {
    const r = (row ?? {}) as Record<string, unknown>;
    const s = (k: string) => (typeof r[k] === "string" ? (r[k] as string).trim() : "");
    const no = `Produk ${i + 1}`;
    if (!UUID.test(s("id")) || !Object.hasOwn(EVERY, s("every"))) return { error: "Muat ulang halaman, lalu coba lagi." };
    if (!UUID.test(s("stock_item_id")) && (s("name").length < 2 || s("name").length > 120)) return { error: `${no}: tulis nama produknya.` };
    if (r.morning !== true && r.evening !== true) return { error: `${no}: pilih pagi, malam atau keduanya.` };
    if (s("use").length < 2 || s("use").length > 200) return { error: `${no}: tulis cara pakainya.` };
    if (s("from_on") && !/^\d{4}-\d{2}-\d{2}$/.test(s("from_on"))) return { error: `${no}: periksa tanggal mulainya.` };
    if (s("stop_days") && !/^([1-9]|[1-5]\d|60)$/.test(s("stop_days"))) return { error: `${no}: berhenti sebelum tindakan diisi 1 sampai 60 hari.` };
    lines.push({
      id: s("id"), morning: r.morning === true, evening: r.evening === true, use: s("use"), every: s("every"),
      ...(UUID.test(s("stock_item_id")) ? { stock_item_id: s("stock_item_id") } : { name: s("name"), medicine: r.medicine === true }),
      ...(s("from_on") ? { from_on: s("from_on") } : {}), ...(s("stop_days") ? { stop_days: Number(s("stop_days")) } : {}),
    });
  }
  return { lines };
}
export async function routineAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [patient, seen, note] = ["patient", "seen", "note"].map((k) => str(f, k));
  if (!UUID.test(patient) || !/^\d{1,6}$/.test(seen)) return stay(p, "Pasien tidak ditemukan. Muat ulang halaman.");
  const r = linesFrom(str(f, "lines"));
  if ("error" in r) return stay(p, r.error);
  if (note && (note.length < 3 || note.length > 300)) return stay(p, "Catatan 3 sampai 300 huruf.");
  return runPaper(p, f, "Rutinitas disimpan.", { path: str(f, "from") === "exam" ? "/pemeriksaan/[visitId]" : "/pasien/[id]", reasons }, (db, key) => saveRoutine(db, key, patient, Number(seen), r.lines, note || undefined));
}

export async function routineCheckAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [visit, version] = [str(f, "visit"), str(f, "version")];
  if (!UUID.test(visit) || !/^\d{1,6}$/.test(version)) return stay(p, "Kunjungan tidak ditemukan. Muat ulang halaman.");
  const answers = Object.fromEntries([...f.entries()].flatMap(([k, v]) => (k.startsWith("still_") && typeof v === "string" && Object.hasOwn(STILL, v) ? [[k.slice(6), v]] : [])));
  if (Object.keys(answers).length === 0) return stay(p, reasons.answers);
  return runPaper(p, f, "Jawaban pasien disimpan.", { path: "/pendampingan/[visitId]", reasons }, (db, key) => saveRoutineCheck(db, key, visit, Number(version), answers));
}
