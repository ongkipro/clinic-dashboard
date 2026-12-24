// The safety questions before a treatment (rule 126, P20): shared by the BC's intake and the doctor's sheet. A plain module: the pages, the
// actions and the client forms read it. The answers are yes, no or not known; nothing here blocks a treatment or decides one.
// Provisional until the responsible doctor sets another list (NOTES-b-clinic-1): change a list here; answers already stored keep their text.
import type { SafetyAnswers, SafetyQuestion } from "../../../modules/clinical/exam/exam";
import { ageAt } from "./labels";

export type Answer = "yes" | "no" | "unknown";
export const ANSWERS: { value: Answer; label: string }[] = [{ value: "yes", label: "Ya" }, { value: "no", label: "Tidak" }, { value: "unknown", label: "Tidak tahu" }];
export const ANSWER_LABEL: Record<Answer, string> = { yes: "Ya", no: "Tidak", unknown: "Tidak tahu" };

// ── The BC's intake: an answer is the fact's text, so every earlier reader still prints it ─────────────────────────
export const YES = "Ya";
export const NOT_KNOWN = "Tidak tahu";
export const isNotKnown = (value: string) => value.trim().toLowerCase() === NOT_KNOWN.toLowerCase();
export type Asked = "allergy" | "medication" | "pregnancy" | "change";
export const NO_TEXT: Record<Asked, string> = { allergy: "Tidak ada alergi", medication: "Tidak", pregnancy: "Tidak", change: "Tidak ada perubahan" };
export const INTAKE_QUESTION: Record<Asked, { ask: string; detail: string }> = {
  allergy: { ask: "Punya alergi?", detail: "Tulis alergi (obat, makanan, bahan)" },
  medication: { ask: "Sedang memakai obat?", detail: "Tulis nama obatnya" },
  pregnancy: { ask: "Hamil atau menyusui?", detail: "Contoh: hamil 3 bulan (boleh kosong)" },
  change: { ask: "Ada perubahan sejak kunjungan terakhir?", detail: "Tulis yang berubah" },
};
export function answerOf(kind: Asked, value: string | undefined): Answer | "" {
  if (!value) return "";
  return value === NO_TEXT[kind] ? "no" : isNotKnown(value) ? "unknown" : "yes";
}
// Child-bearing age as the Ministry of Health counts it in its programmes: 15 to 49 years. An unknown age is asked.
const CHILD_BEARING = { from: 15, to: 49 };
export function asksPregnancy(p: { sex: string; birthDate: string | null }, on: string): boolean {
  if (p.sex !== "female") return false;
  const age = ageAt(p.birthDate, on);
  return age === null || (age >= CHILD_BEARING.from && age <= CHILD_BEARING.to);
}
// Before an ordinary facial two short questions; before anything else, a walk-in without a booked service included, the three.
export function intakeQuestions(x: { category: string | null; sex: string; birthDate: string | null; on: string; before: boolean }): Asked[] {
  if (x.category === "facial") return x.before ? ["allergy", "change"] : ["allergy"];
  return ["allergy", "medication", ...(asksPregnancy(x, x.on) ? ["pregnancy" as const] : [])];
}

// ── The doctor's own questions ─────────────────────────────────────────────────────────────────────────────────────
export const DOCTOR_QUESTION: Record<SafetyQuestion, string> = {
  allergy: "Punya alergi?", medication: "Sedang memakai obat?", pregnancy: "Hamil atau menyusui?",
  isotretinoin: "Minum isotretinoin sekarang atau baru berhenti?", blood_thinner: "Memakai pengencer darah?", thick_scar: "Pernah punya bekas luka menebal atau keloid?",
  cold_sore: "Pernah herpes di bibir?", infection: "Ada infeksi atau luka di area tindakan?",
};
// Peel, laser, needles and threads.
const STRONG = new Set(["peeling_chemical", "laser_ablative", "laser_non_ablative", "microneedling", "injection", "filler", "toxin", "threads"]);
// `intake`: the kinds the sent intake holds (new, or confirmed from an earlier visit); null when none was sent.
export function doctorQuestions(x: { intake: string[] | null; booked: string | null; planned: (string | null | undefined)[]; sex: string; birthDate: string | null; on: string; answered: SafetyAnswers }): SafetyQuestion[] {
  const three: SafetyQuestion[] = ["allergy", "medication", ...(asksPregnancy(x, x.on) ? ["pregnancy" as const] : [])];
  // The BC asks medicines and pregnancy before anything but a facial. A facial that becomes a medical treatment leaves them to the doctor.
  const medical = x.booked === "facial" && x.planned.some((c) => !!c && c !== "facial" && c !== "consultation");
  const base = x.intake === null ? three : medical ? three.filter((q) => !x.intake!.includes(q)) : [];
  const strong: SafetyQuestion[] = [x.booked, ...x.planned].some((c) => !!c && STRONG.has(c)) ? ["isotretinoin", "blood_thinner", "thick_scar", "cold_sore", "infection"] : [];
  const kept = (Object.keys(DOCTOR_QUESTION) as SafetyQuestion[]).filter((q) => x.answered[q]);
  const all = new Set([...base, ...strong, ...kept]);
  return (Object.keys(DOCTOR_QUESTION) as SafetyQuestion[]).filter((q) => all.has(q));
}
