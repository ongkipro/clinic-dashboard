// VisitTrack states for a room visit (10:70): the visit's steps as segments; a blocked step names its blocker.
import { currentStep, type StepState, type VisitStep } from "../../../components/visit-track/visit-track";
import type { Steps } from "../../../modules/treatment/treatment";

const SEGMENT = { intake: "Pendampingan", doctor: "Dokter", selection: "Pilihan", consent: "Persetujuan", payment: "Bayar", preparation: "Persiapan", treatment: "Tindakan", dispensing: "Serahkan" } as const;
const TRACK: Record<string, StepState> = { not_started: "belum", in_progress: "berjalan", done: "selesai", not_needed: "tidak_perlu", blocked: "terblokir" };
export function track(v: { steps: Steps; closed: boolean; blocker: string | null }): { states: Partial<Record<VisitStep, StepState>>; blocker?: string } {
  const states: Partial<Record<VisitStep, StepState>> = { Daftar: "selesai", Selesai: v.closed ? "selesai" : "belum" };
  for (const [k, seg] of Object.entries(SEGMENT)) states[seg] = TRACK[v.steps[k as keyof typeof SEGMENT]] ?? "belum";
  // Everything before it is done: the patient waits for the treatment, also while a prescription already waits at the pharmacy (Serahkan).
  if (states.Tindakan === "belum" && (["Dokter", "Persetujuan", "Bayar", "Persiapan"] as const).every((s) => states[s] === "selesai" || states[s] === "tidak_perlu")) states.Tindakan = "berjalan";
  const anyBlocked = Object.values(states).includes("terblokir");
  const text = v.blocker?.trim() || (anyBlocked ? "Menunggu penyelesaian kendala" : "");
  return text ? { states, blocker: text } : { states };
}
/** The step a row of Ruang names. Treatment done and no medicine waiting: only closing is left, as Hari Ini says ("Tinggal ditutup"). */
export function standsAt(v: { steps: Steps }, states: Partial<Record<VisitStep, StepState>>): VisitStep {
  const at = currentStep(states)?.step ?? "Selesai";
  return at === "Serahkan" && v.steps.treatment === "done" && v.steps.dispensing === "not_started" ? "Selesai" : at;
}
