// Satisfaction surveys (PR-78; T-098, migration 0113, DEC-110). One survey per closed visit, a score 1–5 and nothing else (no free text:
// no clinical content). A score of 2 or less opens the visit branch manager's "Skor survei rendah" follow-up in the same transaction and is
// shows nothing else: no score decides who is asked for a review (0243, rulebook 189; review_eligible is false for new surveys). The database decides who records
// and who reads (and the identity each reader sees); the readers give K26 (average score and % ≤ 2 by visit branch).
import type pg from "pg";
import { CommandError, runCommand, type ErrorCode } from "../../../lib/command";
import { withResidencyTx } from "../../public-site/booking/db";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import { pageUrl } from "../patient-page/page";

export class SurveyError extends CommandError {}
const CODE = /^(ERR_[A-Z_]+):?\s*(.*)$/;
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT", "ERR_GATE_CLOSED"]);
async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof CommandError) throw e;
    const m = CODE.exec((e as { message?: string }).message ?? "");
    if (m && KNOWN.has(m[1])) throw new SurveyError(m[1] as ErrorCode, m[2] || undefined);
    throw e;
  }
}

export type SurveyScore = 1 | 2 | 3 | 4 | 5;
// Keyed (runCommand + command_key): a replay of the same key answers the first survey; another key on a surveyed visit is refused.
export async function recordSurvey(db: pg.ClientBase, key: string, input: { visitId: string; score: SurveyScore }) {
  await assertProductionGoLive(db);
  const body = { visit_id: input.visitId, score: input.score };
  const out = await call(() => runCommand<string>(db, { command: "survey_record", key, body },
    async (c) => (await c.query(`select survey_record($1, $2::jsonb) r`, [key, JSON.stringify(body)])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return { surveyId: out.result, replayed: out.replayed };
}

export type SurveyRow = { id: string; branch_id: string; branch_name: string; day: string; score: SurveyScore; review_eligible: boolean;
  followup_state: "open" | "done" | "dismissed" | null; consent_masked: boolean; patient_name: string | null; patient_mrn: string | null;
  recorded_at: string };
export type SurveyRange = { branchId?: string; from?: string; to?: string };
export const surveyList = (db: pg.ClientBase, r: SurveyRange = {}) =>
  call(async () => (await db.query(`select survey_list($1, $2::date, $3::date) r`, [r.branchId ?? null, r.from ?? null, r.to ?? null])).rows[0].r as
    { role: string; rows: SurveyRow[] });

// K26: per visit branch — total, low_count (score ≤ 2), avg_score and low_pct computed in SQL numeric and rounded to 2 places there
// (no float arithmetic in the database; JSON carries the rounded values).
export type SurveySummary = { branch_id: string; total: number; low_count: number; avg_score: number; low_pct: number };
export const surveySummary = (db: pg.ClientBase, r: SurveyRange = {}) =>
  call(async () => (await db.query(`select survey_summary($1, $2::date, $3::date) r`, [r.branchId ?? null, r.from ?? null, r.to ?? null])).rows[0].r as
    SurveySummary[]);

// The question on the receipt (0597, AU-growth-vendor-10): the patient answers by the link or QR, without a code and without her name on the page.
export const SURVEY_TOKEN = /^[0-9a-f]{32}$/;
/** The address for a receipt; null: nothing to ask (no visit, answered, over, cancelled) or no booking host here. */
export async function surveyUrl(db: pg.ClientBase, receiptId: string, env: Partial<Record<string, string>> = process.env): Promise<string | null> {
  if (!pageUrl("/", env)) return null;
  const token = await call(async () => (await db.query<{ r: string | null }>(`select survey_link($1) r`, [receiptId])).rows[0].r);
  return token && pageUrl(`/aftercare/nilai/${token}`, env);
}
export type SurveyPage = { state: "not_found" } | { state: "over" | "early" | "open" | "answered"; clinic_name: string; branch_name: string; accent: string | null; site_slug: string | null; contact: string | null };
export async function surveyPage(db: pg.Pool, token: string): Promise<SurveyPage> {
  if (!SURVEY_TOKEN.test(token)) return { state: "not_found" };
  return (await db.query<{ r: SurveyPage }>(`select survey_page($1) r`, [token])).rows[0].r;
}
/** Her answer; the state after it. A second answer changes nothing and reads "answered". */
export async function answerSurvey(db: pg.Pool, token: string, score: SurveyScore): Promise<SurveyPage["state"]> {
  if (!SURVEY_TOKEN.test(token)) return "not_found";
  const env = process.env;
  return call(() => withResidencyTx(db, env, async (c) => (await c.query<{ r: SurveyPage }>(`select survey_page($1, $2) r`, [token, score])).rows[0].r.state));
}
