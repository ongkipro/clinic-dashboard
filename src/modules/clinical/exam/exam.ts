// Lembar Pemeriksaan (PR-10, CLIN-004, CLIN-012; T-052). Every call runs inside withTenantContext; the
// database decides who may (a doctor of the visit's branch opens; only the author edits a draft), what is
// valid and what is visible (clinical readers vs the plan projection for BC / FO / nurse / therapist).
// Writers go through runCommand with the caller's idempotency key and the production go-live gate. Readers
// return the database JSON as is (snake_case, ISO dates); money is integer rupiah, doses integer micro-units.
import type pg from "pg";
import { type StepUp, verifyStepUp } from "../../../auth/server";
import { CommandError, type Json } from "../../../lib/command";
import type { ALLERGY_ROLES, DOSE_UNITS, DRAFT_EVENTS, FACT_KINDS, MAP_LAYERS, MAP_TEMPLATES, PLAN_STATES, VERIFY_DECISIONS } from "../schema";
import { refusals } from "../../refusals";
import type { DoctorChoice } from "../../visits/doctor";
import type { TicketState } from "../../visits/queue/queue";
import type { ItemState, OffReason } from "./plan-state";

const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]);

export class ExamError extends CommandError {}
const { call, command } = refusals(ExamError, KNOWN);
async function read<T>(db: pg.ClientBase, sql: string, args: unknown[]): Promise<T> {
  return (await call(() => db.query(sql, args))).rows[0].r as T;
}

export type Decision = (typeof VERIFY_DECISIONS)[number];
export type MapTemplate = (typeof MAP_TEMPLATES)[number];
export type MapLayer = (typeof MAP_LAYERS)[number];
export type DoseUnit = (typeof DOSE_UNITS)[number];
export type PlanState = (typeof PLAN_STATES)[number];

// ── Writers ──────────────────────────────────────────────────────────────────────────────────────
export async function openExam(db: pg.ClientBase, key: string, visitId: string) {
  const out = await command<string>(db, "exam_open", key, { visit_id: visitId }, `select exam_open($1) as r`, [visitId]);
  return { examId: out.result, replayed: out.replayed };
}

// Mulai Pemeriksaan (0673): starting takes a free patient. A colleague's patient is refused other_doctor, unless `take` was answered on the doctor the page
// showed (`seen`); one whose examination a colleague began is exam_of_colleague. openExam above stays for the former app and the tests.
export async function startExam(db: pg.ClientBase, key: string, visitId: string, seen: string | null = null, take = false) {
  const out = await command<string>(db, "exam.start", key, { visit_id: visitId, seen, take }, `select exam_start($1, $2, $3) as r`, [visitId, seen, take]);
  return { examId: out.result, replayed: out.replayed };
}

// Absent keys stay unchanged; the database refuses unknown keys, bad templates, vitals and codes.
export type ExamPayload = {
  subjective?: string | null; objective?: string | null; assessment?: string | null; plan_note?: string | null;
  template_key?: string | null; template_values?: Record<string, string>; vitals?: Record<string, number>; icd10_codes?: string[];
};
export async function saveExam(db: pg.ClientBase, key: string, examId: string, payload: ExamPayload | Record<string, unknown>, shown?: string | null) {
  const body = { examination_id: examId, payload: payload as Json };
  const out = shown === undefined
    ? await command<null>(db, "exam_save", key, body, `select exam_save($1, $2::jsonb) as r`, [examId, JSON.stringify(payload)])
    : await command<string>(db, "exam_save", key, { ...body, shown }, `select exam_save($1, $2::jsonb, $3::timestamptz) as r`, [examId, JSON.stringify(payload), shown]);
  return { replayed: out.replayed, ...(out.result ? { shown: out.result } : {}) };
}

