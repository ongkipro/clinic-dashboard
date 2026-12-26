// Facts the ledger posts since 0256 (P12; rulebook 81, 82, 88, 96). Written only by the 0256 definers; the app role reads under RLS and has no other
// grant. Rows are never deleted: insert-only, or closed / reversed once.
//
// - supplier_write_off_requests: finance asks to give up a supplier credit; the owner decides (approval type supplier_write_off).
// - supplier_credit_refunds: money a supplier paid back on a credit note, by bank.
// - supplier_invoice_taxes: the VAT on a supplier invoice, in the line prices or added under them, with its tax invoice when there is one.
// - handover_settlements: how finance settled a product handed over without a bill ("given free or lost" only after the owner approved).
import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, foreignKey, index, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { approvals } from "../../approvals/schema";
import { invoiceLines } from "../../cashier/schema";
import { branches, staff, tenants } from "../../org/schema";
import { dispensings } from "../../pharmacy/schema";
import { supplierCreditNotes, supplierInvoices, supplierReturns } from "../../purchasing/schema";

export const HANDOVER_CAUSES = ["billed_unlinked", "never_billed", "partial_unit", "free_or_lost"] as const;

export const supplierWriteOffRequests = pgTable(
  "supplier_write_off_requests",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    supplierId: uuid("supplier_id").notNull(),
    returnId: uuid("return_id").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    reason: text("reason").notNull(),
    state: text("state", { enum: ["pending", "approved", "rejected", "cancelled"] }).notNull().default("pending"),
    approvalId: uuid("approval_id").notNull(),
    commandKey: text("command_key").notNull(),
    requestedBy: uuid("requested_by").notNull(),
    requestedAs: text("requested_as").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "supplier_write_off_requests_return_fk", columns: [t.tenantId, t.branchId, t.supplierId, t.returnId],
      foreignColumns: [supplierReturns.tenantId, supplierReturns.branchId, supplierReturns.supplierId, supplierReturns.id] }).onDelete("restrict"),
    foreignKey({ name: "supplier_write_off_requests_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    foreignKey({ name: "supplier_write_off_requests_by_fk", columns: [t.tenantId, t.requestedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("supplier_write_off_requests_tenant_id_id_key").on(t.tenantId, t.id),
    unique("supplier_write_off_requests_command_key").on(t.tenantId, t.commandKey),
    unique("supplier_write_off_requests_approval_key").on(t.tenantId, t.approvalId),
    uniqueIndex("supplier_write_off_requests_live_key").on(t.tenantId, t.returnId).where(sql`${t.state} = 'pending'`),
    check("supplier_write_off_requests_check", sql`${t.amount} between 0 and 1000000000000000000 and length(btrim(${t.reason})) between 10 and 300
      and ${t.state} in ('pending','approved','rejected','cancelled') and (${t.state} = 'pending') = (${t.closedAt} is null)
      and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$' and ${t.requestedAs} in ('finance','owner')`),
  ],
);

export const supplierCreditRefunds = pgTable(
  "supplier_credit_refunds",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    supplierId: uuid("supplier_id").notNull(),
    creditNoteId: uuid("credit_note_id").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    receivedOn: date("received_on", { mode: "string" }).notNull(),
    reference: text("reference").notNull(),
    state: text("state", { enum: ["live", "reversed"] }).notNull().default("live"),
    commandKey: text("command_key").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    recordedBy: uuid("recorded_by").notNull(),
    reversedAt: timestamp("reversed_at", { withTimezone: true }),
    reversedBy: uuid("reversed_by"),
    reverseReason: text("reverse_reason"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "supplier_credit_refunds_note_fk", columns: [t.tenantId, t.branchId, t.supplierId, t.creditNoteId],
      foreignColumns: [supplierCreditNotes.tenantId, supplierCreditNotes.branchId, supplierCreditNotes.supplierId, supplierCreditNotes.id] }).onDelete("restrict"),
    foreignKey({ name: "supplier_credit_refunds_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "supplier_credit_refunds_reversed_by_fk", columns: [t.tenantId, t.reversedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("supplier_credit_refunds_tenant_id_id_key").on(t.tenantId, t.id),
    unique("supplier_credit_refunds_command_key").on(t.tenantId, t.commandKey),
    index("supplier_credit_refunds_note_idx").on(t.tenantId, t.creditNoteId),
    check("supplier_credit_refunds_check", sql`${t.amount} between 1 and 1000000000000000000 and ${t.reference} ~ '^[A-Za-z0-9][A-Za-z0-9./ -]{0,39}$'
      and ${t.state} in ('live','reversed') and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and (${t.state} = 'reversed') = (${t.reversedAt} is not null) and num_nonnulls(${t.reversedAt}, ${t.reversedBy}, ${t.reverseReason}) in (0, 3)
      and (${t.reverseReason} is null or length(btrim(${t.reverseReason})) between 3 and 300)`),
  ],
);

