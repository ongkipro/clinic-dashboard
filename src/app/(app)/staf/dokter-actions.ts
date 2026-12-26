"use server";
// The plans of a doctor who left (CF-9): one new doctor for all chosen plans, and the tick that a patient was told.
import { givePlans, toldPatient } from "../../../modules/clinical/doctors/doctors";
import { type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";

const path = "/staf/[id]/pekerjaan";
export async function givePlansAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [staff, branch, doctor] = ["staff", "branch", "doctor"].map((k) => str(f, k));
  const plans = [...new Set(f.getAll("plan").filter((x): x is string => typeof x === "string"))];
  if (!UUID.test(staff) || !UUID.test(branch) || !plans.every((x) => UUID.test(x))) return stay(p, "Daftar tidak ditemukan. Muat ulang halaman.");
  if (plans.length === 0) return stay(p, "Pilih paling sedikit satu rencana.");
  if (plans.length > 500) return stay(p, "Pilih paling banyak 500 rencana sekali simpan.");
  if (!UUID.test(doctor)) return stay(p, "Pilih dokter penggantinya.");
  return runPaper(p, f, `${plans.length} rencana dialihkan. Kabari pasiennya di daftar berikut.`, { path, reasons: {
    plan_given: "Salah satu rencana sudah dialihkan. Muat ulang halaman.",
    not_a_doctor_here: "Dokter itu tidak lagi bertugas di cabang ini. Pilih yang lain.",
  } }, (db, key) => givePlans(db, key, staff, branch, plans, doctor));
}
export async function toldAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [staff, branch, patient] = ["staff", "branch", "patient"].map((k) => str(f, k));
  if (![staff, branch, patient].every((x) => UUID.test(x))) return stay(p, "Pasien tidak ditemukan. Muat ulang halaman.");
  return runPaper(p, f, "Dicatat, pasien sudah dikabari.", { path, reasons: { already_told: "Pasien ini sudah dicatat dikabari." } }, (db, key) => toldPatient(db, key, staff, branch, patient));
}