// CLIN-004: returns the verification's version (1, then +1 per changed re-decision while a draft). "confirmed" keeps the value the sheet
// shows, an earlier doctor's correction included (0206), and on an allergy this examination cleared undoes the clearing (0190).
// `shown` (0206): the fact's, caution's or cleared allergy's `shown` as the page rendered it (text, microseconds kept); a decision made
// since is refused (ERR_VERSION_CONFLICT stale_version). A screen passes it; a caller without a screen (tests) decides on what is stored.
export async function verifyFact(db: pg.ClientBase, key: string, examId: string, factId: string, decision: Decision, value: string | null = null, shown?: string) {
  const body = { examination_id: examId, fact_id: factId, decision, value };
  const out = shown === undefined
    ? await command<number>(db, "intake_verify", key, body, `select intake_verify($1, $2, $3, $4) as r`, [examId, factId, decision, value])
    : await command<number>(db, "intake_verify", key, { ...body, shown }, `select intake_verify($1, $2, $3, $4, $5::timestamptz) as r`, [examId, factId, decision, value, shown]);
  return { version: out.result, replayed: out.replayed };
}

// "Semua Benar" (AU-clinical-8): one press confirms several facts, all or none, each on the value its row showed.
export async function confirmFacts(db: pg.ClientBase, key: string, examId: string, facts: { fact: string; shown: string }[]) {
  const out = await command<number>(db, "intake_verify_all", key, { examination_id: examId, facts }, `select count(intake_verify($1, x.fact, 'confirmed', null, x.shown)) as r from jsonb_to_recordset($2::jsonb) x(fact uuid, shown timestamptz)`, [examId, JSON.stringify(facts)]);
  return { replayed: out.replayed };
}

// Rule 108 (0218): an allergy heard outside the intake. Staff on an open visit of their branch: unverified, the doctors are told. A doctor on
// any visit of the branch, also signed or closed: recorded and verified at once. `already`: the same allergy stands (never told to front office).
export async function addAllergy(db: pg.ClientBase, key: string, visitId: string, value: string) {
  const out = await command<{ recorded: true; already?: true }>(db, "allergy_add", key, { visit_id: visitId, value }, `select allergy_add($1, $2) as r`, [visitId, value]);
  return { already: out.result.already === true, replayed: out.replayed };
}
// Rules 108, 109 (0218): a doctor's decision on one allergy, on any visit of the branch. Clearing needs a reason. `shown`: the caution's.
export type AllergyDecision = { decision: "confirmed" } | { decision: "corrected"; value: string } | { decision: "cleared"; reason: string };
export async function decideAllergy(db: pg.ClientBase, key: string, visitId: string, factId: string, d: AllergyDecision, shown: string) {
  const value = d.decision === "corrected" ? d.value : null;
  const reason = d.decision === "cleared" ? d.reason : null;
  const out = await command(db, "allergy_decide", key, { visit_id: visitId, fact_id: factId, decision: d.decision, value, reason, shown },
    `select allergy_decide($1, $2, $3, $4, $5, $6::timestamptz) as r`, [visitId, factId, d.decision, value, reason, shown]);
  return { replayed: out.replayed };
}

// Rule 126 (0219): the doctor's own safety questions. A question left out keeps its answer; "yes" to an allergy needs its name.
export const SAFETY_QUESTIONS = ["allergy", "medication", "pregnancy", "isotretinoin", "blood_thinner", "thick_scar", "cold_sore", "infection", "other_clinic", "sunburn", "nerve_muscle", "implant"] as const;
export type SafetyQuestion = (typeof SAFETY_QUESTIONS)[number];
export type SafetyAnswers = Partial<Record<SafetyQuestion, { a: "yes" | "no" | "unknown"; note?: string; last?: string }>>; // `last`: the day the last isotretinoin was taken (0338)
/** `shown`: the stored answers the page showed (0391). One changed since is refused with answers_changed, never overwritten; without it (tests) nothing is compared. */
export async function saveAnswers(db: pg.ClientBase, key: string, examId: string, answers: SafetyAnswers, shown?: SafetyAnswers) {
  const out = shown === undefined
    ? await command(db, "exam_answers_save", key, { examination_id: examId, answers: answers as Json }, `select exam_answers_save($1, $2::jsonb) as r`, [examId, JSON.stringify(answers)])
    : await command(db, "exam_answers_save", key, { examination_id: examId, answers: answers as Json, shown: shown as Json }, `select exam_answers_save($1, $2::jsonb, $3::jsonb) as r`, [examId, JSON.stringify(answers), JSON.stringify(shown)]);
  return { replayed: out.replayed };
}

