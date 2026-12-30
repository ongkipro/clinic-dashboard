// Rules shared by Serahkan Semua (one handover for every ready medicine of one patient):
// which items belong to the same patient, what still keeps an item out of the common step, and the lock order.
import type { DispensingDetail, DispensingRow, PatientRef } from "../../../modules/pharmacy/pharmacy";
import { BLOCKER_LABEL, STATE_LABEL } from "./labels";
import { RX_REASON } from "./rx-reasons";

/** Same patient: a counter sale without a patient belongs to nobody else, because its visit_id is its own bill line. */
export const samePatient = (d: { patient: PatientRef }) => (o: { patient: PatientRef }) =>
  d.patient.patient_id ? o.patient.patient_id === d.patient.patient_id : !o.patient.patient_id && o.patient.visit_id === d.patient.visit_id;

/** Sort order for locking stock consistently across concurrent pharmacists: stock item id, then dispensing id. */
export const byLockOrder = (a: { id: string; item: { stock_item_id: string } }, b: { id: string; item: { stock_item_id: string } }) =>
  a.item.stock_item_id < b.item.stock_item_id ? -1
    : a.item.stock_item_id > b.item.stock_item_id ? 1
    : a.id < b.id ? -1
    : a.id > b.id ? 1
    : 0;

/** The first thing that keeps a dispensing out of Serahkan Semua; null when it is ready to join. A row of a list knows all of it but the SIPA. */
export function waitsFor(d: DispensingRow & Partial<Pick<DispensingDetail, "sipa" | "sipa_stops">>): string | null {
  if (d.state !== "prepared") return STATE_LABEL[d.state];
  if (d.blocker) return BLOCKER_LABEL[d.blocker];
  if (d.use_open) return "Belum dijawab: dioles atau diminum?";
  if (d.days_needed) return RX_REASON.days_missing;
  if (d.sipa && d.sipa_stops) return d.sipa === "own" ? RX_REASON.sipa_missing : RX_REASON.no_pharmacist_here;
  if (!d.label && (d.checks_needed.length === 7 || d.external_use)) return "Etiket belum dicetak";
  if (d.label && (d.label.kind === "external_use") !== d.external_use) return "Etiket perlu dicetak ulang";
  return null;
}

/** STOCK-06: for a cosmetic the days only warn. A suggested batch ends before the product is used up, counted from `today` at the branch as dispensing_until (0253) does. */
export function endsBeforeUsed(d: Pick<DispensingRow, "group" | "supply_days" | "suggestion">, today: string): boolean {
  if (d.group !== "cosmetic" || !d.supply_days) return false;
  const lasts = new Date(Date.parse(today) + d.supply_days * 86_400_000).toISOString().slice(0, 10);
  return (d.suggestion ?? []).some((b) => b.expiry.slice(0, 10) < lasts);
}
export const endsBeforeUsedText = (days: number | null) => `Batch ini kedaluwarsa sebelum ${days} hari pemakaian selesai. Beri tahu pasien.`;
