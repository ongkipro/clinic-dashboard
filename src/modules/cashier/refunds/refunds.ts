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
  approval_id: string | null; requested_at: string; paid_at: string | null; failure_code: string | null; paid_method: "cash" | "transfer" | "split" | "paylater" | "voucher" | null; by_paylater?: boolean; /** which provider then (0529) */ provider_method?: "paylater" | "voucher" | null;
  /** what leaves as money and the part of it that may be (or was) cash; null on an open refund from before 0249 */
  money: number | null; cash: number | null; fee: number | null; timezone: string;
  account: { bank: string; last4: string; holder?: string | null; number?: string | null } | null;
  // 0573: who did each step
  requested_by: StaffAs | null; decision: { by: StaffAs | null; at: string; state: "approved" | "rejected" | "cancelled"; reason: string | null } | null; paid_by: StaffAs | null;
  withdrawn_by: StaffAs | null; withdrawn_at: string | null; paid_reference: string | null; /** what went on to other items of the same bill (Batalkan Item) */ covered: number;
  /** it waits because a treatment of this service has no bill of its own and may have used this one */ in_doubt?: boolean;
  /** of the amount: money still held for units not given; the rest is for something given. Null: nothing given, or paid before 0633 */ unused?: number | null;
};
export type StaffAs = { name: string; role: string };
export const REFUND_LIST_STATES = ["approved", "requested", "paid", "failed"] as const;
export type RefundListState = (typeof REFUND_LIST_STATES)[number];
export type RefundListRow = {
  id: string; kind: "line" | "deposit" | "payout"; cause: RefundCause | null; type: string | null; patient: Patient | null; invoice: string | null; branch: string; amount: number;
  destination: "balance" | "cash"; state: Refund["state"]; failure_code: string | null; requested_at: string; covered: number;
};
/** One page of 50, what waits first; open_since and to_pay leave the filter and the search out (0573). */
export type RefundList = { total: number; page: number; rows: RefundListRow[]; open_since: { at: string; tz: string }[]; to_pay: number };
export const refundList = (db: pg.ClientBase, o: { branchId?: string | null; state?: RefundListState | null; query?: string | null; page?: number } = {}) =>
  call(async () => (await db.query(`select refund_list($1, $2, $3, $4) as r`, [o.branchId ?? null, o.state ?? null, o.query ?? null, o.page ?? 1])).rows[0].r as RefundList);
/** Approved refunds that nobody paid yet, as the reader sees them (refunds_read keeps the branch). */
export const refundsToPay = async (db: pg.ClientBase, branchId: string | null) =>
  (await db.query<{ n: number }>(`select count(*)::int as n from refunds where state = 'approved' and ($1::uuid is null or branch_id = $1)`, [branchId])).rows[0].n;
export const refundDetail = (db: pg.ClientBase, refundId: string) => call(async () => (await db.query(`select refund_get($1) as r`, [refundId])).rows[0].r as Refund);
export type PayoutOptions = {
  patient: Patient; role: string; balance: number; waiting: number; room: number; cash: number; /** from a paylater: goes back through the provider, before the rest (0358) */ paylater?: number; provider_method?: "paylater" | "voucher";
  requests: { id: string; amount: number; state: "requested" | "approved"; requested_at: string }[];
};
export const payoutOptions = (db: pg.ClientBase, patientId: string) => call(async () => (await db.query(`select balance_payout_options($1) as r`, [patientId])).rows[0].r as PayoutOptions);