export const supplierInvoiceTaxes = pgTable(
  "supplier_invoice_taxes",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    invoiceId: uuid("invoice_id").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    included: boolean("included").notNull(),
    taxInvoiceNumber: text("tax_invoice_number"),
    taxInvoiceDate: date("tax_invoice_date", { mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "supplier_invoice_taxes_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "supplier_invoice_taxes_invoice_fk", columns: [t.tenantId, t.invoiceId], foreignColumns: [supplierInvoices.tenantId, supplierInvoices.id] }).onDelete("restrict"),
    unique("supplier_invoice_taxes_tenant_id_id_key").on(t.tenantId, t.id),
    unique("supplier_invoice_taxes_invoice_key").on(t.tenantId, t.invoiceId),
    check("supplier_invoice_taxes_check", sql`${t.amount} between 1 and 1000000000000 and num_nonnulls(${t.taxInvoiceNumber}, ${t.taxInvoiceDate}) in (0, 2)
      and (${t.taxInvoiceNumber} is null or ${t.taxInvoiceNumber} ~ '^[0-9][0-9.-]{12,29}$')`),
  ],
);

export const handoverSettlements = pgTable(
  "handover_settlements",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    dispensingId: uuid("dispensing_id").notNull(),
    cause: text("cause", { enum: HANDOVER_CAUSES }).notNull(),
    note: text("note").notNull(),
    invoiceLineId: uuid("invoice_line_id"),
    cost: bigint("cost", { mode: "number" }).notNull(),
    state: text("state", { enum: ["pending", "posted", "rejected", "cancelled"] }).notNull(),
    approvalId: uuid("approval_id"),
    commandKey: text("command_key").notNull(),
    requestedBy: uuid("requested_by").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "handover_settlements_dispensing_fk", columns: [t.tenantId, t.branchId, t.dispensingId], foreignColumns: [dispensings.tenantId, dispensings.branchId, dispensings.id] }).onDelete("restrict"),
    foreignKey({ name: "handover_settlements_line_fk", columns: [t.tenantId, t.invoiceLineId], foreignColumns: [invoiceLines.tenantId, invoiceLines.id] }).onDelete("restrict"),
    foreignKey({ name: "handover_settlements_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    foreignKey({ name: "handover_settlements_by_fk", columns: [t.tenantId, t.requestedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("handover_settlements_tenant_id_id_key").on(t.tenantId, t.id),
    unique("handover_settlements_command_key").on(t.tenantId, t.commandKey),
    unique("handover_settlements_approval_key").on(t.tenantId, t.approvalId),
    uniqueIndex("handover_settlements_live_key").on(t.tenantId, t.dispensingId).where(sql`${t.state} in ('pending','posted')`),
    uniqueIndex("handover_settlements_line_key").on(t.tenantId, t.invoiceLineId).where(sql`${t.state} in ('pending','posted')`),
    check("handover_settlements_check", sql`${t.cause} in ('billed_unlinked','never_billed','partial_unit','free_or_lost') and length(btrim(${t.note})) between 10 and 500
      and (${t.cause} <> 'billed_unlinked' or ${t.invoiceLineId} is not null) and (${t.cause} in ('billed_unlinked','partial_unit') or ${t.invoiceLineId} is null)
      and ${t.cost} between 0 and 1000000000000000000 and ${t.state} in ('pending','posted','rejected','cancelled') and (${t.state} = 'pending') = (${t.closedAt} is null)
      and (${t.cause} = 'free_or_lost') = (${t.approvalId} is not null) and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);
