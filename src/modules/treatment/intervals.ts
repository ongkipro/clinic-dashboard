// Time between treatments (rulebook 116 to 124, 0258): the minimum days and up to three moments to call or see the patient, confirmed per service by one
// responsible doctor and EMPTY until then; they work in the branch that confirmed them or took them over (0344). Too early is a warning, never a refusal: who books sees the days, the room writes why it
// goes on. Kept on the service, so a new version or another branch does not lose it. The four tables of 0258 are in SQL only, without a grant or a policy.
import type pg from "pg";
import type { Json } from "../../lib/command";
import { command, read } from "../safety/safety";
import { startTreatment, type StartInput } from "./treatment";

export type MomentBy = "telepon" | "kontrol";
export type Moment = { day: number; by: MomentBy };
export type IntervalRule = { id: string; min_days: number | null; moments: Moment[]; source: string | null; effective_from: string; confirmed_at: string; confirmed_by: string };
/** The plans that will come into force. The newest confirmation whose day has come counts (0300), so a plan with a newer one that starts no later never does. `rows`: newest first. */
export const plannedRules = (rows: IntervalRule[], today: string) =>
  rows.filter((r, i) => r.effective_from > today && !rows.slice(0, i).some((x) => x.effective_from <= r.effective_from));
/** `now`: in force today, or null. `rows`: every confirmation, newest first; the first id is what `seen` must name. */
export const intervalRule = (db: pg.ClientBase, itemId: string) => read<{ today: string; now: IntervalRule | null; rows: IntervalRule[]; licensed: boolean }>(db, `select interval_rule_get($1) as r`, [itemId]);
export async function setIntervalRule(db: pg.ClientBase, key: string, itemId: string, r: { minDays: number | null; moments: Moment[]; source: string | null; from: string; seen: string | null }) {
  const p: Record<string, Json> = { min_days: r.minDays, moments: r.moments, source: r.source, effective_from: r.from, seen: r.seen };
  const out = await command<string>(db, "interval_rule_set", key, { item_id: itemId, rule: p }, `select interval_rule_set($1, $2::jsonb) as r`, [itemId, JSON.stringify(p)]);
  return { ruleId: out.result, replayed: out.replayed };
}
/** The minimum days in force today by service id. */
export const intervalDays = (db: pg.ClientBase) => read<Record<string, number>>(db, `select interval_days_now() as r`, []);
/** Days a package needs at least: (sessions - 1) x the days between. Null when it fits, or when nothing was confirmed. */
export const packageTooShort = (sessions: number, minDays: number | undefined, validityDays: number) => {
  const needs = minDays ? (sessions - 1) * minDays : 0;
  return needs > validityDays ? needs : null;
};

/** `other`: a different treatment came before this one (0344); who books reads no name. */
export type BookingEarly = { days: number; from: string; other?: true } | null;
export const bookingEarly = (db: pg.ClientBase, patientId: string, catalogVersionId: string, day: string) =>
  read<BookingEarly>(db, `select interval_booking_check($1, $2, $3) as r`, [patientId, catalogVersionId, day]);

export type Early = { days: number; min_days: number; last_on: string; from: string };
/** By plan item id: early = not started and too soon; pairs = a different treatment came shortly before (0344); reasons = written at this visit; controls = the confirmed control days of what ended at this visit. */
export type VisitIntervals = { adopted?: boolean; early: Record<string, Early>; pairs: Record<string, Early & { name: string }>; skin: { name: string; on: string } | null; reasons: Record<string, { reason: string; days: number; last_on: string; by: string }>; controls: Record<string, string[]>; filler: string[] };
export const visitIntervals = (db: pg.ClientBase, visitId: string) => read<VisitIntervals>(db, `select interval_visit($1) as r`, [visitId]);

/** The start, and in the same transaction why it goes on early. Without a warning the reason is not kept (null). */
export async function startWithReason(db: pg.ClientBase, key: string, visitId: string, s: StartInput, reason: string | null) {
  const out = await startTreatment(db, key, visitId, s);
  if (reason) await command<string | null>(db, "treatment_interval_reason", `${key}:reason`, { execution_id: out.executionId, reason }, `select treatment_interval_reason($1, $2) as r`, [out.executionId, reason]);
  return out;
}
