"use server";
// Another doctor for an unsigned examination, or its close as unfinished (rule 110); P20. The database
// decides who may and on which state; `from` is the doctor the page showed, so of two doctors at once one gets it and the other reloads.
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { getAuth } from "../../../../auth/instance";
import type { StepUp } from "../../../../auth/server";
import { closeUnfinished, handOverExam, takeOverExam } from "../../../../modules/clinical/exam/exam";
import { act, type Answer, refuse, text, UUID } from "../action-context";
import { STALE_VERSION } from "../labels";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";

const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat melakukan ini pada pemeriksaan ini.",
  ERR_NOT_FOUND: "Pemeriksaan tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: STALE_VERSION,
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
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
    let proof: StepUp | null = null;
    r = await act(p, f, () => "Pemeriksaan ditutup sebagai tidak diselesaikan.", { ...COPY, reason: "Tulis catatannya, 3 sampai 1000 huruf." }, (db, key) => closeUnfinished(db, key, exam, from, reason, proof!), async () => {
      const h = await headers();
      const auth = await getAuth();
      proof = code ? await auth.stepUp(h, code) : await auth.freshStepUp(h, 5 * 60_000); // as signing
      return proof ? null : COPY.step_up_required;
    });
  } else return refuse(p, COPY.ERR_INVALID_INPUT);
  if (r.ok) show(visit);
  return r;
}
