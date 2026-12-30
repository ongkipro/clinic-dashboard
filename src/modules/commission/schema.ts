// Commission engine (PR-23, BILL-15/16/23, DATA-36; T-087, migration 0102, DEC-099). Staff identity earns (B-19). Rules: role defaults and
// individual overrides (an override replaces the defaults), percent (basis points) or fixed rupiah, versioned (draft → active → superseded
// or cancelled; finance prepares, the owner activates). Attribution: the closing and guiding BC of each sale (seeded from the visit's
// selection at issue, set by command for non-visit invoices, corrected only through `attribution_correction`), and the guiding BC of a care
// plan. Accrual (synchronous triggers on the money facts): contributions (one per staff, type and source), entitlements (cumulative,
// rounded to the rupiah), adjustments (refunds, moves to balance, write-offs; net of VAT; before or after payout). Monthly payout batches
// (draft → pending_approval → approved → paid) with per-recipient lines, carry-forward (B-13) and staff receivables at exit (B-21).
// Amounts are integer rupiah. Rows are insert-only except the documented state columns.
import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, foreignKey, index, integer, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { approvals } from "../approvals/schema";
import { invoiceLines, invoices } from "../cashier/schema";
import { catalogItems, SERVICE_CATEGORIES } from "../catalog/schema";
import { carePlans } from "../clinical/schema";
import { branches, staff, tenants } from "../org/schema";
import { treatmentExecutions } from "../treatment/schema";

export const CONTRIBUTION_TYPES = ["closing_bc", "guiding_bc", "new_patient", "performer", "assistant"] as const;
export const RULE_KINDS = ["percent", "fixed"] as const;
export const RULE_VERSION_STATES = ["draft", "active", "superseded", "cancelled"] as const;
export const ATTRIBUTION_STATES = ["pending_approval", "active", "superseded", "rejected"] as const;
export const SOURCE_KINDS = ["invoice_line", "treatment_execution", "examination"] as const;
export const ADJUSTMENT_CAUSES = ["refund", "interrupted", "package_close", "substitution", "write_off", "attribution", "session_reversal", "patient_merge", "performer_correction",
  "payment_cancelled"] as const; // payment_cancelled: 0490
// The fact behind an accrual or an adjustment (0255: the same list for both).
export const COMMISSION_FACTS = ["allocation", "deposit", "collection", "execution", "session", "examination", "attribution", "refund", "invoice_line", "package", "package_session",
  "write_off", "package_session_reversal", "patient_merge", "performer_correction"] as const;
export const PAYOUT_BATCH_STATES = ["draft", "pending_approval", "approved", "paid"] as const;
export const STAFF_RECEIVABLE_STATES = ["open", "settled", "waived"] as const;
// Roles that may hold a commission rule (no owner: the owner's bonus is separate, BILL-15).
export const RULE_ROLES = ["manager", "fo_cashier", "central_cs", "bc", "doctor", "nurse", "therapist", "pharmacist", "finance", "admin_pusat", "purchasing", "marketing"] as const;
const inList = (xs: readonly string[]) => sql.raw(xs.map((x) => `'${x}'`).join(","));
const KEY = (c: unknown) => sql`${c} ~ '^[A-Za-z0-9_.:-]{8,128}$'`;
const MONEY = "1000000000000";

// A rule: the scope it applies to. A role default (`staff_id` null; `role` null = every role) or an individual override (`staff_id`).
// Item before category before rule-wide; `priority` breaks ties.
export const commissionRules = pgTable(
  "commission_rules",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    contributionType: text("contribution_type", { enum: CONTRIBUTION_TYPES }).notNull(),
    role: text("role", { enum: RULE_ROLES }),
    staffId: uuid("staff_id"),
    catalogItemId: uuid("catalog_item_id"),
    category: text("category", { enum: SERVICE_CATEGORIES }),
    priority: smallint("priority").notNull().default(0),
    name: text("name").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    commandKey: text("command_key").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_rules_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_rules_item_fk", columns: [t.tenantId, t.catalogItemId], foreignColumns: [catalogItems.tenantId, catalogItems.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_rules_created_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("commission_rules_tenant_id_id_key").on(t.tenantId, t.id),
    unique("commission_rules_command_key").on(t.tenantId, t.commandKey),
    check("commission_rules_check", sql`${KEY(t.commandKey)} and ${t.priority} between -100 and 100 and length(btrim(${t.name})) between 2 and 80
      and (${t.catalogItemId} is null or ${t.category} is null) and ${t.createdAs} in ('owner','finance')
      and (${t.staffId} is null or ${t.role} is null)`),
  ],
);

