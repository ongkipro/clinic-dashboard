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

// 0334: clearing by time per clinic. The data officer sets the months with name and date (null = off from that day); insert only.
export const contactClearingRules = pgTable(
  "contact_clearing_rules",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    months: integer("months"),
    startsOn: date("starts_on").notNull(),
    responsibleName: text("responsible_name").notNull(),
    responsibleOn: date("responsible_on").notNull(),
    setBy: uuid("set_by").notNull(),
    setAs: text("set_as").notNull(),
    setAt: timestamp("set_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [unique("contact_clearing_rules_tenant_id_id_key").on(t.tenantId, t.id), index("contact_clearing_rules_at_idx").on(t.tenantId, t.startsOn, t.setAt)],
).enableRLS();

// 0334: the notice before a clearing by time; clearing opens 3x24 hours after `told`. Insert only.
export const contactClearingNotices = pgTable(
  "contact_clearing_notices",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    leadId: uuid("lead_id"),
    conversationId: uuid("conversation_id"),
    outcome: text("outcome", { enum: ["told", "unreachable", "keep"] }).notNull(),
    channel: text("channel", { enum: ["whatsapp", "phone", "in_person", "letter"] }).notNull(),
    toldAt: timestamp("told_at", { withTimezone: true }).notNull(),
    toldBy: uuid("told_by").notNull(),
    toldAs: text("told_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    unique("contact_clearing_notices_tenant_id_id_key").on(t.tenantId, t.id),
    index("contact_clearing_notices_lead_idx").on(t.tenantId, t.leadId, t.toldAt).where(sql`${t.leadId} is not null`),
    index("contact_clearing_notices_conversation_idx").on(t.tenantId, t.conversationId, t.toldAt).where(sql`${t.conversationId} is not null`),
  ],
).enableRLS();

// Keeping periods of clearing by time, from a date (0264). A platform table, filled by a migration only: demo applications 12 months (0334); a clinic's
// chats and leads follow contact_clearing_rules.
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

// 0355: the fingerprint of each file of a record copy the app rendered; insert only, written by record_copy_file_note.
export const recordCopyFiles = pgTable(
  "record_copy_files",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    copyRequestId: uuid("copy_request_id").notNull(),
    sha256: text("sha256").notNull(),
    notedBy: uuid("noted_by").notNull(),
    notedAt: timestamp("noted_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [unique("record_copy_files_tenant_id_id_key").on(t.tenantId, t.id), index("record_copy_files_copy_idx").on(t.tenantId, t.copyRequestId, t.notedAt), check("record_copy_files_check", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`)],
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
