// What the treatments of a visit that have not begun still wait for (GAPS N05.2, 0248 treatment_open_points): the blockers of the room and of the start
// itself, for the examination sheet, which must not promise a start on the doctor's signature alone.
import type pg from "pg";
import { CommandError, type ErrorCode } from "../../lib/command";
import type { Steps } from "./treatment";

export type OpenPoints = { closed: boolean; steps: Pick<Steps, "selection" | "payment">; items: { plan_item_id: string; name: string; stage: number; blockers: string[] }[] };
export async function treatmentOpenPoints(db: pg.ClientBase, visitId: string): Promise<OpenPoints> {
  try {
    return (await db.query(`select treatment_open_points($1) as r`, [visitId])).rows[0].r as OpenPoints;
  } catch (e) {
    const m = /^(ERR_FORBIDDEN|ERR_NOT_FOUND):/.exec((e as { message?: string }).message ?? "");
    if (m) throw new CommandError(m[1] as ErrorCode);
    throw e;
  }
}
