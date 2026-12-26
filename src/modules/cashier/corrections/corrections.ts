// Koreksi Metode (0356): the right METHOD on a payment that was recorded with a wrong one, never another amount. Asked by the cashier who took it
// while that shift is open, approved by a second person. The payment and its receipt stay; payment_method_corrections is a linked record and the
// database view payments_now gives every reader the method that counts. The database decides who, when and what (payment_correction_blocker).
import type pg from "pg";
import { runCommand, type Json } from "../../../lib/command";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import { call } from "../shifts/shifts";

export const CORRECTABLE = ["cash", "qris_manual", "edc", "transfer"] as const;
export type CorrectableMethod = (typeof CORRECTABLE)[number];
export type CorrectionState = "pending" | "approved" | "rejected" | "cancelled" | "replaced"; // replaced: a later approved correction took its place
export type CorrectionSheet = {
  receipt_id: string; number: string; issued_at: string; methods: CorrectableMethod[]; // the methods the clinic has on (SET-14)
  payments: {
    id: string; method: string; amount: number; shift_id: string | null; mine: boolean; cashier: string | null; blocked: string | null;
    corrections: { id: string; state: CorrectionState; from: string; to: string; requested_at: string; approval_id: string; reason: string | null; decided_by: string | null; decision_reason: string | null }[];
  }[];
};
export const correctionSheet = (db: pg.ClientBase, receiptId: string) =>
  call(async () => (await db.query(`select payment_correction_sheet($1) as r`, [receiptId])).rows[0].r as CorrectionSheet);

// Batalkan Pembayaran (0490): the whole receipt taken back in its own shift; the bill is open again. The database says who, when and why not (payment_cancel_blocker).
export async function cancelPayment(db: pg.ClientBase, key: string, receiptId: string, reason: string) {
  await assertProductionGoLive(db);
  const out = await call(() => runCommand<string>(db, { command: "payment_cancel_ask", key, body: { receipt_id: receiptId, reason } },
    async (x) => (await x.query(`select payment_cancel_ask($1, $2, $3) as r`, [key, receiptId, reason])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return { cancellationId: out.result, replayed: out.replayed };
}
export async function correctMethod(db: pg.ClientBase, key: string, paymentId: string, c: { method: CorrectableMethod; details?: Record<string, string>; reason: string }) {
  await assertProductionGoLive(db);
  const p: Record<string, Json> = { method: c.method, reason: c.reason, ...(c.details && Object.keys(c.details).length ? { details: c.details } : {}) };
  const out = await call(() => runCommand<string>(db, { command: "payment_method_correct", key, body: { payment_id: paymentId, correction: p } },
    async (x) => (await x.query(`select payment_method_correct($1, $2, $3::jsonb) as r`, [key, paymentId, JSON.stringify(p)])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return { correctionId: out.result, replayed: out.replayed };
}
