// The rest and the repeats of a prescription (P17, rulebook STOCK-02 to 04, 06; migration 0253). The pharmacist asks the three questions and makes the request,
// the cashier bills it as a sale without a visit, then it is prepared and handed over as every other product. A hand-over in parts: what goes now, and the
// rest that waits (paid) or stays open on the prescription (not billed). The database decides role, branch, rounds, parts and days.
import type pg from "pg";
import { command, type ItemRef, type PatientRef, read } from "./pharmacy";

export type PickupBlocker = "prescription_unsigned" | "copy_closed" | "all_taken" | "prescription_expired" | "ask_doctor" | "still_waiting" | "broken_quantity" | "refund_first";
export type PickupRow = {
  item_id: string; prescription_id: string; patient: PatientRef; item: ItemRef; quantity: number; repeats: number; supply_days: number | null; signa: string;
  signed_at: string; valid_until: string; prescriber: string | null; handed: number; round: number; kind: "rest" | "repeat"; left: number; parts: number; part_limit: number;
  normal_from: string | null; last_at: string | null; early: boolean; blocker: PickupBlocker | null; dispensing_id: string | null;
  pickup: { id: string; kind: "rest" | "repeat"; quantity: number; state: "waiting" | "doctor"; requested_at: string } | null;
};
export type PickupDetail = PickupRow & {
  cautions: { fact_id: string; value: string; provenance: string }[]; allergy_history: "never" | "unknown" | "asked";
  history: { id: string; quantity: number; handed_at: string; supply_days: number | null; by: string | null }[];
};
export type Changed = { allergy: boolean; pregnancy: boolean; side_effects: boolean };
export type WaitingPickup = { id: string; patient_id: string; patient: string; mrn: string; name: string; quantity: number; kind: "rest" | "repeat"; price: number | null; requested_at: string };

export const pickupList = (db: pg.ClientBase, query: string | null = null) => read<{ total: number; rows: PickupRow[] }>(db, `select prescription_pickup_list($1) as r`, [query]);
export const pickupGet = (db: pg.ClientBase, itemId: string) => read<PickupDetail>(db, `select prescription_pickup_get($1) as r`, [itemId]);
export const waitingPickups = (db: pg.ClientBase, branchId: string | null) => read<WaitingPickup[]>(db, `select prescription_pickup_waiting($1) as r`, [branchId]);

/** `state` "doctor": something changed since the last hand-over; nothing is billed and the patient goes back to the doctor. */
export async function requestPickup(db: pg.ClientBase, key: string, itemId: string, r: { quantity: number; changed: Changed; earlyReason?: string | null }) {
  const p = { quantity: r.quantity, changed: { ...r.changed }, ...(r.earlyReason ? { early_reason: r.earlyReason } : {}) };
  const out = await command<{ id: string; state: "waiting" | "doctor" }>(db, "prescription_pickup_request", key, { item_id: itemId, pickup: p }, `select prescription_pickup_request($1, $2, $3::jsonb) as r`,
    [key, itemId, JSON.stringify(p)]);
  return { ...out.result, replayed: out.replayed };
}
export async function cancelPickup(db: pg.ClientBase, key: string, pickupId: string, reason: string) {
  const out = await command(db, "prescription_pickup_cancel", key, { pickup_id: pickupId, reason }, `select prescription_pickup_cancel($1, $2) as r`, [pickupId, reason]);
  return { replayed: out.replayed };
}
export async function billPickups(db: pg.ClientBase, key: string, pickupIds: string[]) {
  const out = await command<{ invoice_id: string; number: string; total: number }>(db, "prescription_pickup_bill", key, { pickup_ids: pickupIds }, `select prescription_pickup_bill($1, $2::uuid[]) as r`, [key, pickupIds]);
  return { ...out.result, replayed: out.replayed };
}
/** How many days the waiting medicine lasts: the batch must last as long (STOCK-06). */
export async function setSupplyDays(db: pg.ClientBase, key: string, dispensingId: string, days: number) {
  const out = await command(db, "dispensing_days_set", key, { dispensing_id: dispensingId, days }, `select dispensing_days_set($1, $2) as r`, [dispensingId, days]);
  return { replayed: out.replayed };
}
/** Hand over only `quantity` now. */
export async function splitDispensing(db: pg.ClientBase, key: string, dispensingId: string, quantity: number) {
  const out = await command<string>(db, "dispensing_split", key, { dispensing_id: dispensingId, quantity }, `select dispensing_split($1, $2, $3) as r`, [key, dispensingId, quantity]);
  return { splitId: out.result, replayed: out.replayed };
}
