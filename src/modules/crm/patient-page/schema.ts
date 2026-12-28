// VF-3 (PR-70; migration 0507): the Halaman Pasien. A link the clinic or an online booking made (hashes only, one open per patient), what a patient asked from
// the page, and the health answers before a visit. Written and read by definers only (page.ts for the patient, links.ts for the staff). Nothing is deleted.
import { sql } from "drizzle-orm";
import { check, date, foreignKey, index, jsonb, pgTable, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { invoices } from "../../cashier/schema";
import { branches, staff, tenants } from "../../org/schema";
import { patients } from "../../patients/schema";
import { appointments } from "../../scheduling/schema";

const KEY = sql.raw(`'^[A-Za-z0-9_.:-]{8,128}$'`);
const HASH = sql.raw(`'^[0-9a-f]{64}$'`);
const moment = (name: string) => timestamp(name, { withTimezone: true });
const created = () => moment("created_at").notNull().default(sql`clock_timestamp()`);

export const patientPages = pgTable("patient_pages", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  patientId: uuid("patient_id").notNull(),
  origin: text("origin").notNull(),
  phone: text("phone"),
  tokenHash: text("token_hash").notNull(),
  expiresAt: moment("expires_at").notNull(),
  codeHash: text("code_hash"),
  codeBy: text("code_by"),
  codeExpiresAt: moment("code_expires_at"),
  codeAttempts: smallint("code_attempts").notNull().default(0),
  lockedUntil: moment("locked_until"),
  sessionHash: text("session_hash"),
  sessionExpiresAt: moment("session_expires_at"),
  openedAt: moment("opened_at"),
  madeBy: uuid("made_by"),
  madeAs: text("made_as").notNull(),
  commandKey: text("command_key").notNull(),
  createdAt: created(),
  endedAt: moment("ended_at"),
  endedBy: uuid("ended_by"),
  endedReason: text("ended_reason"),
}, (t) => [
  foreignKey({ name: "patient_pages_tenant_fk", columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
  foreignKey({ name: "patient_pages_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
  foreignKey({ name: "patient_pages_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
  foreignKey({ name: "patient_pages_made_by_fk", columns: [t.tenantId, t.madeBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
  foreignKey({ name: "patient_pages_ended_by_fk", columns: [t.tenantId, t.endedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
  unique("patient_pages_tenant_id_id_key").on(t.tenantId, t.id),
  unique("patient_pages_token_key").on(t.tokenHash),
  unique("patient_pages_command_key").on(t.tenantId, t.commandKey),
  uniqueIndex("patient_pages_one_open").on(t.tenantId, t.patientId).where(sql`${t.endedAt} is null`),
  index("patient_pages_patient_idx").on(t.tenantId, t.patientId, t.createdAt),
  check("patient_pages_check", sql`${t.origin} in ('staff','booking') and (${t.origin} = 'staff') = (${t.madeBy} is not null) and ${t.tokenHash} ~ ${HASH}
      and num_nonnulls(${t.codeHash}, ${t.codeBy}, ${t.codeExpiresAt}) in (0, 3) and (${t.codeBy} is null or ${t.codeBy} in ('staff','booking','whatsapp'))
      and ${t.codeAttempts} between 0 and 5 and (${t.sessionHash} is null) = (${t.sessionExpiresAt} is null) and ${t.commandKey} ~ ${KEY}
      and (${t.endedAt} is null) = (${t.endedReason} is null) and (${t.endedReason} is null or ${t.endedReason} in ('staff','new_link','number_changed')) and (${t.endedAt} is null or ${t.sessionHash} is null and ${t.codeHash} is null)`),
]);

export const patientPageRequests = pgTable("patient_page_requests", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  patientId: uuid("patient_id").notNull(),
  appointmentId: uuid("appointment_id"),
  kind: text("kind").notNull(),
  wishOn: date("wish_on"),
  wishPart: text("wish_part"),
  note: text("note"),
  items: jsonb("items").$type<{ item_id: string; code: string; name: string; quantity: number }[]>(), // kind produk (0654)
  commandKey: text("command_key").notNull(),
  createdAt: created(),
  doneAt: moment("done_at"),
  doneBy: uuid("done_by"),
  doneAs: text("done_as"),
  answer: text("answer"), // the patient reads it on the page
}, (t) => [
  foreignKey({ name: "patient_page_requests_tenant_fk", columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
  foreignKey({ name: "patient_page_requests_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
  foreignKey({ name: "patient_page_requests_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
  foreignKey({ name: "patient_page_requests_appointment_fk", columns: [t.tenantId, t.branchId, t.appointmentId], foreignColumns: [appointments.tenantId, appointments.branchId, appointments.id] }).onDelete("restrict"),
  foreignKey({ name: "patient_page_requests_done_by_fk", columns: [t.tenantId, t.doneBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
  unique("patient_page_requests_tenant_id_id_key").on(t.tenantId, t.id),
  unique("patient_page_requests_command_key").on(t.tenantId, t.commandKey),
  unique("patient_page_requests_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id), // 0656
  index("patient_page_requests_open_idx").on(t.tenantId, t.branchId, t.createdAt).where(sql`${t.doneAt} is null`),
  index("patient_page_requests_patient_idx").on(t.tenantId, t.patientId, t.createdAt),
  check("patient_page_requests_check", sql`${t.kind} in ('pindah','batal','tanya','keluhan','datang','produk') and (${t.kind} in ('pindah','batal')) = (${t.appointmentId} is not null)
      and (${t.wishPart} is null or ${t.wishPart} in ('pagi','siang','sore')) and (${t.kind} = 'pindah' or ${t.wishPart} is null) and (${t.kind} in ('pindah','produk') or ${t.wishOn} is null)
      and (${t.note} is null or length(btrim(${t.note})) between 3 and 500) and (${t.kind} in ('pindah','batal','datang','produk') or ${t.note} is not null)
      and (${t.kind} = 'produk') = (${t.items} is not null) and (${t.items} is null or jsonb_typeof(${t.items}) = 'array' and jsonb_array_length(${t.items}) between 1 and 10)
      and num_nonnulls(${t.doneAt}, ${t.doneBy}, ${t.doneAs}) in (0, 3) and (${t.answer} is null or ${t.doneAt} is not null and length(btrim(${t.answer})) between 3 and 500)
      and ${t.commandKey} ~ ${KEY}`),
]);

/** 0656 (DEC-377): the counter sale made for a request of kind produk. Written once, in the transaction of the sale; the state is the bill's own. */
export const patientPageRequestBills = pgTable("patient_page_request_bills", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  requestId: uuid("request_id").notNull(),
  invoiceId: uuid("invoice_id").notNull(),
  linkedBy: uuid("linked_by").notNull(),
  linkedAs: text("linked_as").notNull(),
  createdAt: created(),
}, (t) => [
  foreignKey({ name: "patient_page_request_bills_tenant_fk", columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
  foreignKey({ name: "patient_page_request_bills_request_fk", columns: [t.tenantId, t.branchId, t.requestId], foreignColumns: [patientPageRequests.tenantId, patientPageRequests.branchId, patientPageRequests.id] }).onDelete("restrict"),
  foreignKey({ name: "patient_page_request_bills_invoice_fk", columns: [t.tenantId, t.branchId, t.invoiceId], foreignColumns: [invoices.tenantId, invoices.branchId, invoices.id] }).onDelete("restrict"),
  foreignKey({ name: "patient_page_request_bills_linked_by_fk", columns: [t.tenantId, t.linkedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
  unique("patient_page_request_bills_tenant_id_id_key").on(t.tenantId, t.id),
  unique("patient_page_request_bills_invoice_key").on(t.tenantId, t.invoiceId),
  index("patient_page_request_bills_request_idx").on(t.tenantId, t.requestId, t.createdAt),
  check("patient_page_request_bills_check", sql`${t.linkedAs} in ('fo_cashier','manager')`),
]);

export const patientPrevisitAnswers = pgTable("patient_previsit_answers", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  patientId: uuid("patient_id").notNull(),
  answers: jsonb("answers").$type<Record<string, string>>().notNull(),
  commandKey: text("command_key").notNull(),
  createdAt: created(),
  checkedAt: moment("checked_at"), // set when the intake of a visit is sent
  checkedBy: uuid("checked_by"),
  checkedAs: text("checked_as"),
  visitId: uuid("visit_id"),
}, (t) => [
  foreignKey({ name: "patient_previsit_answers_tenant_fk", columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
  foreignKey({ name: "patient_previsit_answers_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
  foreignKey({ name: "patient_previsit_answers_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
  foreignKey({ name: "patient_previsit_answers_checked_by_fk", columns: [t.tenantId, t.checkedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
  unique("patient_previsit_answers_tenant_id_id_key").on(t.tenantId, t.id),
  unique("patient_previsit_answers_command_key").on(t.tenantId, t.commandKey),
  index("patient_previsit_answers_patient_idx").on(t.tenantId, t.patientId, t.createdAt),
  check("patient_previsit_answers_check", sql`jsonb_typeof(${t.answers}) = 'object' and ${t.answers} <> '{}'::jsonb and pg_column_size(${t.answers}) <= 16384
      and num_nonnulls(${t.checkedAt}, ${t.checkedBy}, ${t.checkedAs}, ${t.visitId}) in (0, 4) and ${t.commandKey} ~ ${KEY}`),
]);
