// Halaman Pasien (VF-3, PR-70, PR-83, PR-9; migration 0507), the patient's side: what stands behind the link and what she may do there. The link and the
// code are in ../aftercare/aftercare.ts, one way for a link of the aftercare message and one the clinic made. Unbound pool: no staff session, the definers
// find the clinic from the link and check the session again for each command. Only hashes reach SQL.
import type { RoutineLine } from "../../clinical/routine/words";
import type pg from "pg";
import { CommandError, type ErrorCode } from "../../../lib/command";
import { hashOf, newCode, newToken, otpHashOf, TOKEN } from "../aftercare/aftercare";
import { clinicSiteConfig } from "../../public-site/hosts";
import { logFailure } from "../../../lib/log";
import { refusals } from "../../refusals";
import { MockUnavailableError, mockSecret, sign } from "../../payments/mock";
import { receiveMockWebhook } from "../../payments/payments";
import { sha256Hex, withResidencyTx } from "../../public-site/booking/db";

export class PatientPageError extends CommandError {
  constructor(code: ErrorCode, reason = "") {
    super(code, reason);
    this.name = "PatientPageError";
  }
}
const { call } = refusals(PatientPageError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_GATE_CLOSED"]));

/** self: she changes it here. Else the clinic does: an unpaid hold, a DP that is held, or later than the limit of SET-10. */
export type Can = "self" | "held" | "deposit" | "late";
export type PageAppointment = {
  id: string; starts_at: string; timezone: string; service: string; branch: string; address: string | null; map_url: string | null; state: "held" | "booked" | "confirmed"; hold_until: string | null;
  can: Can; limit_hours: number; deposit: null | { amount: number; result: "moved_to_balance" | "forfeited" | "waiting" | "visited_here" | "visited_elsewhere" };
  asked: null | "pindah" | "batal"; before: { text: string | null; days: number | null };
};
export type AnswerKind = "allergy" | "medication" | "pregnancy" | "condition" | "skincare" | "prior_treatment" | "note";
export type Answers = Partial<Record<AnswerKind, string>>;
export type RequestKind = "pindah" | "batal" | "tanya" | "keluhan" | "datang" | "produk"; // datang: the doctor asks her to come (Cek Kondisi Online, 0518); produk: home products again (0654)
export type AskedItem = { item_id: string; code: string; name: string; quantity: number };
/** A branch where she can pick products up, and what she may ask for there, at the price of today. */
export type AgainBranch = { id: string; name: string; address: string | null; items: { item_id: string; name: string; price: number }[] };
export type PatientPageContent = {
  name: string; female: boolean; can_write: boolean; appointments: PageAppointment[];
  packages: { name: string; left: number; until: string | null }[];
  plan: { name: string; stage: number; qty: number; kind: string; done: number; from: string | null }[];
  products: { name: string; on: string; use: string | null; external: boolean; compounded: boolean; storage: "ruang" | "sejuk" | "dingin" | null; until: string | null }[];
  again: AgainBranch[];
  /** Rutinitas di Rumah (0512) as the doctor or beauty consultant wrote it; what may no longer be used is already left out. */
  routine: Omit<RoutineLine, "id" | "medicine" | "stock_item_id" | "on" | "stopped">[];
  aftercare: { name: string; aftercare: string; on: string }[];
  receipts: { id: string; number: string; total: number; at: string; timezone: string; branch: string; body: string; void: boolean }[];
  answers: null | { answers: Answers; at: string; checked: boolean };
  requests: { id: string; kind: RequestKind; note: string | null; wish_on: string | null; wish_part: string | null; at: string; done: boolean; answer: string | null; items: AskedItem[] | null; branch: string | null }[];
};
export type PageSlot = { starts_at: string; time: string; same: boolean };

/** One command of the patient behind her session; the token and the session as the browser holds them. */
export type Who = { token: string; session: string | null };
export async function runPage<T>(db: pg.Pool, who: Who, sql: string, args: unknown[]): Promise<T> {
  if (!TOKEN.test(who.token) || !who.session) throw new PatientPageError("ERR_FORBIDDEN", "session");
  const env = process.env;
  return call(() => withResidencyTx(db, env, async (c) => (await c.query(`select ${sql} r`, [hashOf(who.token), hashOf(who.session!), ...args])).rows[0].r as T)); // the gate for real data reads where it is kept
}
export const leavePage = (db: pg.Pool, who: Who) => runPage<null>(db, who, "patient_page_leave($1, $2)", []);
export const confirmVisit = (db: pg.Pool, who: Who, appointment: string) => runPage<null>(db, who, "patient_page_confirm($1, $2, $3)", [appointment]);
export const cancelVisit = (db: pg.Pool, who: Who, appointment: string) => runPage<null>(db, who, "patient_page_cancel($1, $2, $3)", [appointment]);
export const freeTimes = (db: pg.Pool, who: Who, appointment: string, date: string) => runPage<PageSlot[]>(db, who, "patient_page_slots($1, $2, $3, $4)", [appointment, date]);
export const moveVisit = (db: pg.Pool, who: Who, appointment: string, start: string) => runPage<string>(db, who, "patient_page_move($1, $2, $3, $4)", [appointment, start]);
export type Ask = { kind: RequestKind; appointment_id?: string; wish_on?: string; wish_part?: string; note?: string };
export const askClinic = (db: pg.Pool, who: Who, key: string, ask: Ask) => runPage<string>(db, who, "patient_page_ask($1, $2, $3, $4)", [key, JSON.stringify(ask)]);
export type Again = { branch_id: string; items: { item_id: string; quantity: number }[]; wish_on?: string; note?: string };
export const askProducts = (db: pg.Pool, who: Who, key: string, ask: Again) => runPage<string>(db, who, "patient_page_reorder($1, $2, $3, $4)", [key, JSON.stringify(ask)]);
export const sendAnswers = (db: pg.Pool, who: Who, key: string, answers: Answers) => runPage<null>(db, who, "patient_page_answers($1, $2, $3, $4)", [key, JSON.stringify(answers)]);

/** The DP of a held booking (0650). `due`: what can be paid here now. `charge`: the open payment, or the one that was paid. */
export type PagePayment = {
  appointment_id: string; due: number | null; service: string; timezone: string;
  charge: null | { id: string; amount: number; state: "pending" | "paid"; flag: null | "paid_after_expiry" | "paid_after_cash"; expires_at: string; at: string | null };
};
export const payments = (db: pg.Pool, who: Who) => runPage<PagePayment[]>(db, who, "patient_page_payments($1, $2)", []);
export const payDeposit = (db: pg.Pool, who: Who, appointment: string) => runPage<string>(db, who, "patient_page_pay($1, $2, $3)", [appointment]);
/** Practice only: what the mock provider would send, signed here and taken in by the same door as a real one. The database refuses it in production. */
export async function practicePaid(db: pg.Pool, who: Who, charge: string): Promise<string> {
  const x = await runPage<{ tenant_id: string; kek_version: number; payload: Record<string, unknown> }>(db, who, "patient_page_pay_simulate($1, $2, $3)", [charge]);
  const secret = mockSecret(x.tenant_id, String(x.payload.provider_account), x.kek_version);
  if (!secret) throw new MockUnavailableError();
  const raw = JSON.stringify(x.payload);
  return (await receiveMockWebhook(db, raw, sign(secret, raw))).outcome;
}

/** The address of a page on the booking host; null without one (a developer's machine without hosts). */
export function pageUrl(path: string, env: Partial<Record<string, string>> = process.env): string | null {
  const host = env.BOOKING_HOST?.trim();
  return host ? `${clinicSiteConfig(env).scheme}://${host}${path}` : null;
}

/** After a finished online booking: the address of the patient's page with a code that opens it once within the hour (behind the #, so no server log holds
 *  it). Null: no page for this booking, or not again. The booking stands either way. */
export async function pageFromBooking(db: pg.Pool, p: { slug: string; intentToken: string; commandKey: string }): Promise<string | null> {
  const token = newToken(), code = newCode(), url = pageUrl(`/aftercare/${token}`);
  if (!url) return null;
  try {
    const { rows } = await db.query<{ r: boolean }>(`select patient_page_from_booking($1, $2, $3, $4, $5) r`, [p.slug, sha256Hex(`intent:${p.intentToken}`), p.commandKey, hashOf(token), otpHashOf(token, code)]);
    return rows[0].r ? `${url}#kode=${code}` : null;
  } catch (e) {
    logFailure("patient_page: link after booking failed", e);
    return null;
  }
}
