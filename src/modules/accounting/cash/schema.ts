// Cash that is not a payment (P13, migration 0273; rulebook 85, 86). Written only by the 0273 definers; the app role reads under RLS and has no other
// grant (the slip's bytes come through cash_move_receipt only). Rows are never deleted.
//
// - cash_shift_handovers: how the counted cash of one shift was divided: the next float, the bank, petty cash; who received it.
// - cash_moves: money between the drawer, petty cash, the way to the bank (transit) and the bank; taken back by one opposite row.
// - petty_cash_counts: the first count of a branch (its starting balance) and every later count; a difference waits for another person.
// - bank_accounts, bank_statement_balances: the month-end balance finance types from the statement.
import { sql } from "drizzle-orm";
import { bigint, check, customType, date, foreignKey, index, integer, pgTable, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { approvals } from "../../approvals/schema";
import { cashShiftCounts, cashShifts } from "../../cashier/schema";
import { branches, staff, tenants } from "../../org/schema";

export const CASH_PLACES = ["drawer", "petty_cash", "transit", "bank"] as const;
export type CashPlace = (typeof CASH_PLACES)[number];
const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
const at = (name: string) => timestamp(name, { withTimezone: true });
const now = sql`clock_timestamp()`;

// 0677: which shift goes on with the drawer of which one; no row for a divided shift: its float waits. Written by cash_shift_goes_on and cash_drawer_chosen only.
export const cashFloatLinks = pgTable(
  "cash_float_links",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    fromShiftId: uuid("from_shift_id").notNull(),
    shiftId: uuid("shift_id").notNull(),
    linkedAt: at("linked_at").notNull().default(now),
  },
  (t) => [
    unique("cash_float_links_tenant_id_id_key").on(t.tenantId, t.id),
    unique("cash_float_links_from_key").on(t.tenantId, t.fromShiftId),
    foreignKey({ name: "cash_float_links_tenant_fk", columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_float_links_from_fk", columns: [t.tenantId, t.branchId, t.fromShiftId], foreignColumns: [cashShifts.tenantId, cashShifts.branchId, cashShifts.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_float_links_shift_fk", columns: [t.tenantId, t.branchId, t.shiftId], foreignColumns: [cashShifts.tenantId, cashShifts.branchId, cashShifts.id] }).onDelete("restrict"),
    index("cash_float_links_shift").on(t.tenantId, t.shiftId),
    check("cash_float_links_check", sql`${t.fromShiftId} <> ${t.shiftId}`),
  ],
);

