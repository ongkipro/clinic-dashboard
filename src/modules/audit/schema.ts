// Audit log (SEC-5, DATA-60, PR-51). Append-only, content-free: every column is an id,
// a code or a timestamp, except `reason`, which only break-glass access carries (PR-51
// scenario shows it) and which is a procedural justification, never clinical content.
// Rows are chained per tenant (seq, prev_hash, hash) by audit_append(); clinic_app has
// no direct INSERT/UPDATE/DELETE, and a trigger refuses UPDATE/DELETE for everyone.
import { sql } from "drizzle-orm";
import { bigint, check, date, foreignKey, index, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { authUser } from "../../auth/schema";
import { branches, memberships, staff, tenants } from "../org/schema";

export const AUDIT_ACTIONS = [
  "clinical_read",
  "media_view",
  "media_download",
  "export",
  "access_denied",
  "break_glass",
  "sign",
  "approval",
  "money_correction",
  "settings_change",
  "operator_session",
  "context_selected",
] as const;

export const AUDIT_OUTCOMES = ["success", "denied", "error"] as const;

const inList = (xs: readonly string[]) => sql.raw(xs.map((x) => `'${x}'`).join(","));

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    seq: bigint("seq", { mode: "number" }).notNull(),
    at: timestamp("at", { withTimezone: true }).notNull(),
    accountId: uuid("account_id"),
    membershipId: uuid("membership_id"),
    staffId: uuid("staff_id"),
    actingRole: text("acting_role"),
    branchId: uuid("branch_id"),
    vendorSessionId: uuid("vendor_session_id"),
    vendorStaffId: uuid("vendor_staff_id"),
    serviceIdentity: text("service_identity"), // async workers (DATA-60)
    correlationId: uuid("correlation_id"),
    action: text("action").notNull(),
    objectKind: text("object_kind").notNull(),
    objectId: uuid("object_id"),
    outcome: text("outcome").notNull(),
    reasonCode: text("reason_code"),
    reason: text("reason"),
    prevHash: text("prev_hash").notNull(),
    hash: text("hash").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.accountId], foreignColumns: [authUser.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.membershipId], foreignColumns: [memberships.tenantId, memberships.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    unique("audit_events_tenant_id_id_key").on(t.tenantId, t.id),
    unique("audit_events_tenant_seq_key").on(t.tenantId, t.seq),
    index("audit_events_tenant_at_idx").on(t.tenantId, t.at),
    // who opened the data of one patient (0580, patient_access_log)
    index("audit_events_object_reads_idx").on(t.tenantId, t.objectId, t.at).where(sql`${t.outcome} = 'success' and ${t.action} in ('clinical_read','media_view','media_download','export')`),
    // wrong tries of front office on an imported DP (0659, import_opening_deposit_match counts them)
    index("audit_events_opening_deposit_refused_idx").on(t.tenantId, t.objectId).where(sql`${t.reasonCode} = 'opening_deposit_refused'`),
    check("audit_events_action_check", sql`${t.action} in (${inList(AUDIT_ACTIONS)})`),
    check("audit_events_outcome_check", sql`${t.outcome} in (${inList(AUDIT_OUTCOMES)})`),
    check("audit_events_object_kind_check", sql`${t.objectKind} ~ '^[a-z][a-z_]{1,40}$'`),
    check("audit_events_reason_code_check", sql`${t.reasonCode} is null or ${t.reasonCode} ~ '^[a-z][a-z_]{1,40}$'`),
    check("audit_events_service_check", sql`${t.serviceIdentity} is null or ${t.serviceIdentity} ~ '^[a-z][a-z_.-]{1,60}$'`),
    // Free text only for break-glass, and then mandatory (IAM-6: ≥ 15 characters).
    check(
      "audit_events_reason_check",
      sql`(${t.action} = 'break_glass') = (${t.reason} is not null)
          and (${t.reason} is null or char_length(${t.reason}) between 15 and 500)`,
    ),
    // Someone is always accountable: a staff member, a vendor operator or a service.
    check(
      "audit_events_actor_check",
      sql`num_nonnulls(${t.staffId}, ${t.vendorStaffId}, ${t.serviceIdentity}) >= 1`,
    ),
    check("audit_events_hash_check", sql`${t.hash} ~ '^[0-9a-f]{64}$' and ${t.prevHash} ~ '^[0-9a-f]{64}$'`),
  ],
);

// The facility head's monthly look at who opened a record (0214, ACCESS-01): which log rows were shown, when and by whom. Append-only; read and
// written through record_access_sample / record_access_check (access-check.ts) only.
export const recordAccessChecks = pgTable(
  "record_access_checks",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    month: date("month").notNull(),
    seqs: bigint("seqs", { mode: "number" }).array().notNull(),
    openings: integer("openings").notNull(),
    note: text("note"),
    checkedBy: uuid("checked_by").notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "record_access_checks_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "record_access_checks_staff_fk", columns: [t.tenantId, t.checkedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("record_access_checks_tenant_id_id_key").on(t.tenantId, t.id),
    index("record_access_checks_month").on(t.tenantId, t.branchId, t.month),
    check("record_access_checks_check", sql`date_trunc('month', ${t.month}::timestamp) = ${t.month}::timestamp
        and ${t.openings} >= cardinality(${t.seqs})
        and (${t.note} is null or char_length(${t.note}) between 1 and 500)`),
  ],
);
