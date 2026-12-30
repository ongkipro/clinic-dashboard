// The order of Ruang Tindakan and its next patient (PLAN.md rank 7): someone who is in the clinic, never a booking. From today's room list: an open visit with
// a treatment to start, that no colleague has and that this person may do (0674). Who can start now comes first, by the room's own start rule (treatment_waits), then who still waits for something; the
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
// From when she waits: the end of the treatment before, else her arrival.
const waitsSince = (v: RoomVisit) => Date.parse(v.last_finished_at ?? v.checked_in_at);
export const roomOrder = (visits: RoomVisit[], waits: Waits | null, additions?: ReadonlySet<string> | null): RoomVisit[] =>
  [...visits].sort((a, b) => rank(a, waits, additions) - rank(b, waits, additions) || waitsSince(a) - waitsSince(b) || a.visit_id.localeCompare(b.visit_id));
/** Something is to be started today: she can be taken. */
export const canTake = (v: RoomVisit, waits: Waits | null, additions?: ReadonlySet<string> | null): boolean => needsStart(v, waits, additions) && !nothingLeft(v, waits, additions);
/** What is still to start today. */
export const toStart = (v: RoomVisit, additions?: ReadonlySet<string> | null) => {
  const later = laterStage(v.items, additions);
  return v.items.filter((i) => !i.execution && !later(i));
};
// 0: mine; 1: nobody's; 2: nobody's, but her appointment is with a colleague; null: a colleague has her. Only an appointment holds her back: the doctor a visit was
// given to (0676, `assigned`) is named for every examined walk-in, and would put who can start now behind who cannot.
const claim = (v: RoomVisit): 0 | 1 | 2 | null => (v.holder ? (v.holder.me ? 0 : null) : v.mine ? 0 : v.booked && !v.booked.assigned ? 2 : 1);
/** With whom she is expected: the person of her appointment, or the doctor the visit was given to instead (0676). */
export const bookedWith = (b: NonNullable<RoomVisit["booked"]>): string => (b.assigned ? `Dokter: ${b.name}` : `Janji dengan ${b.name}`);
/** The next patient of this person: the own ones first, then the free ones; inside each who is ready before who waits, the longest wait first. */
export const nextPatient = (visits: RoomVisit[], waits: Waits | null, additions?: ReadonlySet<string> | null): RoomVisit | null => {
  const all = roomOrder(visits, waits, additions).filter((v) => canTake(v, waits, additions) && toStart(v, additions).some((i) => i.may !== false));
  return [0, 1, 2].flatMap((c) => all.filter((v) => claim(v) === c))[0] ?? null;
};
/** The open patients this person still has at the end of the shift. */
export const stillMine = (visits: RoomVisit[], waits: Waits | null, additions?: ReadonlySet<string> | null): number =>
  visits.filter((v) => !v.closed && v.holder?.me && !finished(v, waits, additions)).length;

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
