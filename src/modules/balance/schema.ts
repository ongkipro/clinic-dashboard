// Patient balance (PR-21, BILL-12, DATA-30; T-075, migration 0090, DEC-086). One account per tenant and canonical
// patient (tenant-shared: every branch of the tenant spends it); insert-only entries with the running balance after
// each (never negative; never expires). The account's balance changes only by its newest entry (the 0077 stock
// pattern: guard before, apply after). Writers are definers only (balance_post); the Kasir tender is `balance`.
import { sql } from "drizzle-orm";
import { bigint, boolean, check, foreignKey, index, integer, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { approvals } from "../approvals/schema";
import { payments } from "../cashier/schema";
import { branches, staff, tenants } from "../org/schema";
import { patientMerges, patients } from "../patients/schema";
import { paymentCharges } from "../payments/schema";

export const BALANCE_KINDS = [
  "top_up", "use", "from_expiry", "from_cancel", "from_interrupted_treatment", "from_substitution", "from_refund", "dp_transfer", "cash_refund",
  "opening_balance", "opening_reversal",
  "to_package_restore", "from_session_reversal", // P18 (0220, 0222): a restore paid from the balance; a corrected session of a closed package
  "merge_undo_out", "merge_undo_in", "merge_restore", // P19: a merge undone (one entry on each side); a shortage the clinic made good
  "dp_correction_undo", // P07 (0262): the owner takes back a wrong correction of a forfeited DP
] as const;
const DEBITS = ["use", "cash_refund", "opening_reversal", "to_package_restore", "merge_undo_out", "dp_correction_undo"] as const;
const inList = (xs: readonly string[]) => sql.raw(xs.map((x) => `'${x}'`).join(","));
const KEY = (c: unknown) => sql`${c} ~ '^[A-Za-z0-9_.:-]{8,128}$'`;

export const balanceAccounts = pgTable(
  "balance_accounts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    patientId: uuid("patient_id").notNull(), // the canonical patient at creation (a merge never moves money, DEC-061; undoing one does, P19)
    balance: bigint("balance", { mode: "number" }).notNull().default(0),
    version: integer("version").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "balance_accounts_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    unique("balance_accounts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("balance_accounts_patient_key").on(t.tenantId, t.patientId),
    check("balance_accounts_check", sql`${t.balance} >= 0 and ${t.version} >= 0`),
  ],
);