// ── Hand-over (rule 110; 0219) ─────────────────────────────────────────────────────────────────────
// `fromId`: the doctor the page showed as the author; another one now is ERR_VERSION_CONFLICT stale_version (two doctors at once). The
// first draft stays as an unchangeable copy; the receiver starts with an empty sheet and signs under their own name.
export async function handOverExam(db: pg.ClientBase, key: string, examId: string, fromId: string, toId: string, reason: string) {
  const out = await command(db, "exam_hand_over", key, { examination_id: examId, from: fromId, to: toId, reason }, `select exam_hand_over($1, $2, $3, $4) as r`, [examId, fromId, toId, reason]);
  return { replayed: out.replayed };
}
// Neither the first doctor nor the facility head can be reached: another doctor takes it, with a note of the attempts.
export async function takeOverExam(db: pg.ClientBase, key: string, examId: string, fromId: string, reason: string, contactNote: string) {
  const out = await command(db, "exam_take_over", key, { examination_id: examId, from: fromId, reason, contact_note: contactNote }, `select exam_take_over($1, $2, $3, $4) as r`, [examId, fromId, reason, contactNote]);
  return { replayed: out.replayed };
}
// The visit is closed and the first doctor can no longer sign: the facility head closes the draft as unfinished, with the step-up of signing.
export async function closeUnfinished(db: pg.ClientBase, key: string, examId: string, fromId: string, note: string, stepUp: StepUp) {
  if (!(await verifyStepUp(db, stepUp))) throw new ExamError("ERR_FORBIDDEN", "step_up_required");
  const out = await command(db, "exam_close_unfinished", key, { examination_id: examId, from: fromId, note }, `select exam_close_unfinished($1, $2, $3) as r`, [examId, fromId, note]);
  return { replayed: out.replayed };
}
export type HandOverOptions = { can_take: boolean; doctors: { id: string; name: string }[] };
export const handOverOptions = (db: pg.ClientBase, examId: string) => read<HandOverOptions>(db, `select exam_hand_over_options($1) as r`, [examId]);

export type MarkInput = {
  template: MapTemplate; layer: MapLayer; x: number; y: number; label: string;
  catalog_version_id?: string; dose_micro?: number; dose_unit?: DoseUnit;
};
export async function setMark(db: pg.ClientBase, key: string, examId: string, mark: MarkInput) {
  const out = await command<string>(db, "mark_set", key, { examination_id: examId, mark: mark as unknown as Json }, `select mark_set($1, $2::jsonb) as r`, [examId, JSON.stringify(mark)]);
  return { markId: out.result, replayed: out.replayed };
}
export async function removeMark(db: pg.ClientBase, key: string, examId: string, markId: string) {
  const out = await command(db, "mark_remove", key, { examination_id: examId, mark_id: markId }, `select mark_remove($1, $2) as r`, [examId, markId]);
  return { replayed: out.replayed };
}

export async function createPlan(db: pg.ClientBase, key: string, examId: string, title: string, condition: string) {
  const out = await command<string>(db, "plan_create", key, { examination_id: examId, title, condition }, `select plan_create($1, $2, $3) as r`, [examId, title, condition]);
  return { planId: out.result, replayed: out.replayed };
}
export type PlanItemInput = { stage: number; catalog_version_id: string; qty: number; dose_micro?: number; dose_unit?: DoseUnit; note?: string };
export async function addPlanItem(db: pg.ClientBase, key: string, examId: string, planId: string, item: PlanItemInput) {
  const out = await command<string>(db, "plan_item_add", key, { examination_id: examId, plan_id: planId, item: item as unknown as Json },
    `select plan_item_add($1, $2, $3::jsonb) as r`, [examId, planId, JSON.stringify(item)]);
  return { itemId: out.result, replayed: out.replayed };
}
export async function removePlanItem(db: pg.ClientBase, key: string, examId: string, itemId: string) {
  const out = await command(db, "plan_item_remove", key, { examination_id: examId, item_id: itemId }, `select plan_item_remove($1, $2) as r`, [examId, itemId]);
  return { replayed: out.replayed };
}
export async function closePlan(db: pg.ClientBase, key: string, examId: string, planId: string, state: "completed" | "stopped") {
  const out = await command(db, "plan_close", key, { examination_id: examId, plan_id: planId, state }, `select plan_close($1, $2, $3) as r`, [examId, planId, state]);
  return { replayed: out.replayed };
}

