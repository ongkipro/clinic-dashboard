// Pasien berikutnya of Ruang Saya (PLAN.md rank 7): someone who is in the clinic, never a booking. From today's room list: an open visit with
// no treatment started. Who can start now comes first, by the room's own start rule (treatment_waits), then who still waits for something; the
// earliest arrival first within each. Pure.
import type { RoomVisit, Waits } from "../../../../../modules/treatment/treatment";

export const isWaiting = (v: RoomVisit): boolean => !v.closed && v.items.length > 0 && v.items.every((i) => i.execution === null);
// `waits` null: it could not be read, so nobody is called ready and the arrival decides.
// The patient refuses what is left (0248: a refused item speaks for the visit only when nothing else waits): nobody to call in.
export const refused = (v: RoomVisit, waits: Waits | null): boolean => !!waits?.get(v.visit_id)?.includes("consent_refused");
// Everything done, or what is left the patient refuses.
export const finished = (v: RoomVisit, waits: Waits | null): boolean =>
  v.items.some((i) => i.execution) && v.items.every((i) => (i.execution ? i.execution.state === "finished" : refused(v, waits)));
export const isReady = (v: RoomVisit, waits: Waits | null): boolean => v.blocker === null && waits?.get(v.visit_id)?.length === 0;

// The order inside a room: under treatment, ready to start, still waiting for something, every treatment finished (not yet closed), closed.
const rank = (v: RoomVisit, waits: Waits | null) => (v.closed ? 4 : isWaiting(v) ? (isReady(v, waits) ? 1 : refused(v, waits) ? 3 : 2) : finished(v, waits) ? 3 : 0);
export const roomOrder = (visits: RoomVisit[], waits: Waits | null): RoomVisit[] =>
  [...visits].sort((a, b) => rank(a, waits) - rank(b, waits) || Date.parse(a.checked_in_at) - Date.parse(b.checked_in_at) || a.visit_id.localeCompare(b.visit_id));
export const nextPatient = (visits: RoomVisit[], waits: Waits | null): RoomVisit | null => roomOrder(visits, waits).find((v) => isWaiting(v) && !refused(v, waits)) ?? null;

// Where a patient who cannot start yet still has to go, in a word each (the room page names the full reason).
const WAIT_WORD: Record<string, string> = {
  examination_unsigned: "pemeriksaan dokter", contraindication_unresolved: "tinjauan dokter", consent_missing: "persetujuan", consent_mismatch: "persetujuan", consent_refused: "ditolak pasien",
  selection_missing: "pilihan pasien", payment_unpaid: "pembayaran", refund_pending: "pembayaran", refunded: "pembayaran",
};
const ORDER = ["ditolak pasien", "pemeriksaan dokter", "tinjauan dokter", "persetujuan", "pilihan pasien", "pembayaran", "syarat lain"];
export function waitWords(codes: string[]): string {
  const words = new Set(codes.map((c) => WAIT_WORD[c] ?? "syarat lain"));
  if (words.has("pemeriksaan dokter")) words.delete("tinjauan dokter"); // the same doctor step
  return ORDER.filter((w) => words.has(w)).join(", ");
}
