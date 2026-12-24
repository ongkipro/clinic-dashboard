"use server";
// The patient was here on another visit that day (rulebook 7, 0262): close the booking as came and not served, or, by a manager with a reason, as a no-show.
import { closeVisited } from "../../../modules/cashier/deposits/outcomes";
import { type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";

const reasons: Record<string, string> = {
  manager_settles: "Hanya manajer cabang atau owner yang dapat memutuskan ini.", reason: "Tulis alasannya, minimal 3 huruf.",
  not_visited: "Tidak ada kunjungan dengan pelayanan pada hari itu. Pakai Tandai Tidak Datang.", not_scheduled: "Janji ini sudah tidak terjadwal. Muat ulang halaman.",
  before_no_show_time: "Belum bisa ditutup: tunggu sampai lewat jam janji.", ERR_NOT_FOUND: "Janji tidak ditemukan. Muat ulang halaman.",
};
export async function visitedAction(p: PaperState, f: FormData): Promise<PaperState> {
  const id = str(f, "id"), outcome = str(f, "outcome"), reason = str(f, "reason");
  if (!UUID.test(id)) return stay(p, reasons.ERR_NOT_FOUND);
  if (outcome !== "balance" && outcome !== "forfeit") return stay(p, "Pilih yang terjadi pada DP.");
  if ((reason.length < 3 && (reason || outcome === "forfeit")) || reason.length > 500) return stay(p, reasons.reason);
  return runPaper(p, f, "Janji ditutup.", { path: "/jadwal/[id]", reasons }, (db, key) => closeVisited(db, key, id, outcome, reason || undefined));
}
