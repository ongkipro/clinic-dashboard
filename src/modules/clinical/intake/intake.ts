// BC Pendampingan intake (PR-9, CLIN-001–003; T-051). Every call runs inside withTenantContext; the database
// decides who may (a BC of the visit's branch, the author for edits), what is a new fact (CLIN-001) and what is
// refused. Writers go through runCommand with the caller's idempotency key and the production go-live gate.
// A refused score / diagnosis / signing field (PR-9, CLIN-003) is a committed, audited value {ok: false, code}
// (never raised, so the audit row survives); database errors are mapped outside runCommand.
import type pg from "pg";
import { CommandError, type Json } from "../../../lib/command";
import type { FACT_KINDS, FACT_PROVENANCE, INTAKE_STATES, SKIN_CHIPS } from "../schema";
import { refusals } from "../../refusals";

const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]);

export class IntakeError extends CommandError {}
const { call, command } = refusals(IntakeError, KNOWN);

export type FactKind = (typeof FACT_KINDS)[number];
export type Provenance = (typeof FACT_PROVENANCE)[number];
export type SkinChip = (typeof SKIN_CHIPS)[number];
export type IntakeState = (typeof INTAKE_STATES)[number];
export type SaveRefusal = "score_field" | "diagnosis_forbidden" | "sign_forbidden";
// The structured "no known allergy" answer: the intake's Tidak ada alergi choice writes exactly this allergy value, and
// the caution readers (exam_cautions, pemeriksaan_visits; 0144) never report it as an allergy, nor let it hide an
// allergy recorded before (every allergy fact whose effective value is not this one stays a caution, 0149). The doctor
// still verifies it like any other fact; a corrected value that names an allergy is a caution again.
export const NO_ALLERGY = "Tidak ada alergi";
// "Tidak tahu" (0218, rule 126) is an open question for the doctor: exam_cautions leaves it out too.

// The draft of the visit (opens it on first use; visits.intake → in_progress).
export async function openIntake(db: pg.ClientBase, key: string, visitId: string): Promise<{ intakeId: string; replayed: boolean }> {
  const out = await command<string>(db, "intake_open", key, { visit_id: visitId }, `select intake_open($1) as r`, [visitId]);
  return { intakeId: out.result, replayed: out.replayed };
}

// What the BC sends: the complaint, facts (a new value, or "same as" the history fact of that kind) and the
// skin observation. The payload is passed as given: the database refuses unknown, score and diagnosis keys.
export type FactInput = { kind: FactKind; value: string | null } | { kind: FactKind; same_as: string };
export type IntakePayload = { complaint?: string | null; facts?: FactInput[]; observation?: { chips: SkinChip[]; note?: string | null } | null };
export type SaveOutcome = { ok: true; replayed: boolean; version?: string } | { ok: false; code: SaveRefusal; replayed: boolean };

export async function saveIntake(
  db: pg.ClientBase,
  key: string,
  intakeId: string,
  payload: IntakePayload | Record<string, unknown>,
  beside?: { goals: Json; shown: string | null },
): Promise<SaveOutcome> {
  const out = beside === undefined
    ? await command<{ ok: boolean; code?: string; version?: string }>(db, "intake_save", key, { intake_id: intakeId, payload: payload as Json },
        `select intake_save($1, $2::jsonb) as r`, [intakeId, JSON.stringify(payload)])
    : await command<{ ok: boolean; code?: string; version?: string }>(db, "intake_save", key,
        { intake_id: intakeId, payload: payload as Json, goals: beside.goals, shown: beside.shown },
        `select intake_save($1, $2::jsonb, $3::jsonb, $4::timestamptz) as r`, [intakeId, JSON.stringify(payload), JSON.stringify(beside.goals), beside.shown]);
  return out.result.ok
    ? { ok: true, replayed: out.replayed, ...(out.result.version ? { version: out.result.version } : {}) }
    : { ok: false, code: out.result.code as SaveRefusal, replayed: out.replayed };
}

