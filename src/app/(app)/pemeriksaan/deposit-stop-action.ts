"use server";
import { stopVisit, withdrawStop } from "../../../modules/cashier/deposits/outcomes";
import { type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";

const reasons: Record<string, string> = {
  deposit_on_bill: "Layanan ini sudah ditagih. Kasir mengajukan refund dari tagihannya.", deposit_decided: "Alasannya sudah tercatat. Muat ulang halaman.",
  stop_not_open: "Catatan ini sudah dipastikan atau ditarik. Muat ulang halaman.",
  "deposit not found": "Kunjungan ini tidak punya DP. Muat ulang halaman.",
};
export async function doctorStopAction(p: PaperState, f: FormData): Promise<PaperState> {
  const visit = str(f, "visit"), cause = str(f, "cause");
  if (!UUID.test(visit)) return stay(p, "Kunjungan tidak ditemukan. Muat ulang halaman.");
  if (cause !== "doctor" && cause !== "declined") return stay(p, "Pilih alasannya.");
  return runPaper(p, f, "Alasan tersimpan. Kasir menanyakan pilihan pasien.", { path: "/pemeriksaan/[visitId]", reasons }, (db, key) => stopVisit(db, key, visit, cause));
}
/** The doctor does not agree with what the cashier recorded: the booked treatment goes on. */
export async function doctorWithdrawAction(p: PaperState, f: FormData): Promise<PaperState> {
  const visit = str(f, "visit");
  if (!UUID.test(visit)) return stay(p, "Kunjungan tidak ditemukan. Muat ulang halaman.");
  return runPaper(p, f, "Catatan kasir ditarik.", { path: "/pemeriksaan/[visitId]", reasons }, (db, key) => withdrawStop(db, key, visit));
}
