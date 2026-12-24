// The performer of a finished treatment, corrected in the medical record (RULEBOOK 60, 0255): a signed statement by the person the record names now, or by
// the supervising doctor of that treatment, saying who really did it. The first name stays readable. The commission does not move here: the cashier, manager or
// finance asks for that afterwards (commission.ts correctPerformer).
import type pg from "pg";
import { type StepUp, verifyStepUp } from "../../auth/server";
import { command, read, SafetyError } from "../safety/safety";

/** `treatments`: the treatments of the visit the reader may correct, with who the record names now. */
/** `assistants`: who assisted in those treatments, null when nobody did (0347). */
export type PerformerChoices = { treatments: Record<string, string>; assistants?: Record<string, string | null>; people: { id: string; name: string }[] };
export const performerChoices = (db: pg.ClientBase, visitId: string) => read<PerformerChoices>(db, `select treatment_performer_choices($1) as r`, [visitId]);

export async function correctRecordPerformer(db: pg.ClientBase, key: string, executionId: string, staffId: string, reason: string, stepUp: StepUp) {
  if (!(await verifyStepUp(db, stepUp))) throw new SafetyError("ERR_FORBIDDEN", "step_up_required");
  const out = await command<string>(db, "treatment_performer_correct", key, { execution_id: executionId, staff_id: staffId, reason },
    `select treatment_performer_correct($1, $2, $3, $4) as r`, [key, executionId, staffId, reason]);
  return { id: out.result, replayed: out.replayed };
}

/** The assistant, corrected the same way (0347, question 66); `staffId` null: nobody assisted. The assistant's commission follows at once. */
export async function correctRecordAssistant(db: pg.ClientBase, key: string, executionId: string, staffId: string | null, reason: string, stepUp: StepUp) {
  if (!(await verifyStepUp(db, stepUp))) throw new SafetyError("ERR_FORBIDDEN", "step_up_required");
  const out = await command<string>(db, "treatment_assistant_correct", key, { execution_id: executionId, staff_id: staffId, reason },
    `select treatment_assistant_correct($1, $2, $3, $4) as r`, [key, executionId, staffId, reason]);
  return { id: out.result, replayed: out.replayed };
}
