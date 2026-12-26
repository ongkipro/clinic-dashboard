// Mutu Layanan (migration 0397): the four national quality indicators every clinic measures (Permenkes 30/2022 Pasal 4(2), profiles in its annex): hand hygiene, protective
// equipment and patient identification per month, patient satisfaction per half year. The clinic writes two totals per indicator; nobody observed is named and nothing
// is sent. Writers: facility head and manager at the active branch. A correction is a new version.
import type pg from "pg";
import type { Json } from "../../lib/command";
import { command, read } from "./safety";
import type { QUALITY_INDICATORS } from "./schema";

export type Indicator = (typeof QUALITY_INDICATORS)[number];
export type QualityResult = {
  indicator: Indicator; period: string; version: number; observed: number; met: number; respondents: number | null; recorded_name: string; recorded_as: string; recorded_at: string;
};
export type QualityYear = { role: string; today: string; can_write: boolean; results: QualityResult[]; patients: [number, number] };
export const qualityYear = (db: pg.ClientBase, branchId: string, year: number) => read<QualityYear>(db, `select quality_year($1, $2) as r`, [branchId, year]);

export type QualityInput = { indicator: Indicator; period: string; observed: number; met: number; respondents?: number; seen: number };
/** `seen`: the version on the page (0 for none); a result saved since then refuses (result_changed). */
export async function recordQuality(db: pg.ClientBase, key: string, branchId: string, q: QualityInput) {
  const p: Record<string, Json> = { indicator: q.indicator, period: q.period, observed: q.observed, met: q.met, seen: q.seen };
  if (q.respondents !== undefined) p.respondents = q.respondents;
  const out = await command<string>(db, "quality_record", key, { branch_id: branchId, result: p }, `select quality_record($1, $2, $3::jsonb) as r`, [key, branchId, JSON.stringify(p)]);
  return { resultId: out.result, replayed: out.replayed };
}

export { HAND_MINIMUM, reached, score, surveySize, TARGET } from "./quality-figures";
