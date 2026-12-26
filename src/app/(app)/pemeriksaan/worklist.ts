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

// Whole minutes since check-in, for a patient the doctor has not started with; never negative.
// Whole clock minutes, as the times beside it are shown: two patients of 00.32 wait equally long.
export const waitMinutes = (checkedInAt: string, now: string): number => Math.max(0, Math.floor(Date.parse(now) / 60_000) - Math.floor(Date.parse(checkedInAt) / 60_000));
export const waitText = (min: number): string => (min < 1 ? "baru datang" : min < 60 ? `menunggu ${min} menit` : `menunggu ${Math.floor(min / 60)} jam${min % 60 ? ` ${min % 60} menit` : ""}`);
