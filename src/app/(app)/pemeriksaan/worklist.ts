// The order and the waiting time of Antrean Dokter (PLAN.md rank 7): who can be examined now first, then whoever came first. Pure; the clock
// is the database's, read with the queue.
import type { QueueVisit } from "../../../modules/clinical/exam/exam";
import type { QUEUE_STATE } from "./labels";

export type QueueState = keyof typeof QUEUE_STATE;
export const stateOf = (v: Pick<QueueVisit, "exam_id" | "exam_state" | "intake_state">): QueueState =>
  v.exam_id ? (v.exam_state ?? "draft") : v.intake_state === "sent" ? "ready" : "waiting";

const ORDER: Record<QueueState, number> = { ready: 0, draft: 1, waiting: 2, signed: 3, unfinished: 3 };
export const queueOrder = (visits: QueueVisit[]): QueueVisit[] =>
  [...visits].sort((a, b) => ORDER[stateOf(a)] - ORDER[stateOf(b)] || Date.parse(a.checked_in_at) - Date.parse(b.checked_in_at) || a.id.localeCompare(b.id));

// Whose patients (0673). Who still goes to the doctor: today's rule for every kind of treatment, since each needs a signed examination.
export type Tab = "saya" | "bebas" | "semua";
export const needsDoctor = (v: Pick<QueueVisit, "closed" | "doctor">): boolean => !v.closed && v.doctor !== "not_needed" && v.doctor !== "done";
export const groupOf = (v: Pick<QueueVisit, "closed" | "doctor" | "doctor_id">, me: string): "saya" | "bebas" | "lain" =>
  v.doctor_id === me ? "saya" : !v.doctor_id && needsDoctor(v) ? "bebas" : "lain";
/** The tab a doctor starts in: her own patients, else the free ones, else all. */
export const defaultTab = (visits: QueueVisit[], me: string): Tab =>
  (["saya", "bebas"] as const).find((t) => visits.some((v) => !v.closed && groupOf(v, me) === t)) ?? "semua";
/** No tabs where there is nobody to share with: the only doctor of the branch reads the list, or its facility head does. */
export const tabsOf = (r: { isDoctor: boolean; alsoDoctor: boolean; me: string; doctors: readonly { id: string }[] }): Tab[] =>
  r.doctors.length === 1 && (!r.isDoctor || r.doctors[0].id === r.me) ? [] : r.isDoctor || r.alsoDoctor ? ["saya", "bebas", "semua"] : ["bebas", "semua"];
/** The doctor's own list: as queueOrder, inside each state by her hour, or by her arrival without one. */
export const mineOrder = (visits: QueueVisit[]): QueueVisit[] => {
  const at = (v: QueueVisit) => Date.parse(v.starts_at ?? v.checked_in_at);
  return [...visits].sort((a, b) => ORDER[stateOf(a)] - ORDER[stateOf(b)] || at(a) - at(b) || a.id.localeCompare(b.id));
};

// Whole minutes since check-in, for a patient the doctor has not started with; never negative.
// Whole clock minutes, as the times beside it are shown: two patients of 00.32 wait equally long.
export const waitMinutes = (checkedInAt: string, now: string): number => Math.max(0, Math.floor(Date.parse(now) / 60_000) - Math.floor(Date.parse(checkedInAt) / 60_000));
export const waitText = (min: number): string => (min < 1 ? "baru datang" : min < 60 ? `menunggu ${min} menit` : `menunggu ${Math.floor(min / 60)} jam${min % 60 ? ` ${min % 60} menit` : ""}`);
