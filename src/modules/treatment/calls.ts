// Follow-up calls after a treatment (rulebook 139, 0258). They come only from the "telepon" moments a responsible doctor confirmed. Nothing is sent from
// here: staff call, and after two misses send a neutral message by hand. The front office sees name and number, never the treatment or the answers.
import type pg from "pg";
import type { Json } from "../../lib/command";
import { command, read } from "../safety/safety";

export type CallView = "due" | "next" | "closed";
export type CallState = "open" | "waiting_doctor" | "done" | "unreached" | "stopped";
export type FollowUpCall = {
  id: string; patient_id: string; patient_name: string; patient_mrn: string; phone: string | null; treated_on: string; due_on: string; state: CallState; missed: number; message_sent: boolean;
  /** The branch is closed until and on its day: made today, or given to somebody (0344). */
  ahead: boolean;
  closed_at: string | null; last_at: string | null; last_by: string | null; complaint_id: string | null;
  // clinical roles only
  visit_id?: string; /** Tes spot to be looked at that day (0543). */ test_spots?: string | null; watched?: boolean; answers?: Record<string, boolean> | null; note?: string | null; treatments?: string | null; doctor?: string | null;
};
export const followUpCalls = (db: pg.ClientBase, view: CallView) => read<{ today: string; role: string; calls: FollowUpCall[] }>(db, `select followup_call_list($1) as r`, [view]);

export type CallResult = { state: CallState; missed: number; complaint_id: string | null };
/** `seen`: the number of misses the screen showed; one unanswered call noted twice counts once (0268). */
export type CallInput = { result: "reached"; answers: Record<string, boolean>; note?: string } | { result: "missed"; seen: number } | { result: "message_sent" };
export async function recordCall(db: pg.ClientBase, key: string, callId: string, p: CallInput) {
  const out = await command<CallResult>(db, "followup_call_record", key, { call_id: callId, call: p as Record<string, Json> }, `select followup_call_record($1, $2::jsonb) as r`, [callId, JSON.stringify(p)]);
  return { ...out.result, replayed: out.replayed };
}
export async function decideCall(db: pg.ClientBase, key: string, callId: string, p: { decision: "call_again"; on: string; note?: string } | { decision: "stopped"; note: string }) {
  const out = await command(db, "followup_call_decide", key, { call_id: callId, decision: p as Record<string, Json> }, `select followup_call_decide($1, $2::jsonb) as r`, [callId, JSON.stringify(p)]);
  return { replayed: out.replayed };
}
