// Time in the room (CF-10, 0542): a target in minutes set by a person at Anestesi Topikal or Pemulihan, "Menunggu Dokter", the assistant of a running treatment,
// and the reader's own unsigned notes in full. Nothing here starts, ends or signs a treatment by itself.
import type pg from "pg";
import { verifyStepUp, type StepUp } from "../../auth/server";
import { CommandError } from "../../lib/command";
import { command, read, SafetyError } from "../safety/safety";
import type { ExecutionState, Stage } from "./treatment";
import { signNote, type TreatmentRecord } from "./record";

export const TIMED: readonly Stage[] = ["anesthesia", "recovery"];
/** Its minutes count and can be set: the two stages, and a drip that runs (0674). */
export const timed = (r: Pick<Running, "stage" | "infusion_started_at">) => TIMED.includes(r.stage) || !!r.infusion_started_at;
export type Running = {
  execution_id: string; visit_id: string; plan_item_id: string; patient_name: string; treatment: string; state: ExecutionState; stage: Stage; stage_started_at: string; paused_at: string | null;
  room: string | null; performer: string | null; assistant_id: string | null; assistant: string | null; /** The target of this stage. */ minutes: number | null;
  /** The minutes this clinic used last for the same service and stage. */ usual: number | null; may_assist: boolean; waits_doctor: string | null;
  /** Where she is now (0674); `room` is its name. */ room_id: string | null; /** Who has the patient; performer and commission stay as they are. */ holder_id: string | null; holder: string | null; holder_since: string | null; holder_note: string | null; holder_note_by: string | null;
  due_at: string | null; infusion_started_at: string | null; last_observed_at: string | null;
};
export type RunningNow = { now: string; running: Running[] };
export const runningNow = (db: pg.ClientBase, visitId?: string) => read<RunningNow>(db, `select treatment_running($1) as r`, [visitId ?? null]);

export async function setTarget(db: pg.ClientBase, key: string, executionId: string, minutes: number | null) {
  return { replayed: (await command<string>(db, "treatment_target_set", key, { execution_id: executionId, minutes }, `select treatment_target_set($1, $2) as r`, [executionId, minutes])).replayed };
}
export async function setWait(db: pg.ClientBase, key: string, executionId: string, on: boolean) {
  return { replayed: (await command<string>(db, "treatment_wait_set", key, { execution_id: executionId, on }, `select treatment_wait_set($1, $2) as r`, [executionId, on])).replayed };
}
export async function setAssistant(db: pg.ClientBase, key: string, executionId: string, staffId: string | null) {
  return { replayed: (await command<string>(db, "treatment_assistant_set", key, { execution_id: executionId, staff_id: staffId }, `select treatment_assistant_set($1, $2, $3) as r`, [key, executionId, staffId])).replayed };
}

export type WaitingNote = Omit<TreatmentRecord, "notes"> & { patient_name: string; patient_mrn: string; points_version: number; product_missing: boolean;
  note: { body: string; details_text: string | null; written_at: string; written_by: string } | null };
export const notesWaiting = (db: pg.ClientBase) => read<WaitingNote[]>(db, `select treatment_notes_waiting() as r`, []);

export type Ticked = { execution: string; /** written_at of the note on the screen */ seen: string; points: number };
/** Signs every ticked note that still reads as it did on the screen, one signature and one hash each. A note changed since is left out and given back; a wrong or old code signs none.
 *  Each note has its own key: a repeat after a lost answer names what that press signed, and never signs another note. */
export async function signNotes(db: pg.ClientBase, key: string, ticked: Ticked[], stepUp: StepUp): Promise<{ signed: string[]; left: { execution: string; reason: string }[] }> {
  if (!(await verifyStepUp(db, stepUp))) throw new SafetyError("ERR_FORBIDDEN", "step_up_required");
  const now = new Map((await notesWaiting(db)).map((n) => [n.execution_id, n]));
  const signed: string[] = [];
  const left: { execution: string; reason: string }[] = [];
  const keyOf = (t: Ticked) => `${key}:${t.execution}`;
  const before = new Set((await db.query<{ key: string }>(`select key from idempotency_records where command = 'treatment_note_sign' and status = 'succeeded' and key = any($1)`, [ticked.map(keyOf)])).rows.map((r) => r.key));
  for (const t of ticked) {
    if (before.has(keyOf(t))) { signed.push(t.execution); continue; }
    const n = now.get(t.execution);
    if (!n?.note) { left.push({ execution: t.execution, reason: "gone" }); continue; }
    if (n.note.written_at !== t.seen || n.points_version !== t.points) { left.push({ execution: t.execution, reason: "changed" }); continue; }
    await db.query("savepoint sign_one");
    try {
      await signNote(db, keyOf(t), t.execution, n.note.body, stepUp, undefined, t.seen, t.points || undefined);
      await db.query("release savepoint sign_one");
      signed.push(t.execution);
    } catch (e) {
      // a refusal of one note leaves the others; anything about the person, the clinic or the server stops all of them
      if (!(e instanceof CommandError) || !["ERR_VERSION_CONFLICT", "ERR_NOT_FOUND"].includes(e.code)) throw e;
      await db.query("rollback to savepoint sign_one");
      left.push({ execution: t.execution, reason: (e as { reason?: string }).reason ?? "changed" });
    }
  }
  return { signed, left };
}
