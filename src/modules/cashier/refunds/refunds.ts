// Refund rules of P02 and P05 (rulebook 24, 28 to 32; migration 0249): take an undelivered item off an issued, part-paid bill, pay out a patient's balance,
// and one refund with the way its money may leave. The request and the payment of a refund stay in ../receivables; every call runs inside withTenantContext
// and the database decides authority, branch, limits and the money moves.
import type pg from "pg";
import { runCommand, type Json } from "../../../lib/command";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import { call, type Patient, type RefundAccount, type RefundCause } from "../receivables/receivables";

async function command<T extends Json>(db: pg.ClientBase, name: string, key: string, body: Record<string, Json>, sql: string, args: unknown[]) {
  await assertProductionGoLive(db);
  const out = await call(() => runCommand<T>(db, { command: name, key, body }, async (c) => ((await c.query(sql, args)).rows[0]?.r ?? null) as T));
  if (!out.ok) throw out.error;
  return out.result;
}

export type TakeOff = { quantity: number; cause: RefundCause; reason: string; destination?: "balance" | "cash"; patientAgreed?: boolean; account?: RefundAccount };
export type TakenOff = { take_off_id: string; cancelled: number; moved: number; covered: number; refund_id: string | null; payout_id: string | null };
/** The unpaid part is cancelled; the paid part covers the other items of the bill first, then stays in the balance or is asked out as money. */
export function takeOffLine(db: pg.ClientBase, key: string, lineId: string, t: TakeOff) {
  const p: Record<string, Json> = { quantity: t.quantity, cause: t.cause, reason: t.reason };
  if (t.destination) p.destination = t.destination;
  if (t.patientAgreed !== undefined) p.patient_agreed = t.patientAgreed;
  if (t.account) p.account = t.account;
  return command<TakenOff>(db, "invoice_line_take_off", key, { line_id: lineId, take_off: p }, `select invoice_line_take_off($1, $2, $3::jsonb) as r`, [key, lineId, JSON.stringify(p)]);
}
export type Payout = { amount: number; cause: RefundCause; reason: string; account?: RefundAccount };
/** Pencairan saldo: asked here, approved by another person (SET-11), paid on the refund's page. */
export function requestPayout(db: pg.ClientBase, key: string, patientId: string, branchId: string | null, r: Payout) {
  const p: Record<string, Json> = { amount: r.amount, cause: r.cause, reason: r.reason };
  if (r.account) p.account = r.account;
  return command<{ refund_id: string; state: string; approval_id: string }>(db, "balance_payout_request", key, { patient_id: patientId, branch_id: branchId, payout: p },
    `select balance_payout_request($1, $2, $3, $4::jsonb) as r`, [key, patientId, branchId, JSON.stringify(p)]);
}
export const withdrawRefund = (db: pg.ClientBase, key: string, refundId: string) =>
  command<{ refund_id: string; state: string }>(db, "refund_withdraw", key, { refund_id: refundId }, `select refund_withdraw($1) as r`, [refundId]);

export type RefundKind = "undelivered" | "returned" | "goodwill" | "harm" | "balance";
export type Refund = {
  id: string; branch_id: string; patient: Patient | null; invoice_id: string | null; invoice: string | null; item: string | null; amount: number; destination: "balance" | "cash";
  state: "requested" | "approved" | "paid" | "failed"; cause: RefundCause | null; kind: RefundKind | null; returned_quantity: number | null; goods_left: boolean | null; reason: string | null;
  approval_id: string | null; requested_at: string; paid_at: string | null; failure_code: string | null; paid_method: "cash" | "transfer" | "split" | "paylater" | null; by_paylater?: boolean;
  /** what leaves as money and the part of it that may be (or was) cash; null on an open refund from before 0249 */
  money: number | null; cash: number | null; fee: number | null; timezone: string;
  account: { bank: string; last4: string; holder?: string | null; number?: string | null } | null;
};
export const refundDetail = (db: pg.ClientBase, refundId: string) => call(async () => (await db.query(`select refund_get($1) as r`, [refundId])).rows[0].r as Refund);
export type PayoutOptions = {
  patient: Patient; role: string; balance: number; waiting: number; room: number; cash: number; /** from a paylater: goes back through the provider, before the rest (0358) */ paylater?: number;
  requests: { id: string; amount: number; state: "requested" | "approved"; requested_at: string }[];
};
export const payoutOptions = (db: pg.ClientBase, patientId: string) => call(async () => (await db.query(`select balance_payout_options($1) as r`, [patientId])).rows[0].r as PayoutOptions);