// ── Readers ──────────────────────────────────────────────────────────────────────────────────────
export type QueueVisit = {
  id: string; kind: string; checked_in_at: string; patient_id: string; patient_name: string; patient_mrn: string;
  intake: string; doctor: string; closed: boolean; intake_state: "draft" | "sent" | null;
  exam_id: string | null; exam_state: "draft" | "signed" | "unfinished" | null; author_id: string | null; author_name: string | null; cautions: number;
  service: string | null; purpose: string | null; // what was booked, or why a walk-in came (0583)
  // 0673: whose patient she is (null: nobody's yet), her hour (null: no appointment) and today's number.
  doctor_id?: string | null; doctor_name?: string | null; doctor_how?: "exam" | "desk" | "taken" | "handed" | "released" | "booked" | null; doctor_since?: string | null; starts_at?: string | null;
  ticket?: null | { id: string; number: string; state: TicketState; called_at: string | null; room_id: string | null; room_name: string | null; called_by_name: string | null };
};
export type Queue = { today: string; branch_name: string; visits: QueueVisit[]; doctors?: DoctorChoice[]; rooms?: { id: string; name: string }[] }; // `rooms`: the consultation rooms
export const examQueue = (db: pg.ClientBase, branchId: string) => read<Queue>(db, `select pemeriksaan_visits($1) as r`, [branchId]);

/** Why the patient came, on the sheet as on the list: read by who may open the sheet (0626). */
export const visitCameFor = (db: pg.ClientBase, visitId: string) => read<Pick<QueueVisit, "service" | "purpose">>(db, `select visit_came_for($1) as r`, [visitId]);

export type Caution = { fact_id: string; kind: "allergy"; value: string; provenance: "bc_captured_unverified" | "staff_reported" | "imported" | "clinician_verified"; reported_as?: (typeof ALLERGY_ROLES)[number]; sent_at: string; verified_at?: string; decision?: Decision; shown: string };
// `value`: the text in force before this examination (the BC's, or a later doctor's correction, 0206); `verification`: this examination's
// own decision while it is the latest one. `shown`: when the decision in force was made, else when the intake was sent (verifyFact).
export type SheetFact = {
  id: string; kind: (typeof FACT_KINDS)[number]; value: string; provenance: string; prior: boolean;
  verification: null | { decision: Decision; corrected_value: string | null; version: number; verified_at: string; provenance: "clinician_verified" };
  shown: string;
};
export type Mark = { id: string; template: MapTemplate; layer: MapLayer; x: number; y: number; label: string; catalog_version_id?: string; dose_micro?: number; dose_unit?: DoseUnit };
export type PlanItem = {
  id: string; stage: number; item_id: string; version_id: string; name: string; kind: string; qty: number; unit_price: number | null; line_total: number | null;
  dose_micro?: number; dose_unit?: DoseUnit; note?: string; examination_id?: string;
  held?: true; // the doctor holds this item back for a contraindication (0310): not offered for sale, not to start
  refused?: true; // the patient refuses this item in writing (0248): not offered for sale, not to start
  rx?: true; // P2 (0328): its number stands for obat keras: only by a prescription, never offered as a sale
  once?: true; // 0641: a course line of more than one time: one treatment gives one time, whatever was paid (filler, toxin and threads go in at once)
  off?: OffReason; // 0662: service not offered at this branch or product stopped in Stok; 0664: package not sold now
  state?: ItemState; // what the patient already has of it (0455); absent: nothing yet
};
export type Plan = { id: string; title: string; state: PlanState; created_at: string; condition?: string; created_exam_id?: string; items: PlanItem[] };
export type DraftCopy = {
  id: string; kind: (typeof DRAFT_EVENTS)[number]; reason: string | null; contact_note: string | null; created_at: string; author_name: string; to_name: string | null; by_name: string;
  content: { subjective: string | null; objective: string | null; assessment: string | null; plan_note: string | null; template_key: string | null; template_values: Record<string, string>;
    vitals: Record<string, number>; icd10_codes: string[]; marks: { label: string }[]; safety_answers?: SafetyAnswers };
};
export type Sheet = {
  visit: { id: string; branch_id: string; checked_in_at: string; closed: boolean; intake: string; doctor: string; service_category: string | null; service_devices: string[]; joined_categories: string[]; past_day: boolean };
  patient: { id: string; name: string; mrn: string; birth_date: string | null; sex: string };
  cautions: Caution[];
  // Allergies this draft cleared that the sheet no longer shows (0190): verifyFact(…, "confirmed") puts `value` back.
  cleared_allergies: { fact_id: string; value: string; shown: string }[];
  intake: null | {
    id: string; state: "draft" | "sent"; complaint: string | null; sent_at: string | null; author_id: string; author_name: string;
    observation: { chips: string[]; note: string | null } | null; facts: SheetFact[];
  };
  examination: null | {
    id: string; author_id: string; author_name: string; subjective: string | null; objective: string | null; assessment: string | null;
    plan_note: string | null; template_key: string | null; template_values: Record<string, string>; vitals: Record<string, number>; icd10_codes: string[];
    updated_at: string; shown_parts: string; marks: Mark[]; // `shown_parts`: hash of the marks, verified facts and safety answers of this same read (0338)
    // 0219: the safety answers; signed after the day of the visit (no correction window); the parts changed after the visit closed; the copies of the draft.
    safety_answers: SafetyAnswers; signed_late: boolean; added_after_close: string[]; copies: DraftCopy[];
  } & (
    // A signed examination (T-053) shows its latest version's content with the signature and version (exam_sheet, 0071).
    | { state: "draft"; signed_at: null; signed_as: null; version: null; content_hash: null }
    // Closed by the facility head because its doctor could no longer sign (0219): final, never signed.
    | { state: "unfinished"; signed_at: null; signed_as: null; version: null; content_hash: null }
    | { state: "signed"; signed_at: string; signed_as: "doctor"; version: number; content_hash: string }
  );
  earlier: { visit_id: string; checked_in_at: string; branch_name: string; complaint: string | null; assessment: string | null; icd10_codes: string[] | null; author_name: string | null }[];
  plans: Plan[];
};
// The doctor's sheet of a visit (one read; audited as a clinical read).
export const examSheet = async (db: pg.ClientBase, visitId: string): Promise<Sheet> => {
  const { plan_states, ...sheet } = await read<Sheet & { plan_states: States }>(db, `select exam_sheet($1) as r`, [visitId]);
  return { ...sheet, plans: withStates(sheet.plans, plan_states) };
};
type States = Record<string, ItemState> | undefined;
const withStates = (plans: Plan[], states: States): Plan[] => plans.map((p) => ({ ...p, items: p.items.map((i) => (states?.[i.id] ? { ...i, state: states[i.id] } : i)) }));

