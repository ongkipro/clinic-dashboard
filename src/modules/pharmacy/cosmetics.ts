// Serahkan Produk (P3B, P18; migration 0328): a paid, notified cosmetic without a prescription may be handed over by the front office or the doctor, once the
// branch's own pharmacist (or its responsible person while no pharmacist works there) switched it on with name and date. Off until then. Never medicine.
import type pg from "pg";
import { CHECKS } from "./checks";
import { type BatchPick, type Blocker, command, type ItemRef, type PatientRef, read, type Receiver } from "./pharmacy";

/** `ask`: nobody asked yet, or a buyer without a name. `recorded` and `unknown` are for the pharmacist or the doctor. */
export type AllergyState = "recorded" | "unknown" | "none" | "ask";
export type CosmeticRow = { id: string; patient: PatientRef; item: ItemRef; quantity: number; batches: BatchPick[] | null; blocker: Blocker | null; allergy: AllergyState };
export type CosmeticList = {
  role: string; active: boolean; pharmacist: boolean; waiting: CosmeticRow[];
  handed_today: { id: string; patient: PatientRef; item: ItemRef; quantity: number; at: string; by: string | null }[];
};
export const COSMETIC_CHECKS = CHECKS.filter((c) => c === "identity" || c === "allergy" || c === "label" || c === "counselling");
export const cosmeticList = (db: pg.ClientBase) => read<CosmeticList>(db, `select cosmetic_handover_list() as r`, []);
/** Rows the front office may hand over at its desk now: switched on, nothing in the way, and no recorded or unclear allergy (the doctor may there). */
export const atDeskNow = (l: Pick<CosmeticList, "active" | "waiting">) => (l.active ? l.waiting.filter((w) => !w.blocker && w.allergy !== "recorded" && w.allergy !== "unknown") : []);
/** Prepares and hands over in one step. All four checks must be true: an exception is the pharmacist's to write. */
export async function handOverCosmetic(db: pg.ClientBase, key: string, dispensingId: string, receiver?: Receiver | null) {
  const p = { checks: Object.fromEntries(COSMETIC_CHECKS.map((c) => [c, true])), ...(receiver ? { receiver } : {}) };
  const out = await command(db, "cosmetic_hand_over", key, { dispensing_id: dispensingId, handover: p }, `select cosmetic_hand_over($1, $2, $3::jsonb) as r`, [key, dispensingId, JSON.stringify(p)]);
  return { replayed: out.replayed };
}
export async function setCosmeticHandover(db: pg.ClientBase, key: string, active: boolean) {
  const out = await command<string>(db, "cosmetic_handover_set", key, { active }, `select cosmetic_handover_set($1, $2) as r`, [key, active]);
  return { id: out.result, replayed: out.replayed };
}
/** P20: whether the start date of the group rules is set, and how many products still miss something. */
export const rulesOpen = (db: pg.ClientBase) => read<{ started: boolean; products: number; incomplete: number }>(db, `select pharmacy_rules_open() as r`, []);
