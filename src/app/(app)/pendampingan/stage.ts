// Where a patient of Pendampingan stands for the Beauty Consultant: one state per visit, so the counts of the filter add up to "Semua" and the badge
// says the word of the filter it is under. What the BC has to do comes first. Pure.
import { type QueueVisit, notStarted } from "../../../modules/clinical/intake/intake";

export type Stage = "belum" | "draf" | "diskusi" | "terkirim" | "selesai";
type V = Pick<QueueVisit, "id" | "intakeState" | "doctor" | "closed">;
/** `choosing`: the visits whose plan still has something to talk over (waitingForChoice); null when that could not be read. */
export function stageOf(v: V, choosing: ReadonlySet<string> | null): Stage {
  if (notStarted(v)) return "belum";
  if (v.doctor === "done" || v.doctor === "not_needed") return choosing?.has(v.id) ? "diskusi" : "selesai";
  return v.intakeState === "draft" && v.doctor !== "in_progress" ? "draf" : "terkirim";
}
const ORDER: Record<Stage, number> = { diskusi: 0, draf: 1, belum: 2, terkirim: 3, selesai: 4 };
/** The BC's own work first; within a state the reader's order (first come, first served). */
export const stageOrder = <T extends V>(visits: readonly T[], choosing: ReadonlySet<string> | null): T[] =>
  visits.map((v, i) => ({ v, i })).sort((a, b) => ORDER[stageOf(a.v, choosing)] - ORDER[stageOf(b.v, choosing)] || a.i - b.i).map((x) => x.v);