// The plan projection for BC / FO / doctor / nurse / therapist: titles, items and live prices, and what the patient already has of each item.
export type PlanOptions = { visit_id: string; plans: Plan[] };
export const planOptions = async (db: pg.ClientBase, visitId: string): Promise<PlanOptions> => {
  const { states, ...r } = await read<PlanOptions & { states: States }>(db, `select plan_options($1) as r`, [visitId]);
  return { ...r, plans: withStates(r.plans, states) };
};

export async function catalogOff(db: pg.ClientBase): Promise<Map<string, OffReason>> {
  const rows = await read<{ item_id: string; why: OffReason }[]>(db, `select catalog_off_here() as r`, []);
  const out = new Map(rows.map((x) => [x.item_id, x.why]));
  // 0664: catalog_stopped also lists products; those have their reason from catalog_off_here
  for (const x of await read<{ item_id: string; kind: string }[]>(db, `select catalog_stopped() as r`, [])) if (x.kind === "package") out.set(x.item_id, "package_not_sold_now");
  return out;
}
export const withOff = (plans: Plan[], off: ReadonlyMap<string, OffReason>): Plan[] =>
  plans.map((p) => ({ ...p, items: p.items.map((i) => { const why = off.get(i.item_id); return why ? { ...i, off: why } : i; }) }));

export type EarlierVisit = {
  visit_id: string; checked_in_at: string; branch_name: string; here: boolean;
  complaint: string | null; assessment: string | null; icd10_codes: string[] | null;
  author_name: string | null; exam_state: "draft" | "signed" | "unfinished" | null;
  treatments: string[];
};
export type EarlierList = { visits: EarlierVisit[]; more: boolean };
export const examEarlier = (db: pg.ClientBase, visitId: string, last?: string | null) =>
  read<EarlierList>(db, `select exam_earlier($1, $2) as r`, [visitId, last ?? null]);