// A version of a rule: kind and value, effective from (an instant); draft → active (the owner) → superseded/cancelled. Append-only values.
export const commissionRuleVersions = pgTable(
  "commission_rule_versions",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    ruleId: uuid("rule_id").notNull(),
    version: integer("version").notNull(),
    kind: text("kind", { enum: RULE_KINDS }).notNull(),
    basisPoints: integer("basis_points"),
    fixedAmount: bigint("fixed_amount", { mode: "number" }),
    effectiveFrom: timestamp("effective_from", { withTimezone: true }).notNull(),
    state: text("state", { enum: RULE_VERSION_STATES }).notNull().default("draft"),
    preparedBy: uuid("prepared_by").notNull(),
    preparedAs: text("prepared_as").notNull(),
    preparedAt: timestamp("prepared_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    activatedBy: uuid("activated_by"),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    commandKey: text("command_key").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_rule_versions_rule_fk", columns: [t.tenantId, t.ruleId], foreignColumns: [commissionRules.tenantId, commissionRules.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_rule_versions_prepared_by_fk", columns: [t.tenantId, t.preparedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_rule_versions_activated_by_fk", columns: [t.tenantId, t.activatedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("commission_rule_versions_tenant_id_id_key").on(t.tenantId, t.id),
    unique("commission_rule_versions_version_key").on(t.tenantId, t.ruleId, t.version),
    unique("commission_rule_versions_command_key").on(t.tenantId, t.commandKey),
    check("commission_rule_versions_check", sql`${KEY(t.commandKey)} and ${t.version} >= 1 and ${t.state} in (${inList(RULE_VERSION_STATES)})
      and ((${t.kind} = 'percent') = (${t.basisPoints} is not null)) and ((${t.kind} = 'fixed') = (${t.fixedAmount} is not null))
      and (${t.basisPoints} is null or ${t.basisPoints} between 1 and 10000) and (${t.fixedAmount} is null or ${t.fixedAmount} between 1 and ${sql.raw(MONEY)})
      and ${t.preparedAs} in ('owner','finance') and ((${t.state} in ('active','superseded')) = (${t.activatedAt} is not null))
      and ((${t.state} in ('superseded','cancelled')) = (${t.endedAt} is not null))`),
  ],
);

// The closing and guiding BC of a sale (one active row per invoice; a correction is a pending row that an approval activates).
export const commissionSaleAttributions = pgTable(
  "commission_sale_attributions",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    invoiceId: uuid("invoice_id").notNull(),
    closingBcStaffId: uuid("closing_bc_staff_id"),
    guidingBcStaffId: uuid("guiding_bc_staff_id"),
    state: text("state", { enum: ATTRIBUTION_STATES }).notNull(),
    source: text("source").notNull(),
    approvalId: uuid("approval_id"),
    reason: text("reason"),
    attributedBy: uuid("attributed_by"),
    attributedAs: text("attributed_as"),
    attributedAt: timestamp("attributed_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    commandKey: text("command_key"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_sale_attributions_invoice_fk", columns: [t.tenantId, t.branchId, t.invoiceId], foreignColumns: [invoices.tenantId, invoices.branchId, invoices.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_sale_attributions_closing_fk", columns: [t.tenantId, t.closingBcStaffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_sale_attributions_guiding_fk", columns: [t.tenantId, t.guidingBcStaffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_sale_attributions_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_sale_attributions_by_fk", columns: [t.tenantId, t.attributedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("commission_sale_attributions_tenant_id_id_key").on(t.tenantId, t.id),
    unique("commission_sale_attributions_command_key").on(t.tenantId, t.commandKey),
    uniqueIndex("commission_sale_attributions_one_active").on(t.tenantId, t.invoiceId).where(sql`${t.state} = 'active'`),
    uniqueIndex("commission_sale_attributions_one_pending").on(t.tenantId, t.invoiceId).where(sql`${t.state} = 'pending_approval'`),
    check("commission_sale_attributions_check", sql`${t.state} in (${inList(ATTRIBUTION_STATES)}) and ${t.source} in ('selection','command','correction')
      and (${t.commandKey} is null or ${KEY(t.commandKey)}) and (${t.reason} is null or length(btrim(${t.reason})) between 3 and 500)
      and (${t.state} <> 'pending_approval' or ${t.approvalId} is not null) and (${t.source} <> 'correction' or ${t.approvalId} is not null)
      and ((${t.state} in ('superseded','rejected')) = (${t.endedAt} is not null))
      and (${t.source} = 'selection' or ${t.attributedBy} is not null)`),
  ],
);

// The guiding BC of a care plan (BILL-15: all transactions under the plan until completed or replaced; reassignment recorded).
export const guidingBcAssignments = pgTable(
  "guiding_bc_assignments",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    carePlanId: uuid("care_plan_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    state: text("state", { enum: ATTRIBUTION_STATES }).notNull(),
    source: text("source").notNull(),
    effectiveFrom: timestamp("effective_from", { withTimezone: true }).notNull(),
    effectiveTo: timestamp("effective_to", { withTimezone: true }),
    approvalId: uuid("approval_id"),
    reason: text("reason"),
    assignedBy: uuid("assigned_by"),
    assignedAs: text("assigned_as"),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    commandKey: text("command_key"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "guiding_bc_assignments_plan_fk", columns: [t.tenantId, t.carePlanId], foreignColumns: [carePlans.tenantId, carePlans.id] }).onDelete("restrict"),
    foreignKey({ name: "guiding_bc_assignments_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "guiding_bc_assignments_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    foreignKey({ name: "guiding_bc_assignments_by_fk", columns: [t.tenantId, t.assignedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("guiding_bc_assignments_tenant_id_id_key").on(t.tenantId, t.id),
    unique("guiding_bc_assignments_command_key").on(t.tenantId, t.commandKey),
    uniqueIndex("guiding_bc_assignments_one_active").on(t.tenantId, t.carePlanId).where(sql`${t.state} = 'active'`),
    uniqueIndex("guiding_bc_assignments_one_pending").on(t.tenantId, t.carePlanId).where(sql`${t.state} = 'pending_approval'`),
    index("guiding_bc_assignments_plan_idx").on(t.tenantId, t.carePlanId), // 0672
    check("guiding_bc_assignments_check", sql`${t.state} in (${inList(ATTRIBUTION_STATES)}) and ${t.source} in ('selection','command','correction')
      and (${t.commandKey} is null or ${KEY(t.commandKey)}) and (${t.reason} is null or length(btrim(${t.reason})) between 3 and 500)
      and (${t.effectiveTo} is null or ${t.effectiveTo} >= ${t.effectiveFrom}) and (${t.source} = 'selection' or ${t.assignedBy} is not null)
      and (${t.state} <> 'pending_approval' or ${t.approvalId} is not null) and (${t.source} <> 'correction' or ${t.approvalId} is not null)`),
  ],
);

// One contribution per (staff, type, source): the source is an invoice line (closing, guiding, new patient), a treatment execution or an
// examination (performer). The rule version is resolved at the originating invoice's issue (DATA-6).
export const commissionContributions = pgTable(
  "commission_contributions",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    contributionType: text("contribution_type", { enum: CONTRIBUTION_TYPES }).notNull(),
    sourceKind: text("source_kind", { enum: SOURCE_KINDS }).notNull(),
    sourceId: uuid("source_id").notNull(),
    invoiceLineId: uuid("invoice_line_id"), // null: a session of an imported package (0255)
    ruleVersionId: uuid("rule_version_id").notNull(),
    saleAt: timestamp("sale_at", { withTimezone: true }).notNull(),
    blocked: boolean("blocked").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_contributions_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_contributions_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_contributions_line_fk", columns: [t.tenantId, t.invoiceLineId], foreignColumns: [invoiceLines.tenantId, invoiceLines.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_contributions_rule_fk", columns: [t.tenantId, t.ruleVersionId], foreignColumns: [commissionRuleVersions.tenantId, commissionRuleVersions.id] }).onDelete("restrict"),
    unique("commission_contributions_tenant_id_id_key").on(t.tenantId, t.id),
    unique("commission_contributions_one").on(t.tenantId, t.staffId, t.contributionType, t.sourceKind, t.sourceId),
    index("commission_contributions_line_idx").on(t.tenantId, t.invoiceLineId),
    check("commission_contributions_check", sql`${t.contributionType} in (${inList(CONTRIBUTION_TYPES)}) and ${t.sourceKind} in (${inList(SOURCE_KINDS)})
      and ((${t.contributionType} in ('performer','assistant')) = (${t.sourceKind} <> 'invoice_line'))
      and (${t.contributionType} <> 'assistant' or ${t.sourceKind} = 'treatment_execution')
      and (${t.sourceKind} = 'treatment_execution' or ${t.invoiceLineId} is not null)
      and (${t.sourceKind} <> 'invoice_line' or ${t.sourceId} = ${t.invoiceLineId})`),
  ],
);

// An accrued amount of a contribution: percent entitlements are cumulative steps (the rounded cumulative amount minus what was accrued
// before); a fixed entitlement is one row. `basis` is the net basis that produced the step (0 for fixed).
export const commissionEntitlements = pgTable(
  "commission_entitlements",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    contributionId: uuid("contribution_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    basis: bigint("basis", { mode: "number" }).notNull(),
    factKind: text("fact_kind").notNull(),
    factId: uuid("fact_id").notNull(),
    accruedAt: timestamp("accrued_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_entitlements_contribution_fk", columns: [t.tenantId, t.contributionId], foreignColumns: [commissionContributions.tenantId, commissionContributions.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_entitlements_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("commission_entitlements_tenant_id_id_key").on(t.tenantId, t.id),
    unique("commission_entitlements_fact_key").on(t.tenantId, t.contributionId, t.factKind, t.factId),
    index("commission_entitlements_staff_idx").on(t.tenantId, t.staffId),
    index("commission_entitlements_accrued_idx").on(t.tenantId, t.accruedAt), // 0187 (HYG-AUDIT-109)
    check("commission_entitlements_check", sql`${t.amount} between 0 and ${sql.raw(MONEY)} and ${t.basis} >= 0
      and ${t.factKind} in (${inList(COMMISSION_FACTS)})`),
  ],
);

// A negative adjustment of one entitlement (LIFO over a contribution's entitlements). `after_payout`: the entitlement was in a sealed
// batch when the adjustment arose; it lands in the next open batch (PR-23).
export const commissionAdjustments = pgTable(
  "commission_adjustments",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    entitlementId: uuid("entitlement_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    cause: text("cause", { enum: ADJUSTMENT_CAUSES }).notNull(),
    factKind: text("fact_kind").notNull(),
    factId: uuid("fact_id").notNull(),
    afterPayout: boolean("after_payout").notNull(),
    adjustedAt: timestamp("adjusted_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_adjustments_entitlement_fk", columns: [t.tenantId, t.entitlementId], foreignColumns: [commissionEntitlements.tenantId, commissionEntitlements.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_adjustments_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("commission_adjustments_tenant_id_id_key").on(t.tenantId, t.id),
    unique("commission_adjustments_fact_key").on(t.tenantId, t.entitlementId, t.factKind, t.factId),
    index("commission_adjustments_staff_idx").on(t.tenantId, t.staffId),
    check("commission_adjustments_check", sql`${t.amount} between ${sql.raw("-" + MONEY)} and -1 and ${t.cause} in (${inList(ADJUSTMENT_CAUSES)})
      and ${t.factKind} in (${inList(COMMISSION_FACTS)})`),
  ],
);

// A request to move the performer commission of one treatment to the person the medical record names (0255, rule 60). The record itself is corrected
// first, in treatment_performer_corrections (SQL only, like treatment_notes).
export const commissionPerformerCorrections = pgTable(
  "commission_performer_corrections",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    executionId: uuid("execution_id").notNull(),
    fromStaffId: uuid("from_staff_id").notNull(),
    toStaffId: uuid("to_staff_id").notNull(),
    reason: text("reason").notNull(),
    state: text("state", { enum: ATTRIBUTION_STATES }).notNull().default("pending_approval"),
    approvalId: uuid("approval_id").notNull(),
    requestedBy: uuid("requested_by").notNull(),
    requestedAs: text("requested_as").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    commandKey: text("command_key").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    // the treatment is referenced in SQL (commission_performer_corrections_execution_fk)
    foreignKey({ name: "commission_performer_corrections_from_fk", columns: [t.tenantId, t.fromStaffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_performer_corrections_to_fk", columns: [t.tenantId, t.toStaffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_performer_corrections_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_performer_corrections_by_fk", columns: [t.tenantId, t.requestedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("commission_performer_corrections_tenant_id_id_key").on(t.tenantId, t.id),
    unique("commission_performer_corrections_command_key").on(t.tenantId, t.commandKey),
    uniqueIndex("commission_performer_corrections_one_active").on(t.tenantId, t.executionId).where(sql`${t.state} = 'active'`),
    uniqueIndex("commission_performer_corrections_one_pending").on(t.tenantId, t.executionId).where(sql`${t.state} = 'pending_approval'`),
    check("commission_performer_corrections_check", sql`${t.state} in (${inList(ATTRIBUTION_STATES)}) and ${t.fromStaffId} <> ${t.toStaffId}
      and length(btrim(${t.reason})) between 3 and 500 and ((${t.state} in ('superseded','rejected')) = (${t.endedAt} is not null))
      and ${KEY(t.commandKey)}`),
  ],
);

// A monthly batch (per SET-44 closing day). Items and lines are materialized at submit; a rejected/cancelled batch returns to draft.
export const payoutBatches = pgTable(
  "payout_batches",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    periodKey: text("period_key").notNull(),
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    payOn: date("pay_on"), // 0278: the planned pay date, set with the submit
    closingDay: text("closing_day").notNull(),
    state: text("state", { enum: PAYOUT_BATCH_STATES }).notNull().default("draft"),
    approvalId: uuid("approval_id"),
    submittedBy: uuid("submitted_by"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    paidBy: uuid("paid_by"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    paidMethod: text("paid_method"),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    commandKey: text("command_key").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_batches_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_batches_submitted_by_fk", columns: [t.tenantId, t.submittedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_batches_paid_by_fk", columns: [t.tenantId, t.paidBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_batches_created_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("payout_batches_tenant_id_id_key").on(t.tenantId, t.id),
    unique("payout_batches_period_key").on(t.tenantId, t.periodKey),
    unique("payout_batches_command_key").on(t.tenantId, t.commandKey),
    check("payout_batches_check", sql`${KEY(t.commandKey)} and ${t.periodKey} ~ '^\\d{4}-\\d{2}$' and ${t.periodEnd} > ${t.periodStart}
      and ${t.state} in (${inList(PAYOUT_BATCH_STATES)}) and ((${t.state} = 'draft') = (${t.submittedAt} is null))
      and ((${t.state} = 'paid') = (${t.paidAt} is not null)) and (${t.paidMethod} is null or ${t.paidMethod} in ('cash','transfer'))
      and (${t.state} = 'draft' or ${t.approvalId} is not null)`),
  ],
);

// What a submitted batch pays: each entitlement or adjustment at most once across batches.
export const payoutBatchItems = pgTable(
  "payout_batch_items",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    entitlementId: uuid("entitlement_id"),
    adjustmentId: uuid("adjustment_id"),
    amount: bigint("amount", { mode: "number" }).notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_batch_items_batch_fk", columns: [t.tenantId, t.batchId], foreignColumns: [payoutBatches.tenantId, payoutBatches.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_batch_items_entitlement_fk", columns: [t.tenantId, t.entitlementId], foreignColumns: [commissionEntitlements.tenantId, commissionEntitlements.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_batch_items_adjustment_fk", columns: [t.tenantId, t.adjustmentId], foreignColumns: [commissionAdjustments.tenantId, commissionAdjustments.id] }).onDelete("restrict"),
    unique("payout_batch_items_tenant_id_id_key").on(t.tenantId, t.id),
    unique("payout_batch_items_entitlement_key").on(t.tenantId, t.entitlementId),
    unique("payout_batch_items_adjustment_key").on(t.tenantId, t.adjustmentId),
    index("payout_batch_items_batch_idx").on(t.tenantId, t.batchId, t.staffId),
    check("payout_batch_items_check", sql`num_nonnulls(${t.entitlementId}, ${t.adjustmentId}) = 1`),
  ],
);

// Per recipient: gross, adjustments, carry-forward in, net payable, carry-forward out (B-13: raw = gross + adjustments − cf_in).
// 0269 (rulebook 58): lowered = corrections of this batch's own earnings; recovered = taken for a debt, at most half of what is left (set_off, rule 56, apart);
// null on a batch submitted before it.
export const payoutBatchLines = pgTable(
  "payout_batch_lines",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    gross: bigint("gross", { mode: "number" }).notNull(),
    adjustments: bigint("adjustments", { mode: "number" }).notNull(),
    carryForwardIn: bigint("carry_forward_in", { mode: "number" }).notNull(),
    netPayable: bigint("net_payable", { mode: "number" }).notNull(),
    carryForwardOut: bigint("carry_forward_out", { mode: "number" }).notNull(),
    lowered: bigint("lowered", { mode: "number" }),
    recovered: bigint("recovered", { mode: "number" }),
    setOff: bigint("set_off", { mode: "number" }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_batch_lines_batch_fk", columns: [t.tenantId, t.batchId], foreignColumns: [payoutBatches.tenantId, payoutBatches.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_batch_lines_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("payout_batch_lines_tenant_id_id_key").on(t.tenantId, t.id),
    unique("payout_batch_lines_staff_key").on(t.tenantId, t.batchId, t.staffId),
    check("payout_batch_lines_check", sql`${t.gross} >= 0 and ${t.adjustments} <= 0 and ${t.carryForwardIn} >= 0 and ${t.netPayable} >= 0 and ${t.carryForwardOut} >= 0
      and ${t.netPayable} - ${t.carryForwardOut} = ${t.gross} + ${t.adjustments} - ${t.carryForwardIn}
      and num_nonnulls(${t.lowered}, ${t.recovered}, ${t.setOff}) in (0, 3)
      and case when ${t.recovered} is null then ${t.netPayable} = 0 or ${t.carryForwardOut} = 0
               else ${t.lowered} between 0 and ${t.gross} and ${t.setOff} between 0 and ${t.recovered}
                    and ${t.netPayable} = ${t.gross} - ${t.lowered} - ${t.recovered}
                    and 2 * (${t.recovered} - ${t.setOff}) <= ${t.gross} - ${t.lowered} - ${t.setOff} end`),
  ],
);

// 0269 (rulebook 80): one line per branch. paid adds up to the line's net payable; earned − lowered − recovered − paid is what the branch paid for another
// branch of the same person. lowered_debt: the part of lowered that the books already held as a debt (a correction written before 0269).
export const payoutBatchBranches = pgTable(
  "payout_batch_branches",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    earned: bigint("earned", { mode: "number" }).notNull(),
    lowered: bigint("lowered", { mode: "number" }).notNull(),
    loweredDebt: bigint("lowered_debt", { mode: "number" }).notNull(),
    debtIn: bigint("debt_in", { mode: "number" }).notNull(),
    debtNew: bigint("debt_new", { mode: "number" }).notNull(),
    recovered: bigint("recovered", { mode: "number" }).notNull(),
    paid: bigint("paid", { mode: "number" }).notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_batch_branches_batch_fk", columns: [t.tenantId, t.batchId], foreignColumns: [payoutBatches.tenantId, payoutBatches.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_batch_branches_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_batch_branches_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    unique("payout_batch_branches_tenant_id_id_key").on(t.tenantId, t.id),
    unique("payout_batch_branches_key").on(t.tenantId, t.batchId, t.staffId, t.branchId),
    index("payout_batch_branches_staff_idx").on(t.tenantId, t.staffId),
    check("payout_batch_branches_check", sql`${t.lowered} between 0 and ${t.earned} and ${t.loweredDebt} between 0 and ${t.lowered}
      and ${t.debtIn} >= 0 and ${t.debtNew} >= 0 and ${t.recovered} between 0 and ${t.debtIn} + ${t.debtNew}
      and ${t.paid} between 0 and ${t.earned} - ${t.lowered}`),
  ],
);

// B-21: an exited staff member's unrecovered deduction, for the owner's decision.
export const staffCommissionReceivables = pgTable(
  "staff_commission_receivables",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    sourceBatchLineId: uuid("source_batch_line_id").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    state: text("state", { enum: STAFF_RECEIVABLE_STATES }).notNull().default("open"),
    decisionReason: text("decision_reason"),
    decidedBy: uuid("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    closedAs: text("closed_as", { enum: ["decided", "recovered"] }), // 0269; null while open and on a case decided before it
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "staff_commission_receivables_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "staff_commission_receivables_line_fk", columns: [t.tenantId, t.sourceBatchLineId], foreignColumns: [payoutBatchLines.tenantId, payoutBatchLines.id] }).onDelete("restrict"),
    foreignKey({ name: "staff_commission_receivables_decided_by_fk", columns: [t.tenantId, t.decidedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("staff_commission_receivables_tenant_id_id_key").on(t.tenantId, t.id),
    unique("staff_commission_receivables_line_key").on(t.tenantId, t.sourceBatchLineId),
    check("staff_commission_receivables_check", sql`${t.amount} between 1 and ${sql.raw(MONEY)} and ${t.state} in (${inList(STAFF_RECEIVABLE_STATES)})
      and ((${t.state} = 'open') = (${t.decidedAt} is null)) and (${t.state} = 'open' or length(btrim(${t.decisionReason})) between 3 and 500)`),
    check("staff_commission_receivables_closed_check", sql`${t.closedAs} is null or ${t.state} <> 'open' and ${t.closedAs} in ('decided','recovered')`),
  ],
);

// 0269 (rulebook 79): what the owner decided about a debt, one row per branch and kind. Insert-only; posted to the books.
export const staffDebtEntries = pgTable(
  "staff_debt_entries",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    receivableId: uuid("receivable_id").notNull(),
    decisionId: uuid("decision_id").notNull(),
    kind: text("kind", { enum: ["collected", "waived"] }).notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    method: text("method", { enum: ["transfer", "petty_cash", "salary"] }),
    receivedOn: date("received_on"),
    reference: text("reference"),
    reason: text("reason"),
    decidedBy: uuid("decided_by").notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    commandKey: text("command_key").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "staff_debt_entries_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "staff_debt_entries_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "staff_debt_entries_receivable_fk", columns: [t.tenantId, t.receivableId], foreignColumns: [staffCommissionReceivables.tenantId, staffCommissionReceivables.id] }).onDelete("restrict"),
    foreignKey({ name: "staff_debt_entries_decided_by_fk", columns: [t.tenantId, t.decidedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("staff_debt_entries_tenant_id_id_key").on(t.tenantId, t.id),
    unique("staff_debt_entries_command_key").on(t.tenantId, t.commandKey, t.kind, t.branchId),
    index("staff_debt_entries_staff_idx").on(t.tenantId, t.staffId),
    check("staff_debt_entries_check", sql`${t.amount} between 1 and ${sql.raw(MONEY)} and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and case ${t.kind} when 'collected' then coalesce(${t.method} in ('transfer','petty_cash','salary'), false) and num_nonnulls(${t.receivedOn}, ${t.reference}) = 2 and length(btrim(${t.reference})) between 1 and 40
               when 'waived' then num_nonnulls(${t.method}, ${t.receivedOn}, ${t.reference}) = 0 and coalesce(length(btrim(${t.reason})) between 3 and 500, false) else false end`),
  ],
);

// ── T-088 (PR-47, DATA-36, D-07, SET-25; migration 0103, DEC-100): BC targets. One active target per staff member and period (bulanan
// `YYYY-MM` or triwulan `YYYY-Qn`, Asia/Jakarta); a new value supersedes the active one (history kept). Set by the owner only; the staff
// member is a BC. Closing value and plans fully selected are computed from the settlement facts (no column here).
export const TARGET_PERIOD_KINDS = ["bulanan", "triwulan"] as const;
export const TARGET_STATES = ["active", "superseded"] as const;
export const staffTargets = pgTable(
  "staff_targets",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    periodKind: text("period_kind", { enum: TARGET_PERIOD_KINDS }).notNull(),
    periodKey: text("period_key").notNull(),
    closingValueTarget: bigint("closing_value_target", { mode: "number" }).notNull(),
    plansTarget: integer("plans_target"),
    state: text("state", { enum: TARGET_STATES }).notNull().default("active"),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    setBy: uuid("set_by").notNull(),
    setAs: text("set_as").notNull(),
    setAt: timestamp("set_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    commandKey: text("command_key").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "staff_targets_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "staff_targets_set_by_fk", columns: [t.tenantId, t.setBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("staff_targets_tenant_id_id_key").on(t.tenantId, t.id),
    unique("staff_targets_command_key").on(t.tenantId, t.commandKey),
    uniqueIndex("staff_targets_one_active").on(t.tenantId, t.staffId, t.periodKey).where(sql`${t.state} = 'active'`),
    check("staff_targets_check", sql`${KEY(t.commandKey)} and ${t.closingValueTarget} between 0 and ${sql.raw(MONEY)}
      and (${t.plansTarget} is null or ${t.plansTarget} between 0 and 100000) and ${t.setAs} = 'owner'
      and ${t.state} in (${inList(TARGET_STATES)}) and ((${t.state} = 'superseded') = (${t.supersededAt} is not null))
      and (${t.periodKind} = 'bulanan' and ${t.periodKey} ~ '^\\d{4}-(0[1-9]|1[0-2])$' or ${t.periodKind} = 'triwulan' and ${t.periodKey} ~ '^\\d{4}-Q[1-4]$')`),
  ],
);

// q-market-6 (branch_targets): one sales target per branch and month; a new amount supersedes the active one, rows are never deleted.
export const branchTargetsTable = pgTable(
  "branch_targets",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    month: text("month").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    state: text("state", { enum: TARGET_STATES }).notNull().default("active"),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    setBy: uuid("set_by").notNull(),
    setAs: text("set_as").notNull(),
    setAt: timestamp("set_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    commandKey: text("command_key").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "branch_targets_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "branch_targets_set_by_fk", columns: [t.tenantId, t.setBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("branch_targets_tenant_id_id_key").on(t.tenantId, t.id),
    unique("branch_targets_command_key").on(t.tenantId, t.commandKey),
    uniqueIndex("branch_targets_one_active").on(t.tenantId, t.branchId, t.month).where(sql`${t.state} = 'active'`),
    check("branch_targets_check", sql`${KEY(t.commandKey)} and ${t.amount} between 1 and 1000000000000
      and ${t.month} ~ '^\\d{4}-(0[1-9]|1[0-2])$' and ${t.setAs} = 'owner'
      and ${t.state} in (${inList(TARGET_STATES)}) and ((${t.state} = 'superseded') = (${t.supersededAt} is not null))`),
  ],
);

// 0278 (rulebook 99): tax withheld from one person's payout, as the accountant worked it out; written with the payment, never changed. Only while the gate
// commission_tax_withheld is open.
export const payoutBatchTaxes = pgTable(
  "payout_batch_taxes",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    withheld: bigint("withheld", { mode: "number" }).notNull(),
    enteredBy: uuid("entered_by").notNull(),
    enteredAt: timestamp("entered_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    // 0349 (T1): the status and tax month of the payment; for somebody who is not an employee the gross, the proposal and the rule it was counted with
    employment: text("employment"),
    taxBase: bigint("tax_base", { mode: "number" }),
    proposed: bigint("proposed", { mode: "number" }),
    ruleVersion: text("rule_version"),
    taxMonth: text("tax_month"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_batch_taxes_batch_fk", columns: [t.tenantId, t.batchId], foreignColumns: [payoutBatches.tenantId, payoutBatches.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_batch_taxes_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_batch_taxes_entered_by_fk", columns: [t.tenantId, t.enteredBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("payout_batch_taxes_tenant_id_id_key").on(t.tenantId, t.id),
    unique("payout_batch_taxes_key").on(t.tenantId, t.batchId, t.staffId),
    check("payout_batch_taxes_check", sql`${t.withheld} between 0 and 1000000000000`),
    check("payout_batch_taxes_basis_check", sql`(${t.taxBase} is null) = (${t.proposed} is null) and (${t.taxBase} is null) = (${t.ruleVersion} is null)
      and (${t.taxBase} is null or ${t.employment} = 'independent' and ${t.taxBase} between 0 and 1000000000000 and ${t.proposed} between 0 and ${t.taxBase})
      and (${t.taxMonth} is null or ${t.taxMonth} ~ '^\\d{4}-(0[1-9]|1[0-2])$')`),
  ],
);
// 0349 (T1): the rates of PPh 21 for somebody who is not an employee, one set of rows per rule and start date. Written by migrations only.
export const incomeTaxRates = pgTable(
  "income_tax_rates",
  {
    ruleVersion: text("rule_version").notNull(),
    effectiveFrom: date("effective_from").notNull(),
    percent: integer("percent").notNull(),
    upTo: bigint("up_to", { mode: "number" }),
    basePercent: integer("base_percent").notNull(),
    source: text("source").notNull(),
  },
  (t) => [
    primaryKey({ name: "income_tax_rates_pk", columns: [t.ruleVersion, t.percent] }),
    check("income_tax_rates_check", sql`${t.percent} between 1 and 100 and ${t.basePercent} between 1 and 100 and (${t.upTo} is null or ${t.upTo} > 0) and length(${t.source}) between 3 and 300`),
  ],
);
// 0349 (T1b): the right tax of one person of a paid batch. Insert-only; amount is the difference, method how it was settled.
export const payoutTaxCorrections = pgTable(
  "payout_tax_corrections",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    seq: bigint("seq", { mode: "number" }).notNull().generatedAlwaysAsIdentity(),
    tenantId: uuid("tenant_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    withheldAfter: bigint("withheld_after", { mode: "number" }).notNull(),
    method: text("method").notNull(),
    reason: text("reason").notNull(),
    correctedBy: uuid("corrected_by").notNull(),
    correctedAs: text("corrected_as").notNull(),
    correctedAt: timestamp("corrected_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    commandKey: text("command_key").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_tax_corrections_batch_fk", columns: [t.tenantId, t.batchId], foreignColumns: [payoutBatches.tenantId, payoutBatches.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_tax_corrections_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "payout_tax_corrections_by_fk", columns: [t.tenantId, t.correctedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("payout_tax_corrections_tenant_id_id_key").on(t.tenantId, t.id),
    unique("payout_tax_corrections_command_key").on(t.tenantId, t.commandKey),
    index("payout_tax_corrections_batch_idx").on(t.tenantId, t.batchId, t.staffId, t.seq),
    check("payout_tax_corrections_check", sql`${t.amount} <> 0 and ${t.withheldAfter} between 0 and 1000000000000 and ${t.withheldAfter} >= ${t.amount}
      and ${t.method} in ('transfer','petty_cash','salary','clinic') and (${t.method} <> 'clinic' or ${t.amount} > 0)
      and length(${t.reason}) between 3 and 300 and ${t.correctedAs} = 'finance' and ${KEY(t.commandKey)}`),
  ],
);

// 0352 (question 49, PP 36/2021 Pasal 63(3)): the written agreement for taking a debt from a person's pay; the paper stays with the clinic. The newest row counts.
export const staffDeductionAgreements = pgTable(
  "staff_deduction_agreements",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    state: text("state").notNull(),
    agreedOn: date("agreed_on").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    commandKey: text("command_key").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "staff_deduction_agreements_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "staff_deduction_agreements_recorded_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("staff_deduction_agreements_tenant_id_id_key").on(t.tenantId, t.id),
    unique("staff_deduction_agreements_command_key").on(t.tenantId, t.commandKey),
    index("staff_deduction_agreements_staff_idx").on(t.tenantId, t.staffId),
    check("staff_deduction_agreements_check", sql`${t.state} in ('agreed','withdrawn') and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);

// 0278 (rulebook 72): the working status of a person from a date, for the tax adviser's file. Insert-only; the newest record of a start date counts.
export const staffEmployments = pgTable(
  "staff_employments",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    status: text("status").notNull(),
    effectiveFrom: date("effective_from").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    commandKey: text("command_key").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "staff_employments_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "staff_employments_recorded_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("staff_employments_tenant_id_id_key").on(t.tenantId, t.id),
    unique("staff_employments_command_key").on(t.tenantId, t.commandKey),
    index("staff_employments_staff_idx").on(t.tenantId, t.staffId),
    check("staff_employments_check", sql`${t.status} in ('permanent','non_permanent','independent','company') and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);

// 0511 (MF-4): a question of a person about the own commission, on a counted line, a treatment or none of them, answered once. No money, no patient.
export const commissionQuestions = pgTable(
  "commission_questions",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id"),
    staffId: uuid("staff_id").notNull(),
    periodKey: text("period_key").notNull(),
    executionId: uuid("execution_id"),
    entitlementId: uuid("entitlement_id"),
    body: text("body").notNull(),
    state: text("state", { enum: ["open", "answered"] }).notNull().default("open"),
    answer: text("answer"),
    answeredBy: uuid("answered_by"),
    answeredAs: text("answered_as"),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    commandKey: text("command_key").notNull(),
    askedAt: timestamp("asked_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_questions_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_questions_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_questions_answered_by_fk", columns: [t.tenantId, t.answeredBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_questions_execution_fk", columns: [t.tenantId, t.executionId], foreignColumns: [treatmentExecutions.tenantId, treatmentExecutions.id] }).onDelete("restrict"),
    foreignKey({ name: "commission_questions_entitlement_fk", columns: [t.tenantId, t.entitlementId], foreignColumns: [commissionEntitlements.tenantId, commissionEntitlements.id] }).onDelete("restrict"),
    unique("commission_questions_tenant_id_id_key").on(t.tenantId, t.id),
    unique("commission_questions_command_key").on(t.tenantId, t.commandKey),
    index("commission_questions_staff_idx").on(t.tenantId, t.staffId, t.periodKey),
    index("commission_questions_open_idx").on(t.tenantId, t.state, t.askedAt),
    uniqueIndex("commission_questions_one_open_execution").on(t.tenantId, t.staffId, t.executionId).where(sql`${t.state} = 'open' and ${t.executionId} is not null`),
    uniqueIndex("commission_questions_one_open_line").on(t.tenantId, t.staffId, t.entitlementId).where(sql`${t.state} = 'open' and ${t.entitlementId} is not null`),
    check("commission_questions_check", sql`length(btrim(${t.body})) between 3 and 500 and ${t.periodKey} ~ '^\\d{4}-(0[1-9]|1[0-2])$' and ${t.state} in ('open','answered')
      and (${t.state} = 'answered') = (${t.answer} is not null) and (${t.answer} is null) = (${t.answeredBy} is null) and (${t.answer} is null) = (${t.answeredAt} is null) and (${t.answer} is null) = (${t.answeredAs} is null)
      and (${t.answer} is null or length(btrim(${t.answer})) between 3 and 500) and (${t.answeredAs} is null or ${t.answeredAs} in ('owner','finance','manager')) and ${t.answeredBy} is distinct from ${t.staffId}
      and (${t.executionId} is null or ${t.entitlementId} is null) and ${KEY(t.commandKey)}`),
  ],
);
