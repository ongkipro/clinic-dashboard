// Halaman Pasien (VF-3; migration 0507), the clinic's side: make a link with a one-time code to hand over, end it, answer what patients asked from the page,
// and read the health answers of a visit. The link and the code leave this module once, as text to copy; the database keeps hashes.
import type pg from "pg";
import { runCommand } from "../../../lib/command";
import { hashOf, newCode, newToken, otpHashOf } from "../aftercare/aftercare";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import { refusals } from "../../refusals";
import { PatientPageError, type Answers, type AskedItem, type RequestKind } from "./page";

const { call, command } = refusals(PatientPageError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]));
const one = <T>(db: pg.ClientBase, sql: string, args: unknown[]) => call(async () => (await db.query(`select ${sql} r`, args)).rows[0].r as T);

export type PageStatus = {
  link: null | { at: string; by: string | null; origin: "staff" | "booking"; expires_at: string; opened_at: string | null; code_until: string | null };
  aftercare: number; ended: null | { at: string | null; reason: "staff" | "new_link" | "number_changed" | null }; phone: boolean;
};
export const pageStatus = (db: pg.ClientBase, patient: string) => one<PageStatus>(db, "patient_page_status($1)", [patient]);

/** `path` and `code` are shown once. A repeated key finds the link made before and says so (`shown` false): its text is not kept anywhere. */
export type MadeLink = { shown: true; path: string; code: string; expires_at: string; code_until: string } | { shown: false };
export async function makePageLink(db: pg.ClientBase, key: string, patient: string): Promise<MadeLink> {
  await assertProductionGoLive(db);
  const token = newToken(), code = newCode();
  const out = await call(() => runCommand<{ expires_at: string; code_until: string }>(db, { command: "patient_page_make", key, body: { patient_id: patient } }, async (c) =>
    (await c.query(`select patient_page_make($1, $2, $3, $4) r`, [key, patient, hashOf(token), otpHashOf(token, code)])).rows[0].r));
  if (!out.ok) throw out.error;
  return out.replayed ? { shown: false } : { shown: true, path: `/aftercare/${token}`, code, ...out.result };
}
/** How many links stopped working. */
export const endPageLinks = async (db: pg.ClientBase, key: string, patient: string) =>
  (await command<number>(db, "patient_page_end", key, { patient_id: patient }, `select patient_page_end($1) r`, [patient])).result;

export type PageRequest = {
  id: string; kind: RequestKind; at: string; branch: string; timezone: string; patient_id: string; patient_name: string; patient_mrn: string; wish_on: string | null; wish_part: "pagi" | "siang" | "sore" | null;
  note: string | null; appointment_id: string | null; starts_at: string | null; service: string | null; appointment_open: boolean | null; done_at: string | null; done_by: string | null; answer: string | null; items: AskedItem[] | null;
};
export const pageRequests = (db: pg.ClientBase, o: { done?: boolean; appointment?: string } = {}) => one<PageRequest[]>(db, "patient_page_request_list($1, $2)", [o.done ?? false, o.appointment ?? null]);
export async function answerRequest(db: pg.ClientBase, key: string, request: string, answer: string) {
  await command(db, "patient_page_request_done", key, { request_id: request, answer }, `select patient_page_request_done($1, $2)::text r`, [request, answer]);
}

/** What the cashier sells after a request for products (0654): of the own branch only, null for another. */
export type RequestSale = { patient: { id: string; name: string; mrn: string }; items: AskedItem[] };
export const requestSale = (db: pg.ClientBase, request: string) => one<RequestSale | null>(db, "patient_page_request_sale($1)", [request]);

/** The bills made for requests for products (0656), newest first. `live`: not cancelled, emptied or paid back whole; `id` only for a role that may open the bill. */
export type RequestBill = { request_id: string; id: string | null; number: string | null; live: boolean; state: "unpaid" | "part" | "paid" | "closed" | "cancel_asked" | "cancelled" | "emptied" | "refunded" };
export const requestBills = (db: pg.ClientBase, requests: string[]) => (requests.length ? one<RequestBill[]>(db, "patient_page_request_bills($1::uuid[])", [requests]) : Promise.resolve([]));
/** Called in the transaction of the sale, after its issue: a refusal takes the sale back with it. `seen`: the bill in force the desk was shown and wants a second one
 *  beside; it is not part of what the key stands for, so the same press again finds its own bill. */
export async function linkRequestBill(db: pg.ClientBase, key: string, request: string, invoice: string, seen: string | null) {
  await command(db, "patient_page_request_bill", key, { request_id: request, invoice_id: invoice }, `select patient_page_request_bill($1, $2, $3)::text r`, [request, invoice, seen]);
}

export type PrevisitAnswers = null | { answers: Answers; at: string; checked: boolean };
export const previsitAnswers = (db: pg.ClientBase, visit: string) => one<PrevisitAnswers>(db, "patient_previsit_read($1)", [visit]);
