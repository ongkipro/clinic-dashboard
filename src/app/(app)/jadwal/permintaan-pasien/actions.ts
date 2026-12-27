"use server";
// A request of a patient is finished, with the answer the patient reads on the own page (VF-3).
import { answerRequest } from "../../../../modules/crm/patient-page/links";
import { type PaperState, runPaper, stay, str, UUID } from "../../pelimpahan/run";

const reasons = { done_already: "Permintaan ini sudah diselesaikan orang lain. Muat ulang halaman.", answer: "Jawaban 3 sampai 500 huruf, atau kosongkan.", answer_needed: "Tulis jawabannya dulu. Pasien menunggu kabar apakah produknya sudah siap." };

export async function answerRequestAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [id, answer] = [str(f, "request"), str(f, "answer")];
  if (!UUID.test(id)) return stay(p, "Permintaan tidak ditemukan. Muat ulang halaman.");
  if (answer && (answer.length < 3 || answer.length > 500)) return stay(p, reasons.answer);
  return runPaper(p, f, "Permintaan selesai.", { path: "/jadwal/permintaan-pasien", reasons }, (db, key) => answerRequest(db, key, id, answer));
}
