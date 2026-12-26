// VF-2 (PR-43; migration 0494): what follows a complaint until the patient is content. Three append-only tables, written and read by definers only
// (src/modules/clinical/complaints/followed.ts): the treatment or product it is about (the newest row counts), each contact with the day to call again, and
// the photos of the reaction, sealed for this photo. A photo is taken off with a reason; its row stays.
import { sql } from "drizzle-orm";
import { boolean, check, customType, date, foreignKey, index, integer, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { messages } from "../../messaging/schema";
import { staff } from "../../org/schema";
import { dispensings } from "../../pharmacy/schema";
import { treatmentExecutions } from "../../treatment/schema";
import { complaintTasks } from "../schema";

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
const KEY = sql.raw(`'^[A-Za-z0-9_.:-]{8,128}$'`);
const at = () => timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`);

export const complaintSubjects = pgTable("complaint_subjects", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  taskId: uuid("task_id").notNull(),
  executionId: uuid("execution_id"),
  dispensingId: uuid("dispensing_id"),
  setBy: uuid("set_by").notNull(),
  setAs: text("set_as").notNull(),
  commandKey: text("command_key").notNull(),
  createdAt: at(),
}, (t) => [
  foreignKey({ name: "complaint_subjects_task_fk", columns: [t.tenantId, t.taskId], foreignColumns: [complaintTasks.tenantId, complaintTasks.id] }).onDelete("restrict"),
  foreignKey({ name: "complaint_subjects_execution_fk", columns: [t.tenantId, t.executionId], foreignColumns: [treatmentExecutions.tenantId, treatmentExecutions.id] }).onDelete("restrict"),
  foreignKey({ name: "complaint_subjects_dispensing_fk", columns: [t.tenantId, t.dispensingId], foreignColumns: [dispensings.tenantId, dispensings.id] }).onDelete("restrict"),
  foreignKey({ name: "complaint_subjects_set_by_fk", columns: [t.tenantId, t.setBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
  unique("complaint_subjects_tenant_id_id_key").on(t.tenantId, t.id),
  unique("complaint_subjects_command_key").on(t.tenantId, t.commandKey),
  index("complaint_subjects_task_idx").on(t.tenantId, t.taskId, t.createdAt),
  check("complaint_subjects_check", sql`num_nonnulls(${t.executionId}, ${t.dispensingId}) = 1 and ${t.commandKey} ~ ${KEY}`),
]);

export const complaintContacts = pgTable("complaint_contacts", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  taskId: uuid("task_id").notNull(),
  channel: text("channel").notNull(), // rencana: only the day to call was set
  reached: boolean("reached").notNull(),
  better: text("better"),
  note: text("note"),
  nextOn: date("next_on"),
  byStaffId: uuid("by_staff_id").notNull(),
  byRole: text("by_role").notNull(),
  commandKey: text("command_key").notNull(),
  createdAt: at(),
}, (t) => [
  foreignKey({ name: "complaint_contacts_task_fk", columns: [t.tenantId, t.taskId], foreignColumns: [complaintTasks.tenantId, complaintTasks.id] }).onDelete("restrict"),
  foreignKey({ name: "complaint_contacts_by_fk", columns: [t.tenantId, t.byStaffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
  unique("complaint_contacts_tenant_id_id_key").on(t.tenantId, t.id),
  unique("complaint_contacts_command_key").on(t.tenantId, t.commandKey),
  index("complaint_contacts_task_idx").on(t.tenantId, t.taskId, t.createdAt),
  check("complaint_contacts_check", sql`${t.channel} in ('telepon','whatsapp','datang','rencana') and (${t.better} is null or ${t.better} in ('ya','belum') and ${t.reached})
      and (${t.channel} <> 'rencana' or not ${t.reached} and ${t.nextOn} is not null) and (${t.channel} <> 'datang' or ${t.reached})
      and (${t.better} is distinct from 'belum' or ${t.nextOn} is not null) and (${t.note} is null or length(btrim(${t.note})) between 3 and 500)
      and ${t.commandKey} ~ ${KEY}`),
]);

export const complaintPhotos = pgTable("complaint_photos", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  taskId: uuid("task_id").notNull(),
  messageId: uuid("message_id"), // the WhatsApp message it came from
  area: text("area").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  sealed: bytea("sealed").notNull(),
  addedBy: uuid("added_by").notNull(),
  addedAs: text("added_as").notNull(),
  commandKey: text("command_key").notNull(),
  createdAt: at(),
  removedAt: timestamp("removed_at", { withTimezone: true }),
  removedBy: uuid("removed_by"),
  removedReason: text("removed_reason"),
}, (t) => [
  foreignKey({ name: "complaint_photos_task_fk", columns: [t.tenantId, t.taskId], foreignColumns: [complaintTasks.tenantId, complaintTasks.id] }).onDelete("restrict"),
  foreignKey({ name: "complaint_photos_message_fk", columns: [t.tenantId, t.messageId], foreignColumns: [messages.tenantId, messages.id] }).onDelete("restrict"),
  foreignKey({ name: "complaint_photos_added_by_fk", columns: [t.tenantId, t.addedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
  foreignKey({ name: "complaint_photos_removed_by_fk", columns: [t.tenantId, t.removedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
  unique("complaint_photos_tenant_id_id_key").on(t.tenantId, t.id),
  unique("complaint_photos_command_key").on(t.tenantId, t.commandKey),
  index("complaint_photos_task_idx").on(t.tenantId, t.taskId, t.createdAt),
  uniqueIndex("complaint_photos_message_key").on(t.tenantId, t.taskId, t.messageId).where(sql`${t.messageId} is not null and ${t.removedAt} is null`),
  check("complaint_photos_check", sql`${t.area} in ('face','body') and ${t.contentType} in ('image/jpeg','image/png','image/webp') and ${t.sizeBytes} between 1 and 5242880
      and octet_length(${t.sealed}) = ${t.sizeBytes} + 96 and substring(${t.sealed} from 1 for 4) = '\\x4b4d4f31'::bytea and ${t.commandKey} ~ ${KEY}
      and num_nonnulls(${t.removedAt}, ${t.removedBy}, ${t.removedReason}) in (0, 3) and (${t.removedReason} is null or length(btrim(${t.removedReason})) between 3 and 300)`),
]);
