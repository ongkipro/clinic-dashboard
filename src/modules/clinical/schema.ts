// Clinical module schemas (DATA-18, DATA-19). Policy kind: clinical — read through the policies of the
// clinical migrations and written only by their definers.
//
// T-051 (PR-9, CLIN-001–003; migration 0069): the BC's intake for one visit. `intakes` is one per visit,
// authored by one BC, draft until "Kirim ke Dokter" and final afterwards. `intake_facts` holds only facts
// that are new or changed against the patient's history (CLIN-001); unchanged prior facts the BC reviewed are
// listed in `intakes.reviewed_prior`. `skin_observations` is "Observasi Kulit": chips from a fixed vocabulary
// and text, never a grade, score or skin type (PR-9). Provenance of every fact is BC-captured, unverified:
// never a diagnosis (CLIN-003).
import { sql } from "drizzle-orm";
import { bigint, boolean, check, customType, date, foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { approvals } from "../approvals/schema";
import { messages } from "../messaging/schema";
import { catalogVersions } from "../catalog/schema";
import { branches, staff, tenants } from "../org/schema";
import { GUARDIAN_RELATIONS, patients } from "../patients/schema";
import { visits } from "../visits/schema";

export const INTAKE_STATES = ["draft", "sent"] as const;
export const FACT_KINDS = ["allergy", "medication", "pregnancy", "condition", "skincare", "prior_treatment", "note", "change"] as const; // "change" (0218): what changed since the last visit
export const ALLERGY_ROLES = ["doctor", "nurse", "therapist", "pharmacist", "bc", "fo_cashier"] as const; // who may record an allergy (0218)
export const FACT_PROVENANCE = ["patient_reported", "bc_captured_unverified", "staff_reported", "imported"] as const; // staff_reported (0218): an allergy recorded outside an intake; imported (0514): one the old system had, never confirmed here
export const SKIN_CHIPS = [
  "kering", "berminyak", "kombinasi", "kemerahan", "jerawat_aktif", "bekas_jerawat", "flek", "pori_besar", "garis_halus", "sensitif", "iritasi", "lainnya",
] as const;
const inList = (xs: readonly string[]) => sql.raw(xs.map((x) => `'${x}'`).join(","));

export const intakes = pgTable(
  "intakes",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    visitId: uuid("visit_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    state: text("state", { enum: INTAKE_STATES }).notNull().default("draft"),
    complaint: text("complaint"),
    reviewedPrior: uuid("reviewed_prior").array().notNull().default(sql`'{}'::uuid[]`),
    authorId: uuid("author_id").notNull(),
    authorRole: text("author_role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    // 0499 (intakes_goals_check): what the patient hopes for, an event with its day, and what is meant to be spent a month
    hope: text("hope"),
    eventName: text("event_name"),
    eventOn: date("event_on"),
    budgetMonth: bigint("budget_month", { mode: "number" }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "intakes_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "intakes_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "intakes_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "intakes_author_fk", columns: [t.tenantId, t.authorId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("intakes_tenant_id_id_key").on(t.tenantId, t.id),
    unique("intakes_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    unique("intakes_tenant_visit_key").on(t.tenantId, t.visitId),
    index("intakes_patient_idx").on(t.tenantId, t.patientId, t.sentAt),
    check("intakes_state_check", sql`${t.state} in (${inList(INTAKE_STATES)}) and (${t.state} = 'sent') = (${t.sentAt} is not null)
      and (${t.state} = 'draft' or ${t.complaint} is not null)`),
    check("intakes_text_check", sql`${t.complaint} is null or length(btrim(${t.complaint})) between 3 and 1000`),
    check("intakes_author_role_check", sql`${t.authorRole} = 'bc'`),
  ],
);

export const intakeFacts = pgTable(
  "intake_facts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    intakeId: uuid("intake_id"), // null (0218): an allergy reported outside an intake, at `visitId` by `authorRole`
    visitId: uuid("visit_id"),
    authorRole: text("author_role"),
    patientId: uuid("patient_id").notNull(),
    kind: text("kind", { enum: FACT_KINDS }).notNull(),
    value: text("value").notNull(),
    provenance: text("provenance", { enum: FACT_PROVENANCE }).notNull().default("bc_captured_unverified"),
    priorFactId: uuid("prior_fact_id"),
    authorId: uuid("author_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "intake_facts_intake_fk", columns: [t.tenantId, t.branchId, t.intakeId], foreignColumns: [intakes.tenantId, intakes.branchId, intakes.id] }).onDelete("restrict"),
    foreignKey({ name: "intake_facts_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "intake_facts_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "intake_facts_author_fk", columns: [t.tenantId, t.authorId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "intake_facts_prior_fk", columns: [t.tenantId, t.priorFactId], foreignColumns: [t.tenantId, t.id] }).onDelete("restrict"),
    unique("intake_facts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("intake_facts_one_per_kind_key").on(t.tenantId, t.intakeId, t.kind),
    index("intake_facts_patient_idx").on(t.tenantId, t.patientId, t.kind),
    index("intake_facts_visit_idx").on(t.tenantId, t.visitId), // 0672
    check("intake_facts_kind_check", sql`${t.kind} in (${inList(FACT_KINDS)}) and ${t.provenance} in (${inList(FACT_PROVENANCE)})`),
    check("intake_facts_source_check", sql`case when ${t.provenance} = 'staff_reported'
      then ${t.intakeId} is null and ${t.visitId} is not null and ${t.kind} = 'allergy' and ${t.authorRole} is not null and ${t.authorRole} in (${inList(ALLERGY_ROLES)})
      when ${t.provenance} = 'imported'
      then ${t.intakeId} is null and ${t.visitId} is null and ${t.kind} = 'allergy' and ${t.authorRole} is null
      else ${t.intakeId} is not null and ${t.visitId} is null and ${t.authorRole} is null end`),
    check("intake_facts_value_check", sql`length(btrim(${t.value})) between 1 and 500`),
  ],
);

export const skinObservations = pgTable(
  "skin_observations",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    intakeId: uuid("intake_id").notNull(),
    chips: text("chips").array().notNull().default(sql`'{}'::text[]`),
    note: text("note"),
    authorId: uuid("author_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "skin_observations_intake_fk", columns: [t.tenantId, t.branchId, t.intakeId], foreignColumns: [intakes.tenantId, intakes.branchId, intakes.id] }).onDelete("restrict"),
    foreignKey({ name: "skin_observations_author_fk", columns: [t.tenantId, t.authorId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("skin_observations_tenant_id_id_key").on(t.tenantId, t.id),
    unique("skin_observations_one_per_intake_key").on(t.tenantId, t.intakeId),
    // Chips from the fixed vocabulary only; no grade, score or skin-type column exists (PR-9).
    check("skin_observations_chips_check", sql`${t.chips} <@ array[${inList(SKIN_CHIPS)}]::text[] and cardinality(${t.chips}) <= 12`),
    check("skin_observations_note_check", sql`${t.note} is null or length(btrim(${t.note})) between 1 and 1000`),
  ],
);

// T-052 (PR-10, CLIN-004, CLIN-012; migration 0070): the doctor's examination of a visit (one per visit, draft
// until signed in T-053), the doctor's verification of BC facts (CLIN-004: the BC fact never changes; the
// verification is its own row with time and version), face-map marks (integer permille coordinates, integer
// micro-unit doses; no float), and care plans with staged items (CLIN-012: several active plans in parallel;
// prices are never stored — read live from the branch price; money freezes at invoicing).
export const EXAM_STATES = ["draft", "signed", "unfinished"] as const; // unfinished (0219): closed by the facility head, never signed
export const DRAFT_EVENTS = ["handed", "taken", "visit_closed", "unfinished"] as const;
export const VERIFY_DECISIONS = ["confirmed", "corrected"] as const;
export const MAP_TEMPLATES = ["face_front", "face_left", "face_right", "body", "neck", "body_back"] as const;
export const MAP_LAYERS = ["keluhan", "pemeriksaan", "tindakan"] as const;
export const DOSE_UNITS = ["unit", "ml", "mg", "cm2", "helai"] as const;
export const PLAN_STATES = ["active", "completed", "stopped"] as const;

export const examinations = pgTable(
  "examinations",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    visitId: uuid("visit_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    state: text("state", { enum: EXAM_STATES }).notNull().default("draft"),
    subjective: text("subjective"),
    objective: text("objective"),
    assessment: text("assessment"),
    planNote: text("plan_note"),
    templateKey: text("template_key"),
    templateValues: jsonb("template_values").notNull().default(sql`'{}'::jsonb`),
    vitals: jsonb("vitals").notNull().default(sql`'{}'::jsonb`),
    icd10Codes: text("icd10_codes").array().notNull().default(sql`'{}'::text[]`),
    authorId: uuid("author_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    // T-053 (PR-13, PR-3): signing. Set together, once; the signer is the author acting as Dokter.
    signedAt: timestamp("signed_at", { withTimezone: true }),
    signedBy: uuid("signed_by"),
    signedAs: text("signed_as"),
    contentHash: text("content_hash"),
    signedLate: boolean("signed_late"), // 0219: signed after the day of the visit: no correction window; null: signed before 0219
    safetyAnswers: jsonb("safety_answers").notNull().default(sql`'{}'::jsonb`), // 0219: {question: {a, note?}} (rule 126)
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "examinations_signed_by_fk", columns: [t.tenantId, t.signedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "examinations_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "examinations_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "examinations_author_fk", columns: [t.tenantId, t.authorId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("examinations_tenant_id_id_key").on(t.tenantId, t.id),
    unique("examinations_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    unique("examinations_tenant_visit_key").on(t.tenantId, t.visitId),
    index("examinations_patient_idx").on(t.tenantId, t.patientId, t.createdAt),
    check("examinations_state_check", sql`${t.state} in (${inList(EXAM_STATES)})
      and num_nonnulls(${t.signedAt}, ${t.signedBy}, ${t.signedAs}, ${t.contentHash}) = (case when ${t.state} = 'signed' then 4 else 0 end)
      and (${t.signedBy} is null or ${t.signedBy} = ${t.authorId}) and (${t.signedAs} is null or ${t.signedAs} = 'doctor')
      and (${t.contentHash} is null or ${t.contentHash} ~ '^[0-9a-f]{64}$')`),
    check("examinations_late_check", sql`(${t.signedLate} is null or ${t.state} = 'signed') and jsonb_typeof(${t.safetyAnswers}) = 'object'`),
    check("examinations_text_check", sql`(${t.subjective} is null or length(${t.subjective}) <= 4000) and (${t.objective} is null or length(${t.objective}) <= 4000)
      and (${t.assessment} is null or length(${t.assessment}) <= 4000) and (${t.planNote} is null or length(${t.planNote}) <= 4000)
      and (${t.templateKey} is null or ${t.templateKey} ~ '^[a-z][a-z_]{1,40}$') and jsonb_typeof(${t.templateValues}) = 'object' and jsonb_typeof(${t.vitals}) = 'object'`),
    check("examinations_icd10_check", sql`cardinality(${t.icd10Codes}) <= 10 and array_to_string(${t.icd10Codes}, ',') ~ '^([A-Z][0-9]{2}(\\.[0-9A-Z]{1,4})?(,|$))*$'`),
  ],
);

export const intakeVerifications = pgTable(
  "intake_verifications",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    examinationId: uuid("examination_id"), // null (0218): a doctor's decision outside an own draft, insert-only
    factId: uuid("fact_id").notNull(),
    decision: text("decision", { enum: VERIFY_DECISIONS }).notNull(),
    correctedValue: text("corrected_value"), // on a confirmation (0206): the earlier correction it confirms; null: the BC's own text
    clearedValue: text("cleared_value"), // 0190, 0206: the text the doctor cleared (its undo)
    clearReason: text("clear_reason"), // 0218: why the allergy was cleared
    provenance: text("provenance").notNull().default("clinician_verified"),
    version: integer("version").notNull().default(1),
    verifiedBy: uuid("verified_by").notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "intake_verifications_exam_fk", columns: [t.tenantId, t.branchId, t.examinationId], foreignColumns: [examinations.tenantId, examinations.branchId, examinations.id] }).onDelete("restrict"),
    // A prior fact may come from a visit at another branch: by (tenant, fact) only.
    foreignKey({ name: "intake_verifications_fact_fk", columns: [t.tenantId, t.factId], foreignColumns: [intakeFacts.tenantId, intakeFacts.id] }).onDelete("restrict"),
    foreignKey({ name: "intake_verifications_by_fk", columns: [t.tenantId, t.verifiedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("intake_verifications_tenant_id_id_key").on(t.tenantId, t.id),
    unique("intake_verifications_once_key").on(t.tenantId, t.examinationId, t.factId),
    index("intake_verifications_fact_idx").on(t.tenantId, t.factId),
    check("intake_verifications_decision_check", sql`${t.decision} in (${inList(VERIFY_DECISIONS)}) and ${t.provenance} = 'clinician_verified' and ${t.version} >= 1
      and (${t.decision} = 'confirmed' or ${t.correctedValue} is not null) and (${t.correctedValue} is null or length(btrim(${t.correctedValue})) between 1 and 500)`),
    check("intake_verifications_reason_check", sql`${t.clearReason} is null or ${t.correctedValue} is not distinct from 'Tidak ada alergi' and length(btrim(${t.clearReason})) between 3 and 300`),
  ],
);

// 0219 (rules 110-112): the unchangeable copy of an unsigned draft at a hand-over, a takeover, the close of its visit, or the close of the draft itself.
export const examDraftEvents = pgTable(
  "exam_draft_events",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    examinationId: uuid("examination_id").notNull(),
    seq: integer("seq").notNull(),
    kind: text("kind", { enum: DRAFT_EVENTS }).notNull(),
    authorId: uuid("author_id").notNull(), // the doctor whose draft it is
    toStaffId: uuid("to_staff_id"),
    content: jsonb("content").notNull(),
    contentHash: text("content_hash").notNull(),
    reason: text("reason"),
    contactNote: text("contact_note"), // a takeover: how they tried to reach the first doctor
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "exam_draft_events_exam_fk", columns: [t.tenantId, t.branchId, t.examinationId], foreignColumns: [examinations.tenantId, examinations.branchId, examinations.id] }).onDelete("restrict"),
    foreignKey({ name: "exam_draft_events_author_fk", columns: [t.tenantId, t.authorId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "exam_draft_events_to_fk", columns: [t.tenantId, t.toStaffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "exam_draft_events_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("exam_draft_events_tenant_id_id_key").on(t.tenantId, t.id),
    unique("exam_draft_events_seq_key").on(t.tenantId, t.examinationId, t.seq),
    check("exam_draft_events_check", sql`${t.seq} >= 1 and ${t.kind} in (${inList(DRAFT_EVENTS)})
      and ((${t.kind} in ('handed','taken')) = (${t.toStaffId} is not null)) and ${t.toStaffId} is distinct from ${t.authorId}
      and ((${t.kind} = 'visit_closed') = (${t.reason} is null)) and (${t.reason} is null or length(btrim(${t.reason})) between 3 and 1000)
      and ((${t.kind} = 'taken') = (${t.contactNote} is not null)) and (${t.contactNote} is null or length(btrim(${t.contactNote})) between 3 and 300)
      and jsonb_typeof(${t.content}) = 'object' and ${t.contentHash} ~ '^[0-9a-f]{64}$'`),
  ],
);

export const faceMapMarks = pgTable(
  "face_map_marks",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    examinationId: uuid("examination_id").notNull(),
    template: text("template", { enum: MAP_TEMPLATES }).notNull(),
    layer: text("layer", { enum: MAP_LAYERS }).notNull(),
    x: integer("x").notNull(),
    y: integer("y").notNull(),
    label: text("label").notNull(),
    catalogVersionId: uuid("catalog_version_id"),
    doseMicro: bigint("dose_micro", { mode: "number" }),
    doseUnit: text("dose_unit", { enum: DOSE_UNITS }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "face_map_marks_exam_fk", columns: [t.tenantId, t.branchId, t.examinationId], foreignColumns: [examinations.tenantId, examinations.branchId, examinations.id] }).onDelete("restrict"),
    foreignKey({ name: "face_map_marks_version_fk", columns: [t.tenantId, t.catalogVersionId], foreignColumns: [catalogVersions.tenantId, catalogVersions.id] }).onDelete("restrict"),
    unique("face_map_marks_tenant_id_id_key").on(t.tenantId, t.id),
    index("face_map_marks_exam_idx").on(t.tenantId, t.examinationId),
    check("face_map_marks_point_check", sql`${t.template} in (${inList(MAP_TEMPLATES)}) and ${t.layer} in (${inList(MAP_LAYERS)})
      and ${t.x} between 0 and 1000 and ${t.y} between 0 and 1000 and length(btrim(${t.label})) between 1 and 120`),
    check("face_map_marks_dose_check", sql`((${t.layer} = 'tindakan') = (${t.doseMicro} is not null and ${t.doseUnit} is not null))
      and (${t.doseMicro} is null or ${t.doseMicro} between 1 and 1000000000) and (${t.doseUnit} is null or ${t.doseUnit} in (${inList(DOSE_UNITS)}))
      and (${t.layer} = 'tindakan' or ${t.catalogVersionId} is null)`),
  ],
);

export const carePlans = pgTable(
  "care_plans",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(), // the branch of the creating examination (the RLS scope)
    patientId: uuid("patient_id").notNull(),
    title: text("title").notNull(),
    condition: text("condition").notNull(),
    state: text("state", { enum: PLAN_STATES }).notNull().default("active"),
    createdExamId: uuid("created_exam_id").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    closedExamId: uuid("closed_exam_id"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "care_plans_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "care_plans_created_exam_fk", columns: [t.tenantId, t.branchId, t.createdExamId], foreignColumns: [examinations.tenantId, examinations.branchId, examinations.id] }).onDelete("restrict"),
    foreignKey({ name: "care_plans_closed_exam_fk", columns: [t.tenantId, t.closedExamId], foreignColumns: [examinations.tenantId, examinations.id] }).onDelete("restrict"),
    foreignKey({ name: "care_plans_created_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("care_plans_tenant_id_id_key").on(t.tenantId, t.id),
    unique("care_plans_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    index("care_plans_patient_idx").on(t.tenantId, t.patientId, t.state),
    check("care_plans_text_check", sql`length(btrim(${t.title})) between 3 and 160 and length(btrim(${t.condition})) between 3 and 200`),
    check("care_plans_state_check", sql`${t.state} in (${inList(PLAN_STATES)}) and ((${t.state} = 'active') = (${t.closedAt} is null)) and ((${t.closedAt} is null) = (${t.closedExamId} is null))`),
  ],
);

export const planItems = pgTable(
  "plan_items",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(), // the plan's branch (the RLS scope)
    planId: uuid("plan_id").notNull(),
    examinationId: uuid("examination_id").notNull(),
    stage: integer("stage").notNull(),
    catalogVersionId: uuid("catalog_version_id").notNull(),
    qty: integer("qty").notNull(),
    doseMicro: bigint("dose_micro", { mode: "number" }),
    doseUnit: text("dose_unit", { enum: DOSE_UNITS }),
    note: text("note"),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    // T-056 (PR-45): the approved clinical request that added or removed the item (FKs in migration 0076).
    requestId: uuid("request_id"),
    removedByRequestId: uuid("removed_by_request_id"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    check("plan_items_request_check", sql`${t.removedByRequestId} is null or ${t.removedAt} is not null`),
    foreignKey({ name: "plan_items_plan_fk", columns: [t.tenantId, t.branchId, t.planId], foreignColumns: [carePlans.tenantId, carePlans.branchId, carePlans.id] }).onDelete("restrict"),
    foreignKey({ name: "plan_items_exam_fk", columns: [t.tenantId, t.examinationId], foreignColumns: [examinations.tenantId, examinations.id] }).onDelete("restrict"),
    foreignKey({ name: "plan_items_version_fk", columns: [t.tenantId, t.catalogVersionId], foreignColumns: [catalogVersions.tenantId, catalogVersions.id] }).onDelete("restrict"),
    unique("plan_items_tenant_id_id_key").on(t.tenantId, t.id),
    index("plan_items_plan_idx").on(t.tenantId, t.planId),
    index("plan_items_created_idx").on(t.tenantId, t.createdAt), // 0187 (HYG-AUDIT-109)
    check("plan_items_check", sql`${t.stage} between 1 and 20 and ${t.qty} between 1 and 1000
      and ((${t.doseMicro} is null) = (${t.doseUnit} is null)) and (${t.doseMicro} is null or ${t.doseMicro} between 1 and 1000000000)
      and (${t.doseUnit} is null or ${t.doseUnit} in (${inList(DOSE_UNITS)})) and (${t.note} is null or length(btrim(${t.note})) between 1 and 500)`),
  ],
);

// T-053 (PR-13, CLIN-014, CLIN-023, PR-49; migration 0071): a signed examination never changes; its content
// lives in versions. Version 1 is the signed snapshot; a correction is version n+1 with the net delta, written
// at once within 48 h of signing by the author. The late path (`record_corrections` + approval `record_late_correction`) is
// retired by 0169 (Pasal 30(6)): its rows stay as history, a pending one can only be rejected or cancelled; after 48 h a
// signed addendum (`record_addenda`) is the only clinical entry. A patient copy request is logged, content-free.
export const RECORD_VERSION_KINDS = ["original", "correction"] as const;
export const CORRECTION_STATES = ["pending", "approved", "rejected", "cancelled"] as const;

export const recordVersions = pgTable(
  "record_versions",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    examinationId: uuid("examination_id").notNull(),
    version: integer("version").notNull(),
    kind: text("kind", { enum: RECORD_VERSION_KINDS }).notNull(),
    content: jsonb("content").notNull(),
    contentHash: text("content_hash").notNull(),
    delta: jsonb("delta"),
    reason: text("reason"),
    approvalId: uuid("approval_id"),
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "record_versions_exam_fk", columns: [t.tenantId, t.branchId, t.examinationId], foreignColumns: [examinations.tenantId, examinations.branchId, examinations.id] }).onDelete("restrict"),
    foreignKey({ name: "record_versions_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "record_versions_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    unique("record_versions_tenant_id_id_key").on(t.tenantId, t.id),
    unique("record_versions_version_key").on(t.tenantId, t.examinationId, t.version),
    unique("record_versions_approval_key").on(t.tenantId, t.approvalId),
    check("record_versions_kind_check", sql`${t.kind} in (${inList(RECORD_VERSION_KINDS)}) and ${t.createdAs} = 'doctor'
      and jsonb_typeof(${t.content}) = 'object' and ${t.contentHash} ~ '^[0-9a-f]{64}$'
      and ((${t.kind} = 'original') = (${t.version} = 1 and ${t.delta} is null and ${t.reason} is null and ${t.approvalId} is null))
      and ((${t.kind} = 'correction') = (${t.version} > 1 and ${t.delta} is not null and jsonb_typeof(${t.delta}) = 'object' and ${t.delta} <> '{}'::jsonb
           and length(btrim(coalesce(${t.reason}, ''))) between 3 and 500))`),
  ],
);

// HYG-AUDIT-55 (migration 0169, Permenkes 24/2022 Pasal 30(6)): after 48 h clinical content never changes; a doctor of the
// examination's branch adds a signed addendum (body + reason), linked to the version current then. Insert-only, hashed.
export const recordAddenda = pgTable(
  "record_addenda",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    examinationId: uuid("examination_id").notNull(),
    seq: integer("seq").notNull(),
    baseVersionId: uuid("base_version_id").notNull(),
    body: text("body").notNull(),
    reason: text("reason").notNull(),
    contentHash: text("content_hash").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "record_addenda_exam_fk", columns: [t.tenantId, t.branchId, t.examinationId], foreignColumns: [examinations.tenantId, examinations.branchId, examinations.id] }).onDelete("restrict"),
    foreignKey({ name: "record_addenda_version_fk", columns: [t.tenantId, t.baseVersionId], foreignColumns: [recordVersions.tenantId, recordVersions.id] }).onDelete("restrict"),
    foreignKey({ name: "record_addenda_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("record_addenda_tenant_id_id_key").on(t.tenantId, t.id),
    unique("record_addenda_seq_key").on(t.tenantId, t.examinationId, t.seq),
    check("record_addenda_check", sql`${t.seq} >= 1 and ${t.createdAs} = 'doctor'
      and ${t.body} = btrim(${t.body}) and length(${t.body}) between 3 and 2000
      and ${t.reason} = btrim(${t.reason}) and length(${t.reason}) between 3 and 500
      and ${t.contentHash} ~ '^[0-9a-f]{64}$'`),
  ],
);

export const recordCorrections = pgTable(
  "record_corrections",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    examinationId: uuid("examination_id").notNull(),
    delta: jsonb("delta").notNull(),
    reason: text("reason").notNull(),
    state: text("state", { enum: CORRECTION_STATES }).notNull().default("pending"),
    approvalId: uuid("approval_id").notNull(),
    requestedBy: uuid("requested_by").notNull(),
    requestedAs: text("requested_as").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    versionId: uuid("version_id"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "record_corrections_exam_fk", columns: [t.tenantId, t.branchId, t.examinationId], foreignColumns: [examinations.tenantId, examinations.branchId, examinations.id] }).onDelete("restrict"),
    foreignKey({ name: "record_corrections_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    foreignKey({ name: "record_corrections_by_fk", columns: [t.tenantId, t.requestedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "record_corrections_version_fk", columns: [t.tenantId, t.versionId], foreignColumns: [recordVersions.tenantId, recordVersions.id] }).onDelete("restrict"),
    unique("record_corrections_tenant_id_id_key").on(t.tenantId, t.id),
    unique("record_corrections_approval_key").on(t.tenantId, t.approvalId),
    uniqueIndex("record_corrections_one_pending").on(t.tenantId, t.examinationId).where(sql`state = 'pending'`),
    check("record_corrections_check", sql`${t.state} in (${inList(CORRECTION_STATES)}) and ${t.requestedAs} = 'doctor'
      and jsonb_typeof(${t.delta}) = 'object' and ${t.delta} <> '{}'::jsonb and length(btrim(${t.reason})) between 3 and 500
      and ((${t.state} = 'pending') = (${t.decidedAt} is null)) and ((${t.state} = 'approved') = (${t.versionId} is not null))`),
  ],
);

export const recordCopyRequests = pgTable(
  "record_copy_requests",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    recordCount: integer("record_count").notNull(),
    reason: text("reason").notNull(),
    requestedBy: uuid("requested_by").notNull(),
    requestedAs: text("requested_as").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    needsCheck: boolean("needs_check").notNull().default(true), // false: made before 0239, may be handed over without a checked task
    // 0248 (ACCESS-02): true with the day the patient agreed (recorded by requested_by); false: the asking branch only; null: made before, all branches.
    allBranches: boolean("all_branches"),
    consentedOn: date("consented_on"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "record_copy_requests_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "record_copy_requests_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "record_copy_requests_by_fk", columns: [t.tenantId, t.requestedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("record_copy_requests_tenant_id_id_key").on(t.tenantId, t.id),
    index("record_copy_requests_patient_idx").on(t.tenantId, t.patientId, t.requestedAt),
    check("record_copy_requests_scope_check", sql`(${t.allBranches} is true) = (${t.consentedOn} is not null)`),
    check("record_copy_requests_check", sql`${t.recordCount} >= 0 and ${t.requestedAs} in ('fo_cashier','doctor','records_officer','facility_head')
      and length(btrim(${t.reason})) between 3 and 300`),
  ],
);

// T-055 (PR-32, CLIN-015, CLIN-021, CLIN-026; migration 0072): private clinical media. Metadata in
// `clinical_media` (photos with a SET-29 angle and dimensions from the bytes; documents); the bytes are
// content-addressed by sha256 in `clinical_media_blobs` (object key tenants/<tenant>/clinical-media/<sha256>,
// TEN-4) behind the MediaStore interface, so the S3 adapter replaces it by configuration (ARCH-9) without a
// schema change. Access only through short-lived tokens (`media_tokens`: the sha256 of a random token, ≤ 10
// minutes, bound to the staff and acting role). Never deleted: a mistaken upload is hidden with a reason.
const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
export const MEDIA_KINDS = ["photo", "document"] as const;
export const MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export const PHOTO_ANGLES = ["depan", "serong_45", "samping", "atas", "bawah", "dekat"] as const;
export const PHOTO_AREAS = ["face", "body", "intimate"] as const; // 0271
export const PHOTO_MOMENTS = ["before", "after"] as const; // 0506
export const PHOTO_SIDES = ["left", "right"] as const;
export const TOKEN_PURPOSES = ["view", "download"] as const;
export const MEDIA_MAX_BYTES = 5_242_880;
// The browser-made thumbnail of a photo (DEC-153, migration 0164): its own content-addressed blob, sides ≤ 512, ≤ 256 KiB.
export const THUMB_MAX_SIDE = 512;
export const THUMB_MAX_BYTES = 262_144;

export const clinicalMedia = pgTable(
  "clinical_media",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    visitId: uuid("visit_id").notNull(),
    examinationId: uuid("examination_id"),
    kind: text("kind", { enum: MEDIA_KINDS }).notNull(),
    angle: text("angle", { enum: PHOTO_ANGLES }),
    contentType: text("content_type", { enum: MEDIA_TYPES }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    width: integer("width"),
    height: integer("height"),
    sha256: text("sha256").notNull(),
    objectKey: text("object_key").notNull(),
    fileName: text("file_name").notNull(),
    takenAt: timestamp("taken_at", { withTimezone: true }).notNull(),
    uploadedBy: uuid("uploaded_by").notNull(),
    uploadedAs: text("uploaded_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedBy: uuid("removed_by"),
    removedAs: text("removed_as"),
    removedReason: text("removed_reason"),
    thumbSha256: text("thumb_sha256"),
    thumbWidth: integer("thumb_width"),
    thumbHeight: integer("thumb_height"),
    // 0271: what the photo shows, which decides who opens it (media_area_open); null on older photos. The three `intimate` columns: the doctor who asked, the
    // patient's spoken agreement, the companion offered.
    area: text("area", { enum: PHOTO_AREAS }),
    intimateRequestedBy: uuid("intimate_requested_by"),
    intimateAgreedAt: timestamp("intimate_agreed_at", { withTimezone: true }),
    intimateCompanion: text("intimate_companion"),
    // 0506: the treatment (plan item) the photo belongs to, before or after it, and left or right when seen from the side.
    planItemId: uuid("plan_item_id"),
    moment: text("moment", { enum: PHOTO_MOMENTS }),
    side: text("side", { enum: PHOTO_SIDES }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_media_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_media_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_media_exam_fk", columns: [t.tenantId, t.branchId, t.examinationId], foreignColumns: [examinations.tenantId, examinations.branchId, examinations.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_media_by_fk", columns: [t.tenantId, t.uploadedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_media_removed_by_fk", columns: [t.tenantId, t.removedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("clinical_media_tenant_id_id_key").on(t.tenantId, t.id),
    unique("clinical_media_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    index("clinical_media_patient_idx").on(t.tenantId, t.patientId, t.takenAt),
    index("clinical_media_visit_idx").on(t.tenantId, t.visitId),
    check("clinical_media_kind_check", sql`${t.kind} in (${inList(MEDIA_KINDS)}) and ${t.contentType} in (${inList(MEDIA_TYPES)})
      and (${t.kind} <> 'photo' or ${t.contentType} in ('image/jpeg','image/png','image/webp'))
      and ((${t.kind} = 'photo') = (${t.angle} is not null and ${t.width} is not null and ${t.height} is not null))
      and (${t.angle} is null or ${t.angle} in (${inList(PHOTO_ANGLES)}))
      and ((${t.width} is null and ${t.height} is null) or (${t.width} between 1 and 20000 and ${t.height} between 1 and 20000))`),
    check("clinical_media_file_check", sql`${t.sizeBytes} between 1 and ${sql.raw(String(MEDIA_MAX_BYTES))} and ${t.sha256} ~ '^[0-9a-f]{64}$'
      and ${t.objectKey} = 'tenants/' || ${t.tenantId}::text || '/clinical-media/' || ${t.sha256}
      and length(btrim(${t.fileName})) between 1 and 200 and ${t.fileName} !~ '[/\\\\]'`),
    check("clinical_media_uploader_check", sql`${t.uploadedAs} in ('bc','doctor','nurse','therapist') and (${t.uploadedAs} not in ('bc','therapist') or ${t.kind} = 'photo')`),
    foreignKey({ name: "clinical_media_plan_item_fk", columns: [t.tenantId, t.planItemId], foreignColumns: [planItems.tenantId, planItems.id] }).onDelete("restrict"),
    index("clinical_media_plan_item_idx").on(t.tenantId, t.planItemId).where(sql`${t.planItemId} is not null`),
    check("clinical_media_mark_check", sql`(${t.planItemId} is null) = (${t.moment} is null) and (${t.moment} is null or ${t.kind} = 'photo' and ${t.moment} in ('before','after')) and (${t.side} is null or ${t.kind} = 'photo' and ${t.side} in ('left','right'))`),
    check("clinical_media_removed_check", sql`num_nonnulls(${t.removedAt}, ${t.removedBy}, ${t.removedAs}, ${t.removedReason}) in (0, 4)
      and (${t.removedReason} is null or length(btrim(${t.removedReason})) between 3 and 500)`),
    check("clinical_media_thumb_check", sql`num_nonnulls(${t.thumbSha256}, ${t.thumbWidth}, ${t.thumbHeight}) in (0, 3)
      and (${t.thumbSha256} is null or (${t.kind} = 'photo' and ${t.thumbSha256} ~ '^[0-9a-f]{64}$'
        and ${t.thumbWidth} between 1 and ${sql.raw(String(THUMB_MAX_SIDE))} and ${t.thumbHeight} between 1 and ${sql.raw(String(THUMB_MAX_SIDE))}))`),
    foreignKey({ name: "clinical_media_requested_by_fk", columns: [t.tenantId, t.intimateRequestedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    check("clinical_media_area_check", sql`(${t.area} is null or ${t.kind} = 'photo' and ${t.area} in (${inList(PHOTO_AREAS)}))
      and num_nonnulls(${t.intimateRequestedBy}, ${t.intimateAgreedAt}, ${t.intimateCompanion}) in (0, 3)
      and (${t.area} is not null or ${t.intimateCompanion} is null)
      and (${t.intimateCompanion} is null or ${t.intimateCompanion} in ('present','declined'))`),
  ],
);

export const clinicalMediaBlobs = pgTable(
  "clinical_media_blobs",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    sha256: text("sha256").notNull(),
    contentType: text("content_type", { enum: MEDIA_TYPES }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    content: bytea("content"), // null: the bytes are in the object store (0168, HYG-AUDIT-53)
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    unique("clinical_media_blobs_tenant_id_id_key").on(t.tenantId, t.id),
    unique("clinical_media_blobs_sha_key").on(t.tenantId, t.sha256),
    check("clinical_media_blobs_check", sql`${t.contentType} in (${inList(MEDIA_TYPES)}) and ${t.sha256} = encode(sha256(${t.content}), 'hex')
      and ${t.sizeBytes} = octet_length(${t.content}) and ${t.sizeBytes} between 1 and ${sql.raw(String(MEDIA_MAX_BYTES))}`),
  ],
);

export const mediaTokens = pgTable(
  "media_tokens",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    mediaId: uuid("media_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    actingRole: text("acting_role").notNull(),
    tokenHash: text("token_hash").notNull(),
    purpose: text("purpose", { enum: TOKEN_PURPOSES }).notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedCount: integer("used_count").notNull().default(0),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "media_tokens_media_fk", columns: [t.tenantId, t.branchId, t.mediaId], foreignColumns: [clinicalMedia.tenantId, clinicalMedia.branchId, clinicalMedia.id] }).onDelete("restrict"),
    foreignKey({ name: "media_tokens_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("media_tokens_tenant_id_id_key").on(t.tenantId, t.id),
    unique("media_tokens_hash_key").on(t.tokenHash),
    check("media_tokens_check", sql`${t.purpose} in (${inList(TOKEN_PURPOSES)}) and ${t.tokenHash} ~ '^[0-9a-f]{64}$'
      and ${t.expiresAt} > ${t.issuedAt} and ${t.expiresAt} <= ${t.issuedAt} + interval '10 minutes'
      and ${t.usedCount} >= 0 and ((${t.usedCount} = 0) = (${t.lastUsedAt} is null))`),
  ],
);

// T-054 (PR-11, CLIN-005, CLIN-022; migration 0073): procedure consent (UX-39) and the treatment start gate. A
// consent is a versioned, signed snapshot of a plan's active items (one active per plan; a new one supersedes,
// a withdrawal ends it); its text is generated by the database and its hash checked at capture. The patient's
// or guardian's signature is a PNG in the row, hidden from every app grant. Contraindication reviews are the
// examining doctor's decision per plan item. The gate (`treatment_start_check`) reads all of it.
// refused (0248): the patient refuses the items of this version, in writing (Permenkes 290/2008 Pasal 16); it ends as withdrawn when they change their mind.
export const CONSENT_STATES = ["active", "superseded", "withdrawn", "refused"] as const;
export const CONSENT_SIGNERS = ["patient", "guardian"] as const;
export const REVIEW_DECISIONS = ["cleared", "blocked"] as const;

// 0271, in SQL only: consent_rule_starts (from when a branch uses the new text), procedure_explanations, procedure_consent_withdrawals (consent/rules.ts).
export const procedureConsents = pgTable(
  "procedure_consents",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    visitId: uuid("visit_id").notNull(),
    examinationId: uuid("examination_id").notNull(),
    planId: uuid("plan_id").notNull(),
    version: integer("version").notNull(),
    state: text("state", { enum: CONSENT_STATES }).notNull().default("active"),
    signer: text("signer", { enum: CONSENT_SIGNERS }).notNull(),
    guardianName: text("guardian_name"),
    guardianRelation: text("guardian_relation", { enum: GUARDIAN_RELATIONS }),
    capturedBy: uuid("captured_by").notNull(),
    capturedAs: text("captured_as").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    consentText: text("consent_text").notNull(),
    contentHash: text("content_hash").notNull(),
    signaturePng: bytea("signature_png").notNull(),
    signatureSha256: text("signature_sha256").notNull(),
    signatureSize: integer("signature_size").notNull(),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    supersededById: uuid("superseded_by_id"),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    withdrawnBy: uuid("withdrawn_by"),
    withdrawnAs: text("withdrawn_as"),
    withdrawReason: text("withdraw_reason"),
    refuseReason: text("refuse_reason"),
    explanationId: uuid("explanation_id"), // 0271: the doctor's "sudah menjelaskan" it was signed under (procedure_explanations; its foreign key is in SQL)
    witnessed: boolean("witnessed"), // 0276: taken by a licensed doctor or nurse other than who explained; null on older rows
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "procedure_consents_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "procedure_consents_exam_fk", columns: [t.tenantId, t.branchId, t.examinationId], foreignColumns: [examinations.tenantId, examinations.branchId, examinations.id] }).onDelete("restrict"),
    foreignKey({ name: "procedure_consents_plan_fk", columns: [t.tenantId, t.planId], foreignColumns: [carePlans.tenantId, carePlans.id] }).onDelete("restrict"),
    foreignKey({ name: "procedure_consents_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "procedure_consents_by_fk", columns: [t.tenantId, t.capturedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "procedure_consents_withdrawn_by_fk", columns: [t.tenantId, t.withdrawnBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("procedure_consents_tenant_id_id_key").on(t.tenantId, t.id),
    unique("procedure_consents_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    unique("procedure_consents_version_key").on(t.tenantId, t.planId, t.version),
    uniqueIndex("procedure_consents_one_active").on(t.tenantId, t.planId).where(sql`state = 'active'`),
    index("procedure_consents_visit_idx").on(t.tenantId, t.visitId),
    check("procedure_consents_state_check", sql`${t.state} in (${inList(CONSENT_STATES)}) and ${t.version} >= 1 and ${t.capturedAs} in ('doctor','nurse')
      and (num_nonnulls(${t.supersededAt}, ${t.supersededById}) = 2) = (${t.state} = 'superseded') and num_nonnulls(${t.supersededAt}, ${t.supersededById}) in (0, 2)
      and (num_nonnulls(${t.withdrawnAt}, ${t.withdrawnBy}, ${t.withdrawnAs}, ${t.withdrawReason}) = 4) = (${t.state} = 'withdrawn')
      and num_nonnulls(${t.withdrawnAt}, ${t.withdrawnBy}, ${t.withdrawnAs}, ${t.withdrawReason}) in (0, 4)
      and (${t.withdrawReason} is null or length(btrim(${t.withdrawReason})) between 3 and 500) and (${t.withdrawnAs} is null or ${t.withdrawnAs} in ('doctor','nurse'))`),
    check("procedure_consents_refusal_check", sql`(${t.refuseReason} is null or length(btrim(${t.refuseReason})) between 3 and 500)
      and (${t.state} <> 'refused' or ${t.refuseReason} is not null) and (${t.state} not in ('active','superseded') or ${t.refuseReason} is null)`),
    check("procedure_consents_signer_check", sql`${t.signer} in (${inList(CONSENT_SIGNERS)})
      and ((${t.signer} = 'guardian') = (${t.guardianName} is not null and ${t.guardianRelation} is not null))
      and (${t.signer} = 'guardian' or (${t.guardianName} is null and ${t.guardianRelation} is null))
      and (${t.guardianName} is null or length(btrim(${t.guardianName})) between 2 and 120)
      and (${t.guardianRelation} is null or ${t.guardianRelation} in (${inList(GUARDIAN_RELATIONS)}))`),
    check("procedure_consents_text_check", sql`length(${t.consentText}) between 1 and 60000 and ${t.contentHash} = encode(sha256(convert_to(${t.consentText}, 'UTF8')), 'hex')`),
    check("procedure_consents_signature_check", sql`${t.signatureSize} between 68 and 204800 and ${t.signatureSize} = octet_length(${t.signaturePng})
      and ${t.signatureSha256} = encode(sha256(${t.signaturePng}), 'hex')
      and substring(${t.signaturePng} from 1 for 8) = '\\x89504e470d0a1a0a'::bytea and substring(${t.signaturePng} from 13 for 4) = '\\x49484452'::bytea`),
  ],
);

export const procedureConsentItems = pgTable(
  "procedure_consent_items",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    consentId: uuid("consent_id").notNull(),
    planItemId: uuid("plan_item_id").notNull(),
    stage: integer("stage").notNull(),
    catalogVersionId: uuid("catalog_version_id").notNull(),
    qty: integer("qty").notNull(),
    doseMicro: bigint("dose_micro", { mode: "number" }),
    doseUnit: text("dose_unit", { enum: DOSE_UNITS }),
    scope: text("scope"), // 0271: product and area, and the cost told; null on consents of the text before
    estimatedCost: bigint("estimated_cost", { mode: "number" }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "procedure_consent_items_consent_fk", columns: [t.tenantId, t.branchId, t.consentId], foreignColumns: [procedureConsents.tenantId, procedureConsents.branchId, procedureConsents.id] }).onDelete("restrict"),
    foreignKey({ name: "procedure_consent_items_item_fk", columns: [t.tenantId, t.planItemId], foreignColumns: [planItems.tenantId, planItems.id] }).onDelete("restrict"),
    foreignKey({ name: "procedure_consent_items_version_fk", columns: [t.tenantId, t.catalogVersionId], foreignColumns: [catalogVersions.tenantId, catalogVersions.id] }).onDelete("restrict"),
    unique("procedure_consent_items_tenant_id_id_key").on(t.tenantId, t.id),
    unique("procedure_consent_items_once_key").on(t.tenantId, t.consentId, t.planItemId),
    check("procedure_consent_items_scope_check", sql`(${t.scope} is null or length(btrim(${t.scope})) between 2 and 200) and (${t.estimatedCost} is null or ${t.estimatedCost} >= 0)`),
    check("procedure_consent_items_check", sql`${t.stage} between 1 and 20 and ${t.qty} between 1 and 1000
      and ((${t.doseMicro} is null) = (${t.doseUnit} is null)) and (${t.doseMicro} is null or ${t.doseMicro} between 1 and 1000000000)
      and (${t.doseUnit} is null or ${t.doseUnit} in (${inList(DOSE_UNITS)}))`),
  ],
);

export const contraindicationReviews = pgTable(
  "contraindication_reviews",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    examinationId: uuid("examination_id").notNull(),
    planItemId: uuid("plan_item_id").notNull(),
    decision: text("decision", { enum: REVIEW_DECISIONS }).notNull(),
    reason: text("reason"),
    version: integer("version").notNull().default(1),
    reviewedBy: uuid("reviewed_by").notNull(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "contraindication_reviews_exam_fk", columns: [t.tenantId, t.branchId, t.examinationId], foreignColumns: [examinations.tenantId, examinations.branchId, examinations.id] }).onDelete("restrict"),
    foreignKey({ name: "contraindication_reviews_item_fk", columns: [t.tenantId, t.planItemId], foreignColumns: [planItems.tenantId, planItems.id] }).onDelete("restrict"),
    foreignKey({ name: "contraindication_reviews_by_fk", columns: [t.tenantId, t.reviewedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("contraindication_reviews_tenant_id_id_key").on(t.tenantId, t.id),
    unique("contraindication_reviews_once_key").on(t.tenantId, t.examinationId, t.planItemId),
    check("contraindication_reviews_check", sql`${t.decision} in (${inList(REVIEW_DECISIONS)}) and ${t.version} >= 1
      and (${t.reason} is null or length(btrim(${t.reason})) between 3 and 500) and (${t.decision} <> 'blocked' or ${t.reason} is not null)`),
  ],
);

// T-057 (PR-43, CLIN-016, CLIN-024; migration 0074): Keluhan. A complaint task is Klinis (suspected complication
// or adverse event; triage merah | kuning | hijau; the branch's clinical pool) or Layanan (service: waiting time,
// billing, staff behaviour; the branch manager). Raised from a visit note, a staff flag or a pharmacist flag (the
// message source is reserved for the inbox). Due from SET-31 / SET-31.layanan (working hours of the branch).
// History in `complaint_events`. Flaggers outside the handlers see status only (DEC-066).
export const COMPLAINT_KINDS = ["klinis", "layanan"] as const;
export const COMPLAINT_SOURCES = ["visit_note", "staff_flag", "pharmacist", "message", "followup_call"] as const;
export const COMPLAINT_TRIAGE = ["merah", "kuning", "hijau"] as const;
export const COMPLAINT_CATEGORIES = ["waktu_tunggu", "tagihan", "sikap_staf", "lainnya"] as const;
export const COMPLAINT_STATES = ["open", "in_progress", "resolved"] as const;
export const COMPLAINT_FLAGGERS = ["fo_cashier", "central_cs", "bc", "doctor", "nurse", "pharmacist", "facility_head", "manager"] as const;
export const COMPLAINT_OUTCOMES = ["kontrol_gratis", "edukasi", "resep_tambahan", "rujuk", "penjelasan", "jadwal_ulang", "eskalasi_tagihan", "pembinaan_staf", "lainnya"] as const;
export const COMPLAINT_EVENT_KINDS = ["flagged", "taken", "triaged", "note", "resolved", "reopened", "escalated"] as const;

export const complaintTasks = pgTable(
  "complaint_tasks",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    // P21 (0257): the branch that took the report, when another branch gave the treatment (branch_id); it handles the complaint with them.
    receivedBranchId: uuid("received_branch_id"),
    patientId: uuid("patient_id").notNull(),
    visitId: uuid("visit_id"),
    // T-091 (PR-43): the inbound WhatsApp message a complaint was flagged from (source 'message' only; no visit then).
    messageId: uuid("message_id"),
    kind: text("kind", { enum: COMPLAINT_KINDS }).notNull(),
    source: text("source", { enum: COMPLAINT_SOURCES }).notNull(),
    triage: text("triage", { enum: COMPLAINT_TRIAGE }),
    wasRed: boolean("was_red").notNull().default(false), // 0257: ever MERAH; only a doctor closes it
    category: text("category", { enum: COMPLAINT_CATEGORIES }),
    summary: text("summary").notNull(),
    state: text("state", { enum: COMPLAINT_STATES }).notNull().default("open"),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    assignedTo: uuid("assigned_to"),
    assignedAs: text("assigned_as"),
    flaggedBy: uuid("flagged_by").notNull(),
    flaggedAs: text("flagged_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: uuid("resolved_by"),
    resolvedAs: text("resolved_as"),
    resolutionOutcome: text("resolution_outcome", { enum: COMPLAINT_OUTCOMES }),
    resolutionNote: text("resolution_note"),
    escalatedAt: timestamp("escalated_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "complaint_tasks_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "complaint_tasks_received_branch_fk", columns: [t.tenantId, t.receivedBranchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "complaint_tasks_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "complaint_tasks_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "complaint_tasks_flagged_by_fk", columns: [t.tenantId, t.flaggedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "complaint_tasks_message_fk", columns: [t.tenantId, t.messageId], foreignColumns: [messages.tenantId, messages.id] }).onDelete("restrict"),
    foreignKey({ name: "complaint_tasks_assigned_fk", columns: [t.tenantId, t.assignedTo], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "complaint_tasks_resolved_by_fk", columns: [t.tenantId, t.resolvedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("complaint_tasks_tenant_id_id_key").on(t.tenantId, t.id),
    unique("complaint_tasks_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    index("complaint_tasks_branch_idx").on(t.tenantId, t.branchId, t.state, t.dueAt),
    index("complaint_tasks_patient_idx").on(t.tenantId, t.patientId),
    index("complaint_tasks_received_idx").on(t.tenantId, t.receivedBranchId).where(sql`${t.receivedBranchId} is not null`),
    check("complaint_tasks_received_check", sql`${t.receivedBranchId} is null or ${t.receivedBranchId} <> ${t.branchId}`),
    uniqueIndex("complaint_tasks_message_open_key").on(t.tenantId, t.messageId).where(sql`${t.messageId} is not null and ${t.state} <> 'resolved'`),
    check("complaint_tasks_message_check", sql`(${t.source} = 'message') = (${t.messageId} is not null) and (${t.source} <> 'message' or ${t.visitId} is null)`),
    check("complaint_tasks_kind_check", sql`${t.kind} in (${inList(COMPLAINT_KINDS)})
      and ((${t.kind} = 'klinis') = (${t.triage} is not null and ${t.category} is null))
      and ((${t.kind} = 'layanan') = (${t.category} is not null and ${t.triage} is null))
      and (${t.triage} is null or ${t.triage} in (${inList(COMPLAINT_TRIAGE)})) and (${t.category} is null or ${t.category} in (${inList(COMPLAINT_CATEGORIES)}))`),
    check("complaint_tasks_source_check", sql`${t.source} in (${inList(COMPLAINT_SOURCES)}) and (${t.source} not in ('visit_note','followup_call') or ${t.visitId} is not null)
      and (${t.source} <> 'pharmacist' or (${t.kind} = 'klinis' and ${t.flaggedAs} = 'pharmacist'))
      and ${t.flaggedAs} in (${inList(COMPLAINT_FLAGGERS)}) and (${t.flaggedAs} <> 'manager' or ${t.kind} = 'layanan')`),
    check("complaint_tasks_state_check", sql`${t.state} in (${inList(COMPLAINT_STATES)})
      and ((${t.state} = 'open') = (${t.assignedTo} is null and ${t.assignedAs} is null)) and num_nonnulls(${t.assignedTo}, ${t.assignedAs}) in (0, 2)
      and ((${t.state} = 'resolved') = (num_nonnulls(${t.resolvedAt}, ${t.resolvedBy}, ${t.resolvedAs}, ${t.resolutionOutcome}, ${t.resolutionNote}) = 5))
      and num_nonnulls(${t.resolvedAt}, ${t.resolvedBy}, ${t.resolvedAs}, ${t.resolutionOutcome}, ${t.resolutionNote}) in (0, 5)
      and (${t.resolutionOutcome} is null or ${t.resolutionOutcome} in (${inList(COMPLAINT_OUTCOMES)}))`),
    check("complaint_tasks_text_check", sql`length(btrim(${t.summary})) between 3 and 1000
      and (${t.resolutionNote} is null or length(btrim(${t.resolutionNote})) between 3 and 1000) and ${t.dueAt} > ${t.createdAt}`),
  ],
);

export const complaintEvents = pgTable(
  "complaint_events",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    taskId: uuid("task_id").notNull(),
    taskKind: text("task_kind", { enum: COMPLAINT_KINDS }).notNull(),
    kind: text("kind", { enum: COMPLAINT_EVENT_KINDS }).notNull(),
    actorId: uuid("actor_id"),
    actorRole: text("actor_role"),
    note: text("note"),
    triage: text("triage", { enum: COMPLAINT_TRIAGE }), // 0257: the level a flagged or triaged event set
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "complaint_events_task_fk", columns: [t.tenantId, t.branchId, t.taskId], foreignColumns: [complaintTasks.tenantId, complaintTasks.branchId, complaintTasks.id] }).onDelete("restrict"),
    foreignKey({ name: "complaint_events_actor_fk", columns: [t.tenantId, t.actorId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("complaint_events_tenant_id_id_key").on(t.tenantId, t.id),
    index("complaint_events_task_idx").on(t.tenantId, t.taskId, t.createdAt),
    check("complaint_events_check", sql`${t.kind} in (${inList(COMPLAINT_EVENT_KINDS)}) and ${t.taskKind} in (${inList(COMPLAINT_KINDS)})
      and (${t.kind} = 'triaged' or ((${t.kind} in ('note','resolved','reopened')) = (${t.note} is not null))) and (${t.note} is null or length(btrim(${t.note})) between 3 and 1000)
      and ((${t.kind} = 'escalated') = (${t.actorId} is null)) and num_nonnulls(${t.actorId}, ${t.actorRole}) in (0, 2)
      and (${t.triage} is null or ${t.triage} in (${inList(COMPLAINT_TRIAGE)}) and ${t.taskKind} = 'klinis' and ${t.kind} in ('flagged','triaged'))`),
  ],
);

// T-056 (PR-45, UX-27; migration 0076; DEC-068): Permintaan Klinis. A clinician or BC in the room proposes an
// addition, a plan change (same catalog version, other stage, quantity or dose) or a substitution (another
// version) to a patient's active plan; a doctor or facility head of the branch decides. Approval applies the change
// to the plan (removal and insertion, history kept) and opens the patient agreement step again when the consent no
// longer covers the plan; FO is alerted (ids only). No money here (M4, T-074).
export const REQUEST_KINDS = ["addition", "plan_change", "substitution"] as const;
export const REQUEST_STATES = ["pending", "approved", "declined", "cancelled"] as const;
export const REQUEST_PROPOSERS = ["bc", "doctor", "nurse", "therapist"] as const;
export const REQUEST_DECIDERS = ["doctor", "facility_head"] as const;

export const clinicalRequests = pgTable(
  "clinical_requests",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    visitId: uuid("visit_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    examinationId: uuid("examination_id").notNull(),
    planId: uuid("plan_id").notNull(),
    kind: text("kind", { enum: REQUEST_KINDS }).notNull(),
    targetItemId: uuid("target_item_id"),
    catalogVersionId: uuid("catalog_version_id").notNull(),
    stage: integer("stage").notNull(),
    qty: integer("qty").notNull(),
    doseMicro: bigint("dose_micro", { mode: "number" }),
    doseUnit: text("dose_unit", { enum: DOSE_UNITS }),
    reason: text("reason").notNull(),
    state: text("state", { enum: REQUEST_STATES }).notNull().default("pending"),
    requestedBy: uuid("requested_by").notNull(),
    requestedAs: text("requested_as").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    decidedBy: uuid("decided_by"),
    decidedAs: text("decided_as"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionReason: text("decision_reason"),
    addedItemId: uuid("added_item_id"),
    endedWithVisit: boolean("ended_with_visit").notNull().default(false), // the visit closed before a doctor decided
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_requests_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_requests_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_requests_exam_fk", columns: [t.tenantId, t.branchId, t.examinationId], foreignColumns: [examinations.tenantId, examinations.branchId, examinations.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_requests_plan_fk", columns: [t.tenantId, t.planId], foreignColumns: [carePlans.tenantId, carePlans.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_requests_target_fk", columns: [t.tenantId, t.targetItemId], foreignColumns: [planItems.tenantId, planItems.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_requests_added_fk", columns: [t.tenantId, t.addedItemId], foreignColumns: [planItems.tenantId, planItems.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_requests_version_fk", columns: [t.tenantId, t.catalogVersionId], foreignColumns: [catalogVersions.tenantId, catalogVersions.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_requests_by_fk", columns: [t.tenantId, t.requestedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_requests_decided_by_fk", columns: [t.tenantId, t.decidedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("clinical_requests_tenant_id_id_key").on(t.tenantId, t.id),
    index("clinical_requests_branch_idx").on(t.tenantId, t.branchId, t.state, t.requestedAt),
    index("clinical_requests_visit_idx").on(t.tenantId, t.visitId),
    uniqueIndex("clinical_requests_one_pending_item").on(t.tenantId, t.targetItemId).where(sql`state = 'pending' and target_item_id is not null`),
    check("clinical_requests_kind_check", sql`${t.kind} in (${inList(REQUEST_KINDS)}) and ((${t.kind} = 'addition') = (${t.targetItemId} is null))
      and ${t.stage} between 1 and 20 and ${t.qty} between 1 and 1000
      and ((${t.doseMicro} is null) = (${t.doseUnit} is null)) and (${t.doseMicro} is null or ${t.doseMicro} between 1 and 1000000000)
      and (${t.doseUnit} is null or ${t.doseUnit} in (${inList(DOSE_UNITS)})) and length(btrim(${t.reason})) between 3 and 500
      and ${t.requestedAs} in (${inList(REQUEST_PROPOSERS)})`),
    check("clinical_requests_ended_check", sql`not ${t.endedWithVisit} or ${t.state} = 'cancelled'`),
    check("clinical_requests_state_check", sql`${t.state} in (${inList(REQUEST_STATES)})
      and ((${t.state} = 'pending') = (${t.decidedAt} is null)) and num_nonnulls(${t.decidedBy}, ${t.decidedAs}) in (0, 2)
      and ((${t.state} in ('approved','declined')) = (${t.decidedBy} is not null))
      and (${t.decidedAs} is null or ${t.decidedAs} in (${inList(REQUEST_DECIDERS)})) and (${t.decidedBy} is null or ${t.decidedBy} <> ${t.requestedBy})
      and ((${t.state} = 'approved') = (${t.addedItemId} is not null))
      and ((${t.state} = 'declined') = (${t.decisionReason} is not null)) and (${t.decisionReason} is null or length(btrim(${t.decisionReason})) between 3 and 500)`),
  ],
);
