// Free work (P06, 0259; rulebook 23): what a touch-up may repeat, and the owner's list of everything the clinic gave away.
import type pg from "pg";
import { call } from "../kasir/kasir";
import type { DiscountReason } from "./reasons";

// The paid treatments of a patient a touch-up may repeat, newest first; given: the free ones it already had (from the second on the owner decides).
export type TouchUpOption = { line_id: string; name: string; invoice_number: string; issued_at: string; branch: string; amount: number; given: number };
export const touchUpOptions = (db: pg.ClientBase, patientId: string) =>
  call(async () => (await db.query(`select touch_up_options($1) as r`, [patientId])).rows[0].r as TouchUpOption[]);

// Free work of a period (owner, auditor): 'perawatan' is linked care without a bill; the rest are lines discounted to nothing. Never a patient.
export type FreeWorkRow = {
  at: string; branch: string; reason: DiscountReason | "perawatan"; reason_text: string | null; item: string; value: number | null; invoice_id: string | null; invoice_number: string | null;
  doctor_id: string | null; doctor: string | null; asked_by: string | null; approved_by: string | null;
  // MF-2: the promo code of the person who made the content, the paid bills that used it, and what those items brought in
  code: string | null; code_bills: number | null; code_paid: number | null;
};
export const freeWork = (db: pg.ClientBase, from: string, to: string, branchId: string | null = null) =>
  call(async () => (await db.query(`select free_work_list($1::date, $2::date, $3::uuid) as r`, [from, to, branchId])).rows[0].r as FreeWorkRow[]);
