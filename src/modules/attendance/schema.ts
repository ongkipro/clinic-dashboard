// Kehadiran staf (0480): the paired screens whose code proves the place, one row for each stay of a person at a branch, and what was recorded about
// it. Written and read by the attendance_* functions only (no grant, no policy); the CHECKs and foreign keys live in the migration.
import { sql } from "drizzle-orm";
import { date, index, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

// Only the sha256 of the link's token is kept; the code of a minute is computed from it and stored nowhere.
export const attendanceScreens = pgTable("attendance_screens", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  label: text("label").notNull(),
  tokenHash: text("token_hash").notNull(),
  createdBy: uuid("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  revokedBy: uuid("revoked_by"),
}, (t) => [
  unique("attendance_screens_tenant_id_id_key").on(t.tenantId, t.id),
  unique("attendance_screens_token_key").on(t.tokenHash),
  index("attendance_screens_branch_idx").on(t.tenantId, t.branchId),
]);

export const staffAttendance = pgTable("staff_attendance", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  staffId: uuid("staff_id").notNull(),
  workDate: date("work_date").notNull(), // the day the shift began, on the clock of the branch
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
}, (t) => [
  unique("staff_attendance_tenant_id_id_key").on(t.tenantId, t.id),
  index("staff_attendance_branch_idx").on(t.tenantId, t.branchId, t.workDate),
  index("staff_attendance_staff_idx").on(t.tenantId, t.staffId, t.workDate),
]);

// The newest entry of a stay counts, the older ones are its history. A press names the screen, a correction the reason.
export const attendanceEntries = pgTable("attendance_entries", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  attendanceId: uuid("attendance_id").notNull(),
  cameAt: timestamp("came_at", { withTimezone: true }), // empty: a manager says the person was not there
  leftAt: timestamp("left_at", { withTimezone: true }),
  screenId: uuid("screen_id"),
  reason: text("reason"),
  enteredBy: uuid("entered_by").notNull(),
  enteredAs: text("entered_as").notNull(),
  enteredAt: timestamp("entered_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
}, (t) => [
  unique("attendance_entries_tenant_id_id_key").on(t.tenantId, t.id),
  index("attendance_entries_attendance_idx").on(t.tenantId, t.attendanceId, t.enteredAt.desc(), t.id.desc()),
]);
