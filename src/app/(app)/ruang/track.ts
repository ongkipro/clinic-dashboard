// VisitTrack states for a room visit (10:70): the visit's steps as segments; a blocked step names its blocker.
import { currentStep, type StepState, VISIT_STEPS, type VisitStep } from "../../../components/visit-track/visit-track";
import type { Steps } from "../../../modules/treatment/treatment";

const SEGMENT = { intake: "Pendampingan", doctor: "Dokter", selection: "Pilihan", consent: "Persetujuan", payment: "Bayar", preparation: "Persiapan", treatment: "Tindakan", dispensing: "Serahkan" } as const;
const TRACK: Record<string, StepState> = { not_started: "belum", in_progress: "berjalan", done: "selesai", not_needed: "tidak_perlu", blocked: "terblokir" };
type States = Partial<Record<VisitStep, StepState>>;
// The step a start still waits for, by its blocker, so the track and "Belum siap: ..." of a row name the same thing.
const WAITS_AT: Record<string, VisitStep> = {
  examination_unsigned: "Dokter", contraindication_unresolved: "Dokter", selection_missing: "Pilihan", consent_missing: "Persetujuan", consent_mismatch: "Persetujuan",
  payment_unpaid: "Bayar", refund_pending: "Bayar", refunded: "Bayar",
};
const passed = (s?: StepState) => s === "selesai" || s === "tidak_perlu";
// Where the patient is for the room: the steps write themselves independently (materials that need no preparing are done before the bill, a
// prescription waits at the pharmacy before the treatment began), the patient stands at one of them.
function standsAt(states: States, codes: readonly string[], ready: boolean): VisitStep {
  if (states.Selesai === "selesai") return "Selesai";
  const blocked = VISIT_STEPS.find((s) => states[s] === "terblokir");
  if (blocked) return blocked;
  if (passed(states.Tindakan)) return states.Serahkan === "berjalan" ? "Serahkan" : "Selesai"; // only closing is left, as Hari Ini says ("Tinggal ditutup")
  if (states.Tindakan === "berjalan") return "Tindakan";
  if (states.Dokter === "belum" && !passed(states.Pendampingan)) return "Pendampingan";
  // A treatment that may start now waits for no choice, consent or bill of this visit: it was paid on an earlier one (0622), or is a session of a package.
  if (ready) return passed(states.Persiapan) || !passed(states.Bayar) ? "Tindakan" : "Persiapan";
  const waits = codes.map((c) => WAITS_AT[c]).filter((s) => !!s).sort((a, b) => VISIT_STEPS.indexOf(a) - VISIT_STEPS.indexOf(b));
  return waits[0] ?? (["Dokter", "Pilihan", "Persetujuan", "Bayar", "Persiapan"] as const).find((s) => !passed(states[s])) ?? "Tindakan";
}
/** `codes`: what the start of the treatments still waits for (record-text.ts withChoice), when nothing runs and a treatment still waits; `ready`: one of them may start now; `more`: an earlier treatment finished (visits.treatment = 'done') while another unstarted treatment still waits. One step is under way, the one named by `at`. */
export function track(v: { steps: Steps; closed: boolean; blocker: string | null }, codes: readonly string[] = [], ready = false, more = false): { states: States; at: VisitStep; blocker?: string } {
  const states: States = { Daftar: "selesai", Selesai: v.closed ? "selesai" : "belum" };
  for (const [k, seg] of Object.entries(SEGMENT)) states[seg] = TRACK[v.steps[k as keyof typeof SEGMENT]] ?? "belum";
  if (more && states.Tindakan === "selesai") states.Tindakan = "belum";
  const at = v.closed ? currentStep(states)?.step ?? "Selesai" : standsAt(states, codes, ready);
  if (!v.closed) for (const s of VISIT_STEPS) if (s !== "Selesai" && states[s] !== "terblokir") states[s] = s === at ? "berjalan" : states[s] === "berjalan" ? "belum" : states[s];
  // Only closing is left: that step is under way, and nothing waits at the pharmacy.
  if (!v.closed && at === "Selesai") { states.Selesai = "berjalan"; if (states.Serahkan === "belum") states.Serahkan = "tidak_perlu"; }
  const anyBlocked = Object.values(states).includes("terblokir");
  const text = v.blocker?.trim() || (anyBlocked ? "Menunggu penyelesaian kendala" : "");
  return text ? { states, at, blocker: text } : { states, at };
}
