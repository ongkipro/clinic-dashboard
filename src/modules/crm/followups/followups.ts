// CRM follow-ups (PR-30; T-093, migration 0108, DEC-105). Tasks come from decided rules — the daily scan (scan.ts) and the no-show trigger
// — never from TypeScript. Staff close them (done with an outcome, dismissed with a note), snooze them (Tunda) or take them; the definers
// decide who reads what (BC its own queue, marketing dormant only and identity only with consent, the auditor masked). Titles come from rule
// codes only: no plan item, service or condition names (W-10).
import { createHash } from "node:crypto";
import type pg from "pg";
import { CommandError, runCommand, type Json } from "../../../lib/command";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import type { FOLLOWUP_DONE_OUTCOMES, FOLLOWUP_QUEUES, FOLLOWUP_RULES, FOLLOWUP_SOURCES, FOLLOWUP_STATES } from "../schema";
import { refusals } from "../../refusals";

export type FollowupRule = (typeof FOLLOWUP_RULES)[number];
export type FollowupSource = (typeof FOLLOWUP_SOURCES)[number];
export type FollowupState = (typeof FOLLOWUP_STATES)[number];
export type FollowupQueue = (typeof FOLLOWUP_QUEUES)[number];
export type DoneOutcome = (typeof FOLLOWUP_DONE_OUTCOMES)[number];

export class FollowupError extends CommandError {}
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]);
const { call } = refusals(FollowupError, KNOWN);
const digest = (s: string) => createHash("sha256").update(s).digest("hex");

export type FollowupUpdate =
  | { action: "done"; outcome: DoneOutcome; note?: string }
  | { action: "dismiss"; note: string }
  | { action: "snooze"; dueOn: string; /** why it waits, read by the next person */ note?: string }
  | { action: "assign"; staffId: string }
  | { action: "unassign" };
// Keyed (runCommand + command_key): a replay answers the first result; the fingerprint carries a digest of the note, never the note.
// `also`: other open tasks of the same patient that one conversation answered, closed with the same outcome (AU-growth-vendor-27). One that a colleague
// closed in the meantime is passed over; the database judges the right on each.
export async function updateFollowup(db: pg.ClientBase, key: string, followupId: string, u: FollowupUpdate & { also?: string[] }) {
  await assertProductionGoLive(db);
  const p: Record<string, Json> = { action: u.action };
  if (u.action === "done") {
    p.outcome = u.outcome;
    if (u.note?.trim()) p.note = u.note.trim();
  }
  if (u.action === "dismiss") p.note = u.note.trim();
  if (u.action === "snooze") {
    p.due_on = u.dueOn;
    if (u.note?.trim()) p.note = u.note.trim();
  }
  if (u.action === "assign") p.staff_id = u.staffId;
  const body: Record<string, Json> = { followup_id: followupId, ...p, note: typeof p.note === "string" ? digest(p.note) : null, ...(u.also?.length ? { also: [...u.also].sort() } : {}) };
  const out = await call(() => runCommand<string>(db, { command: "followup_update", key, body },
    async (c) => {
      const work = (id: string) => c.query<{ r: string }>(`select followup_update($1, $2::jsonb) r`, [id, JSON.stringify(p)]);
      const state = (await work(followupId)).rows[0].r;
      if (u.action === "done" && u.also?.length) {
        const rest = await c.query<{ id: string }>(`select o.id from followups f join followups o on o.tenant_id = f.tenant_id and o.patient_id = f.patient_id and o.id <> f.id
           where f.id = $1 and o.id = any($2::uuid[]) and o.state = 'open' and o.rule_code <> 'referral_thanks' order by o.id`, [followupId, u.also]);
        for (const o of rest.rows) await work(o.id);
      }
      return state;
    }));
  if (!out.ok) throw out.error;
  return { state: out.result as FollowupState, replayed: out.replayed };
}

export type Thanks = { friend: string; friend_mrn: string; amount: number; days: number; may_send: boolean };
export type FollowupRow = {
  id: string; branch_id: string; branch_name: string | null; rule_code: FollowupRule; source_kind: FollowupSource; source_id: string | null;
  step: string; role_queue: FollowupQueue; assignee_staff_id: string | null; assignee_name: string | null; patient_id: string | null;
  patient_name: string | null; patient_mrn: string | null; consent_masked: boolean; promo_blocked: boolean; refill: { product: string | null; handed_on: string | null; ends_on: string | null } | null;
  /** referral_thanks (0528): the friend who came and what the clinic gives as a thank-you. Undefined in an older demo database. */
  thanks?: Thanks | null; original_due_on: string;
  due_on: string; snooze_count: number; due_today: boolean; overdue: boolean; state: FollowupState; outcome: string | null;
  outcome_note: string | null; closed_at: string | null; created_at: string;
};
export type FollowupFilter = "all" | "open" | "due_today" | "overdue" | "done" | "dismissed";
/** What the page asks for: the filters of the list, "closed" (what a person closed, newest first) and one branch (0589). */
export const followupPage = (db: pg.ClientBase, i: { filter: FollowupFilter | "closed"; scope: FollowupScope; rule?: FollowupRule; branch?: string }) =>
  call(async () => (await db.query(`select followup_page($1, $2, $3, $4) r`, [i.filter, i.scope, i.rule ?? null, i.branch ?? null])).rows[0].r as FollowupList);
export type FollowupScope = "all" | "mine" | "unassigned";
export type FollowupList = { role: string; can_write: boolean; now: string; followups: FollowupRow[] };
export const followupList = (db: pg.ClientBase, filter: FollowupFilter = "open", scope: FollowupScope = "all", rule?: FollowupRule) =>
  call(async () => (await db.query(`select followup_list($1, $2, $3) r`, [filter, scope, rule ?? null])).rows[0].r as FollowupList);
/** N1: Central CS and BC see the number of the patient of one own, open task; every showing is in the audit log. Null: no number on record. */
export const followupPhone = (db: pg.ClientBase, followupId: string) =>
  call(async () => (await db.query(`select followup_phone_show($1) r`, [followupId])).rows[0].r as string | null);
/** At the counter: the products of this patient that are about to run out (open refill tasks, only with consent to promotion). */
export const refillDue = (db: pg.ClientBase, patientId: string) =>
  call(async () => (await db.query(`select product_refill_due($1) r`, [patientId])).rows[0].r as { product: string; ends_on: string }[]);
export const followupGet = (db: pg.ClientBase, followupId: string) =>
  call(async () => (await db.query(`select followup_get($1) r`, [followupId])).rows[0].r as { role: string; can_write: boolean; followup: FollowupRow });
