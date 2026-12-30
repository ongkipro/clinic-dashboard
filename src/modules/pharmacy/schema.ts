// Pharmacy module schemas (PR-18, DATA-20, DATA-26, TD-6; T-065, migration 0082, DEC-075). Written only by the 0082
// definers; quantities numeric in the stock item's unit (DATA-4), bounded, at most 4 decimals.
//
// - selections / selection_items (DATA-20 subset; personal): what the patient takes this visit, confirmed once by the
//   BC, doctor or front office. A service item becomes treatment materials (recipe map × qty, prepared by the
//   pharmacist into a T-062 material request); a product item becomes a queued dispensing.
// - pharmacy_recipe_items (config): a service version's free-text recipe row → a stock item and quantity per treatment.
// - pharmacy_special_items (config): narcotics / psychotropics, never prescribed or dispensed (PR-18); insert-only except one
//   retire by the pharmacist (0175, HYG-AUDIT-25), and a live mark also bars room materials.
// - prescriptions / prescription_items (DATA-26; clinical): the doctor's draft, signed once (step-up), valid per SET-48.
// - dispensings / dispensing_lines / labels (DATA-26, DATA-72; clinical): one dispensing per product selection item or
//   prescription item; prepared (no stock moves, CLIN-017), handed over once after the seven checks (CLIN-018), its
//   batches written at the handover; one label row per dispensing with its print count.
// - visit_package_choices / visit_no_purchases (personal; 0215): the BC's other two answers at Diskusi Pilihan: a package of the plan
//   the cashier will sell, and "pasien tidak membeli" with a fixed reason word; written once, taken back once, never deleted.
// - product_declines (personal; 0232): "tidak diambil", marked by front office on a waiting product, ended once by a withdrawal, the
//   pharmacist or a release. dispensing_releases (clinical; 0232): a medicine that goes out before it is paid, for safety or for a complaint.
// - 0253 (P17), all clinical and written only by its definers: prescription_pickups (the rest or a repeat a patient comes back for: waiting → billed or
//   cancelled, or back to the doctor), prescription_copies (why a copy was made), dispensing_splits (one hand-over in two), medicine_compoundings (what
//   the pharmacy made itself). A later part or a repeat is a dispensing without a visit: its bill line plus its prescription line, `part` counts on the line.
// - stock_batch_holds (personal): every batch hold and release with its reason (insert-only history, PR-18).
import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { catalogItems, catalogVersions } from "../catalog/schema";
import { invoiceLines } from "../cashier/schema";
import { planItems } from "../clinical/schema";
import { depots, stockBatches, stockItems } from "../inventory/schema";
import { materialRequests } from "../inventory/schema";
import { branches, staff, tenants } from "../org/schema";
import { patients } from "../patients/schema";
import { visits } from "../visits/schema";

export const SELECTION_KINDS = ["service", "product"] as const;
export const PRESCRIPTION_STATES = ["draft", "signed"] as const;
export const DISPENSING_STATES = ["queued", "prepared", "handed", "cancelled"] as const;
export const LABEL_KINDS = ["internal", "external_use"] as const;
// CD-19: the seven pharmacist checks (identity of patient and prescriber is one check).
export const PHARMACIST_CHECKS = ["identity", "validity", "dose", "allergy", "clarification", "label", "counselling"] as const;
export const HOLD_STATES = ["active", "quarantined", "temperature_excursion", "recalled"] as const;
const inList = (xs: readonly string[]) => sql.raw(xs.map((x) => `'${x}'`).join(","));
const KEY = (c: unknown) => sql`${c} ~ '^[A-Za-z0-9_.:-]{8,128}$'`;
const qty = (c: unknown) => sql`${c} between 0.0001 and 1000000000 and scale(${c}) <= 4`;
const text3 = (c: unknown, max: number) => sql`length(btrim(${c})) between 3 and ${sql.raw(String(max))}`;

