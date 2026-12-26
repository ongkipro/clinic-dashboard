"use server";
// Mark or unmark care without a bill (P06, 0259). The database decides who may, and that the complaint or the incident is this patient's at this branch.
import { type FreeCause, markFreeCare, withdrawFreeCare } from "../../../modules/treatment/free-care";
import { type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";

const reasons: Record<string, string> = {
  already_free: "Tindakan ini sudah ditandai tanpa tagihan. Muat ulang halaman.", already_started: "Tindakan sudah dimulai, jadi tandanya tidak bisa diubah.",
  already_billed: "Tindakan ini sudah ditagih, di kunjungan ini atau kunjungan lain. Minta kasir membatalkan tagihannya atau mengembalikan uangnya dulu.", session_reserved: "Tindakan ini memakai sesi paket. Minta kasir melepas sesinya dulu.",
  nothing_left: "Semua jumlah tindakan ini sudah diberikan, sedang berjalan, atau sudah ditandai tanpa tagihan di kunjungan lain. Bila perlu tindakan lagi, ajukan Tindakan Tambahan.",
  visit_closed: "Kunjungan sudah ditutup.", "complaint not found": "Keluhan atau insiden itu tidak ditemukan untuk pasien ini di cabang ini. Muat ulang halaman.",
  "treatment not found": "Tindakan tidak ditemukan di kunjungan ini. Muat ulang halaman.", "free care not found": "Tandanya sudah dicabut. Muat ulang halaman.",
};
const ids = (f: FormData) => [str(f, "visit"), str(f, "item")] as const;
export async function markFreeCareAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [visit, item] = ids(f);
  const [kind, id = ""] = str(f, "cause").split(":");
  if (!UUID.test(visit) || !UUID.test(item)) return stay(p, reasons["treatment not found"]);
  if (!UUID.test(id) || (kind !== "complaint" && kind !== "incident")) return stay(p, "Pilih keluhan atau insidennya.");
  const cause: FreeCause = kind === "complaint" ? { complaintId: id } : { incidentId: id };
  return runPaper(p, f, "Ditandai tanpa tagihan. Kasir tidak menagih tindakan ini.", { path: "/ruang/[visitId]", reasons }, (db, key) => markFreeCare(db, key, visit, item, cause));
}
export async function withdrawFreeCareAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [visit, item] = ids(f);
  if (!UUID.test(visit) || !UUID.test(item)) return stay(p, reasons["treatment not found"]);
  return runPaper(p, f, "Tanda dicabut. Tindakan ini kembali ditagih.", { path: "/ruang/[visitId]", reasons }, (db, key) => withdrawFreeCare(db, key, visit, item));
}
