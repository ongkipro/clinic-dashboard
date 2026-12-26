// The doctor's safety answers as the examination form posts them (a_<question>, note_<question>, last_isotretinoin, answers_shown), and what of them is new.
import { SAFETY_QUESTIONS, type SafetyAnswers } from "../../../modules/clinical/exam/exam";
import { ANSWER_LABEL, DOCTOR_QUESTION } from "./safety";

export const ANSWERS_COPY: Record<string, string> = {
  answers_changed: "Jawaban ini sudah diubah sejak halaman ini dibuka. Muat ulang halaman, lalu periksa lagi.",
  allergy: "Tulis nama alerginya di keterangan, 2 sampai 200 huruf.",
  last: "Tanggal terakhir minum isotretinoin tidak boleh setelah hari ini.",
};
const text = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const same = (a: SafetyAnswers[keyof SafetyAnswers], b: SafetyAnswers[keyof SafetyAnswers]) => a?.a === b?.a && (a?.note ?? "") === (b?.note ?? "") && (a?.last ?? "") === (b?.last ?? "");

/** `answers`: only the ones that differ from what the page showed (`shown`), so an answer nobody touched is never written again. */
export function readAnswers(f: FormData): { answers: SafetyAnswers; shown: SafetyAnswers } | { error: string } {
  const posted: SafetyAnswers = {};
  for (const q of SAFETY_QUESTIONS) {
    const a = text(f, `a_${q}`);
    if (!Object.hasOwn(ANSWER_LABEL, a)) continue;
    const note = a === "yes" ? text(f, `note_${q}`) : "";
    if (note.length > 200) return { error: `${DOCTOR_QUESTION[q]} Keterangan paling banyak 200 huruf.` };
    if (q === "allergy" && a === "yes" && note.length < 2) return { error: ANSWERS_COPY.allergy };
    const last = q === "isotretinoin" && a === "yes" ? text(f, "last_isotretinoin") : "";
    if (last && !/^\d{4}-\d{2}-\d{2}$/.test(last)) return { error: "Pilih tanggal terakhir minum isotretinoin, atau kosongkan." };
    posted[q] = { a: a as keyof typeof ANSWER_LABEL, ...(note ? { note } : {}), ...(last ? { last } : {}) };
  }
  if (Object.keys(posted).length === 0) return { answers: {}, shown: {} };
  let shown: SafetyAnswers | null = null;
  try {
    shown = JSON.parse(text(f, "answers_shown")) as SafetyAnswers;
  } catch { /* refused below */ }
  if (!shown || typeof shown !== "object" || Array.isArray(shown)) return { error: ANSWERS_COPY.answers_changed };
  const was = shown;
  return { answers: Object.fromEntries(Object.entries(posted).filter(([q, x]) => !same(x, was[q as keyof SafetyAnswers]))), shown };
}