// "Kirim ke Dokter": final; visits.intake → done; the doctor role at the branch is alerted.
export async function sendIntake(db: pg.ClientBase, key: string, intakeId: string): Promise<{ replayed: boolean }> {
  const out = await command(db, "intake_send", key, { intake_id: intakeId }, `select intake_send($1) as r`, [intakeId]);
  return { replayed: out.replayed };
}

export type QueueVisit = {
  id: string; kind: string; checkedInAt: Date; patientId: string; patientName: string; patientMrn: string; intake: string; doctor: string; closed: boolean;
  intakeId: string | null; intakeState: IntakeState | null; authorId: string | null; authorName: string | null;
  service: string | null; purpose: string | null; // what was booked, or why a walk-in came (0583)
};
/** Nobody has started with this patient: no intake, and the doctor has not begun either (a doctor may examine without an intake). */
export const notStarted = (v: Pick<QueueVisit, "intakeState" | "doctor" | "closed">) => !v.closed && !v.intakeState && v.doctor !== "in_progress" && v.doctor !== "done";
export type Queue = { today: string; branchName: string; visits: QueueVisit[] };

export async function queue(db: pg.ClientBase, branchId: string): Promise<Queue> {
  const r = (await call(() => db.query(`select pendampingan_visits($1) as r`, [branchId]))).rows[0].r as { today: string; branch_name: string; visits: Record<string, unknown>[] };
  return {
    today: r.today, branchName: r.branch_name,
    visits: r.visits.map((v) => ({
      id: v.id as string, kind: v.kind as string, checkedInAt: new Date(v.checked_in_at as string), patientId: v.patient_id as string, patientName: v.patient_name as string,
      patientMrn: v.patient_mrn as string, intake: v.intake as string, doctor: v.doctor as string, closed: v.closed as boolean,
      intakeId: (v.intake_id as string | null) ?? null, intakeState: (v.intake_state as IntakeState | null) ?? null,
      authorId: (v.author_id as string | null) ?? null, authorName: (v.author_name as string | null) ?? null,
      service: (v.service as string | null) ?? null, purpose: (v.purpose as string | null) ?? null,
    })),
  };
}

// A history fact also carries `current`, the value in force (a doctor's correction or clearing, else the BC's own words in `value`), and when
// a doctor last decided on it (0209).
export type Fact = { id: string; kind: FactKind; value: string; provenance: Provenance; priorFactId?: string | null; sentAt?: Date | null; current?: string; verifiedAt?: Date | null };
export type VisitIntake = {
  visit: { id: string; branchId: string; checkedInAt: Date; closed: boolean; intake: string; doctor: string; selection: string; payment: string;
    serviceCategory: string | null }; // the booked service's (0218); null: a walk-in
  patient: { id: string; name: string; mrn: string; birthDate: string | null; sex: string };
  intake: null | {
    id: string; state: IntakeState; complaint: string | null; authorId: string; authorName: string; sentAt: Date | null; version: string; saved: boolean; reviewedPrior: string[];
    facts: Fact[]; observation: { chips: SkinChip[]; note: string | null } | null;
  };
  history: Fact[];
  visitsBefore: { visitId: string; sentAt: Date; complaint: string | null }[];
};

const fact = (f: Record<string, unknown>): Fact => ({
  id: f.id as string, kind: f.kind as FactKind, value: f.value as string, provenance: f.provenance as Provenance,
  priorFactId: (f.prior_fact_id as string | null) ?? null, sentAt: f.sent_at ? new Date(f.sent_at as string) : null,
  current: (f.current_value as string | undefined) ?? (f.value as string), verifiedAt: f.verified_at ? new Date(f.verified_at as string) : null,
});

