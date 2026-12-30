// Refund rules of P02 and P05 (rulebook 24, 28 to 32; migration 0249): take an undelivered item off an issued, part-paid bill, pay out a patient's balance,
// and one refund with the way its money may leave. The request and the payment of a refund stay in ../receivables; every call runs inside withTenantContext
// and the database decides authority, branch, limits and the money moves.
import type pg from "pg";
import { lockClinic, type Json } from "../../../lib/command";
import { kasirInvoice } from "../kasir/kasir";
import { call, command, ReceivableError, refundOptions, type Patient, type RefundAccount, type RefundCause, type RefundOptions } from "../receivables/receivables";
import { takeOffSplit } from "./value";

export type TakeOff = { quantity: number; cause: RefundCause; reason: string; destination?: "balance" | "cash"; patientAgreed?: boolean; account?: RefundAccount };
export type TakenOff = { take_off_id: string; cancelled: number; moved: number; covered: number; refund_id: string | null; payout_id: string | null };
/** What the bill may still take from a taken-off item, as kasir_payable (0096) counts it: an item whose discount waits for approval takes nothing yet. */
export async function takeOffOwed(db: pg.ClientBase, o: RefundOptions): Promise<number> {
  const i = await kasirInvoice(db, o.invoice_id);
  const waiting = new Set(i.lines.filter((l) => l.discount_requested != null).map((l) => l.id));
  return o.lines.filter((l) => waiting.has(l.id)).reduce((n, l) => n - Math.max(0, l.line_total - l.cancelled - l.paid), Number(i.outstanding));
}
/** `seen`: the item and `owed` (takeOffOwed) as the form showed them. Money that came in on another item changes what goes back to the patient too.
 * The unpaid part is cancelled; the paid part covers the other items of the bill first, then stays in the balance or is asked out as money. */
export async function takeOffLine(db: pg.ClientBase, key: string, lineId: string, t: TakeOff, seen?: { invoiceId: string; units: number; paid: number; cancelled: number; moved: number; total: number; owed: number }) {
  const p: Record<string, Json> = { quantity: t.quantity, cause: t.cause, reason: t.reason };
  if (t.destination) p.destination = t.destination;
  if (t.patientAgreed !== undefined) p.patient_agreed = t.patientAgreed;
  if (t.account) p.account = t.account;
  return (await command<TakenOff>(db, "invoice_line_take_off", key, { line_id: lineId, take_off: p }, `select invoice_line_take_off($1, $2, $3::jsonb) as r`, async (c) => {
    if (seen) {
      await lockClinic(c);
      const o = await refundOptions(c, seen.invoiceId);
      const l = o.lines.find((x) => x.id === lineId);
      if (!l || l.units_left !== seen.units || l.paid !== seen.paid || l.cancelled !== seen.cancelled || l.moved !== seen.moved || l.line_total !== seen.total) throw new ReceivableError("ERR_VERSION_CONFLICT", "line_moved");
      const [was, is] = [takeOffSplit(l, t.quantity, seen.owed), takeOffSplit(l, t.quantity, await takeOffOwed(c, o))];
      if (was.covered !== is.covered || was.rest !== is.rest) throw new ReceivableError("ERR_VERSION_CONFLICT", "take_off_moved");
    }
    return [key, lineId, JSON.stringify(p)];
  })).result;
}
export type Payout = { amount: number; cause: RefundCause; reason: string; account?: RefundAccount };
/** Pencairan saldo: asked here, approved by another person (SET-11), paid on the refund's page. */
export async function requestPayout(db: pg.ClientBase, key: string, patientId: string, branchId: string | null, r: Payout, seen?: number) {
  const p: Record<string, Json> = { amount: r.amount, cause: r.cause, reason: r.reason };
  if (r.account) p.account = r.account;
  return (await command<{ refund_id: string; state: string; approval_id: string }>(db, "balance_payout_request", key, { patient_id: patientId, branch_id: branchId, payout: p },
    `select balance_payout_request($1, $2, $3, $4::jsonb) as r`, async (c) => {
      if (seen !== undefined) {
        await lockClinic(c);
        if ((await payoutOptions(c, patientId)).room !== seen) throw new ReceivableError("ERR_VERSION_CONFLICT", "payout_moved");
      }
      return [key, patientId, branchId, JSON.stringify(p)];
    })).result;
}
export const withdrawRefund = async (db: pg.ClientBase, key: string, refundId: string) =>
  (await command<{ refund_id: string; state: string }>(db, "refund_withdraw", key, { refund_id: refundId }, `select refund_withdraw($1) as r`, [refundId])).result;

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
  timezone?: string;
  id: string; kind: "line" | "deposit" | "payout"; cause: RefundCause | null; type: string | null; patient: Patient | null; invoice: string | null; branch: string; amount: number;
  destination: "balance" | "cash"; state: Refund["state"]; failure_code: string | null; requested_at: string; covered: number;
};
/** One page of 50, what waits first; open_since and to_pay leave the filter and the search out (0573). */
export type RefundList = { total: number; page: number; rows: RefundListRow[]; open_since: { at: string; tz: string }[]; to_pay: number };
export const refundList = (db: pg.ClientBase, o: { branchId?: string | null; state?: RefundListState | null; query?: string | null; page?: number } = {}) =>
  call(async () => {
    const list = (await db.query(`select refund_list($1, $2, $3, $4) as r`, [o.branchId ?? null, o.state ?? null, o.query ?? null, o.page ?? 1])).rows[0].r as RefundList;
    if (!list.rows.length) return list;
    // 0573 returns only the branch name per row. Names need not be unique; resolve this page by source and id under RLS.
    const zones = await db.query<{ id: string; deposit: boolean; timezone: string }>(
      `select r.id, false as deposit, b.timezone from refunds r join branches b on (b.tenant_id, b.id) = (r.tenant_id, r.branch_id) where r.id = any($1::uuid[])
       union all
       select d.id, true, b.timezone from booking_deposits d join branches b on (b.tenant_id, b.id) = (d.tenant_id, d.branch_id) where d.id = any($2::uuid[])`,
      [list.rows.filter((r) => r.kind !== "deposit").map((r) => r.id), list.rows.filter((r) => r.kind === "deposit").map((r) => r.id)]);
    for (const row of list.rows) row.timezone = zones.rows.find((z) => z.id === row.id && z.deposit === (row.kind === "deposit"))?.timezone;
    return list;
  });
/** Approved refunds that nobody paid yet, as the reader sees them (refunds_read keeps the branch). */
export const refundsToPay = async (db: pg.ClientBase, branchId: string | null) =>
  (await db.query<{ n: number }>(`select count(*)::int as n from refunds where state = 'approved' and ($1::uuid is null or branch_id = $1)`, [branchId])).rows[0].n;
export const refundDetail = (db: pg.ClientBase, refundId: string) => call(async () => (await db.query(`select refund_get($1) as r`, [refundId])).rows[0].r as Refund);
export type PayoutOptions = {
  patient: Patient; role: string; balance: number; waiting: number; room: number; cash: number; /** from a paylater: goes back through the provider, before the rest (0358) */ paylater?: number; provider_method?: "paylater" | "voucher";
  requests: { id: string; amount: number; state: "requested" | "approved"; requested_at: string }[];
};
export const payoutOptions = (db: pg.ClientBase, patientId: string) => call(async () => (await db.query(`select balance_payout_options($1) as r`, [patientId])).rows[0].r as PayoutOptions);
