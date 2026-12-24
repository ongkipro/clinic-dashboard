"use server";
// Another doctor for an unsigned examination, or its close as unfinished (rule 110), and the doctor's safety questions (rule 126); P20. The database
// decides who may and on which state; `from` is the doctor the page showed, so of two doctors at once one gets it and the other reloads.
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { getAuth } from "../../../../auth/instance";
import { closeUnfinished, handOverExam, SAFETY_QUESTIONS, type SafetyAnswers, saveAnswers, takeOverExam } from "../../../../modules/clinical/exam/exam";
import { act, type Answer, refuse, text, UUID } from "../action-context";
import { STALE_VERSION } from "../labels";
import { ANSWER_LABEL, DOCTOR_QUESTION } from "../safety";

const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat melakukan ini pada pemeriksaan ini.",
  ERR_NOT_FOUND: "Pemeriksaan tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: STALE_VERSION,
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Belum bisa disimpan: klinik belum dibuka atau layanannya sedang dihentikan. Hubungi Owner.",
  ERR_IDEMPOTENCY_CONFLICT: "Permintaan ini sudah dikirim dengan isi lain. Muat ulang halaman.",
  stale_version: "Dokter pemeriksanya sudah berganti sejak halaman ini dibuka. Muat ulang halaman.",
  examination_signed: "Pemeriksaan ini sudah ditandatangani, jadi tidak dapat dipindahkan.",
  examination_unfinished: "Pemeriksaan ini sudah ditutup sebagai tidak diselesaikan.",
  visit_closed: "Kunjungan sudah ditutup, jadi pemeriksaan tidak dapat dipindahkan lagi.",
  visit_open: "Kunjungan masih berjalan. Pindahkan pemeriksaan ke dokter lain.",
  already_yours: "Pemeriksaan ini sudah atas nama Anda.",
  no_valid_licence: "Dokter ini belum punya STR dan SIP yang terverifikasi dan berlaku di cabang ini.",
  doctor: "Pilih dokter penggantinya.",
  reason: "Tulis alasannya, 3 sampai 300 huruf.",
  contact_note: "Tulis bagaimana dokter pertama sudah dihubungi, 3 sampai 300 huruf.",
  step_up_required: "Masukkan kode autentikator 6 digit yang masih berlaku.",
  second_factor_required: "Pasang autentikator di Profil & Keamanan lebih dulu.",
  own_draft: "Ini pemeriksaan Anda sendiri. Lengkapi dan tanda tangani sebagai Dokter.",
  answers_changed: "Jawaban ini sudah diubah sejak halaman ini dibuka. Muat ulang halaman, lalu periksa lagi.",
  allergy: "Tulis nama alerginya di keterangan, 2 sampai 200 huruf.",
};
function show(visit: string) {
  revalidatePath(`/pemeriksaan/${visit}`);
  revalidatePath("/pemeriksaan");
}

// One form component stands for the three moves, so its answer stays on the page after the move changed who may do what.
export async function moveAction(p: Answer, f: FormData): Promise<Answer> {
  const visit = text(f, "visit");
  const exam = text(f, "exam");
  const from = text(f, "from");
  if (![visit, exam, from].every((x) => UUID.test(x))) return refuse(p, COPY.ERR_NOT_FOUND);
  const reason = text(f, "reason");
  const move = text(f, "move");
  let r: Answer;
  if (move === "give") {
    const to = text(f, "to");
    if (!UUID.test(to)) return refuse(p, COPY.doctor);
    if (reason.length < 3) return refuse(p, COPY.reason);
    r = await act(p, f, () => "Pemeriksaan dipindahkan. Kedua dokter diberi tahu.", COPY, (db, key) => handOverExam(db, key, exam, from, to, reason));
  } else if (move === "take") {
    const note = text(f, "contact_note");
    if (reason.length < 3) return refuse(p, COPY.reason);
    if (note.length < 3) return refuse(p, COPY.contact_note);
    r = await act(p, f, () => "Pemeriksaan sekarang atas nama Anda. Periksa pasien kembali dan tulis temuan Anda sendiri.", COPY, (db, key) => takeOverExam(db, key, exam, from, reason, note));
  } else if (move === "end") {
    if (reason.length < 3) return refuse(p, "Tulis catatannya, 3 sampai 1000 huruf.");
    const code = text(f, "totp_code");
    if (code && !/^\d{6}$/.test(code)) return refuse(p, COPY.step_up_required);
    const h = await headers();
    const auth = await getAuth();
    const proof = code ? await auth.stepUp(h, code) : await auth.freshStepUp(h, 5 * 60_000); // as signing
    if (!proof) return refuse(p, COPY.step_up_required);
    r = await act(p, f, () => "Pemeriksaan ditutup sebagai tidak diselesaikan.", { ...COPY, reason: "Tulis catatannya, 3 sampai 1000 huruf." }, (db, key) => closeUnfinished(db, key, exam, from, reason, proof));
  } else return refuse(p, COPY.ERR_INVALID_INPUT);
  if (r.ok) show(visit);
  return r;
}

export async function answersAction(p: Answer, f: FormData): Promise<Answer> {
  const visit = text(f, "visit");
  const exam = text(f, "exam");
  if (!UUID.test(visit) || !UUID.test(exam)) return refuse(p, COPY.ERR_NOT_FOUND);
  const answers: SafetyAnswers = {};
  for (const q of SAFETY_QUESTIONS) {
    const a = text(f, `a_${q}`);
    if (!Object.hasOwn(ANSWER_LABEL, a)) continue;
    const note = a === "yes" ? text(f, `note_${q}`) : "";
    if (note.length > 200) return refuse(p, `${DOCTOR_QUESTION[q]} Keterangan paling banyak 200 huruf.`);
    if (q === "allergy" && a === "yes" && note.length < 2) return refuse(p, COPY.allergy);
    const last = q === "isotretinoin" && a === "yes" ? text(f, "last_isotretinoin") : "";
    if (last && !/^\d{4}-\d{2}-\d{2}$/.test(last)) return refuse(p, "Pilih tanggal terakhir minum isotretinoin, atau kosongkan.");
    answers[q] = { a: a as keyof typeof ANSWER_LABEL, ...(note ? { note } : {}), ...(last ? { last } : {}) };
  }
  if (Object.keys(answers).length === 0) return refuse(p, "Belum ada jawaban yang dipilih.");
  let shown: SafetyAnswers | null = null;
  try {
    shown = JSON.parse(text(f, "shown")) as SafetyAnswers;
  } catch { /* refused below */ }
  if (!shown || typeof shown !== "object" || Array.isArray(shown)) return refuse(p, COPY.answers_changed);
  const r = await act(p, f, () => "Jawaban tersimpan.", { ...COPY, last: "Tanggal terakhir minum isotretinoin tidak boleh setelah hari ini." }, (db, key) => saveAnswers(db, key, exam, answers, shown));
  if (r.ok) show(visit);
  return r;
}
