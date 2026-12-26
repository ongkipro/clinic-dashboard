// Safety module schemas (PR-82, DATA-54; T-068, migration 0085). Written only by the 0085 definers.
//
// - device_schedules (branch-scoped, config): the calibration / maintenance interval of a branch device and its next due
//   date; set by the manager; an entry of that kind moves the due date to entry date + interval.
// - logbook_entries (branch-scoped, operational): sterilization cycles, calibration and maintenance of devices, and the
//   B3 medical-waste handover register (a register link, not a logistics module). Insert-only; a correction is a new
//   entry naming the one it corrects.
// - logbook_due_alerts (system): one per schedule and due date the due scan alerted (dedupe); readable by no app role.
// - clinical_incidents (branch-scoped, clinical): the patient-safety incident register (KTD, KNC, KTC, KPC, sentinel)
//   reported → investigating → closed; reporting determination and submission evidence as the officer records them
//   (no legal rule is hard-coded: JUR-ID-8 is unverified). Never deleted.
// - clinical_incident_events (branch-scoped, clinical): insert-only history of an incident.
// 0227 (GAPS N15, RULES-BUILD P22): the kinds waste_stored, emergency_kit and temperature; clinical_incident_reports (several outside reports per
// incident), complaint_incident_answers, logbook_entry_patients (who the kit was opened for), waste_handover_items (which stored waste a handover took),
// emergency_kit_lists, temperature_places and safety_alerts. These seven have no grant and no policy: only the 0227 definers read and write them.
// 0231, the same way and in SQL only: treatment_delegations, delegation_holds, treatment_confirmations, treatment_device_lines, staff_competence_letters
// and staff_practice_places (delegation.ts).
// 0367, the same way: device_cards and device_reports (devices.ts). 0397, the same way: quality_results (quality.ts).
import { sql } from "drizzle-orm";
import { bigint, boolean, check, customType, date, foreignKey, index, integer, numeric, pgTable, smallint, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { branchDevices, rooms } from "../org/branches/schema";
import { branches, staff, tenants } from "../org/schema";
import { patients } from "../patients/schema";
import { visits } from "../visits/schema";

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
export const SCHEDULE_KINDS = ["calibration", "maintenance"] as const;
// The tabs of the logbook; waste put in store (waste_stored) is an entry kind of the b3_waste tab (0227).
export const LOGBOOK_KINDS = ["sterilization", "calibration", "maintenance", "b3_waste", "emergency_kit", "temperature"] as const;
export const LOGBOOK_ENTRY_KINDS = [...LOGBOOK_KINDS, "waste_stored"] as const;
export const REPORT_CHANNELS = ["kemenkes", "knkp", "bpom_obat", "bpom_kosmetik", "kemenkes_alat", "dinkes", "lainnya"] as const;
export const STERILIZATION_METHODS = ["autoclave", "chemical", "uv", "other"] as const;
export const DEVICE_RESULTS = ["ok", "adjusted", "out_of_service"] as const;
export const WASTE_CATEGORIES = ["infectious", "sharps", "pharmaceutical", "chemical", "other"] as const;
export const INCIDENT_CLASSES = ["ktd", "knc", "ktc", "kpc", "sentinel"] as const;
export const INCIDENT_STATES = ["reported", "investigating", "closed"] as const;
export const INCIDENT_EVENT_KINDS = ["reported", "taken", "investigated", "determined", "submitted", "closed", "report_added", "report_sent", "report_withdrawn"] as const;
const inList = (xs: readonly string[]) => sql.raw(xs.map((x) => `'${x}'`).join(","));
const KEY = (c: unknown) => sql`${c} ~ '^[A-Za-z0-9_.:-]{8,128}$'`;
const txt = (c: unknown, lo: number, hi: number) => sql`(${c} is null or length(btrim(${c})) between ${sql.raw(String(lo))} and ${sql.raw(String(hi))})`;

export const deviceSchedules = pgTable(
  "device_schedules",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    deviceId: uuid("device_id").notNull(),
    kind: text("kind", { enum: SCHEDULE_KINDS }).notNull(),
    intervalDays: integer("interval_days").notNull(),
    nextDueOn: date("next_due_on").notNull(),
    active: boolean("active").notNull().default(true),
    setBy: uuid("set_by").notNull(),
    setAt: timestamp("set_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "device_schedules_device_fk", columns: [t.tenantId, t.branchId, t.deviceId], foreignColumns: [branchDevices.tenantId, branchDevices.branchId, branchDevices.id] }).onDelete("restrict"),
    foreignKey({ name: "device_schedules_set_by_fk", columns: [t.tenantId, t.setBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("device_schedules_tenant_id_id_key").on(t.tenantId, t.id),
    unique("device_schedules_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    unique("device_schedules_device_kind_key").on(t.tenantId, t.deviceId, t.kind),
    check("device_schedules_check", sql`${t.kind} in (${inList(SCHEDULE_KINDS)}) and ${t.intervalDays} between 1 and 1825`),
  ],
);

export const logbookEntries = pgTable(
  "logbook_entries",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    kind: text("kind", { enum: LOGBOOK_ENTRY_KINDS }).notNull(),
    performedOn: date("performed_on").notNull(),
    deviceId: uuid("device_id"),
    roomId: uuid("room_id"),
    // sterilization
    cycleNo: text("cycle_no"),
    method: text("method", { enum: STERILIZATION_METHODS }),
    itemsText: text("items_text"),
    passed: boolean("passed"),
    // calibration / maintenance
    result: text("result", { enum: DEVICE_RESULTS }),
    performerName: text("performer_name"),
    certificateNo: text("certificate_no"),
    // b3 waste
    wasteCategory: text("waste_category", { enum: WASTE_CATEGORIES }),
    quantityGrams: bigint("quantity_grams", { mode: "number" }),
    handlerName: text("handler_name"),
    handoverRef: text("handover_ref"),
    note: text("note"),
    corrects: uuid("corrects"),
    commandKey: text("command_key").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAs: text("recorded_as").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    // emergency kit: a check, an opening, or the decision of the facility head for that day (0227; logbook_entries_more_kinds_check in the migration)
    kitEvent: text("kit_event", { enum: ["check", "opened", "decision"] }),
    kitComplete: boolean("kit_complete"),
    kitSealed: boolean("kit_sealed"),
    nearestExpiry: date("nearest_expiry"),
    kitContinue: boolean("kit_continue"),
    // temperature, in tenths of a degree, with the limits of that moment
    placeId: uuid("place_id"),
    readingSlot: text("reading_slot", { enum: ["morning", "evening"] }),
    tempLow: smallint("temp_low"),
    tempHigh: smallint("temp_high"),
    tempNow: smallint("temp_now"),
    limitLow: smallint("limit_low"),
    limitHigh: smallint("limit_high"),
    outOfRange: boolean("out_of_range"),
    // waste put in store, with the last day it may stay
    storage: text("storage", { enum: ["normal", "frozen"] }),
    storeUntil: date("store_until"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "logbook_entries_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "logbook_entries_device_fk", columns: [t.tenantId, t.branchId, t.deviceId], foreignColumns: [branchDevices.tenantId, branchDevices.branchId, branchDevices.id] }).onDelete("restrict"),
    foreignKey({ name: "logbook_entries_room_fk", columns: [t.tenantId, t.branchId, t.roomId], foreignColumns: [rooms.tenantId, rooms.branchId, rooms.id] }).onDelete("restrict"),
    foreignKey({ name: "logbook_entries_recorded_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("logbook_entries_tenant_id_id_key").on(t.tenantId, t.id),
    unique("logbook_entries_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    foreignKey({ name: "logbook_entries_corrects_fk", columns: [t.tenantId, t.branchId, t.corrects], foreignColumns: [t.tenantId, t.branchId, t.id] }).onDelete("restrict"),
    unique("logbook_entries_command_key").on(t.tenantId, t.commandKey),
    index("logbook_entries_branch_idx").on(t.tenantId, t.branchId, t.kind, t.performedOn),
    check("logbook_entries_kind_check", sql`${t.kind} in (${inList(LOGBOOK_ENTRY_KINDS)}) and ${KEY(t.commandKey)}
      and (${t.kind} = 'sterilization') = (${t.method} is not null and ${t.passed} is not null and ${t.itemsText} is not null)
      and (${t.kind} in ('calibration','maintenance')) = (${t.result} is not null and ${t.performerName} is not null and ${t.deviceId} is not null)
      and (${t.kind} = 'b3_waste') = (${t.wasteCategory} is not null and ${t.quantityGrams} is not null and ${t.handlerName} is not null and ${t.handoverRef} is not null)
      and (${t.kind} = 'sterilization' or ${t.cycleNo} is null and ${t.roomId} is null)
      and (${t.kind} in ('calibration','maintenance') or ${t.certificateNo} is null)
      and (${t.kind} in ('sterilization','calibration','maintenance') or ${t.deviceId} is null)
      and (${t.method} is null or ${t.method} in (${inList(STERILIZATION_METHODS)}))
      and (${t.result} is null or ${t.result} in (${inList(DEVICE_RESULTS)}))
      and (${t.wasteCategory} is null or ${t.wasteCategory} in (${inList(WASTE_CATEGORIES)}))
      and (${t.quantityGrams} is null or ${t.quantityGrams} between 1 and 100000000)`),
    check("logbook_entries_text_check", sql`${txt(t.cycleNo, 1, 40)} and ${txt(t.itemsText, 2, 500)} and ${txt(t.performerName, 2, 120)}
      and ${txt(t.certificateNo, 1, 80)} and ${txt(t.handlerName, 2, 120)} and ${txt(t.handoverRef, 1, 80)} and ${txt(t.note, 3, 500)}`),
  ],
);

export const logbookDueAlerts = pgTable(
  "logbook_due_alerts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    scheduleId: uuid("schedule_id").notNull(),
    dueOn: date("due_on").notNull(),
    alertedOn: date("alerted_on").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "logbook_due_alerts_schedule_fk", columns: [t.tenantId, t.scheduleId], foreignColumns: [deviceSchedules.tenantId, deviceSchedules.id] }).onDelete("restrict"),
    unique("logbook_due_alerts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("logbook_due_alerts_key").on(t.tenantId, t.scheduleId, t.dueOn),
  ],
);

export const clinicalIncidents = pgTable(
  "clinical_incidents",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    classification: text("classification", { enum: INCIDENT_CLASSES }).notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    patientId: uuid("patient_id"),
    visitId: uuid("visit_id"),
    summary: text("summary").notNull(),
    immediateResponse: text("immediate_response").notNull(),
    state: text("state", { enum: INCIDENT_STATES }).notNull().default("reported"),
    reportedBy: uuid("reported_by").notNull(),
    reportedAs: text("reported_as").notNull(),
    reportedAt: timestamp("reported_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    officerId: uuid("officer_id"),
    investigation: text("investigation"),
    rootCause: text("root_cause"),
    investigatedAt: timestamp("investigated_at", { withTimezone: true }),
    reportRequired: boolean("report_required"),
    reportRecipient: text("report_recipient"),
    reportDueOn: date("report_due_on"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    submissionRef: text("submission_ref"),
    correctiveAction: text("corrective_action"),
    closedBy: uuid("closed_by"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    commandKey: text("command_key").notNull(),
    // 0227: where the report came from, and the doctor who reviewed when the officer treated this patient (foreign keys in the migration)
    complaintId: uuid("complaint_id"),
    executionId: uuid("execution_id"),
    reviewerName: text("reviewer_name"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_incidents_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_incidents_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_incidents_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_incidents_reported_by_fk", columns: [t.tenantId, t.reportedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_incidents_officer_fk", columns: [t.tenantId, t.officerId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_incidents_closed_by_fk", columns: [t.tenantId, t.closedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("clinical_incidents_tenant_id_id_key").on(t.tenantId, t.id),
    unique("clinical_incidents_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    unique("clinical_incidents_command_key").on(t.tenantId, t.commandKey),
    index("clinical_incidents_branch_idx").on(t.tenantId, t.branchId, t.state, t.occurredAt),
    check("clinical_incidents_check", sql`${t.classification} in (${inList(INCIDENT_CLASSES)}) and ${t.state} in (${inList(INCIDENT_STATES)}) and ${KEY(t.commandKey)}
      and (${t.classification} <> 'kpc' or ${t.patientId} is null) and (${t.visitId} is null or ${t.patientId} is not null)
      and (${t.state} = 'reported') = (${t.officerId} is null)
      and (${t.investigatedAt} is null) = (${t.investigation} is null) and (${t.investigation} is null) = (${t.rootCause} is null)
      and (${t.reportRequired} is not false or ${t.reportRecipient} is null and ${t.reportDueOn} is null)
      and (${t.reportRequired} is not true or ${t.reportRecipient} is not null and ${t.reportDueOn} is not null)
      and (${t.submittedAt} is null) = (${t.submissionRef} is null) and (${t.submittedAt} is null or ${t.reportRequired} is true)
      and (${t.state} = 'closed') = (${t.closedAt} is not null) and (${t.closedAt} is null) = (${t.closedBy} is null)
      and (${t.state} <> 'closed' or ${t.investigatedAt} is not null and ${t.correctiveAction} is not null and ${t.reportRequired} is not null)`),
    check("clinical_incidents_text_check", sql`length(btrim(${t.summary})) between 3 and 1000 and length(btrim(${t.immediateResponse})) between 3 and 1000
      and ${txt(t.investigation, 3, 2000)} and ${txt(t.rootCause, 3, 1000)} and ${txt(t.reportRecipient, 2, 200)}
      and ${txt(t.submissionRef, 1, 120)} and ${txt(t.correctiveAction, 3, 1000)}`),
  ],
);

export const clinicalIncidentEvents = pgTable(
  "clinical_incident_events",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    incidentId: uuid("incident_id").notNull(),
    kind: text("kind", { enum: INCIDENT_EVENT_KINDS }).notNull(),
    actorId: uuid("actor_id").notNull(),
    actorRole: text("actor_role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_incident_events_incident_fk", columns: [t.tenantId, t.branchId, t.incidentId], foreignColumns: [clinicalIncidents.tenantId, clinicalIncidents.branchId, clinicalIncidents.id] }).onDelete("restrict"),
    foreignKey({ name: "clinical_incident_events_actor_fk", columns: [t.tenantId, t.actorId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("clinical_incident_events_tenant_id_id_key").on(t.tenantId, t.id),
    index("clinical_incident_events_incident_idx").on(t.tenantId, t.incidentId, t.createdAt),
    check("clinical_incident_events_check", sql`${t.kind} in (${inList(INCIDENT_EVENT_KINDS)})`),
  ],
);

export const clinicalIncidentReports = pgTable("clinical_incident_reports", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  incidentId: uuid("incident_id").notNull(),
  channel: text("channel", { enum: REPORT_CHANNELS }).notNull(),
  recipient: text("recipient").notNull(),
  dueOn: date("due_on"),
  batchNo: text("batch_no"),
  addedBy: uuid("added_by").notNull(),
  addedAs: text("added_as").notNull(),
  addedAt: timestamp("added_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  sentOn: date("sent_on"),
  sentBy: uuid("sent_by"),
  sentAs: text("sent_as"),
  reference: text("reference"),
  withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
  withdrawnBy: uuid("withdrawn_by"),
  withdrawReason: text("withdraw_reason"),
}, (t) => [
  foreignKey({ name: "clinical_incident_reports_incident_fk", columns: [t.tenantId, t.branchId, t.incidentId], foreignColumns: [clinicalIncidents.tenantId, clinicalIncidents.branchId, clinicalIncidents.id] }).onDelete("restrict"),
  unique("clinical_incident_reports_tenant_id_id_key").on(t.tenantId, t.id),
  index("clinical_incident_reports_incident_idx").on(t.tenantId, t.incidentId, t.addedAt),
]);

export const temperaturePlaces = pgTable("temperature_places", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  name: text("name").notNull(),
  kind: text("kind", { enum: ["fridge", "room", "freezer"] }).notNull(),
  limitLow: smallint("limit_low"),
  limitHigh: smallint("limit_high"),
  active: boolean("active").notNull().default(true),
  setBy: uuid("set_by").notNull(),
  setAt: timestamp("set_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
}, (t) => [unique("temperature_places_tenant_id_id_key").on(t.tenantId, t.id), unique("temperature_places_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id)]);

// 0367, no grant and no policy: the card of a device and the reports of a problem (devices.ts).
export const deviceCards = pgTable("device_cards", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  deviceId: uuid("device_id").notNull(),
  serialNo: text("serial_no"),
  permitNo: text("permit_no"),
  boughtOn: date("bought_on"),
  warrantyUntil: date("warranty_until"),
  technicianName: text("technician_name"),
  technicianPhone: text("technician_phone"),
  version: integer("version").notNull().default(1),
  warrantyTold: date("warranty_told"),
  setBy: uuid("set_by").notNull(),
  setAt: timestamp("set_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
}, (t) => [unique("device_cards_tenant_id_id_key").on(t.tenantId, t.id), unique("device_cards_device_key").on(t.tenantId, t.deviceId)]);

export const deviceReports = pgTable("device_reports", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  deviceId: uuid("device_id").notNull(),
  usable: boolean("usable").notNull(),
  problem: text("problem").notNull(),
  entryId: uuid("entry_id"),
  commandKey: text("command_key").notNull(),
  reportedBy: uuid("reported_by").notNull(),
  reportedAs: text("reported_as").notNull(),
  reportedAt: timestamp("reported_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  closedBy: uuid("closed_by"),
  closedAs: text("closed_as"),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  closedEntryId: uuid("closed_entry_id"),
}, (t) => [unique("device_reports_tenant_id_id_key").on(t.tenantId, t.id), unique("device_reports_command_key").on(t.tenantId, t.commandKey), index("device_reports_device_idx").on(t.tenantId, t.deviceId, t.reportedAt.desc())]);

// 0397, no grant and no policy: the counts of the four national quality indicators, one row per version (quality.ts).
export const QUALITY_INDICATORS = ["hand_hygiene", "protective_equipment", "identification", "satisfaction"] as const;
export const qualityResults = pgTable("quality_results", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  indicator: text("indicator", { enum: QUALITY_INDICATORS }).notNull(),
  periodOn: date("period_on").notNull(),
  version: integer("version").notNull(),
  observed: integer("observed").notNull(),
  met: integer("met").notNull(),
  respondents: integer("respondents"),
  commandKey: text("command_key").notNull(),
  recordedBy: uuid("recorded_by").notNull(),
  recordedAs: text("recorded_as").notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
}, (t) => [unique("quality_results_tenant_id_id_key").on(t.tenantId, t.id), unique("quality_results_command_key").on(t.tenantId, t.commandKey), unique("quality_results_version_key").on(t.tenantId, t.branchId, t.indicator, t.periodOn, t.version)]);

// 0515 (GF-6): the life of a device: heads and cartridges, readings of its own counter, what a repair took, the move to another branch, its price (owner and finance).
export const deviceHeads = pgTable(
  "device_heads",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id, { onDelete: "restrict" }),
    branchId: uuid("branch_id").notNull(),
    deviceId: uuid("device_id").notNull(),
    name: text("name").notNull(),
    serialNo: text("serial_no"),
    sizeMm: numeric("size_mm"),
    batchNo: text("batch_no"),
    ratedShots: integer("rated_shots"),
    startShots: integer("start_shots").notNull().default(0),
    installedAt: timestamp("installed_at", { withTimezone: true }).notNull(),
    installedBy: uuid("installed_by").notNull(),
    installedAs: text("installed_as").notNull(),
    commandKey: text("command_key").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedBy: uuid("removed_by"),
    removedAs: text("removed_as"),
    removedReason: text("removed_reason"),
    lowToldAt: timestamp("low_told_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ name: "device_heads_branch_id_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "device_heads_device_id_fk", columns: [t.tenantId, t.deviceId], foreignColumns: [branchDevices.tenantId, branchDevices.id] }).onDelete("restrict"),
    foreignKey({ name: "device_heads_installed_by_fk", columns: [t.tenantId, t.installedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "device_heads_removed_by_fk", columns: [t.tenantId, t.removedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("device_heads_tenant_id_id_key").on(t.tenantId, t.id),
    unique("device_heads_command_key").on(t.tenantId, t.commandKey),
    index("device_heads_device_idx").on(t.tenantId, t.deviceId),
    check("device_heads_check", sql`${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$' AND length(btrim(${t.name})) BETWEEN 2 AND 80 AND (${t.serialNo} IS NULL OR length(btrim(${t.serialNo})) BETWEEN 1 AND 80) AND (${t.batchNo} IS NULL OR length(btrim(${t.batchNo})) BETWEEN 1 AND 60) AND (${t.sizeMm} IS NULL OR ${t.sizeMm} > 0 AND ${t.sizeMm} <= 100 AND scale(${t.sizeMm}) <= 2) AND (${t.ratedShots} IS NULL OR ${t.ratedShots} BETWEEN 1 AND 100000000) AND ${t.startShots} BETWEEN 0 AND 100000000 AND num_nonnulls(${t.removedAt}, ${t.removedBy}, ${t.removedAs}, ${t.removedReason}) IN (0, 4) AND (${t.removedAt} IS NULL OR ${t.removedAt} >= ${t.installedAt}) AND (${t.removedReason} IS NULL OR length(btrim(${t.removedReason})) BETWEEN 3 AND 200)`),
  ],
);

export const deviceCounterReadings = pgTable(
  "device_counter_readings",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id, { onDelete: "restrict" }),
    branchId: uuid("branch_id").notNull(),
    headId: uuid("head_id").notNull(),
    counted: integer("counted").notNull(),
    machine: integer("machine").notNull(),
    reason: text("reason"),
    commandKey: text("command_key").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAs: text("recorded_as").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ name: "device_counter_readings_branch_id_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "device_counter_readings_head_id_fk", columns: [t.tenantId, t.headId], foreignColumns: [deviceHeads.tenantId, deviceHeads.id] }).onDelete("restrict"),
    foreignKey({ name: "device_counter_readings_recorded_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("device_counter_readings_tenant_id_id_key").on(t.tenantId, t.id),
    unique("device_counter_readings_command_key").on(t.tenantId, t.commandKey),
    index("device_counter_readings_head_idx").on(t.tenantId, t.headId),
    check("device_counter_readings_check", sql`${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$' AND ${t.counted} BETWEEN -1000000000 AND 1000000000 AND ${t.machine} BETWEEN 0 AND 1000000000 AND (${t.counted} = ${t.machine} OR ${t.reason} IS NOT NULL) AND (${t.reason} IS NULL OR length(btrim(${t.reason})) BETWEEN 3 AND 200)`),
  ],
);

export const deviceRepairs = pgTable(
  "device_repairs",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id, { onDelete: "restrict" }),
    branchId: uuid("branch_id").notNull(),
    deviceId: uuid("device_id").notNull(),
    entryId: uuid("entry_id").notNull(),
    parts: text("parts"),
    expenseId: uuid("expense_id"),
    fileName: text("file_name"),
    mediaType: text("media_type"),
    sizeBytes: integer("size_bytes"),
    sha256: text("sha256"),
    content: bytea("content"),
    commandKey: text("command_key").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ name: "device_repairs_branch_id_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "device_repairs_device_id_fk", columns: [t.tenantId, t.deviceId], foreignColumns: [branchDevices.tenantId, branchDevices.id] }).onDelete("restrict"),
    foreignKey({ name: "device_repairs_entry_id_fk", columns: [t.tenantId, t.entryId], foreignColumns: [logbookEntries.tenantId, logbookEntries.id] }).onDelete("restrict"),
    // device_repairs_expense_id_fk to expenses stands in the migration: the expenses schema imports purchasing, which safety does not
    foreignKey({ name: "device_repairs_recorded_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("device_repairs_tenant_id_id_key").on(t.tenantId, t.id),
    unique("device_repairs_command_key").on(t.tenantId, t.commandKey),
    index("device_repairs_entry_idx").on(t.tenantId, t.entryId),
    check("device_repairs_check", sql`${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$' AND num_nonnulls(${t.parts}, ${t.expenseId}, ${t.fileName}) >= 1 AND (${t.parts} IS NULL OR length(btrim(${t.parts})) BETWEEN 2 AND 500) AND num_nonnulls(${t.fileName}, ${t.mediaType}, ${t.sizeBytes}, ${t.sha256}, ${t.content}) IN (0, 5) AND (${t.content} IS NULL OR octet_length(${t.content}) BETWEEN 1 AND 5242880)`),
  ],
);

export const deviceMoves = pgTable(
  "device_moves",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id, { onDelete: "restrict" }),
    fromBranchId: uuid("from_branch_id").notNull(),
    fromDeviceId: uuid("from_device_id").notNull(),
    toBranchId: uuid("to_branch_id").notNull(),
    toDeviceId: uuid("to_device_id").notNull(),
    reason: text("reason").notNull(),
    commandKey: text("command_key").notNull(),
    movedBy: uuid("moved_by").notNull(),
    movedAs: text("moved_as").notNull(),
    movedAt: timestamp("moved_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ name: "device_moves_from_branch_id_fk", columns: [t.tenantId, t.fromBranchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "device_moves_from_device_id_fk", columns: [t.tenantId, t.fromDeviceId], foreignColumns: [branchDevices.tenantId, branchDevices.id] }).onDelete("restrict"),
    foreignKey({ name: "device_moves_to_branch_id_fk", columns: [t.tenantId, t.toBranchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "device_moves_to_device_id_fk", columns: [t.tenantId, t.toDeviceId], foreignColumns: [branchDevices.tenantId, branchDevices.id] }).onDelete("restrict"),
    foreignKey({ name: "device_moves_moved_by_fk", columns: [t.tenantId, t.movedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("device_moves_tenant_id_id_key").on(t.tenantId, t.id),
    unique("device_moves_command_key").on(t.tenantId, t.commandKey),
    unique("device_moves_from_key").on(t.tenantId, t.fromDeviceId),
    unique("device_moves_to_key").on(t.tenantId, t.toDeviceId),
    check("device_moves_check", sql`${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$' AND ${t.fromBranchId} <> ${t.toBranchId} AND ${t.fromDeviceId} <> ${t.toDeviceId} AND length(btrim(${t.reason})) BETWEEN 3 AND 200`),
  ],
);

export const devicePrices = pgTable(
  "device_prices",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id, { onDelete: "restrict" }),
    deviceId: uuid("device_id").notNull(),
    price: bigint("price", { mode: "number" }),
    installment: bigint("installment", { mode: "number" }),
    installmentDay: integer("installment_day"),
    installmentUntil: date("installment_until"),
    commandKey: text("command_key").notNull(),
    setBy: uuid("set_by").notNull(),
    setAs: text("set_as").notNull(),
    setAt: timestamp("set_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ name: "device_prices_device_id_fk", columns: [t.tenantId, t.deviceId], foreignColumns: [branchDevices.tenantId, branchDevices.id] }).onDelete("restrict"),
    foreignKey({ name: "device_prices_set_by_fk", columns: [t.tenantId, t.setBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("device_prices_tenant_id_id_key").on(t.tenantId, t.id),
    unique("device_prices_command_key").on(t.tenantId, t.commandKey),
    index("device_prices_device_idx").on(t.tenantId, t.deviceId, t.setAt),
    check("device_prices_check", sql`${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$' AND (${t.price} IS NULL OR ${t.price} BETWEEN 1 AND 1000000000000) AND (${t.installment} IS NULL OR ${t.installment} BETWEEN 1 AND 1000000000000) AND num_nonnulls(${t.installment}, ${t.installmentDay}, ${t.installmentUntil}) IN (0, 3) AND (${t.installmentDay} IS NULL OR ${t.installmentDay} BETWEEN 1 AND 31)`),
  ],
);