export const cashShiftHandovers = pgTable(
  "cash_shift_handovers",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    shiftId: uuid("shift_id").notNull(),
    countId: uuid("count_id").notNull(),
    counted: bigint("counted", { mode: "number" }).notNull(),
    floatLeft: bigint("float_left", { mode: "number" }).notNull(),
    toBank: bigint("to_bank", { mode: "number" }).notNull(),
    toPetty: bigint("to_petty", { mode: "number" }).notNull(),
    receivedBy: uuid("received_by"),
    intoShiftId: uuid("into_shift_id"), // the cashier's next shift, when it had opened by itself before the cash was divided
    note: text("note"),
    commandKey: text("command_key").notNull(),
    handedBy: uuid("handed_by").notNull(),
    handedAs: text("handed_as").notNull(),
    handedAt: at("handed_at").notNull().default(now),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_shift_handovers_shift_fk", columns: [t.tenantId, t.branchId, t.shiftId], foreignColumns: [cashShifts.tenantId, cashShifts.branchId, cashShifts.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_shift_handovers_count_fk", columns: [t.tenantId, t.branchId, t.countId], foreignColumns: [cashShiftCounts.tenantId, cashShiftCounts.branchId, cashShiftCounts.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_shift_handovers_into_fk", columns: [t.tenantId, t.branchId, t.intoShiftId], foreignColumns: [cashShifts.tenantId, cashShifts.branchId, cashShifts.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_shift_handovers_received_by_fk", columns: [t.tenantId, t.receivedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_shift_handovers_handed_by_fk", columns: [t.tenantId, t.handedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("cash_shift_handovers_tenant_id_id_key").on(t.tenantId, t.id),
    unique("cash_shift_handovers_command_key").on(t.tenantId, t.commandKey),
    unique("cash_shift_handovers_shift_key").on(t.tenantId, t.shiftId),
    uniqueIndex("cash_shift_handovers_into_key").on(t.tenantId, t.intoShiftId).where(sql`${t.intoShiftId} is not null`),
    check("cash_shift_handovers_check", sql`${t.counted} = ${t.floatLeft} + ${t.toBank} + ${t.toPetty} and (${t.toBank} + ${t.toPetty} = 0 or ${t.receivedBy} is not null)`), // the full check is in 0273
  ],
);

export const cashMoves = pgTable(
  "cash_moves",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    fromPlace: text("from_place", { enum: CASH_PLACES }).notNull(),
    toPlace: text("to_place", { enum: CASH_PLACES }).notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    movedOn: date("moved_on").notNull(),
    shiftId: uuid("shift_id"),
    reversalOf: uuid("reversal_of"),
    reference: text("reference"),
    note: text("note"),
    receiptFileName: text("receipt_file_name"),
    receiptMediaType: text("receipt_media_type"),
    receiptSize: integer("receipt_size"),
    receiptSha256: text("receipt_sha256"),
    receiptContent: bytea("receipt_content"),
    commandKey: text("command_key").notNull(),
    drawerOf: uuid("drawer_of"), // 0282: whose drawer change from petty cash went into
    recordedBy: uuid("recorded_by").notNull(),
    recordedAs: text("recorded_as").notNull(),
    recordedAt: at("recorded_at").notNull().default(now),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_moves_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_moves_shift_fk", columns: [t.tenantId, t.branchId, t.shiftId], foreignColumns: [cashShifts.tenantId, cashShifts.branchId, cashShifts.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_moves_reversal_fk", columns: [t.tenantId, t.reversalOf], foreignColumns: [t.tenantId, t.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_moves_drawer_of_fk", columns: [t.tenantId, t.drawerOf], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_moves_recorded_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("cash_moves_tenant_id_id_key").on(t.tenantId, t.id),
    unique("cash_moves_command_key").on(t.tenantId, t.commandKey),
    uniqueIndex("cash_moves_reversal_key").on(t.tenantId, t.reversalOf).where(sql`${t.reversalOf} is not null`),
    index("cash_moves_branch_idx").on(t.tenantId, t.branchId, t.movedOn),
    check("cash_moves_check", sql`${t.amount} >= 1 and (${t.toPlace} <> 'bank' or ${t.reversalOf} is not null or ${t.receiptContent} is not null)`), // the full check (which moves exist) is in 0273
  ],
);

export const PETTY_COUNT_STATES = ["start", "matched", "pending", "approved", "rejected", "cancelled"] as const;
export const pettyCashCounts = pgTable(
  "petty_cash_counts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    counted: bigint("counted", { mode: "number" }).notNull(),
    book: bigint("book", { mode: "number" }), // null for the first count: there was no balance yet
    reason: text("reason"),
    threshold: bigint("threshold", { mode: "number" }), // SET-13 at the count
    state: text("state", { enum: PETTY_COUNT_STATES }).notNull(),
    approvalId: uuid("approval_id"),
    commandKey: text("command_key").notNull(),
    countedBy: uuid("counted_by").notNull(),
    countedAs: text("counted_as").notNull(),
    countedAt: at("counted_at").notNull().default(now),
    closedAt: at("closed_at"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "petty_cash_counts_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "petty_cash_counts_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    foreignKey({ name: "petty_cash_counts_counted_by_fk", columns: [t.tenantId, t.countedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("petty_cash_counts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("petty_cash_counts_command_key").on(t.tenantId, t.commandKey),
    unique("petty_cash_counts_approval_key").on(t.tenantId, t.approvalId),
    uniqueIndex("petty_cash_counts_start_key").on(t.tenantId, t.branchId).where(sql`${t.state} = 'start'`),
    uniqueIndex("petty_cash_counts_pending_key").on(t.tenantId, t.branchId).where(sql`${t.state} = 'pending'`),
    check("petty_cash_counts_check", sql`${t.counted} >= 0 and (${t.state} = 'start') = (${t.book} is null) and (${t.state} = 'pending') = (${t.closedAt} is null)`), // the full check is in 0273
  ],
);

export const bankAccounts = pgTable(
  "bank_accounts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    name: text("name").notNull(),
    last4: text("last4").notNull(), // the last four digits only
    commandKey: text("command_key").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAt: at("created_at").notNull().default(now),
    closedBy: uuid("closed_by"),
    closedAt: at("closed_at"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "bank_accounts_created_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "bank_accounts_closed_by_fk", columns: [t.tenantId, t.closedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("bank_accounts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("bank_accounts_command_key").on(t.tenantId, t.commandKey),
    check("bank_accounts_check", sql`length(btrim(${t.name})) between 3 and 60 and ${t.last4} ~ '^[0-9]{4}$' and (${t.closedAt} is null) = (${t.closedBy} is null)`),
  ],
);

export const bankStatementBalances = pgTable(
  "bank_statement_balances",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    accountId: uuid("account_id").notNull(),
    month: text("month").notNull(),
    seq: smallint("seq").notNull(), // the highest counts; a later one needs a note
    balance: bigint("balance", { mode: "number" }).notNull(),
    note: text("note"),
    commandKey: text("command_key").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAt: at("recorded_at").notNull().default(now),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "bank_statement_balances_account_fk", columns: [t.tenantId, t.accountId], foreignColumns: [bankAccounts.tenantId, bankAccounts.id] }).onDelete("restrict"),
    foreignKey({ name: "bank_statement_balances_recorded_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("bank_statement_balances_tenant_id_id_key").on(t.tenantId, t.id),
    unique("bank_statement_balances_command_key").on(t.tenantId, t.commandKey),
    unique("bank_statement_balances_seq_key").on(t.tenantId, t.accountId, t.month, t.seq),
    check("bank_statement_balances_check", sql`${t.balance} >= 0 and (${t.seq} = 1 or ${t.note} is not null)`), // the full check is in 0273
  ],
);