// The flow page's data (audited as a clinical read).
export async function visitIntake(db: pg.ClientBase, visitId: string): Promise<VisitIntake> {
  const r = (await call(() => db.query(`select pendampingan_visit($1) as r`, [visitId]))).rows[0].r as Record<string, Record<string, unknown> & Record<string, unknown>[]>;
  const v = r.visit as Record<string, unknown>;
  const p = r.patient as Record<string, unknown>;
  const i = r.intake as Record<string, unknown> | null;
  return {
    visit: { id: v.id as string, branchId: v.branch_id as string, checkedInAt: new Date(v.checked_in_at as string), closed: v.closed as boolean,
      intake: v.intake as string, doctor: v.doctor as string, selection: v.selection as string, payment: v.payment as string,
      serviceCategory: (v.service_category as string | null) ?? null },
    patient: { id: p.id as string, name: p.name as string, mrn: p.mrn as string, birthDate: (p.birth_date as string | null) ?? null, sex: p.sex as string },
    intake: i ? {
      id: i.id as string, state: i.state as IntakeState, complaint: (i.complaint as string | null) ?? null, authorId: i.author_id as string,
      authorName: i.author_name as string, sentAt: i.sent_at ? new Date(i.sent_at as string) : null, version: i.version as string, saved: Boolean(i.saved), reviewedPrior: (i.reviewed_prior as string[]) ?? [],
      facts: ((i.facts as Record<string, unknown>[]) ?? []).map(fact),
      observation: i.observation ? { chips: (i.observation as Record<string, unknown>).chips as SkinChip[], note: ((i.observation as Record<string, unknown>).note as string | null) ?? null } : null,
    } : null,
    history: ((r.history as unknown as Record<string, unknown>[]) ?? []).map(fact),
    visitsBefore: ((r.visits_before as unknown as Record<string, unknown>[]) ?? []).map((x) => ({ visitId: x.visit_id as string, sentAt: new Date(x.sent_at as string), complaint: (x.complaint as string | null) ?? null })),
  };
}

// CLIN-002: the patient's allergy cautions (kind, short value, provenance), for the clinical roles. A fact the doctor
// verified reports "clinician_verified" (exam_cautions, 0070); a stated "no allergy" (NO_ALLERGY) is not a caution (0144).
// One entry per un-cleared allergy of the merge cluster, most recent first, one per distinct value (0149).
export type Caution = { factId: string; kind: "allergy"; value: string; provenance: Provenance | "clinician_verified"; sentAt: Date };
// The values of several patients at once (a list page), by patient id; one round trip, each patient judged by the same reader.
export async function cautionValues(db: pg.ClientBase, patientIds: string[]): Promise<Map<string, string[]>> {
  const rows = (await call(() => db.query(`select x as id, patient_cautions(x) as r from unnest($1::uuid[]) x`, [[...new Set(patientIds)]]))).rows as { id: string; r: { value: string }[] }[];
  return new Map(rows.map((p) => [p.id, p.r.map((c) => c.value)]));
}
// Whether the patient was asked about allergies (0583, the pharmacy's rule): "recorded" one stands, "ask" nobody asked, "unknown" does not know, "none" said no.
// A patient who was never at this branch is not in the answer.
export type AllergyAnswer = "recorded" | "ask" | "unknown" | "none";
export async function allergyAnswers(db: pg.ClientBase, patientIds: string[]): Promise<Map<string, AllergyAnswer>> {
  const ids = [...new Set(patientIds)];
  if (ids.length === 0) return new Map();
  return new Map(Object.entries((await call(() => db.query(`select patient_allergy_answers($1::uuid[]) as r`, [ids]))).rows[0].r as Record<string, AllergyAnswer>));
}
export async function patientCautions(db: pg.ClientBase, patientId: string): Promise<Caution[]> {
  const r = (await call(() => db.query(`select patient_cautions($1) as r`, [patientId]))).rows[0].r as Record<string, unknown>[];
  return r.map((c) => ({ factId: c.fact_id as string, kind: "allergy", value: c.value as string, provenance: c.provenance as Caution["provenance"], sentAt: new Date(c.sent_at as string) }));
}
