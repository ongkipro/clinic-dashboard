"use server";
// Nilai Hasil Tahap (plan_evaluation_add, CF-8): the doctor's word about a stage and the next step. Only the doctor of the open examination saves it.
import { addEvaluation } from "../../../../modules/clinical/progress/progress";
import { RESULT, type Result } from "../../../../modules/clinical/progress/words";
import { type PaperState, runPaper, stay, str, UUID } from "../../pelimpahan/run";

const reasons = {
  stage_not_given: "Belum ada tindakan yang selesai di tahap ini.",
  plan_closed: "Rencana ini sudah ditutup. Muat ulang halaman.",
  examination_signed: "Pemeriksaan sudah ditandatangani. Nilai hasilnya di kunjungan berikutnya.",
};
export async function evaluationAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [exam, target, result, next] = ["exam", "stage", "result", "next_step"].map((k) => str(f, k));
  const [plan, stage] = target.split(".");
  if (!UUID.test(exam)) return stay(p, "Pemeriksaan tidak ditemukan. Muat ulang halaman.");
  if (!UUID.test(plan ?? "") || !/^([1-9]|1\d|20)$/.test(stage ?? "")) return stay(p, "Pilih tahap yang dinilai.");
  if (!Object.hasOwn(RESULT, result)) return stay(p, "Pilih hasilnya: membaik, tetap atau memburuk.");
  if (next.length < 3 || next.length > 500) return stay(p, "Tulis langkah berikutnya, 3 sampai 500 huruf.");
  return runPaper(p, f, "Hasil tahap disimpan.", { path: "/pemeriksaan/[visitId]", reasons }, (db, key) => addEvaluation(db, key, exam, { plan_id: plan, stage: Number(stage), result: result as Result, next_step: next }));
}
