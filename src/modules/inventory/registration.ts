// How long a registration number (izin edar) holds, and the barcode of an item (0388). The dates warn; stopping the sale of an ended product is the pharmacist's own
// choice, off until then, and works only together with the start date of the pharmacy rules.
import type pg from "pg";
import { command, read } from "./stock";

export type RegistrationDate = { item_id: string; name: string; unit: string; registration_no: string; until: string; days_left: number; checked_on: string | null; quantity: number };
/** Active items whose number ends within 90 days or has ended; branchId null = every branch of a clinic-wide role, else the active one. */
export const registrationDates = (db: pg.ClientBase, branchId: string | null) => read<RegistrationDate[]>(db, `select stock_registration_dates($1) as r`, [branchId]);
export async function setEndedStop(db: pg.ClientBase, key: string, active: boolean) {
  const out = await command<string>(db, "registration_end_set", key, { active }, `select registration_end_set($1, $2) as r`, [key, active]);
  return { id: out.result, replayed: out.replayed };
}
export type ItemCodes = { barcode: Record<string, string>; until: Record<string, string> };
/** The barcode and the end date per item, where there is one; the columns are readable under the stock_items policy. */
export async function itemCodes(db: pg.ClientBase): Promise<ItemCodes> {
  const { rows } = await db.query<{ id: string; barcode: string | null; until: string | null }>(
    `select id, barcode, registration_until::text as until from stock_items where barcode is not null or registration_until is not null`);
  return { barcode: Object.fromEntries(rows.flatMap((r) => (r.barcode ? [[r.id, r.barcode]] : []))), until: Object.fromEntries(rows.flatMap((r) => (r.until ? [[r.id, r.until]] : []))) };
}
