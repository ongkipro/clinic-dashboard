// Clearing on request and questions for the privacy officer (ACCESS-12, -13, -30), and the copy task of an access request (CLINICAL-39);
// migration 0228. Read and written only through its definers; the foreign keys and guards are in the SQL.
import { sql } from "drizzle-orm";
import { check, date, index, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

export const contactClearings = pgTable(
  "contact_clearings",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id"),
    kind: text("kind", { enum: ["erase", "question", "expired"] }).notNull(),
    leadId: uuid("lead_id"),
    conversationId: uuid("conversation_id"),
    askedAt: timestamp("asked_at", { withTimezone: true }).notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    state: text("state", { enum: ["open", "held", "cleared", "declined", "answered"] }).notNull().default("open"),
    checkedMethod: text("checked_method"),
    toldChannel: text("told_channel"),
    reasonCode: text("reason_code"),
    leadCount: integer("lead_count").notNull().default(0),
    conversationCount: integer("conversation_count").notNull().default(0),
    messageCount: integer("message_count").notNull().default(0),
    receiptCount: integer("receipt_count").notNull().default(0),
    phoneMark: text("phone_mark"), // keyed one-way mark of the number ("do not contact"); never the number
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    decidedBy: uuid("decided_by"),
    decidedAs: text("decided_as"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    lastContactAt: timestamp("last_contact_at", { withTimezone: true }), // kind expired (0264) only
  },
  (t) => [
    unique("contact_clearings_tenant_id_id_key").on(t.tenantId, t.id),
    index("contact_clearings_mark_idx").on(t.tenantId, t.phoneMark).where(sql`${t.phoneMark} is not null`),
  ],
).enableRLS();

// Keeping periods of clearing by time, from a date (0264). A platform table; EMPTY = switched off. Filled by a migration only, after the lawyer's answer.
export const dataClearingRules = pgTable(
  "data_clearing_rules",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    kind: text("kind", { enum: ["contact", "demo_application"] }).notNull(),
    months: integer("months"), // null: off again from that date
    startsOn: date("starts_on").notNull(),
    note: text("note").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [unique("data_clearing_rules_kind_starts_key").on(t.kind, t.startsOn)],
).enableRLS();

export const recordCopyTasks = pgTable(
  "record_copy_tasks",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    requestId: uuid("request_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    sentBy: uuid("sent_by").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    copyRequestId: uuid("copy_request_id"),
    approvedBy: uuid("approved_by"),
    approvedAs: text("approved_as", { enum: ["doctor", "facility_head"] }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
  },
  (t) => [
    unique("record_copy_tasks_tenant_id_id_key").on(t.tenantId, t.id),
    unique("record_copy_tasks_request_key").on(t.tenantId, t.requestId),
    index("record_copy_tasks_branch_idx").on(t.tenantId, t.branchId, t.approvedAt),
    check("record_copy_tasks_check", sql`num_nonnulls(${t.copyRequestId}, ${t.approvedBy}, ${t.approvedAs}, ${t.approvedAt}) in (0, 4)`),
  ],
).enableRLS();
