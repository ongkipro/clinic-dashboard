// The official start of the books and the tax figures beside them (0261, P12; rulebook 77, 95, 97). Written only by the 0261 definers; the app role
// reads under RLS and has no other grant. Rows are never deleted.
//
// - ledger_opening_drafts: the opening entry finance prepared; the accountant's approval binds to its digest. The last one counts.
// - tax_turnover_openings: turnover of the book year before this software, one figure with its source. The last one counts.
// - invoice_tax_documents: a bill for which the accountant issued its own tax invoice, left out of the Coretax export; taken back once, with a reason.
import { sql } from "drizzle-orm";
import { bigint, check, date, foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { invoices } from "../../cashier/schema";
import { staff, tenants } from "../../org/schema";

export type OpeningLine = { account: string; branch_id: string | null; amount: number; own: boolean };

export const ledgerOpeningDrafts = pgTable(
  "ledger_opening_drafts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
    tenantId: uuid("tenant_id").notNull(),
    startsOn: date("starts_on").notNull(),
    lines: jsonb("lines").$type<OpeningLine[]>().notNull(),
    digest: text("digest").notNull(),
    sourceNote: text("source_note").notNull(),
    commandKey: text("command_key").notNull(),
    preparedBy: uuid("prepared_by").notNull(),
    preparedAt: timestamp("prepared_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "ledger_opening_drafts_prepared_by_fk", columns: [t.tenantId, t.preparedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("ledger_opening_drafts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("ledger_opening_drafts_command_key").on(t.tenantId, t.commandKey),
    index("ledger_opening_drafts_latest_idx").on(t.tenantId, t.seq.desc()),
    check("ledger_opening_drafts_check", sql`extract(day from ${t.startsOn}) = 1 and jsonb_typeof(${t.lines}) = 'array'
      and ${t.digest} ~ '^[0-9a-f]{64}$' and length(btrim(${t.sourceNote})) between 10 and 500
      and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);

export const taxTurnoverOpenings = pgTable(
  "tax_turnover_openings",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
    tenantId: uuid("tenant_id").notNull(),
    bookYear: integer("book_year").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    sourceNote: text("source_note").notNull(),
    commandKey: text("command_key").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "tax_turnover_openings_recorded_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("tax_turnover_openings_tenant_id_id_key").on(t.tenantId, t.id),
    unique("tax_turnover_openings_command_key").on(t.tenantId, t.commandKey),
    index("tax_turnover_openings_latest_idx").on(t.tenantId, t.bookYear, t.seq.desc()),
    check("tax_turnover_openings_check", sql`${t.bookYear} between 2020 and 2100 and ${t.amount} between 0 and 1000000000000
      and length(btrim(${t.sourceNote})) between 5 and 500 and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);

export const invoiceTaxDocuments = pgTable(
  "invoice_tax_documents",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    invoiceId: uuid("invoice_id").notNull(),
    number: text("number").notNull(),
    issuedOn: date("issued_on").notNull(),
    commandKey: text("command_key").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    removedBy: uuid("removed_by"),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedReason: text("removed_reason"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "invoice_tax_documents_invoice_fk", columns: [t.tenantId, t.invoiceId], foreignColumns: [invoices.tenantId, invoices.id] }).onDelete("restrict"),
    foreignKey({ name: "invoice_tax_documents_recorded_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "invoice_tax_documents_removed_by_fk", columns: [t.tenantId, t.removedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("invoice_tax_documents_tenant_id_id_key").on(t.tenantId, t.id),
    unique("invoice_tax_documents_command_key").on(t.tenantId, t.commandKey),
    uniqueIndex("invoice_tax_documents_live_key").on(t.tenantId, t.invoiceId).where(sql`${t.removedAt} is null`),
    check("invoice_tax_documents_check", sql`${t.number} ~ '^[0-9]{16,17}$' and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and (${t.removedAt} is null) = (${t.removedBy} is null) and (${t.removedAt} is null) = (${t.removedReason} is null)
      and (${t.removedReason} is null or length(btrim(${t.removedReason})) between 5 and 500)`),
  ],
);