export const balanceEntries = pgTable(
  "balance_entries",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    // Order of entries (uuid v7 does not order within one millisecond); per account the writer holds the account row.
    seq: bigint("seq", { mode: "number" }).notNull().generatedAlwaysAsIdentity(),
    tenantId: uuid("tenant_id").notNull(),
    accountId: uuid("account_id").notNull(),
    branchId: uuid("branch_id").notNull(), // where it happened
    kind: text("kind", { enum: BALANCE_KINDS }).notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(), // signed: credits > 0, use and cash_refund < 0
    balanceAfter: bigint("balance_after", { mode: "number" }).notNull(),
    vatSettled: boolean("vat_settled").notNull().default(false), // Q-05: off until specified and signed
    paymentId: uuid("payment_id"), // a use: the balance payment
    chargeId: uuid("charge_id"), // money from a port charge (real adapters only, BILL-29)
    sourceKind: text("source_kind"),
    sourceId: uuid("source_id"),
    reason: text("reason"),
    commandKey: text("command_key").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "balance_entries_account_fk", columns: [t.tenantId, t.accountId], foreignColumns: [balanceAccounts.tenantId, balanceAccounts.id] }).onDelete("restrict"),
    foreignKey({ name: "balance_entries_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "balance_entries_payment_fk", columns: [t.tenantId, t.paymentId], foreignColumns: [payments.tenantId, payments.id] }).onDelete("restrict"),
    foreignKey({ name: "balance_entries_charge_fk", columns: [t.tenantId, t.chargeId], foreignColumns: [paymentCharges.tenantId, paymentCharges.id] }).onDelete("restrict"),
    foreignKey({ name: "balance_entries_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("balance_entries_tenant_id_id_key").on(t.tenantId, t.id),
    unique("balance_entries_command_key").on(t.tenantId, t.commandKey),
    uniqueIndex("balance_entries_payment_key").on(t.tenantId, t.paymentId).where(sql`${t.paymentId} is not null`),
    index("balance_entries_account_idx").on(t.tenantId, t.accountId, t.seq),
    index("balance_entries_kind_idx").on(t.tenantId, t.kind, t.createdAt), // 0187 (HYG-AUDIT-109)
    check("balance_entries_check", sql`${t.kind} in (${inList(BALANCE_KINDS)}) and ${t.amount} <> 0 and ${t.balanceAfter} >= 0
      and (${t.kind} in (${inList(DEBITS)})) = (${t.amount} < 0)
      and not ${t.vatSettled}
      and num_nonnulls(${t.paymentId}, ${t.chargeId}, ${t.sourceId}) = 1
      and (${t.sourceKind} is null) = (${t.sourceId} is null) and (${t.sourceKind} is null or ${t.sourceKind} ~ '^[a-z][a-z_]{1,40}$')
      and (${t.kind} = 'use') = (${t.paymentId} is not null)
      and (${t.reason} is null or length(btrim(${t.reason})) between 3 and 500)
      and ${KEY(t.commandKey)}`),
  ],
);

// What one person used of the other's money while a wrong merge was active (P19, rulebook 33): opened with the undo, decided once by the owner.
// Approved: `merge_restore` puts the whole amount back into the balance of patient_id, the wronged patient. No app grant.
export const patientMergeShortages = pgTable(
  "patient_merge_shortages",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(), // the branch that undid the merge; it bears the shortage
    mergeId: uuid("merge_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    state: text("state", { enum: ["open", "restored", "refused"] }).notNull().default("open"),
    approvalId: uuid("approval_id").notNull(),
    balanceEntryId: uuid("balance_entry_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_merge_shortages_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_merge_shortages_merge_fk", columns: [t.tenantId, t.mergeId], foreignColumns: [patientMerges.tenantId, patientMerges.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_merge_shortages_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_merge_shortages_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_merge_shortages_entry_fk", columns: [t.tenantId, t.balanceEntryId], foreignColumns: [balanceEntries.tenantId, balanceEntries.id] }).onDelete("restrict"),
    unique("patient_merge_shortages_tenant_id_id_key").on(t.tenantId, t.id),
    unique("patient_merge_shortages_merge_key").on(t.tenantId, t.mergeId),
    unique("patient_merge_shortages_approval_key").on(t.tenantId, t.approvalId),
    check("patient_merge_shortages_check", sql`${t.state} in ('open','restored','refused') and ${t.amount} >= 1
      and (${t.state} = 'open') = (${t.decidedAt} is null) and (${t.state} = 'restored') = (${t.balanceEntryId} is not null)`),
  ],
);

// T8 (0339): at a PKP the VAT of value that moved to the balance stays paid. Append-only lots: value and VAT per incoming entry (`lot_id`), what took from
// them (`entry_id`), and finance's decision about a part used for something exempt (`settles_id`). Written by balance_vat_track and balance_vat_decide only.
export const BALANCE_VAT_KINDS = ["held", "moved_in", "used", "refunded", "undone", "exempt", "moved_out", "lowered", "cost"] as const;
export const balanceVatMoves = pgTable(
  "balance_vat_moves",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    seq: bigint("seq", { mode: "number" }).notNull().generatedAlwaysAsIdentity(),
    accountId: uuid("account_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    lotId: uuid("lot_id").notNull(),
    entryId: uuid("entry_id"),
    settlesId: uuid("settles_id"),
    kind: text("kind", { enum: BALANCE_VAT_KINDS }).notNull(),
    value: bigint("value", { mode: "number" }).notNull(),
    vat: bigint("vat", { mode: "number" }).notNull(),
    reason: text("reason"),
    decidedBy: uuid("decided_by"),
    decidedAs: text("decided_as"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "balance_vat_moves_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "balance_vat_moves_account_fk", columns: [t.tenantId, t.accountId], foreignColumns: [balanceAccounts.tenantId, balanceAccounts.id] }).onDelete("restrict"),
    foreignKey({ name: "balance_vat_moves_lot_fk", columns: [t.tenantId, t.lotId], foreignColumns: [balanceEntries.tenantId, balanceEntries.id] }).onDelete("restrict"),
    foreignKey({ name: "balance_vat_moves_entry_fk", columns: [t.tenantId, t.entryId], foreignColumns: [balanceEntries.tenantId, balanceEntries.id] }).onDelete("restrict"),
    foreignKey({ name: "balance_vat_moves_settles_fk", columns: [t.tenantId, t.settlesId], foreignColumns: [t.tenantId, t.id] }).onDelete("restrict"),
    foreignKey({ name: "balance_vat_moves_by_fk", columns: [t.tenantId, t.decidedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("balance_vat_moves_tenant_id_id_key").on(t.tenantId, t.id),
    unique("balance_vat_moves_settles_key").on(t.tenantId, t.settlesId),
    index("balance_vat_moves_account_idx").on(t.tenantId, t.accountId, t.seq),
    index("balance_vat_moves_entry_idx").on(t.tenantId, t.entryId),
    index("balance_vat_moves_pending_idx").on(t.tenantId, t.seq).where(sql`${t.kind} = 'exempt'`),
    check("balance_vat_moves_check", sql`case when ${t.kind} in ('held','moved_in') then ${t.value} > 0 and ${t.vat} between 1 and ${t.value}
      when ${t.kind} in ('used','refunded','undone','exempt','moved_out') then ${t.value} < 0 and ${t.vat} between ${t.value} and 0
      when ${t.kind} in ('lowered','cost') then ${t.value} = 0 and ${t.vat} < 0 else false end
      and case when ${t.kind} in ('lowered','cost') then num_nonnulls(${t.settlesId}, ${t.decidedBy}, ${t.reason}) = 3 and ${t.entryId} is null
      and ${t.decidedAs} in ('owner','finance') and length(${t.reason}) between 3 and 300
      else num_nonnulls(${t.settlesId}, ${t.decidedBy}, ${t.decidedAs}, ${t.reason}) = 0 and ${t.entryId} is not null end`),
  ],
);
