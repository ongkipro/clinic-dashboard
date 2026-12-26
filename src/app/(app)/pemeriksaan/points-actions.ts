"use server";
// Titik Tindakan of the plan: every point in one save (marks_save), if wished its names and places kept as a pattern in the same transaction, and taking an
// own pattern away. The database decides authority: only the doctor of the open draft, and only the maker of a pattern.
import { removePattern, saveMarks, savePattern, type PlanPoint } from "../../../modules/clinical/exam/patterns";
import { type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";
import { pointRows } from "./point-rows";

const o = {
  path: "/pemeriksaan/[visitId]",
  reasons: {
    points_changed: "Titik tindakan sudah berubah di layar lain. Muat ulang halaman, lalu isi lagi.",
    points: "Tambahkan paling sedikit satu titik.",
    pattern_name: "Nama pola 3 sampai 80 huruf.",
    pattern_name_taken: "Nama pola ini sudah dipakai. Titik belum disimpan. Pakai nama lain atau kosongkan nama polanya.",
  },
};
export async function planPointsAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [exam, name] = [str(f, "exam"), str(f, "pattern_name")];
  const seen = str(f, "seen").split(",").filter(Boolean);
  if (!UUID.test(exam) || !seen.every((s) => UUID.test(s))) return stay(p, "Pemeriksaan tidak ditemukan. Muat ulang halaman.");
  const r = pointRows(str(f, "points"));
  if ("error" in r) return stay(p, r.error);
  if (r.points.length === 0 && (seen.length === 0 || name)) return stay(p, o.reasons.points);
  if (name && (name.length < 3 || name.length > 80)) return stay(p, o.reasons.pattern_name);
  const points = r.points.map(({ item, ...x }) => ({ ...x, ...(item ? { catalog_version_id: item } : {}) })) as PlanPoint[];
  return runPaper(p, f, name ? "Titik dan pola disimpan." : "Titik disimpan.", o, async (db, key) => {
    await saveMarks(db, key, exam, seen, points);
    if (name) await savePattern(db, key, name, points.map(({ template, x, y, label }) => ({ template, x, y, label })));
  });
}

export async function patternRemoveAction(p: PaperState, f: FormData): Promise<PaperState> {
  const pattern = str(f, "pattern");
  if (!UUID.test(pattern)) return stay(p, "Pola tidak ditemukan. Muat ulang halaman.");
  return runPaper(p, f, "Pola dihapus.", { ...o, reasons: {} }, (db, key) => removePattern(db, key, pattern));
}
