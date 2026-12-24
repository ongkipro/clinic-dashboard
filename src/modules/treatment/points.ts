// Points and doses really given in a treatment (treatment_points, one insert-only version per save), the plan they start from, and the earlier sessions
// on the examination sheet. The database decides authority; after the note is signed a change is a signed correction with the second factor.
import type pg from "pg";
import { type StepUp, verifyStepUp } from "../../auth/server";
import type { Json } from "../../lib/command";
import { command, read, SafetyError } from "../safety/safety";
import type { Point, Used } from "./point-sums";
import type { Outcome } from "./treatment";

export type DonePoints = { version: number; points: Point[]; saved_by: string; saved_at: string; reason?: string; signed_at?: string };
export type ItemPoints = {
  plan_item_id: string; execution_id: string | null; injected: boolean; plan: { signed_at: string; doctor: string; points: Point[] } | null; done: DonePoints | null;
  products: { id: string; name: string }[]; may: "write" | "correct" | null; used: Used[] | null;
};
/** The points of the treatments of one visit, for the room (audited). */
export const treatmentPoints = (db: pg.ClientBase, visitId: string) => read<{ timezone: string; items: ItemPoints[] }>(db, `select treatment_points($1) as r`, [visitId]);

export type PointInput = Omit<Point, "name">;
/** `seen`: the version the screen showed (0: none). `correct`: the note is signed already. */
export async function savePoints(db: pg.ClientBase, key: string, executionId: string, points: PointInput[], seen: number, correct?: { reason: string; stepUp: StepUp }) {
  if (correct && !(await verifyStepUp(db, correct.stepUp))) throw new SafetyError("ERR_FORBIDDEN", "step_up_required");
  const p: Record<string, Json> = { points: points as unknown as Json, seen, sign: !!correct, ...(correct ? { reason: correct.reason } : {}) };
  const out = await command<{ id: string; version: number }>(db, "treatment_points_save", key, { execution_id: executionId, set: p }, `select treatment_points_save($1, $2::jsonb) as r`, [executionId, JSON.stringify(p)]);
  return { ...out.result, replayed: out.replayed };
}

export type PointSession = { execution_id: string; name: string; finished_at: string; timezone: string; branch: string; outcome: Outcome; performer: string; points: Point[] };
/** Sesi lalu: the last five treatments of this patient with points, for the readers of the examination sheet (audited). */
export const pointSessions = (db: pg.ClientBase, visitId: string) => read<PointSession[]>(db, `select patient_point_sessions($1) as r`, [visitId]);
/** The points of an earlier session into the doctor's own open draft; a point that stands there already is left out. */
export async function marksFromSession(db: pg.ClientBase, key: string, examId: string, executionId: string) {
  const out = await command<number>(db, "marks_from_session", key, { examination_id: examId, execution_id: executionId }, `select marks_from_session($1, $2) as r`, [examId, executionId]);
  return { added: out.result, replayed: out.replayed };
}
