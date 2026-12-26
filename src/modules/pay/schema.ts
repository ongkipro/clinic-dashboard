// Rekap Bayaran (0500, PF-2): the rate of uang duduk per person, one sheet a month, what finance typed, and the shifts a submitted sheet counted. Written and
// read by the pay_* functions only (no grant, no policy); the CHECKs and foreign keys live in the migration.
import { sql } from "drizzle-orm";
import { bigint, boolean, date, index, integer, pgTable, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().default(sql`uuid_generate_v7()`);
const at = (name: string) => timestamp(name, { withTimezone: true });
const rupiah = (name: string) => bigint(name, { mode: "number" }).notNull();

export const payRates = pgTable("pay_rates", {
  id: id(),
  tenantId: uuid("tenant_id").notNull(),
  staffId: uuid("staff_id").notNull(),
  amount: rupiah("amount"), // per attended shift; 0 = none from this day on
  basis: text("basis").notNull(), // plus: beside commission; higher: whichever is more over the month
  effectiveFrom: date("effective_from").notNull(),
  setBy: uuid("set_by").notNull(),
  setAs: text("set_as").notNull(),
  setAt: at("set_at").notNull().default(sql`clock_timestamp()`),
}, (t) => [
  unique("pay_rates_tenant_id_id_key").on(t.tenantId, t.id),
  index("pay_rates_staff_idx").on(t.tenantId, t.staffId, t.effectiveFrom.desc(), t.setAt.desc()),
]);

export const paySheets = pgTable("pay_sheets", {
  id: id(),
  tenantId: uuid("tenant_id").notNull(),
  periodKey: text("period_key").notNull(),
  firstDay: date("first_day"),
  lastDay: date("last_day"),
  state: text("state").notNull().default("draft"),
  batchId: uuid("batch_id"), // the commission batch of the month, once submitted
  batchApart: boolean("batch_apart").notNull().default(false), // that batch was paid on its own before
  approvalId: uuid("approval_id"),
  submittedBy: uuid("submitted_by"),
  submittedAt: at("submitted_at"),
  paidBy: uuid("paid_by"),
  paidAt: at("paid_at"),
  paidMethod: text("paid_method"),
  createdBy: uuid("created_by").notNull(),
  createdAt: at("created_at").notNull().default(sql`clock_timestamp()`),
}, (t) => [
  unique("pay_sheets_tenant_id_id_key").on(t.tenantId, t.id),
  unique("pay_sheets_period_key").on(t.tenantId, t.periodKey),
  uniqueIndex("pay_sheets_batch_key").on(t.tenantId, t.batchId).where(sql`batch_id is not null`),
]);

export const payItems = pgTable("pay_items", {
  id: id(),
  tenantId: uuid("tenant_id").notNull(),
  sheetId: uuid("sheet_id").notNull(),
  staffId: uuid("staff_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  kind: text("kind").notNull(), // bonus | addition | deduction | tax; the amount is always positive
  amount: rupiah("amount"),
  reason: text("reason").notNull(),
  enteredBy: uuid("entered_by").notNull(),
  enteredAt: at("entered_at").notNull().default(sql`clock_timestamp()`),
  voidedBy: uuid("voided_by"),
  voidedAt: at("voided_at"),
}, (t) => [
  unique("pay_items_tenant_id_id_key").on(t.tenantId, t.id),
  index("pay_items_sheet_idx").on(t.tenantId, t.sheetId, t.staffId),
]);

// Differences: a shift of the sheet's own month is +1 with its rate, a correction of an earlier month may be below zero.
export const payShifts = pgTable("pay_shifts", {
  id: id(),
  tenantId: uuid("tenant_id").notNull(),
  sheetId: uuid("sheet_id").notNull(),
  staffId: uuid("staff_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  forPeriod: text("for_period").notNull(),
  workDate: date("work_date").notNull(),
  startsAt: at("starts_at").notNull(),
  shifts: smallint("shifts").notNull(),
  amount: rupiah("amount"),
}, (t) => [
  unique("pay_shifts_tenant_id_id_key").on(t.tenantId, t.id),
  unique("pay_shifts_key").on(t.tenantId, t.sheetId, t.staffId, t.branchId, t.startsAt),
  index("pay_shifts_period_idx").on(t.tenantId, t.forPeriod, t.staffId),
]);

export const paySeats = pgTable("pay_seats", {
  id: id(),
  tenantId: uuid("tenant_id").notNull(),
  sheetId: uuid("sheet_id").notNull(),
  staffId: uuid("staff_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  forPeriod: text("for_period").notNull(),
  shifts: integer("shifts").notNull(),
  seat: rupiah("seat"), // the worth of the shifts
  paid: rupiah("paid"), // what is paid of it
}, (t) => [
  unique("pay_seats_tenant_id_id_key").on(t.tenantId, t.id),
  unique("pay_seats_key").on(t.tenantId, t.sheetId, t.staffId, t.branchId, t.forPeriod),
  index("pay_seats_period_idx").on(t.tenantId, t.forPeriod, t.staffId),
]);
