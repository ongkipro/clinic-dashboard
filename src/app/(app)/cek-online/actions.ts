"use server";
// The call after a sign of danger and the doctor's signed answer (VF-4, 0518).
import { headers } from "next/headers";
import { getAuth } from "../../../auth/instance";
import { answerCheck, recordCheckCall } from "../../../modules/clinical/online/checks";
import { OUTCOME, type Outcome } from "../../../modules/clinical/online/words";
import { type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";
import { HREF } from "./labels";

const REASONS: Record<string, string> = {
  called_already: "Pasien ini sudah dihubungi rekan Anda. Muat ulang halaman.",
  call: "Tulis hasil teleponnya, 3 sampai 500 huruf.",
  answered_already: "Cek ini baru saja dijawab. Muat ulang halaman dan baca jawabannya dulu.",
  complaint_already: "Cek ini sudah menjadi keluhan. Lanjutkan di Keluhan.",
  online_answer: "Isian belum lengkap: balasan paling sedikit 10 huruf, dan tulis rutinitas barunya bila memilih Ubah rutinitas.",
  step_up_required: "Masukkan kode autentikator 6 digit yang masih berlaku.",
  second_factor_required: "Pasang autentikator di Profil & Keamanan sebelum menandatangani.",
};
export async function checkCallAction(p: PaperState, f: FormData): Promise<PaperState> {
  const id = str(f, "check"), result = str(f, "result");
  if (!UUID.test(id)) return stay(p, "Cek tidak ditemukan. Muat ulang halaman.");
  if (result !== "terhubung" && result !== "tidak") return stay(p, "Pilih hasil teleponnya.");
  return runPaper(p, f, result === "terhubung" ? "Telepon dicatat. Dokter tetap menjawab cek ini." : "Dicatat. Coba telepon lagi sebentar lagi.", { path: HREF, reasons: REASONS }, (db, key) => recordCheckCall(db, key, id, result === "terhubung", str(f, "note")));
}
// The time is the clinic's own clock (the branch's zone).
const OFFSET: Record<string, string> = { "Asia/Jakarta": "+07:00", "Asia/Makassar": "+08:00", "Asia/Jayapura": "+09:00" };
export async function answerCheckAction(p: PaperState, f: FormData): Promise<PaperState> {
  const id = str(f, "check"), outcome = str(f, "outcome"), url = str(f, "meeting_url"), at = str(f, "meeting_at"), seen = Number(str(f, "seen"));
  if (!UUID.test(id) || !Number.isInteger(seen)) return stay(p, "Cek tidak ditemukan. Muat ulang halaman.");
  if (!Object.hasOwn(OUTCOME, outcome)) return stay(p, "Pilih dulu apa yang pasien lakukan.");
  if (outcome === "keluhan" && !str(f, "triage")) return stay(p, "Pilih triasenya.");
  if (str(f, "reply").trim().length < 10 || (outcome === "ubah" && !str(f, "routine").trim())) return stay(p, REASONS.online_answer);
  if (url && !/^https:\/\/\S+$/.test(url)) return stay(p, "Alamat pertemuan diawali https://, tanpa spasi.");
  if (at && !url) return stay(p, "Isi alamat pertemuan, atau kosongkan jamnya.");
  if (at && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at)) return stay(p, "Jam pertemuan tidak terbaca. Pilih lagi.");
  const code = str(f, "totp_code");
  return runPaper(p, f, "Jawaban ditandatangani. Pasien membacanya di Halaman Pasien.", {
    path: `${HREF}/[id]`, reasons: REASONS,
    proof: async () => {
      if (code && !/^\d{6}$/.test(code)) return null;
      const auth = await getAuth(), h = await headers();
      return code ? auth.stepUp(h, code) : auth.freshStepUp(h, 5 * 60_000);
    },
  }, (db, key, _branch, proof) => answerCheck(db, key, id, seen, {
    outcome: outcome as Outcome, reply: str(f, "reply"), routine: str(f, "routine"), note: str(f, "note"), meeting_url: url, meeting_at: at && `${at}:00${OFFSET[str(f, "zone")] ?? "+07:00"}`,
    ...(outcome === "keluhan" ? { triage: str(f, "triage") } : {}),
  }, proof));
}
