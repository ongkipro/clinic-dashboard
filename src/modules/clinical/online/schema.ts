// VF-4 (migration 0518): Cek Kondisi Online. What a known patient sent from the Halaman Pasien between visits, her photos (sealed), the calls after a red sign,
// and the doctor's signed answers. A record of its own without a visit. Written and read by definers only (checks.ts). Nothing is deleted or rewritten.
import { sql } from "drizzle-orm";
import { boolean, check, customType, foreignKey, index, integer, jsonb, pgTable, smallint, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { branches, staff, tenants } from "../../org/schema";
import { patients } from "../../patients/schema";
import { complaintTasks } from "../schema";

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
const KEY = sql.raw(`'^[A-Za-z0-9_.:-]{8,128}$'`);
const moment = (name: string) => timestamp(name, { withTimezone: true });
const created = () => moment("created_at").notNull().default(sql`clock_timestamp()`);

export const onlineChecks = pgTable("online_checks", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  branchId: uuid("branch_id").notNull(), // of the last visit: its doctors answer
  patientId: uuid("patient_id").notNull(),
  answers: jsonb("answers").$type<Record<string, string>>().notNull(),
  red: text("red").array().notNull(),
  commandKey: text("command_key").notNull(),
  createdAt: created(),
  dueAt: moment("due_at").notNull(),
  escalatedAt: moment("escalated_at"),
  calledAt: moment("called_at"), // a red sign: the patient was reached
  answeredAt: moment("answered_at"),
}, (t) => [
  foreignKey({ name: "online_checks_tenant_fk", columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
  foreignKey({ name: "online_checks_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
  foreignKey({ name: "online_checks_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
  unique("online_checks_tenant_id_id_key").on(t.tenantId, t.id),
  unique("online_checks_command_key").on(t.tenantId, t.commandKey),
  index("online_checks_open_idx").on(t.tenantId, t.branchId, t.createdAt).where(sql`${t.answeredAt} is null`),
  index("online_checks_patient_idx").on(t.tenantId, t.patientId, t.createdAt),
  check("online_checks_check", sql`jsonb_typeof(${t.answers}) = 'object' and pg_column_size(${t.answers}) <= 8192 and ${t.red} <@ '{sesak,bengkak,nyeri,lihat,pucat,demam}'::text[]
      and (${t.calledAt} is null or cardinality(${t.red}) > 0) and ${t.dueAt} > ${t.createdAt} and ${t.commandKey} ~ ${KEY}`),
]);

export const onlineCheckPhotos = pgTable("online_check_photos", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  checkId: uuid("check_id").notNull(),
  position: smallint("position").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  sealed: bytea("sealed").notNull(),
  createdAt: created(),
}, (t) => [
  foreignKey({ name: "online_check_photos_tenant_fk", columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
  foreignKey({ name: "online_check_photos_check_fk", columns: [t.tenantId, t.checkId], foreignColumns: [onlineChecks.tenantId, onlineChecks.id] }).onDelete("restrict"),
  unique("online_check_photos_tenant_id_id_key").on(t.tenantId, t.id),
  unique("online_check_photos_position_key").on(t.tenantId, t.checkId, t.position),
  check("online_check_photos_check", sql`${t.position} between 1 and 4 and ${t.contentType} in ('image/jpeg','image/png','image/webp') and ${t.sizeBytes} between 1 and 3145728 and octet_length(${t.sealed}) > 0`),
]);

export const onlineCheckCalls = pgTable("online_check_calls", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  checkId: uuid("check_id").notNull(),
  reached: boolean("reached").notNull(),
  note: text("note"),
  byStaffId: uuid("by_staff_id").notNull(),
  byRole: text("by_role").notNull(),
  commandKey: text("command_key").notNull(),
  createdAt: created(),
}, (t) => [
  foreignKey({ name: "online_check_calls_tenant_fk", columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
  foreignKey({ name: "online_check_calls_check_fk", columns: [t.tenantId, t.checkId], foreignColumns: [onlineChecks.tenantId, onlineChecks.id] }).onDelete("restrict"),
  foreignKey({ name: "online_check_calls_by_fk", columns: [t.tenantId, t.byStaffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
  unique("online_check_calls_tenant_id_id_key").on(t.tenantId, t.id),
  unique("online_check_calls_command_key").on(t.tenantId, t.commandKey),
  index("online_check_calls_check_idx").on(t.tenantId, t.checkId, t.createdAt),
  check("online_check_calls_check", sql`(${t.note} is null or length(btrim(${t.note})) between 3 and 500) and (not ${t.reached} or ${t.note} is not null) and ${t.commandKey} ~ ${KEY}`),
]);

export const onlineCheckAnswers = pgTable("online_check_answers", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  checkId: uuid("check_id").notNull(),
  version: integer("version").notNull(), // 1: the answer; later ones are additions beside it
  outcome: text("outcome").notNull(),
  reply: text("reply").notNull(), // the patient reads it
  routine: text("routine"), // the patient reads it
  note: text("note"), // for the clinic only
  meetingUrl: text("meeting_url"),
  meetingAt: moment("meeting_at"),
  complaintId: uuid("complaint_id"),
  contentHash: text("content_hash").notNull(),
  signedBy: uuid("signed_by").notNull(),
  signedAs: text("signed_as").notNull(),
  signedAt: moment("signed_at").notNull().default(sql`clock_timestamp()`),
  commandKey: text("command_key").notNull(),
}, (t) => [
  foreignKey({ name: "online_check_answers_tenant_fk", columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
  foreignKey({ name: "online_check_answers_check_fk", columns: [t.tenantId, t.checkId], foreignColumns: [onlineChecks.tenantId, onlineChecks.id] }).onDelete("restrict"),
  foreignKey({ name: "online_check_answers_signed_by_fk", columns: [t.tenantId, t.signedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
  foreignKey({ name: "online_check_answers_complaint_fk", columns: [t.tenantId, t.complaintId], foreignColumns: [complaintTasks.tenantId, complaintTasks.id] }).onDelete("restrict"),
  unique("online_check_answers_tenant_id_id_key").on(t.tenantId, t.id),
  unique("online_check_answers_version_key").on(t.tenantId, t.checkId, t.version),
  unique("online_check_answers_command_key").on(t.tenantId, t.commandKey),
  check("online_check_answers_check", sql`${t.version} > 0 and ${t.outcome} in ('lanjut','ubah','datang','keluhan') and length(btrim(${t.reply})) between 10 and 1500
      and (${t.routine} is null or length(btrim(${t.routine})) between 3 and 1500) and (${t.outcome} <> 'ubah' or ${t.routine} is not null) and (${t.note} is null or length(btrim(${t.note})) between 3 and 1500)
      and (${t.meetingUrl} is null or length(${t.meetingUrl}) <= 500 and ${t.meetingUrl} ~ '^https://[^[:space:]]+$') and (${t.meetingAt} is null or ${t.meetingUrl} is not null)
      and ${t.signedAs} = 'doctor' and ${t.contentHash} ~ '^[0-9a-f]{64}$' and ${t.commandKey} ~ ${KEY}`),
]);
