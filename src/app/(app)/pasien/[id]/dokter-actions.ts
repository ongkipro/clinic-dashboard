"use server";
// Dokter utama (patient_main_doctor_set, CF-9): set, change or take away. An empty choice takes it away.
import { setMainDoctor } from "../../../../modules/clinical/doctors/doctors";
import { type PaperState, runPaper, stay, str, UUID } from "../../pelimpahan/run";

const reasons = {
  doctor_changed: "Dokter utama sudah diubah di layar lain. Muat ulang halaman.",
  doctor_same: "Dokter itu sudah menjadi dokter utama.",
  not_a_doctor_here: "Dokter itu tidak lagi bertugas di cabang ini. Pilih yang lain.",
};
export async function mainDoctorAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [patient, doctor, seen, why] = ["patient", "doctor", "seen", "why"].map((k) => str(f, k));
  if (!UUID.test(patient) || (seen && !UUID.test(seen))) return stay(p, "Pasien tidak ditemukan. Muat ulang halaman.");
  if (doctor !== "none" && !UUID.test(doctor)) return stay(p, "Pilih dokternya.");
  if (why !== "wish" && why !== "plan") return stay(p, "Pilih alasannya.");
  const gone = doctor === "none";
  return runPaper(p, f, gone ? "Dokter utama dihapus." : "Dokter utama disimpan.", { path: "/pasien/[id]", reasons }, (db, key) => setMainDoctor(db, key, patient, gone ? null : doctor, why, seen || null));
}
