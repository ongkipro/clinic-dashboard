// The order of Ruang Tindakan and its next patient (PLAN.md rank 7): someone who is in the clinic, never a booking. From today's room list: an open visit with
// no treatment started. Who can start now comes first, by the room's own start rule (treatment_waits), then who still waits for something; the
// earliest arrival first within each. Pure.
import type { RoomVisit, Waits } from "../../../modules/treatment/treatment";
import { withChoice } from "./record-text";

export const isWaiting = (v: RoomVisit): boolean => !v.closed && v.items.length > 0 && v.items.every((i) => i.execution === null);
// `waits` null: it could not be read, so nobody is called ready and the arrival decides.
// The patient refuses what is left (0248: a refused item speaks for the visit only when nothing else waits): nobody to call in.
const refused = (v: RoomVisit, waits: Waits | null): boolean => !!waits?.get(v.visit_id)?.includes("consent_refused");
// The same for what the patient did not take on the bill that is paid (0624); an approved mid-visit addition still waits for its own bill or release.
// `additions` null: it could not be read. Then every treatment may be one, so an unpaid one is never called "tidak dipilih" and none is put off to a later day;
// undefined: there are none.
export const mayBeAdded = (planItem: string, additions?: ReadonlySet<string> | null): boolean => additions === null || !!additions?.has(planItem);
export const hasAddition = (v: RoomVisit, additions?: ReadonlySet<string> | null): boolean =>
  v.items.some((i) => !i.execution && mayBeAdded(i.plan_item_id, additions));
const notTaken = (v: RoomVisit, waits: Waits | null, additions?: ReadonlySet<string> | null): boolean =>
  withChoice(waits?.get(v.visit_id) ?? [], v.steps, hasAddition(v, additions)).includes("not_chosen");
/** Nothing of what has not begun is done today: refused, or not taken. */
export const nothingLeft = (v: RoomVisit, waits: Waits | null, additions?: ReadonlySet<string> | null): boolean =>
  refused(v, waits) || notTaken(v, waits, additions);
export const isReady = (v: RoomVisit, waits: Waits | null): boolean => v.blocker === null && waits?.get(v.visit_id)?.length === 0;
/** Once a treatment of today has begun, what stands in a later stage of the plan ("Tahap 2 mulai minggu ke 4") is for another day, unless it was added on this visit. */
export const laterStage = (items: { plan_item_id: string; stage: number; execution: unknown }[], additions?: ReadonlySet<string> | null) => {
  const begun = items.filter((i) => i.execution).map((i) => i.stage);
  return (i: { plan_item_id: string; stage: number }): boolean => begun.length > 0 && i.stage > Math.max(...begun) && !mayBeAdded(i.plan_item_id, additions);
};
// Everything of today done: what is left stands in a later stage, or is not done today.
export const finished = (v: RoomVisit, waits: Waits | null, additions?: ReadonlySet<string> | null): boolean => {
  const later = laterStage(v.items, additions);
  return v.items.some((i) => i.execution) && v.items.every((i) => (i.execution ? i.execution.state === "finished" : later(i) || nothingLeft(v, waits, additions)));
};
// An open visit with no treatment running right now and at least one unstarted treatment still to do (none started yet, or one finished and another planned or added halfway).
export const needsStart = (v: RoomVisit, waits: Waits | null, additions?: ReadonlySet<string> | null): boolean => {
  const later = laterStage(v.items, additions);
  return !v.closed && !v.items.some((i) => i.execution && i.execution.state !== "finished") && v.items.some((i) => !i.execution && !later(i)) && !finished(v, waits, additions);
};
export function roomReadiness(v: RoomVisit, waits: Waits | null, additions?: ReadonlySet<string> | null): { tone: "success" | "neutral"; label: string } | null {
  if (!needsStart(v, waits, additions) || !waits?.has(v.visit_id)) return null;
  if (isReady(v, waits)) return { tone: "success", label: "Siap dimulai" };
  const still = waitWords(withChoice(waits.get(v.visit_id)!, v.steps, hasAddition(v, additions)));
  return { tone: "neutral", label: nothingLeft(v, waits, additions) ? `Tidak dikerjakan hari ini: ${still}` : still ? `Belum siap: ${still}` : "Belum siap" };
}

// The order inside a room: under treatment, ready to start, still waiting for something, every treatment of today finished (not yet closed), closed. After a
// first treatment the next one is ready or waits like any other (needsStart).
const rank = (v: RoomVisit, waits: Waits | null, additions?: ReadonlySet<string> | null) =>
  (v.closed ? 4 : v.items.some((i) => i.execution && i.execution.state !== "finished") ? 0
    : !needsStart(v, waits, additions) || nothingLeft(v, waits, additions) ? 3 : isReady(v, waits) ? 1 : 2);
export const roomOrder = (visits: RoomVisit[], waits: Waits | null, additions?: ReadonlySet<string> | null): RoomVisit[] =>
  [...visits].sort((a, b) => rank(a, waits, additions) - rank(b, waits, additions) || Date.parse(a.checked_in_at) - Date.parse(b.checked_in_at) || a.visit_id.localeCompare(b.visit_id));
export const nextPatient = (visits: RoomVisit[], waits: Waits | null, additions?: ReadonlySet<string> | null): RoomVisit | null =>
  roomOrder(visits, waits, additions).find((v) => isWaiting(v) && !nothingLeft(v, waits, additions)) ?? null;

// Where a patient who cannot start yet still has to go, in a word each (the room page names the full reason).
const WAIT_WORD: Record<string, string> = {
  examination_unsigned: "pemeriksaan dokter", contraindication_unresolved: "tinjauan dokter", consent_missing: "persetujuan", consent_mismatch: "persetujuan", consent_refused: "ditolak pasien", not_chosen: "tidak dipilih pasien",
  selection_missing: "pilihan pasien", payment_unpaid: "pembayaran", refund_pending: "pembayaran", refunded: "pembayaran",
};
const ORDER = ["ditolak pasien", "tidak dipilih pasien", "pemeriksaan dokter", "tinjauan dokter", "persetujuan", "pilihan pasien", "pembayaran", "syarat lain"];
export function waitWords(codes: string[]): string {
  const words = new Set(codes.map((c) => WAIT_WORD[c] ?? "syarat lain"));
  if (words.has("pemeriksaan dokter")) words.delete("tinjauan dokter"); // the same doctor step
  return ORDER.filter((w) => words.has(w)).join(", ");
}
