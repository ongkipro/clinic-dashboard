// Many points of the plan in one save, and named patterns of points (CF-6, 0509): names and places of one doctor, readable by the doctors of the clinic. A
// pattern never holds a dose or a product; the database refuses one that does.
import type pg from "pg";
import type { Json } from "../../../lib/command";
import { refusals } from "../../refusals";
import { ExamError, type MarkInput } from "./exam";

const { call, command } = refusals(ExamError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]));

export type PlanPoint = Omit<MarkInput, "layer" | "dose_micro" | "dose_unit"> & Required<Pick<MarkInput, "dose_micro" | "dose_unit">>;
/** `seen`: the ids of the treatment points the screen showed; the save replaces exactly those. */
export async function saveMarks(db: pg.ClientBase, key: string, examId: string, seen: string[], points: PlanPoint[]) {
  const p = { seen, points };
  const out = await command<number>(db, "marks_save", key, { examination_id: examId, ...p } as unknown as Record<string, Json>, `select marks_save($1, $2::jsonb) as r`, [examId, JSON.stringify(p)]);
  return { points: out.result, replayed: out.replayed };
}

export type PatternPlace = Pick<MarkInput, "template" | "x" | "y" | "label">;
export type Pattern = { id: string; name: string; points: PatternPlace[]; by: string; own: boolean };
export const pointPatterns = async (db: pg.ClientBase): Promise<Pattern[]> => (await call(() => db.query(`select point_patterns_list() as r`))).rows[0].r as Pattern[];
export async function savePattern(db: pg.ClientBase, key: string, name: string, points: PatternPlace[]) {
  const out = await command<string>(db, "point_pattern_save", key, { name, points } as unknown as Record<string, Json>, `select point_pattern_save($1, $2::jsonb) as r`, [name, JSON.stringify(points)]);
  return { patternId: out.result, replayed: out.replayed };
}
export async function removePattern(db: pg.ClientBase, key: string, patternId: string) {
  const out = await command(db, "point_pattern_remove", key, { pattern_id: patternId }, `select point_pattern_remove($1) as r`, [patternId]);
  return { replayed: out.replayed };
}
