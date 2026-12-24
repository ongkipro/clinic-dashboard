// Sesi salah tercatat (P18; RULEBOOK no. 37, BILL-15; migration 0222): a package session counted on the wrong patient. The front office asks, the
// person who performed it (or the responsible doctor, or the facility head) answers in writing, the owner decides. Approved, the correction is a
// new dated entry: the session comes back (its value goes to the balance when the package is closed) and income, commission and unopened
// material are corrected with it. The database decides authority, order and money.
import type pg from "pg";
import { call, command } from "./packages";

export async function requestReversal(db: pg.ClientBase, key: string, sessionId: string, reason: string) {
  const out = await command<string>(db, "package_session_reversal_request", key, { session_id: sessionId, reason },
    `select package_session_reversal_request($1, $2, $3) as r`, [key, sessionId, reason]);
  return { reversalId: out.result };
}
export type Unopened = { lineId: string; quantity: number };
export async function answerReversal(db: pg.ClientBase, key: string, reversalId: string, confirm: boolean, reason: string, unopened: Unopened[] = []) {
  const u = unopened.map((x) => ({ line_id: x.lineId, quantity: x.quantity }));
  const out = await command<"confirmed" | "denied">(db, "package_session_reversal_answer", key, { reversal_id: reversalId, confirm, reason, unopened: u },
    `select package_session_reversal_answer($1, $2, $3, $4::jsonb) as r`, [reversalId, confirm, reason, JSON.stringify(u)]);
  return out.result;
}
export async function decideReversal(db: pg.ClientBase, key: string, reversalId: string, approve: boolean, reason: string | null) {
  const out = await command<{ state: "approved" | "rejected"; amount?: number; to?: "package" | "balance" }>(db, "package_session_reversal_decide", key,
    { reversal_id: reversalId, approve, reason }, `select package_session_reversal_decide($1, $2, $3) as r`, [reversalId, approve, reason]);
  return out.result;
}

export type ReversalState = "requested" | "denied" | "confirmed" | "rejected" | "approved";
export type SessionReversalPage = {
  session_id: string; seq: number; state: string; value: number | null /* null: the treatment room sees no price */; redeemed_at: string | null; visit_id: string | null; service: string | null; branch: string | null;
  package: { id: string; state: "active" | "expired" | "cancelled"; name: string }; owner_patient_id: string;
  patient: { id: string; name: string | null; mrn: string } | null; performer: string | null;
  // why the correction is not offered: not counted, VAT on the session, a billed difference of a swap
  blocked: "not_counted" | "taxed" | "difference" | "merge_settled" | null;
  can_request: boolean; can_answer: boolean; can_decide: boolean;
  materials: { line_id: string; name: string; unit: string; batch_no: string; quantity: number; unopened: number;
    recounted: boolean }[]; // a stock count after the treatment already has it (0225): not added a second time
  request: null | {
    id: string; state: ReversalState; reason: string | null /* null: the auditor reads no free text */; at: string; by: string | null; by_role: string;
    answer: string | null; answered_at: string | null; answered_by: string | null; answered_as: string | null;
    decision: string | null; decided_at: string | null; decided_by: string | null; amount: number | null; to: "package" | "balance" | null;
  };
};
export const sessionReversal = (db: pg.ClientBase, sessionId: string) =>
  call(async () => (await db.query(`select package_session_reversal_get($1) as r`, [sessionId])).rows[0].r as SessionReversalPage);
export type ReversalRow = {
  id: string; session_id: string; state: ReversalState; at: string; patient: { id: string; name: string | null; mrn: string } | null; package: string;
  service: string | null; redeemed_at: string | null; branch: string;
};
// What waits for this person: the room's own sessions, the confirmed ones for the owner, the branch's open ones for the front office and manager.
export const reversalsForMe = (db: pg.ClientBase) =>
  call(async () => (await db.query(`select package_session_reversal_list() as r`)).rows[0].r as ReversalRow[]);