export const selections = pgTable(
  "selections",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    visitId: uuid("visit_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    guidingBcStaffId: uuid("guiding_bc_staff_id"),
    closingBcStaffId: uuid("closing_bc_staff_id"),
    // The patient's agreement capture belongs to UX-7 Konfirmasi (open UI item); null until then.
    signatureRef: text("signature_ref"),
    commandKey: text("command_key").notNull(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    confirmedBy: uuid("confirmed_by").notNull(),
    confirmedAs: text("confirmed_as").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "selections_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "selections_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "selections_guiding_fk", columns: [t.tenantId, t.guidingBcStaffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "selections_closing_fk", columns: [t.tenantId, t.closingBcStaffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "selections_by_fk", columns: [t.tenantId, t.confirmedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("selections_tenant_id_id_key").on(t.tenantId, t.id),
    unique("selections_scope_key").on(t.tenantId, t.branchId, t.visitId, t.id),
    unique("selections_visit_key").on(t.tenantId, t.visitId),
    unique("selections_command_key").on(t.tenantId, t.commandKey),
    index("selections_confirmed_idx").on(t.tenantId, t.confirmedAt), // 0187 (HYG-AUDIT-109)
    check("selections_check", sql`${KEY(t.commandKey)} and ${t.confirmedAs} in ('bc','doctor','fo_cashier')
      and (${t.signatureRef} is null or length(${t.signatureRef}) between 8 and 200)`),
  ],
);

// 0215 (17:120, 17:341). The words of the reason are in pendampingan/choices-labels.ts; "not_said" is a real answer.
export const NO_PURCHASE_REASONS = ["price", "thinking", "family", "time", "consultation_only", "not_said", "other"] as const;

export const visitPackageChoices = pgTable(
  "visit_package_choices",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    visitId: uuid("visit_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    planItemId: uuid("plan_item_id").notNull(),
    itemId: uuid("item_id").notNull(),
    commandKey: text("command_key").notNull(),
    chosenBy: uuid("chosen_by").notNull(),
    chosenAs: text("chosen_as").notNull(),
    chosenAt: timestamp("chosen_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    withdrawnBy: uuid("withdrawn_by"),
    withdrawnAs: text("withdrawn_as"),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "visit_package_choices_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "visit_package_choices_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "visit_package_choices_plan_item_fk", columns: [t.tenantId, t.planItemId], foreignColumns: [planItems.tenantId, planItems.id] }).onDelete("restrict"),
    foreignKey({ name: "visit_package_choices_item_fk", columns: [t.tenantId, t.itemId], foreignColumns: [catalogItems.tenantId, catalogItems.id] }).onDelete("restrict"),
    foreignKey({ name: "visit_package_choices_by_fk", columns: [t.tenantId, t.chosenBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "visit_package_choices_withdrawn_by_fk", columns: [t.tenantId, t.withdrawnBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("visit_package_choices_tenant_id_id_key").on(t.tenantId, t.id),
    unique("visit_package_choices_command_key").on(t.tenantId, t.commandKey),
    uniqueIndex("visit_package_choices_live_key").on(t.tenantId, t.visitId, t.planItemId).where(sql`${t.withdrawnAt} is null`),
    index("visit_package_choices_branch_idx").on(t.tenantId, t.branchId, t.chosenAt),
    index("visit_package_choices_visit_idx").on(t.tenantId, t.visitId), // 0672
    check("visit_package_choices_check", sql`${KEY(t.commandKey)} and ${t.chosenAs} = 'bc'
      and num_nonnulls(${t.withdrawnBy}, ${t.withdrawnAs}, ${t.withdrawnAt}) in (0, 3)`),
  ],
);

export const visitNoPurchases = pgTable(
  "visit_no_purchases",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    visitId: uuid("visit_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    reason: text("reason").notNull(),
    commandKey: text("command_key").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAs: text("recorded_as").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    withdrawnBy: uuid("withdrawn_by"),
    withdrawnAs: text("withdrawn_as"),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "visit_no_purchases_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "visit_no_purchases_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "visit_no_purchases_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "visit_no_purchases_withdrawn_by_fk", columns: [t.tenantId, t.withdrawnBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("visit_no_purchases_tenant_id_id_key").on(t.tenantId, t.id),
    unique("visit_no_purchases_command_key").on(t.tenantId, t.commandKey),
    uniqueIndex("visit_no_purchases_live_key").on(t.tenantId, t.visitId).where(sql`${t.withdrawnAt} is null`),
    check("visit_no_purchases_check", sql`${KEY(t.commandKey)} and ${t.recordedAs} = 'bc' and ${t.reason} in (${inList(NO_PURCHASE_REASONS)})
      and num_nonnulls(${t.withdrawnBy}, ${t.withdrawnAs}, ${t.withdrawnAt}) in (0, 3)`),
  ],
);

export const selectionItems = pgTable(
  "selection_items",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    visitId: uuid("visit_id").notNull(),
    selectionId: uuid("selection_id").notNull(),
    kind: text("kind", { enum: SELECTION_KINDS }).notNull(),
    planItemId: uuid("plan_item_id"),
    catalogVersionId: uuid("catalog_version_id").notNull(),
    quantity: numeric("quantity").notNull(),
    // Service items: the T-062 request the pharmacist prepared (set once).
    materialRequestId: uuid("material_request_id"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "selection_items_selection_fk", columns: [t.tenantId, t.branchId, t.visitId, t.selectionId],
      foreignColumns: [selections.tenantId, selections.branchId, selections.visitId, selections.id] }).onDelete("restrict"),
    foreignKey({ name: "selection_items_plan_item_fk", columns: [t.tenantId, t.planItemId], foreignColumns: [planItems.tenantId, planItems.id] }).onDelete("restrict"),
    foreignKey({ name: "selection_items_version_fk", columns: [t.tenantId, t.catalogVersionId], foreignColumns: [catalogVersions.tenantId, catalogVersions.id] }).onDelete("restrict"),
    foreignKey({ name: "selection_items_request_fk", columns: [t.tenantId, t.visitId, t.materialRequestId], foreignColumns: [materialRequests.tenantId, materialRequests.visitId, materialRequests.id] }).onDelete("restrict"),
    unique("selection_items_tenant_id_id_key").on(t.tenantId, t.id),
    unique("selection_items_scope_key").on(t.tenantId, t.branchId, t.visitId, t.id),
    unique("selection_items_plan_item_key").on(t.tenantId, t.selectionId, t.planItemId),
    index("selection_items_plan_item_idx").on(t.tenantId, t.planItemId), // 0187 (HYG-AUDIT-109)
    index("selection_items_visit_idx").on(t.tenantId, t.visitId), // 0672
    unique("selection_items_request_key").on(t.tenantId, t.materialRequestId),
    check("selection_items_check", sql`${t.kind} in (${inList(SELECTION_KINDS)}) and ${qty(t.quantity)}
      and (${t.materialRequestId} is null or ${t.kind} = 'service')`),
  ],
);

export const pharmacyRecipeItems = pgTable(
  "pharmacy_recipe_items",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    catalogVersionId: uuid("catalog_version_id").notNull(),
    rowIndex: integer("row_index").notNull(),
    stockItemId: uuid("stock_item_id").notNull(),
    quantity: numeric("quantity").notNull(),
    setAt: timestamp("set_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    setBy: uuid("set_by").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "pharmacy_recipe_items_version_fk", columns: [t.tenantId, t.catalogVersionId], foreignColumns: [catalogVersions.tenantId, catalogVersions.id] }).onDelete("restrict"),
    foreignKey({ name: "pharmacy_recipe_items_item_fk", columns: [t.tenantId, t.stockItemId], foreignColumns: [stockItems.tenantId, stockItems.id] }).onDelete("restrict"),
    foreignKey({ name: "pharmacy_recipe_items_by_fk", columns: [t.tenantId, t.setBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("pharmacy_recipe_items_tenant_id_id_key").on(t.tenantId, t.id),
    unique("pharmacy_recipe_items_row_key").on(t.tenantId, t.catalogVersionId, t.rowIndex),
    check("pharmacy_recipe_items_check", sql`${t.rowIndex} between 0 and 49 and ${qty(t.quantity)}`),
  ],
);

export const pharmacySpecialItems = pgTable(
  "pharmacy_special_items",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    catalogItemId: uuid("catalog_item_id").notNull(),
    reason: text("reason").notNull(),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    addedBy: uuid("added_by").notNull(),
    // HYG-AUDIT-25 (0175): retired once by the pharmacist with a reason; the row stays.
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    retiredBy: uuid("retired_by"),
    retireReason: text("retire_reason"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "pharmacy_special_items_item_fk", columns: [t.tenantId, t.catalogItemId], foreignColumns: [catalogItems.tenantId, catalogItems.id] }).onDelete("restrict"),
    foreignKey({ name: "pharmacy_special_items_by_fk", columns: [t.tenantId, t.addedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("pharmacy_special_items_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({ name: "pharmacy_special_items_retired_by_fk", columns: [t.tenantId, t.retiredBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    uniqueIndex("pharmacy_special_items_live_key").on(t.tenantId, t.catalogItemId).where(sql`${t.retiredAt} is null`),
    check("pharmacy_special_items_check", text3(t.reason, 300)),
    check("pharmacy_special_items_retire_check", sql`(${t.retiredAt} is null and ${t.retiredBy} is null and ${t.retireReason} is null) or (${t.retiredAt} is not null and ${t.retiredBy} is not null and length(btrim(${t.retireReason})) between 3 and 300)`),
  ],
);

export const prescriptions = pgTable(
  "prescriptions",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    visitId: uuid("visit_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    prescriberStaffId: uuid("prescriber_staff_id").notNull(),
    state: text("state", { enum: PRESCRIPTION_STATES }).notNull().default("draft"),
    isAcute: boolean("is_acute").notNull().default(false),
    commandKey: text("command_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    validUntil: timestamp("valid_until", { withTimezone: true }),
    set48Snapshot: jsonb("set48_snapshot"),
    weightKg: numeric("weight_kg"), // P17 (0330)
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "prescriptions_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "prescriptions_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "prescriptions_prescriber_fk", columns: [t.tenantId, t.prescriberStaffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("prescriptions_tenant_id_id_key").on(t.tenantId, t.id),
    unique("prescriptions_scope_key").on(t.tenantId, t.branchId, t.visitId, t.id),
    unique("prescriptions_command_key").on(t.tenantId, t.commandKey),
    index("prescriptions_visit_idx").on(t.tenantId, t.visitId),
    check("prescriptions_check", sql`${t.state} in (${inList(PRESCRIPTION_STATES)}) and ${KEY(t.commandKey)}
      and ((${t.state} = 'signed') = (${t.signedAt} is not null)) and num_nonnulls(${t.signedAt}, ${t.validUntil}, ${t.set48Snapshot}) in (0, 3)
      and (${t.validUntil} is null or ${t.validUntil} > ${t.signedAt})`),
    check("prescriptions_weight_check", sql`${t.weightKg} is null or ${t.weightKg} between 0.5 and 400 and scale(${t.weightKg}) <= 1`),
  ],
);

export const prescriptionItems = pgTable(
  "prescription_items",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    visitId: uuid("visit_id").notNull(),
    prescriptionId: uuid("prescription_id").notNull(),
    catalogVersionId: uuid("catalog_version_id").notNull(),
    stockItemId: uuid("stock_item_id").notNull(),
    kfaCode: text("kfa_code"),
    // Dose, route, frequency and duration as the doctor writes them (CD-19 check "dose").
    signa: text("signa").notNull(),
    quantity: numeric("quantity").notNull(),
    externalUse: boolean("external_use").notNull().default(false),
    // 0557: "Dioles atau diminum?" was answered; false on every row from before it, where an empty box meant nothing.
    useAnswered: boolean("use_answered").notNull().default(false),
    repeats: smallint("repeats").notNull().default(0),
    supplyDays: smallint("supply_days"),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "prescription_items_prescription_fk", columns: [t.tenantId, t.branchId, t.visitId, t.prescriptionId],
      foreignColumns: [prescriptions.tenantId, prescriptions.branchId, prescriptions.visitId, prescriptions.id] }).onDelete("restrict"),
    foreignKey({ name: "prescription_items_version_fk", columns: [t.tenantId, t.catalogVersionId], foreignColumns: [catalogVersions.tenantId, catalogVersions.id] }).onDelete("restrict"),
    foreignKey({ name: "prescription_items_item_fk", columns: [t.tenantId, t.stockItemId], foreignColumns: [stockItems.tenantId, stockItems.id] }).onDelete("restrict"),
    unique("prescription_items_tenant_id_id_key").on(t.tenantId, t.id),
    unique("prescription_items_scope_key").on(t.tenantId, t.branchId, t.visitId, t.id),
    index("prescription_items_use_idx").on(t.tenantId, t.stockItemId, t.addedAt).where(sql`${t.useAnswered} or ${t.externalUse}`), // 0557
    index("prescription_items_visit_idx").on(t.tenantId, t.visitId), // 0672
    check("prescription_items_check", sql`${qty(t.quantity)} and ${text3(t.signa, 200)}
      and (${t.kfaCode} is null or ${t.kfaCode} ~ '^[0-9A-Za-z.-]{3,40}$')`),
    check("prescription_items_repeat_check", sql`${t.repeats} between 0 and 9 and (${t.supplyDays} is null or ${t.supplyDays} between 1 and 366)
      and (${t.repeats} = 0 or ${t.supplyDays} is not null and ${t.repeats} * ${t.supplyDays} < 90)`),
  ],
);

export const dispensings = pgTable(
  "dispensings",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    // A counter sale (T-072, PR-19) has no visit: the invoice line names it; the patient is optional.
    visitId: uuid("visit_id"),
    patientId: uuid("patient_id"),
    selectionItemId: uuid("selection_item_id"),
    prescriptionItemId: uuid("prescription_item_id"),
    invoiceLineId: uuid("invoice_line_id"),
    stockItemId: uuid("stock_item_id").notNull(),
    quantity: numeric("quantity").notNull(),
    externalUse: boolean("external_use").notNull().default(false),
    useAnswered: boolean("use_answered").notNull().default(false), // 0557: by the doctor on the line, else by the pharmacist
    state: text("state", { enum: DISPENSING_STATES }).notNull().default("queued"),
    depotId: uuid("depot_id"),
    queuedAt: timestamp("queued_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    preparedAt: timestamp("prepared_at", { withTimezone: true }),
    preparedBy: uuid("prepared_by"),
    prepareKey: text("prepare_key"),
    handedAt: timestamp("handed_at", { withTimezone: true }),
    handedBy: uuid("handed_by"),
    handKey: text("hand_key"),
    checks: jsonb("checks"),
    exceptionNote: text("exception_note"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by"),
    cancelReason: text("cancel_reason"),
    part: smallint("part").notNull().default(1),
    supplyDays: smallint("supply_days"),
    // P19 (0328): who took it when it was not the patient
    receivedByName: text("received_by_name"),
    receivedByRelation: text("received_by_relation"),
    receivedReference: text("received_reference"), // GW-6: the parcel number of the courier
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensings_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensings_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensings_selection_item_fk", columns: [t.tenantId, t.branchId, t.visitId, t.selectionItemId],
      foreignColumns: [selectionItems.tenantId, selectionItems.branchId, selectionItems.visitId, selectionItems.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensings_prescription_item_fk", columns: [t.tenantId, t.branchId, t.visitId, t.prescriptionItemId],
      foreignColumns: [prescriptionItems.tenantId, prescriptionItems.branchId, prescriptionItems.visitId, prescriptionItems.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensings_item_fk", columns: [t.tenantId, t.stockItemId], foreignColumns: [stockItems.tenantId, stockItems.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensings_depot_fk", columns: [t.tenantId, t.branchId, t.depotId], foreignColumns: [depots.tenantId, depots.branchId, depots.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensings_prepared_by_fk", columns: [t.tenantId, t.preparedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensings_handed_by_fk", columns: [t.tenantId, t.handedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensings_cancelled_by_fk", columns: [t.tenantId, t.cancelledBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("dispensings_tenant_id_id_key").on(t.tenantId, t.id),
    unique("dispensings_scope_key").on(t.tenantId, t.branchId, t.id),
    unique("dispensings_selection_item_key").on(t.tenantId, t.selectionItemId),
    uniqueIndex("dispensings_prescription_visit_key").on(t.tenantId, t.prescriptionItemId).where(sql`${t.visitId} is not null`),
    index("dispensings_prescription_item_idx").on(t.tenantId, t.prescriptionItemId),
    unique("dispensings_invoice_line_part_key").on(t.tenantId, t.invoiceLineId, t.part),
    foreignKey({ name: "dispensings_prescription_line_fk", columns: [t.tenantId, t.prescriptionItemId], foreignColumns: [prescriptionItems.tenantId, prescriptionItems.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensings_invoice_line_fk", columns: [t.tenantId, t.invoiceLineId], foreignColumns: [invoiceLines.tenantId, invoiceLines.id] }).onDelete("restrict"),
    unique("dispensings_prepare_key").on(t.tenantId, t.prepareKey),
    unique("dispensings_hand_key").on(t.tenantId, t.handKey),
    index("dispensings_queue_idx").on(t.tenantId, t.branchId, t.state, t.queuedAt),
    index("dispensings_visit_idx").on(t.tenantId, t.visitId), // 0364
    index("dispensings_handed_idx").on(t.tenantId, t.handedAt), // 0187 (HYG-AUDIT-109)
    check("dispensings_check", sql`${t.state} in (${inList(DISPENSING_STATES)}) and ${qty(t.quantity)}
      and num_nonnulls(${t.selectionItemId}, case when ${t.visitId} is not null then ${t.prescriptionItemId} end, ${t.invoiceLineId}) = 1
      and ${t.part} between 1 and 20 and (${t.supplyDays} is null or ${t.supplyDays} between 1 and 366)
      and ((${t.invoiceLineId} is null) = (${t.visitId} is not null)) and (${t.visitId} is null or ${t.patientId} is not null)
      and num_nonnulls(${t.preparedAt}, ${t.preparedBy}, ${t.prepareKey}, ${t.depotId}) in (0, 4)
      and num_nonnulls(${t.handedAt}, ${t.handedBy}, ${t.handKey}, ${t.checks}) in (0, 4)
      and num_nonnulls(${t.cancelledAt}, ${t.cancelledBy}, ${t.cancelReason}) in (0, 3)
      and ((${t.state} in ('prepared','handed')) <= (${t.preparedAt} is not null))
      and ((${t.state} = 'handed') = (${t.handedAt} is not null)) and ((${t.state} = 'cancelled') = (${t.cancelledAt} is not null))
      and (${t.prepareKey} is null or ${KEY(t.prepareKey)}) and (${t.handKey} is null or ${KEY(t.handKey)})
      and (${t.checks} is null or jsonb_typeof(${t.checks}) = 'object')
      and (${t.exceptionNote} is null or ${text3(t.exceptionNote, 500)}) and (${t.exceptionNote} is null or ${t.handedAt} is not null)
      and (${t.cancelReason} is null or ${text3(t.cancelReason, 300)})`),
    check("dispensings_receiver_check", sql`(${t.receivedByName} is null) = (${t.receivedByRelation} is null)
      and (${t.receivedByName} is null or ${t.state} = 'handed' and length(btrim(${t.receivedByName})) between 2 and 120
           and ${t.receivedByRelation} in ('pasangan','orang_tua','anak','keluarga','pendamping','kurir'))
      and (${t.receivedReference} is null or ${t.receivedByRelation} is not distinct from 'kurir' and length(btrim(${t.receivedReference})) between 3 and 60)`),
  ],
);

// 0232 (P03, rulebook 26 and 27).
export const productDeclines = pgTable(
  "product_declines",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    visitId: uuid("visit_id").notNull(),
    dispensingId: uuid("dispensing_id").notNull(),
    units: integer("units").notNull(),
    cause: text("cause").notNull(),
    commandKey: text("command_key").notNull(),
    declinedBy: uuid("declined_by").notNull(),
    declinedAs: text("declined_as").notNull(),
    declinedAt: timestamp("declined_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    ended: text("ended"),
    endedBy: uuid("ended_by"),
    endedAs: text("ended_as"),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "product_declines_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "product_declines_dispensing_fk", columns: [t.tenantId, t.branchId, t.dispensingId], foreignColumns: [dispensings.tenantId, dispensings.branchId, dispensings.id] }).onDelete("restrict"),
    foreignKey({ name: "product_declines_by_fk", columns: [t.tenantId, t.declinedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "product_declines_ended_by_fk", columns: [t.tenantId, t.endedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("product_declines_tenant_id_id_key").on(t.tenantId, t.id),
    unique("product_declines_command_key").on(t.tenantId, t.commandKey),
    uniqueIndex("product_declines_open_key").on(t.tenantId, t.dispensingId).where(sql`${t.endedAt} is null`),
    index("product_declines_visit_idx").on(t.tenantId, t.visitId),
    check("product_declines_check", sql`${KEY(t.commandKey)} and ${t.units} between 1 and 10000
      and ${t.cause} in ('not_taken','refunded') and ${t.declinedAs} in ('owner','manager','fo_cashier','finance')
      and num_nonnulls(${t.ended}, ${t.endedBy}, ${t.endedAs}, ${t.endedAt}) in (0, 4)
      and (${t.ended} is null or ${t.ended} in ('withdrawn','settled','released'))`),
  ],
);

// The complaint and incident FKs are in the migration (their tables are in the clinical and safety modules).
export const dispensingReleases = pgTable(
  "dispensing_releases",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    dispensingId: uuid("dispensing_id").notNull(),
    kind: text("kind", { enum: ["safety", "complaint"] }).notNull(),
    reason: text("reason"),
    complaintId: uuid("complaint_id"),
    incidentId: uuid("incident_id"),
    commandKey: text("command_key").notNull(),
    releasedBy: uuid("released_by").notNull(),
    releasedAs: text("released_as").notNull(),
    releasedAt: timestamp("released_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensing_releases_dispensing_fk", columns: [t.tenantId, t.branchId, t.dispensingId], foreignColumns: [dispensings.tenantId, dispensings.branchId, dispensings.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensing_releases_by_fk", columns: [t.tenantId, t.releasedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("dispensing_releases_tenant_id_id_key").on(t.tenantId, t.id),
    unique("dispensing_releases_command_key").on(t.tenantId, t.commandKey),
    unique("dispensing_releases_dispensing_key").on(t.tenantId, t.dispensingId),
    check("dispensing_releases_check", sql`${KEY(t.commandKey)} and ${t.releasedAs} in ('pharmacist','doctor')
      and (${t.kind} = 'safety' and ${t.reason} is not null and num_nonnulls(${t.complaintId}, ${t.incidentId}) = 0
           or ${t.kind} = 'complaint' and num_nonnulls(${t.complaintId}, ${t.incidentId}) = 1)
      and (${t.reason} is null or ${text3(t.reason, 300)})`),
  ],
);

export const dispensingLines = pgTable(
  "dispensing_lines",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    dispensingId: uuid("dispensing_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    quantity: numeric("quantity").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensing_lines_dispensing_fk", columns: [t.tenantId, t.branchId, t.dispensingId], foreignColumns: [dispensings.tenantId, dispensings.branchId, dispensings.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensing_lines_batch_fk", columns: [t.tenantId, t.branchId, t.batchId], foreignColumns: [stockBatches.tenantId, stockBatches.branchId, stockBatches.id] }).onDelete("restrict"),
    unique("dispensing_lines_tenant_id_id_key").on(t.tenantId, t.id),
    unique("dispensing_lines_batch_key").on(t.tenantId, t.dispensingId, t.batchId),
    index("dispensing_lines_batch_idx").on(t.tenantId, t.batchId),
    check("dispensing_lines_check", qty(t.quantity)),
  ],
);

export const labels = pgTable(
  "labels",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    dispensingId: uuid("dispensing_id").notNull(),
    kind: text("kind", { enum: LABEL_KINDS }).notNull(),
    printCount: integer("print_count").notNull().default(1),
    firstPrintedAt: timestamp("first_printed_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    lastPrintedAt: timestamp("last_printed_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    lastPrintedBy: uuid("last_printed_by").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "labels_dispensing_fk", columns: [t.tenantId, t.branchId, t.dispensingId], foreignColumns: [dispensings.tenantId, dispensings.branchId, dispensings.id] }).onDelete("restrict"),
    foreignKey({ name: "labels_by_fk", columns: [t.tenantId, t.lastPrintedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("labels_tenant_id_id_key").on(t.tenantId, t.id),
    unique("labels_dispensing_key").on(t.tenantId, t.dispensingId),
    check("labels_check", sql`${t.kind} in (${inList(LABEL_KINDS)}) and ${t.printCount} between 1 and 1000 and ${t.lastPrintedAt} >= ${t.firstPrintedAt}`),
  ],
);

export const stockBatchHolds = pgTable(
  "stock_batch_holds",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    fromState: text("from_state", { enum: HOLD_STATES }).notNull(),
    toState: text("to_state", { enum: HOLD_STATES }).notNull(),
    reason: text("reason").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    by: uuid("by").notNull(),
    as: text("as").notNull(),
    recallBranchId: uuid("recall_branch_id"), // 0558: the branch where the recall was pressed
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_batch_holds_batch_fk", columns: [t.tenantId, t.branchId, t.batchId], foreignColumns: [stockBatches.tenantId, stockBatches.branchId, stockBatches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_batch_holds_by_fk", columns: [t.tenantId, t.by], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_batch_holds_recall_branch_fk", columns: [t.tenantId, t.recallBranchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_batch_holds_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    unique("stock_batch_holds_tenant_id_id_key").on(t.tenantId, t.id),
    index("stock_batch_holds_batch_idx").on(t.tenantId, t.batchId, t.at),
    check("stock_batch_holds_check", sql`${t.fromState} in (${inList(HOLD_STATES)}) and ${t.toState} in (${inList(HOLD_STATES)})
      and ${t.fromState} <> ${t.toState} and (${t.as} = 'pharmacist' or ${t.toState} = 'quarantined' and ${t.as} in ('owner','manager','fo_cashier','finance')) and ${text3(t.reason, 300)}`),
  ],
);

// 0253 (P17).
export const prescriptionPickups = pgTable(
  "prescription_pickups",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    prescriptionId: uuid("prescription_id").notNull(),
    prescriptionItemId: uuid("prescription_item_id").notNull(),
    kind: text("kind", { enum: ["rest", "repeat"] }).notNull(),
    quantity: numeric("quantity").notNull(),
    changed: jsonb("changed").notNull(),
    earlyFrom: date("early_from"),
    earlyReason: text("early_reason"),
    state: text("state", { enum: ["waiting", "billed", "cancelled", "doctor"] }).notNull().default("waiting"),
    invoiceLineId: uuid("invoice_line_id"),
    commandKey: text("command_key").notNull(),
    requestedBy: uuid("requested_by").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    closedBy: uuid("closed_by"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closeReason: text("close_reason"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "prescription_pickups_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "prescription_pickups_prescription_fk", columns: [t.tenantId, t.prescriptionId], foreignColumns: [prescriptions.tenantId, prescriptions.id] }).onDelete("restrict"),
    foreignKey({ name: "prescription_pickups_item_fk", columns: [t.tenantId, t.prescriptionItemId], foreignColumns: [prescriptionItems.tenantId, prescriptionItems.id] }).onDelete("restrict"),
    foreignKey({ name: "prescription_pickups_line_fk", columns: [t.tenantId, t.invoiceLineId], foreignColumns: [invoiceLines.tenantId, invoiceLines.id] }).onDelete("restrict"),
    foreignKey({ name: "prescription_pickups_by_fk", columns: [t.tenantId, t.requestedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "prescription_pickups_closed_by_fk", columns: [t.tenantId, t.closedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("prescription_pickups_tenant_id_id_key").on(t.tenantId, t.id),
    unique("prescription_pickups_command_key").on(t.tenantId, t.commandKey),
    uniqueIndex("prescription_pickups_open_key").on(t.tenantId, t.prescriptionItemId).where(sql`${t.state} = 'waiting'`),
    index("prescription_pickups_branch_idx").on(t.tenantId, t.branchId, t.state, t.requestedAt),
    check("prescription_pickups_check", sql`${t.kind} in ('rest','repeat') and ${t.state} in ('waiting','billed','cancelled','doctor')
      and ${t.quantity} between 1 and 10000 and ${t.quantity} = trunc(${t.quantity})
      and jsonb_typeof(${t.changed}) = 'object' and (${t.earlyFrom} is null) = (${t.earlyReason} is null)
      and (${t.earlyReason} is null or ${text3(t.earlyReason, 300)}) and (${t.closeReason} is null or ${text3(t.closeReason, 300)})
      and (${t.state} = 'billed') = (${t.invoiceLineId} is not null)
      and num_nonnulls(${t.closedBy}, ${t.closedAt}) = case when ${t.state} in ('billed','cancelled') then 2 else 0 end and ${KEY(t.commandKey)}`),
  ],
);

export const prescriptionCopies = pgTable(
  "prescription_copies",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    prescriptionId: uuid("prescription_id").notNull(),
    purpose: text("purpose", { enum: ["arsip", "beli_lain"] }).notNull(),
    commandKey: text("command_key").notNull(),
    by: uuid("by").notNull(),
    as: text("as").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "prescription_copies_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "prescription_copies_prescription_fk", columns: [t.tenantId, t.prescriptionId], foreignColumns: [prescriptions.tenantId, prescriptions.id] }).onDelete("restrict"),
    foreignKey({ name: "prescription_copies_by_fk", columns: [t.tenantId, t.by], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("prescription_copies_tenant_id_id_key").on(t.tenantId, t.id),
    unique("prescription_copies_command_key").on(t.tenantId, t.commandKey),
    index("prescription_copies_rx_idx").on(t.tenantId, t.prescriptionId),
    check("prescription_copies_check", sql`${t.purpose} in ('arsip','beli_lain') and (${t.as} = 'pharmacist' or ${t.as} = 'doctor' and ${t.purpose} = 'beli_lain') and ${KEY(t.commandKey)}`),
  ],
);

export const dispensingSplits = pgTable(
  "dispensing_splits",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    dispensingId: uuid("dispensing_id").notNull(),
    restDispensingId: uuid("rest_dispensing_id"), // null = the rest was not billed and stays open on the prescription
    quantityBefore: numeric("quantity_before").notNull(),
    quantityNow: numeric("quantity_now").notNull(),
    commandKey: text("command_key").notNull(),
    by: uuid("by").notNull(),
    as: text("as").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensing_splits_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensing_splits_dispensing_fk", columns: [t.tenantId, t.dispensingId], foreignColumns: [dispensings.tenantId, dispensings.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensing_splits_rest_fk", columns: [t.tenantId, t.restDispensingId], foreignColumns: [dispensings.tenantId, dispensings.id] }).onDelete("restrict"),
    foreignKey({ name: "dispensing_splits_by_fk", columns: [t.tenantId, t.by], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("dispensing_splits_tenant_id_id_key").on(t.tenantId, t.id),
    unique("dispensing_splits_command_key").on(t.tenantId, t.commandKey),
    index("dispensing_splits_dispensing_idx").on(t.tenantId, t.dispensingId),
    check("dispensing_splits_check", sql`${t.quantityNow} > 0 and ${t.quantityNow} < ${t.quantityBefore} and ${t.as} = 'pharmacist' and ${KEY(t.commandKey)}`),
  ],
);

export const medicineCompoundings = pgTable(
  "medicine_compoundings",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    dispensingId: uuid("dispensing_id").notNull(),
    itemId: uuid("item_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    depotId: uuid("depot_id").notNull(),
    quantity: numeric("quantity").notNull(),
    useBy: date("use_by").notNull(),
    storage: text("storage", { enum: ["ruang", "sejuk", "dingin"] }).notNull(),
    ingredients: jsonb("ingredients").notNull(),
    commandKey: text("command_key").notNull(),
    by: uuid("by").notNull(),
    as: text("as").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    form: text("form"), // P8 (0329): null = made before the form was asked
    useByReason: text("use_by_reason"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "medicine_compoundings_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "medicine_compoundings_dispensing_fk", columns: [t.tenantId, t.dispensingId], foreignColumns: [dispensings.tenantId, dispensings.id] }).onDelete("restrict"),
    foreignKey({ name: "medicine_compoundings_item_fk", columns: [t.tenantId, t.itemId], foreignColumns: [stockItems.tenantId, stockItems.id] }).onDelete("restrict"),
    foreignKey({ name: "medicine_compoundings_batch_fk", columns: [t.tenantId, t.batchId], foreignColumns: [stockBatches.tenantId, stockBatches.id] }).onDelete("restrict"),
    foreignKey({ name: "medicine_compoundings_by_fk", columns: [t.tenantId, t.by], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "medicine_compoundings_depot_fk", columns: [t.tenantId, t.branchId, t.depotId], foreignColumns: [depots.tenantId, depots.branchId, depots.id] }).onDelete("restrict"),
    unique("medicine_compoundings_tenant_id_id_key").on(t.tenantId, t.id),
    unique("medicine_compoundings_command_key").on(t.tenantId, t.commandKey),
    index("medicine_compoundings_dispensing_idx").on(t.tenantId, t.dispensingId),
    index("medicine_compoundings_ingredients_idx").using("gin", sql`${t.ingredients} jsonb_path_ops`), // 0548
    check("medicine_compoundings_check", sql`${t.quantity} > 0 and ${t.storage} in ('ruang','sejuk','dingin') and ${t.as} = 'pharmacist'
      and jsonb_typeof(${t.ingredients}) = 'array' and jsonb_array_length(${t.ingredients}) between 1 and 20 and ${KEY(t.commandKey)}`),
    check("medicine_compoundings_form_check", sql`(${t.form} is null or ${t.form} in ('setengah_padat','salep_tanpa_air','kering','cair','cair_pengawet'))
      and (${t.useByReason} is null or length(btrim(${t.useByReason})) between 3 and 200)`),
  ],
);
// P3B (0328): whether the front office and the doctor may hand over cosmetics at a branch; append-only, the newest row counts, none = no.
export const cosmeticHandoverChoices = pgTable(
  "cosmetic_handover_choices",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    active: boolean("active").notNull(),
    commandKey: text("command_key").notNull(),
    by: uuid("by").notNull(),
    as: text("as").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "cosmetic_handover_choices_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "cosmetic_handover_choices_by_fk", columns: [t.tenantId, t.by], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("cosmetic_handover_choices_tenant_id_id_key").on(t.tenantId, t.id),
    unique("cosmetic_handover_choices_command_key").on(t.tenantId, t.commandKey),
    index("cosmetic_handover_choices_branch_idx").on(t.tenantId, t.branchId, t.at),
    check("cosmetic_handover_choices_check", sql`${t.as} in ('pharmacist','facility_head') and ${KEY(t.commandKey)}`),
  ],
);
