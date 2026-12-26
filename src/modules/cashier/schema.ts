// Cashier module schema (TD-7, DATA-27). T-071 lays the invoice foundation: the header and its lines with the frozen
// price and the tax snapshot (migration 0086). Payments, allocations, receipts and voids are T-072.
//
// - invoices (tenant-ledger, personal): one per sale at a branch; draft → issued → void (void is T-072). The tax state
//   at issue (`is_pkp_at_issue`) is recorded once. A visit's invoice is that visit's patient's; a merged patient is
//   refused (DEC-061).
// - T-072 (Kasir, PR-19, DATA-27, DATA-28; migration 0087): `invoices.number` (INV-<branch code>-YYYYMM-NNNN, set at
//   issue), `void_approval_id` and `voided_at`; receipts (one per Terima, KW-<branch code>-YYYYMM-NNNN, immutable,
//   the rendered body from the tenant's receipt template), payments (one per tender of a Terima, append-only) and
//   payment_allocations (proportional, largest remainder, target an invoice line; append-only). Method, provider,
//   provider account, environment and is_simulated are copied onto every allocation (DATA-28).
// - invoice_lines (tenant-ledger, personal): the frozen VAT-inclusive unit price (the branch price at issue), the
//   quantity and discount, the line total, the tax category and basis snapshot, and the VAT split of the line total
//   after discount (BILL-6, BILL-28): vat_base + vat_amount = line_total. `vat_recognised_*` and the tax-document
//   reference are filled by the tax point (payment or delivery; T-072 onwards).
import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, foreignKey, index, integer, jsonb, pgTable, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { approvals } from "../approvals/schema";
import { clinicalRequests, planItems, procedureConsents } from "../clinical/schema";
import { documentTemplateVersions } from "../documents/schema";
import { catalogItems, catalogVersions, TAX_CATEGORIES } from "../catalog/schema";
import { branches, staff, tenants } from "../org/schema";
import { patients } from "../patients/schema";
import { appointments } from "../scheduling/schema";
import { visits } from "../visits/schema";

export const PATIENT_INVOICE_STATES = ["draft", "issued", "void"] as const;
const inList = (xs: readonly string[]) => sql.raw(xs.map((x) => `'${x}'`).join(","));
const KEY = (c: unknown) => sql`${c} ~ '^[A-Za-z0-9_.:-]{8,128}$'`;
const MONEY = "1000000000000";

export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    soldBranchId: uuid("sold_branch_id").notNull(),
    patientId: uuid("patient_id"),
    visitId: uuid("visit_id"),
    // A Jual Cepat sale (T-072): no visit, products only, each handed over by the pharmacist.
    counter: boolean("counter").notNull().default(false),
    // A consultation fee invoice (T-079, PR-12): one fee line, issued only by the consultation definers; never "ordinary".
    consultation: boolean("consultation").notNull().default(false),
    number: text("number"),
    state: text("state", { enum: PATIENT_INVOICE_STATES }).notNull().default("draft"),
    isPkpAtIssue: boolean("is_pkp_at_issue"),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    issuedBy: uuid("issued_by"),
    issuedAs: text("issued_as"),
    voidApprovalId: uuid("void_approval_id"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    commandKey: text("command_key").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "invoices_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "invoices_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "invoices_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "invoices_issued_by_fk", columns: [t.tenantId, t.issuedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "invoices_created_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("invoices_tenant_id_id_key").on(t.tenantId, t.id),
    unique("invoices_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    unique("invoices_command_key").on(t.tenantId, t.commandKey),
    unique("invoices_number_key").on(t.tenantId, t.number),
    foreignKey({ name: "invoices_void_approval_fk", columns: [t.tenantId, t.voidApprovalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    index("invoices_branch_idx").on(t.tenantId, t.branchId, t.state, t.issuedAt),
    index("invoices_patient_idx").on(t.tenantId, t.patientId, t.issuedAt), // 0364
    index("invoices_visit_idx").on(t.tenantId, t.visitId), // 0186 (HYG-AUDIT-108): the sub-ledger joins a delivery to its visit's invoices
    check("invoices_check", sql`${t.state} in (${inList(PATIENT_INVOICE_STATES)}) and ${KEY(t.commandKey)}
      and ${t.soldBranchId} = ${t.branchId}
      and (${t.visitId} is null or ${t.patientId} is not null) and (not ${t.counter} or ${t.visitId} is null)
      and ((${t.state} = 'draft') = (${t.issuedAt} is null))
      and num_nonnulls(${t.issuedAt}, ${t.issuedBy}, ${t.issuedAs}, ${t.isPkpAtIssue}) in (0, 4)
      and (${t.number} is null or length(${t.number}) between 1 and 40)
      and ((${t.state} = 'void') = (${t.voidedAt} is not null)) and (${t.voidedAt} is null or ${t.voidApprovalId} is not null)`),
    check("invoices_consultation_check", sql`not ${t.consultation} or (${t.visitId} is not null and not ${t.counter})`),
  ],
);

export const invoiceLines = pgTable(
  "invoice_lines",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    invoiceId: uuid("invoice_id").notNull(),
    itemId: uuid("item_id").notNull(),
    catalogVersionId: uuid("catalog_version_id").notNull(),
    quantity: integer("quantity").notNull(),
    unitPrice: bigint("unit_price", { mode: "number" }).notNull(),
    discount: bigint("discount", { mode: "number" }).notNull().default(0),
    lineTotal: bigint("line_total", { mode: "number" }).notNull(),
    taxCategory: text("tax_category", { enum: TAX_CATEGORIES }).notNull(),
    taxBasis: text("tax_basis").notNull(),
    vatBase: bigint("vat_base", { mode: "number" }).notNull(),
    vatAmount: bigint("vat_amount", { mode: "number" }).notNull(),
    // T-074 (PR-15): an addition line names its approved addition plan item (one issued invoice per addition).
    planItemId: uuid("plan_item_id"),
    vatRecognisedAmount: bigint("vat_recognised_amount", { mode: "number" }).notNull().default(0),
    vatRecognisedAt: timestamp("vat_recognised_at", { withTimezone: true }),
    // T-076 (DEC-087): the unpaid remainder cancelled when its package closes (or a stopped addition), the paid value
    // moved to the balance (interrupted treatment; shared ceiling with T-078's refunds), the VAT reversed with it, and
    // the substitution a difference line pays for (FK in migration 0091; the table is in the packages module).
    cancelledAmount: bigint("cancelled_amount", { mode: "number" }).notNull().default(0),
    movedToBalance: bigint("moved_to_balance", { mode: "number" }).notNull().default(0),
    receivableAmount: bigint("receivable_amount", { mode: "number" }).notNull().default(0), // T-078: the delivered remainder converted to a receivable
    vatReversedAmount: bigint("vat_reversed_amount", { mode: "number" }).notNull().default(0),
    vatReversedAt: timestamp("vat_reversed_at", { withTimezone: true }),
    substitutionId: uuid("substitution_id"),
    // T-080 (PR-72, DATA-61): a manual discount — within the role's SET-12 limit applied at issue, or over it requested in
    // Persetujuan (the line stays at full price until approved; the amount lives on the approval).
    discountKind: text("discount_kind"),
    discountApprovalId: uuid("discount_approval_id"),
    taxDocumentRef: text("tax_document_ref"),
    // T-105 G-Q4 S1 (owner 2026-11-19): the visit selection row (product) this line bills, captured at billing; set once at insert
    // on a visit invoice, immutable; never inferred or backfilled (FK in migration 0124: the table is in the pharmacy module).
    selectionItemId: uuid("selection_item_id"),
    // P03 (0232): the visit's waiting medicine (or product with a broken quantity) this line bills; set once by invoice_issue (FK in the migration).
    dispensingId: uuid("dispensing_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    unique("invoice_lines_selection_key").on(t.tenantId, t.invoiceId, t.selectionItemId),
    index("invoice_lines_selection_idx").on(t.tenantId, t.selectionItemId),
    unique("invoice_lines_dispensing_key").on(t.tenantId, t.invoiceId, t.dispensingId),
    index("invoice_lines_dispensing_idx").on(t.tenantId, t.dispensingId),
    foreignKey({ name: "invoice_lines_invoice_fk", columns: [t.tenantId, t.branchId, t.invoiceId], foreignColumns: [invoices.tenantId, invoices.branchId, invoices.id] }).onDelete("restrict"),
    foreignKey({ name: "invoice_lines_item_fk", columns: [t.tenantId, t.itemId], foreignColumns: [catalogItems.tenantId, catalogItems.id] }).onDelete("restrict"),
    foreignKey({ name: "invoice_lines_version_fk", columns: [t.tenantId, t.catalogVersionId], foreignColumns: [catalogVersions.tenantId, catalogVersions.id] }).onDelete("restrict"),
    unique("invoice_lines_tenant_id_id_key").on(t.tenantId, t.id),
    unique("invoice_lines_plan_item_key").on(t.tenantId, t.invoiceId, t.planItemId),
    foreignKey({ name: "invoice_lines_plan_item_fk", columns: [t.tenantId, t.planItemId], foreignColumns: [planItems.tenantId, planItems.id] }).onDelete("restrict"),
    index("invoice_lines_plan_item_idx").on(t.tenantId, t.planItemId),
    index("invoice_lines_invoice_idx").on(t.tenantId, t.invoiceId),
    unique("invoice_lines_substitution_key").on(t.tenantId, t.invoiceId, t.substitutionId),
    index("invoice_lines_substitution_idx").on(t.tenantId, t.substitutionId).where(sql`${t.substitutionId} is not null`),
    foreignKey({ name: "invoice_lines_discount_approval_fk", columns: [t.tenantId, t.discountApprovalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    // T-081 (DATA-61): a promo discount (PR-77) is pre-approved — never an approval, always an amount.
    check("invoice_lines_discount_check", sql`(${t.discountKind} is null or ${t.discountKind} in ('manual','promo'))
      and ((${t.discountKind} is null) = (${t.discount} = 0 and ${t.discountApprovalId} is null))
      and (${t.discountKind} is distinct from 'promo' or ${t.discountApprovalId} is null)`),
    check("invoice_lines_t076_check", sql`${t.cancelledAmount} between 0 and ${t.lineTotal} and ${t.movedToBalance} between 0 and ${t.lineTotal}
      and ${t.cancelledAmount} + ${t.movedToBalance} <= ${t.lineTotal} and ${t.vatReversedAmount} between 0 and ${t.vatRecognisedAmount}
      and ${t.receivableAmount} between 0 and ${t.lineTotal} and ${t.cancelledAmount} + ${t.movedToBalance} + ${t.receivableAmount} <= ${t.lineTotal}
      and ((${t.vatReversedAmount} > 0) = (${t.vatReversedAt} is not null))`),
    check("invoice_lines_amounts_check", sql`${t.quantity} between 1 and 10000
      and ${t.unitPrice} between 0 and ${sql.raw(MONEY)}
      and ${t.discount} between 0 and ${t.unitPrice} * ${t.quantity}
      and ${t.lineTotal} = ${t.unitPrice} * ${t.quantity} - ${t.discount}
      and ${t.vatBase} >= 0 and ${t.vatAmount} >= 0 and ${t.vatBase} + ${t.vatAmount} = ${t.lineTotal}`),
    check("invoice_lines_tax_check", sql`${t.taxCategory} in (${inList(TAX_CATEGORIES)})
      and (${t.taxCategory} not in ('exempt_medical','non_object') or ${t.vatAmount} = 0)
      and length(btrim(${t.taxBasis})) between 1 and 500
      and ${t.vatRecognisedAmount} between 0 and ${t.vatAmount}
      and (${t.vatRecognisedAmount} > 0) = (${t.vatRecognisedAt} is not null)
      and (${t.taxDocumentRef} is null or length(${t.taxDocumentRef}) between 1 and 80)`),
  ],
);

// T-072. A Terima: one receipt, its 1–6 tenders (payments, seq), their allocations to invoice lines.
// HYG-AUDIT-35 (migration 0161): qris_manual — a static QRIS sticker confirmed in the merchant app, recorded with its reference.
export const PATIENT_PAYMENT_METHODS = ["cash", "edc", "transfer", "qris", "qris_manual", "va", "payment_link", "balance", "paylater", "voucher"] as const; // voucher: 0529
export const PAYMENT_ENVIRONMENTS = ["production", "staging", "demo", "local"] as const;

export const receipts = pgTable(
  "receipts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    invoiceId: uuid("invoice_id"), // T-076: null for an Isi Saldo receipt (balance_top_ups)
    number: text("number").notNull(),
    total: bigint("total", { mode: "number" }).notNull(),
    body: text("body").notNull(),
    paper: text("paper").notNull(),
    templateVersionId: uuid("template_version_id"),
    isSimulated: boolean("is_simulated").notNull().default(false),
    commandKey: text("command_key").notNull(),
    issuedBy: uuid("issued_by").notNull(),
    issuedAs: text("issued_as").notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "receipts_invoice_fk", columns: [t.tenantId, t.branchId, t.invoiceId], foreignColumns: [invoices.tenantId, invoices.branchId, invoices.id] }).onDelete("restrict"),
    foreignKey({ name: "receipts_template_fk", columns: [t.tenantId, t.templateVersionId], foreignColumns: [documentTemplateVersions.tenantId, documentTemplateVersions.id] }).onDelete("restrict"),
    foreignKey({ name: "receipts_issued_by_fk", columns: [t.tenantId, t.issuedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("receipts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("receipts_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    unique("receipts_number_key").on(t.tenantId, t.number),
    unique("receipts_command_key").on(t.tenantId, t.commandKey),
    index("receipts_invoice_idx").on(t.tenantId, t.invoiceId),
    check("receipts_check", sql`${KEY(t.commandKey)} and length(${t.number}) between 1 and 40 and ${t.total} between 1 and ${sql.raw(MONEY)}
      and length(${t.body}) between 10 and 40000 and ${t.paper} in ('a4','80mm','58mm') and ${t.issuedAs} in ('owner','manager','fo_cashier','finance')`),
  ],
);

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    receiptId: uuid("receipt_id").notNull(),
    seq: smallint("seq").notNull(),
    invoiceId: uuid("invoice_id"), // T-076: null for an Isi Saldo payment (balance_top_ups)
    patientId: uuid("patient_id"),
    method: text("method", { enum: PATIENT_PAYMENT_METHODS }).notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    cashTendered: bigint("cash_tendered", { mode: "number" }),
    changeGiven: bigint("change_given", { mode: "number" }),
    details: jsonb("details"),
    provider: text("provider"),
    providerAccount: text("provider_account"),
    environment: text("environment", { enum: PAYMENT_ENVIRONMENTS }).notNull(),
    isSimulated: boolean("is_simulated").notNull().default(false),
    // T-073 (DATA-51 chain charge → webhook event → payment): a port payment names its charge and the event that
    // settled it (a status poll has no event). Composite FKs are added in migration 0088 (the tables are later).
    chargeId: uuid("charge_id"),
    webhookEventId: uuid("webhook_event_id"),
    // T-085 (DATA-72): the receiver's open shift, stamped by the payments_shift trigger; FK added in migration 0101 (cash_shifts is later).
    shiftId: uuid("shift_id"),
    receivedBy: uuid("received_by").notNull(),
    receivedAs: text("received_as").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    reversesPaymentId: uuid("reverses_payment_id"), // 0490: this row takes that payment back (amount below zero, seq + 6)
    referenceUse: smallint("reference_use").notNull().default(1), // 0490: 2 when the reference of a cancelled payment pays again
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "payments_reverses_fk", columns: [t.tenantId, t.branchId, t.reversesPaymentId], foreignColumns: [t.tenantId, t.branchId, t.id] }).onDelete("restrict"),
    uniqueIndex("payments_reverses_key").on(t.tenantId, t.reversesPaymentId).where(sql`${t.reversesPaymentId} is not null`),
    foreignKey({ name: "payments_receipt_fk", columns: [t.tenantId, t.branchId, t.receiptId], foreignColumns: [receipts.tenantId, receipts.branchId, receipts.id] }).onDelete("restrict"),
    foreignKey({ name: "payments_invoice_fk", columns: [t.tenantId, t.branchId, t.invoiceId], foreignColumns: [invoices.tenantId, invoices.branchId, invoices.id] }).onDelete("restrict"),
    foreignKey({ name: "payments_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "payments_received_by_fk", columns: [t.tenantId, t.receivedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("payments_tenant_id_id_key").on(t.tenantId, t.id),
    unique("payments_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    unique("payments_receipt_seq_key").on(t.tenantId, t.receiptId, t.seq),
    index("payments_invoice_idx").on(t.tenantId, t.invoiceId),
    index("payments_received_idx").on(t.tenantId, t.receivedAt), // 0187 (HYG-AUDIT-109)
    check("payments_check", sql`(${t.seq} between 1 and 6 or ${t.reversesPaymentId} is not null and ${t.seq} between 7 and 12) and ${t.method} in (${inList(PATIENT_PAYMENT_METHODS)}) and ${t.environment} in (${inList(PAYMENT_ENVIRONMENTS)})
      and case when ${t.reversesPaymentId} is null then ${t.amount} between 1 and ${sql.raw(MONEY)} and (${t.method} = 'cash') = (${t.cashTendered} is not null)
        else ${t.amount} between ${sql.raw("-" + MONEY)} and -1 and ${t.seq} >= 7 and ${t.cashTendered} is null and ${t.details} is null and ${t.chargeId} is null and not ${t.isSimulated} end
      and ${t.referenceUse} between 1 and 1000 and num_nonnulls(${t.cashTendered}, ${t.changeGiven}) in (0, 2)
      and (${t.cashTendered} is null or ${t.cashTendered} between ${t.amount} and ${sql.raw(MONEY)} and ${t.changeGiven} = ${t.cashTendered} - ${t.amount})
      and (${t.details} is null or jsonb_typeof(${t.details}) = 'object')
      and (${t.provider} is null or length(${t.provider}) between 1 and 40) and (${t.providerAccount} is null or length(${t.providerAccount}) between 1 and 80)
      and ${t.receivedAs} in ('owner','manager','fo_cashier','finance')`),
    // HYG-AUDIT-35 (0161): a manual QRIS payment carries only its reference (RRN / transaction id), which pays once per tenant.
    check("payments_qris_manual_check", sql`${t.method} <> 'qris_manual' or ${t.reversesPaymentId} is not null
      or coalesce(${t.details} ->> 'reference', '') ~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$' and coalesce(${t.details} - 'reference' = '{}'::jsonb, false)
         and ${t.chargeId} is null and not ${t.isSimulated}`),
    uniqueIndex("payments_qris_manual_reference_key").on(t.tenantId, sql`upper(${t.details} ->> 'reference')`, t.referenceUse).where(sql`${t.method} = 'qris_manual' and ${t.reversesPaymentId} is null`),
    // q-market-3, 4 (tender_details): a card instalment only on a credit card in the EDC; a paylater names its provider and a reference that pays once.
    check("payments_paylater_check", sql`${t.method} <> 'paylater' or ${t.reversesPaymentId} is not null or length(coalesce(${t.details} ->> 'provider', '')) between 2 and 40
      and coalesce(${t.details} ->> 'reference', '') ~ '^[A-Za-z0-9][A-Za-z0-9_./-]{3,59}$' and coalesce(${t.details} - 'provider' - 'reference' = '{}'::jsonb, false)
      and ${t.chargeId} is null and not ${t.isSimulated}`),
    // MF-6 (0529): a voucher of a platform names the platform and its code, which pays once.
    check("payments_voucher_check", sql`${t.method} <> 'voucher' or ${t.reversesPaymentId} is not null or length(coalesce(${t.details} ->> 'provider', '')) between 2 and 30
      and coalesce(${t.details} ->> 'reference', '') ~ '^[A-Za-z0-9][A-Za-z0-9_./-]{3,59}$' and coalesce(${t.details} - 'provider' - 'reference' = '{}'::jsonb, false)
      and ${t.chargeId} is null and not ${t.isSimulated}`),
    uniqueIndex("payments_voucher_reference_key").on(t.tenantId, sql`upper(${t.details} ->> 'provider')`, sql`upper(${t.details} ->> 'reference')`, t.referenceUse).where(sql`${t.method} = 'voucher' and ${t.reversesPaymentId} is null`),
    check("payments_instalment_check", sql`not coalesce(${t.details} ? 'instalment_months', false)
      or ${t.method} = 'edc' and coalesce(${t.details} ->> 'instalment_months', '') ~ '^[1-9][0-9]?$' and coalesce(${t.details} ->> 'card_type', '') = 'Kredit'`),
    uniqueIndex("payments_paylater_reference_key").on(t.tenantId, sql`upper(${t.details} ->> 'provider')`, sql`upper(${t.details} ->> 'reference')`, t.referenceUse).where(sql`${t.method} = 'paylater' and ${t.reversesPaymentId} is null`),
  ],
);

export const paymentAllocations = pgTable(
  "payment_allocations",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    paymentId: uuid("payment_id").notNull(),
    invoiceLineId: uuid("invoice_line_id"),
    topUpId: uuid("top_up_id"), // T-076: the balance top-up target (DATA-28); FK in migration 0091
    bookingDepositId: uuid("booking_deposit_id"), // T-077: the booking deposit target (DATA-28); FK in migration 0093
    receivableId: uuid("receivable_id"), // T-078: the receivable target (DATA-28 complete); FK in migration 0094
    amount: bigint("amount", { mode: "number" }).notNull(),
    vatPortion: bigint("vat_portion", { mode: "number" }).notNull().default(0),
    method: text("method", { enum: PATIENT_PAYMENT_METHODS }).notNull(),
    provider: text("provider"),
    providerAccount: text("provider_account"),
    environment: text("environment", { enum: PAYMENT_ENVIRONMENTS }).notNull(),
    isSimulated: boolean("is_simulated").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "payment_allocations_payment_fk", columns: [t.tenantId, t.branchId, t.paymentId], foreignColumns: [payments.tenantId, payments.branchId, payments.id] }).onDelete("restrict"),
    foreignKey({ name: "payment_allocations_line_fk", columns: [t.tenantId, t.invoiceLineId], foreignColumns: [invoiceLines.tenantId, invoiceLines.id] }).onDelete("restrict"),
    unique("payment_allocations_tenant_id_id_key").on(t.tenantId, t.id),
    unique("payment_allocations_payment_line_key").on(t.tenantId, t.paymentId, t.invoiceLineId),
    index("payment_allocations_line_idx").on(t.tenantId, t.invoiceLineId),
    index("payment_allocations_created_idx").on(t.tenantId, t.createdAt), // 0187 (HYG-AUDIT-109)
    // Exactly one target (DATA-28): the invoice line now; package, booking deposit, balance top-up and receivable
    // targets arrive with their tasks (T-076, T-077, T-075, T-078) and join this count.
    check("payment_allocations_check", sql`num_nonnulls(${t.invoiceLineId}, ${t.topUpId}, ${t.bookingDepositId}, ${t.receivableId}) = 1
      and (${t.amount} between 1 and ${sql.raw(MONEY)} and ${t.vatPortion} between 0 and ${t.amount}
        or ${t.amount} between ${sql.raw("-" + MONEY)} and -1 and ${t.vatPortion} between ${t.amount} and 0 and ${t.invoiceLineId} is not null) and ${t.method} in (${inList(PATIENT_PAYMENT_METHODS)}) and ${t.environment} in (${inList(PAYMENT_ENVIRONMENTS)})`),
  ],
);

// T-074 (PR-15, BILL-22, B-18; migration 0089): the release of an approved addition before payment by FO/cashier or a
// manager, with the staff accountable for collecting, the authorizing clinician and the patient agreement in force at
// release (so the cashier's record needs no clinical read). One per addition; insert-only.
export const additionReleases = pgTable(
  "addition_releases",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    visitId: uuid("visit_id").notNull(),
    planItemId: uuid("plan_item_id").notNull(),
    requestId: uuid("request_id").notNull(),
    authorizedBy: uuid("authorized_by").notNull(),
    consentId: uuid("consent_id").notNull(),
    collectorStaffId: uuid("collector_staff_id").notNull(),
    releasedBy: uuid("released_by").notNull(),
    releasedAs: text("released_as").notNull(),
    releasedAt: timestamp("released_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    commandKey: text("command_key").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "addition_releases_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "addition_releases_plan_item_fk", columns: [t.tenantId, t.planItemId], foreignColumns: [planItems.tenantId, planItems.id] }).onDelete("restrict"),
    foreignKey({ name: "addition_releases_request_fk", columns: [t.tenantId, t.requestId], foreignColumns: [clinicalRequests.tenantId, clinicalRequests.id] }).onDelete("restrict"),
    foreignKey({ name: "addition_releases_consent_fk", columns: [t.tenantId, t.consentId], foreignColumns: [procedureConsents.tenantId, procedureConsents.id] }).onDelete("restrict"),
    foreignKey({ name: "addition_releases_authorized_by_fk", columns: [t.tenantId, t.authorizedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "addition_releases_collector_fk", columns: [t.tenantId, t.collectorStaffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "addition_releases_released_by_fk", columns: [t.tenantId, t.releasedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("addition_releases_tenant_id_id_key").on(t.tenantId, t.id),
    unique("addition_releases_plan_item_key").on(t.tenantId, t.planItemId),
    unique("addition_releases_command_key").on(t.tenantId, t.commandKey),
    index("addition_releases_visit_idx").on(t.tenantId, t.visitId),
    check("addition_releases_check", sql`${t.releasedAs} in ('fo_cashier','manager') and ${KEY(t.commandKey)}`),
  ],
);

// T-077 (PR-22, BILL-13, B-05, DATA-31; migration 0093; DEC-089): the booking DP. Received at the Kasir as a KW receipt and
// one payment with no invoice (the T-076 top-up pattern), allocated to the deposit. One per appointment. Decided once:
// applied to the visit's line on arrival, moved to balance (a patient change at or before the cutoff, or a clinic
// cancellation), forfeited (a later patient change or a no-show) or refunded in cash (a clinic cancellation, scenario 17).
// The cutoff is SET-10 batas_ubah, snapshotted at receipt. VAT (PKP, taxable item) is recognised at receipt and reversed
// on a move or a refund; on apply it moves to the line.
export const DEPOSIT_STATES = ["held", "applied", "moved_to_balance", "forfeited", "refunded", "opening_reversed"] as const;
export const DEPOSIT_METHODS = ["cash", "edc", "transfer", "balance", "qris_manual"] as const; // balance: 0249; qris_manual: 0277
export const bookingDeposits = pgTable(
  "booking_deposits",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    appointmentId: uuid("appointment_id"),
    patientId: uuid("patient_id").notNull(),
    catalogVersionId: uuid("catalog_version_id"),
    receiptId: uuid("receipt_id"),
    isOpening: boolean("is_opening").notNull().default(false),
    openingBatchId: uuid("opening_batch_id"),
    method: text("method", { enum: DEPOSIT_METHODS }).notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    taxCategory: text("tax_category", { enum: TAX_CATEGORIES }).notNull(),
    isPkpAtReceipt: boolean("is_pkp_at_receipt").notNull(),
    vatBase: bigint("vat_base", { mode: "number" }).notNull(),
    vatAmount: bigint("vat_amount", { mode: "number" }).notNull(),
    vatRecognisedAmount: bigint("vat_recognised_amount", { mode: "number" }).notNull().default(0),
    cutoffHours: smallint("cutoff_hours").notNull(),
    forfeits: boolean("forfeits").notNull().default(true), // P08 (0277): false = the terms of this DP have no forfeit
    state: text("state", { enum: DEPOSIT_STATES }).notNull().default("held"),
    appliedLineId: uuid("applied_line_id"),
    decisionCode: text("decision_code"),
    refundMethod: text("refund_method"),
    refundDetails: jsonb("refund_details"),
    shiftId: uuid("shift_id"), // T-085: the payer's shift of a clinic DP refund in cash (stamped; FK in migration 0101)
    decidedBy: uuid("decided_by"),
    decidedAs: text("decided_as"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"), // P07 (0262): why the owner or the manager decided against the ordinary rule
    commandKey: text("command_key").notNull(),
    receivedBy: uuid("received_by").notNull(),
    receivedAs: text("received_as").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "booking_deposits_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "booking_deposits_appointment_fk", columns: [t.tenantId, t.branchId, t.appointmentId], foreignColumns: [appointments.tenantId, appointments.branchId, appointments.id] }).onDelete("restrict"),
    foreignKey({ name: "booking_deposits_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "booking_deposits_version_fk", columns: [t.tenantId, t.catalogVersionId], foreignColumns: [catalogVersions.tenantId, catalogVersions.id] }).onDelete("restrict"),
    foreignKey({ name: "booking_deposits_receipt_fk", columns: [t.tenantId, t.receiptId], foreignColumns: [receipts.tenantId, receipts.id] }).onDelete("restrict"),
    foreignKey({ name: "booking_deposits_line_fk", columns: [t.tenantId, t.appliedLineId], foreignColumns: [invoiceLines.tenantId, invoiceLines.id] }).onDelete("restrict"),
    foreignKey({ name: "booking_deposits_received_by_fk", columns: [t.tenantId, t.receivedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "booking_deposits_decided_by_fk", columns: [t.tenantId, t.decidedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("booking_deposits_tenant_id_id_key").on(t.tenantId, t.id),
    unique("booking_deposits_appointment_key").on(t.tenantId, t.appointmentId),
    unique("booking_deposits_receipt_key").on(t.tenantId, t.receiptId),
    unique("booking_deposits_line_key").on(t.tenantId, t.appliedLineId),
    unique("booking_deposits_command_key").on(t.tenantId, t.commandKey),
    index("booking_deposits_patient_idx").on(t.tenantId, t.patientId),
    check("booking_deposits_note_check", sql`${t.decisionNote} is null or length(btrim(${t.decisionNote})) between 3 and 500`),
    check("booking_deposits_check", sql`${t.amount} between 1 and ${sql.raw(MONEY)} and ${KEY(t.commandKey)}
      and ${t.method} in (${inList(DEPOSIT_METHODS)}) and ${t.state} in (${inList(DEPOSIT_STATES)}) and ${t.taxCategory} in (${inList(TAX_CATEGORIES)})
      and ${t.vatBase} >= 0 and ${t.vatAmount} >= 0 and ${t.vatBase} + ${t.vatAmount} = ${t.amount} and (${t.isPkpAtReceipt} or ${t.vatAmount} = 0)
      and ${t.vatRecognisedAmount} between 0 and ${t.vatAmount} and ${t.cutoffHours} between 0 and 72
      and ${t.receivedAs} in ('owner','manager','fo_cashier','finance')
      and ((${t.state} = 'held') = (${t.decidedAt} is null)) and ((${t.state} = 'held') = (${t.decidedBy} is null))
      and ((${t.state} = 'applied') = (${t.appliedLineId} is not null))
      and ((${t.state} = 'refunded') = (${t.refundMethod} is not null)) and (${t.refundMethod} is null or ${t.refundMethod} in ('cash','edc','transfer'))
      and (${t.refundDetails} is null or ${t.refundMethod} in ('edc','transfer') and jsonb_typeof(${t.refundDetails}) = 'object')
      and (${t.state} = 'held' or ${t.decisionCode} ~ '^[a-z][a-z_]{2,40}$')
      and (${t.decidedAs} is null or ${t.decidedAs} in ('owner','admin_pusat','manager','fo_cashier','central_cs','finance','doctor'))
      and ((not ${t.isOpening} and ${t.appointmentId} is not null and ${t.catalogVersionId} is not null and ${t.receiptId} is not null and ${t.openingBatchId} is null and ${t.state} <> 'opening_reversed')
        or (${t.isOpening} and ${t.receiptId} is null and ${t.openingBatchId} is not null))`),
  ],
);

// T-078 (PR-21, PR-37, PR-15, BILL-12, BILL-22, BILL-23, B-04, B-14, B-18, DATA-32/33/61; migration 0094; DEC-090).
// Refunds take invoice-line sources only (DEC-090 (1)): to balance by default (paid at once), or in cash as the approved
// exception (requested → approved → paid). Receivables hold a visit's delivered unpaid remainder; collections are KW receipts
// with a payment and no invoice; a write-off closes the open amount (owner alone, or requested and owner-approved).
export const REFUND_STATES = ["requested", "approved", "paid", "failed"] as const;
export const refunds = pgTable(
  "refunds",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    invoiceId: uuid("invoice_id"), // null: the balance itself is paid out (kind balance, P02)
    invoiceLineId: uuid("invoice_line_id"),
    amount: bigint("amount", { mode: "number" }).notNull(),
    destination: text("destination", { enum: ["balance", "cash"] }).notNull(),
    state: text("state", { enum: REFUND_STATES }).notNull(),
    delivered: boolean("delivered").notNull(),
    vatReversed: bigint("vat_reversed", { mode: "number" }).notNull().default(0),
    returnedQuantity: integer("returned_quantity"),
    reason: text("reason").notNull(),
    approvalId: uuid("approval_id"),
    balanceEntryId: uuid("balance_entry_id"),
    cashEntryId: uuid("cash_entry_id"),
    paidMethod: text("paid_method"),
    paidDetails: jsonb("paid_details"),
    shiftId: uuid("shift_id"), // T-085: the payer's shift of a cash refund paid in cash (stamped; FK in migration 0101)
    failureCode: text("failure_code"),
    requestedBy: uuid("requested_by").notNull(),
    requestedAs: text("requested_as").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    paidBy: uuid("paid_by"),
    paidAs: text("paid_as"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    commandKey: text("command_key").notNull(),
    payKey: text("pay_key"),
    // P05 (0249): null on a refund written before it, which keeps its rules
    cause: text("cause", { enum: ["clinic", "doctor", "patient"] }),
    kind: text("kind", { enum: ["undelivered", "returned", "goodwill", "harm", "balance"] }),
    complaintId: uuid("complaint_id"), // FK in 0249
    patientAgreed: boolean("patient_agreed"),
    goodsLeft: boolean("goods_left"),
    paidCash: bigint("paid_cash", { mode: "number" }),
    byPaylater: boolean("by_paylater"), // 0336
    withdrawnBy: uuid("withdrawn_by"), // 0573; null on one withdrawn before it
    withdrawnAs: text("withdrawn_as"),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    // 0633, written by the trigger refunds_unused when a refund of something given is paid: the part (and its VAT) still held for units not given; null before it
    unusedAmount: bigint("unused_amount", { mode: "number" }),
    unusedVat: bigint("unused_vat", { mode: "number" }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    check("refunds_unused_check", sql`(${t.unusedAmount} is null) = (${t.unusedVat} is null) and (${t.unusedAmount} is null or ${t.delivered} and ${t.state} = 'paid'
      and ${t.unusedAmount} between 0 and ${t.amount} and ${t.unusedVat} between 0 and least(${t.unusedAmount}, ${t.vatReversed}) and ${t.vatReversed} - ${t.unusedVat} <= ${t.amount} - ${t.unusedAmount})`),
    foreignKey({ name: "refunds_withdrawn_by_fk", columns: [t.tenantId, t.withdrawnBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    check("refunds_withdrawn_check", sql`(${t.withdrawnBy} is null) = (${t.withdrawnAt} is null) and (${t.withdrawnBy} is null) = (${t.withdrawnAs} is null)
      and (${t.withdrawnBy} is null or ${t.failureCode} = 'withdrawn') and (${t.withdrawnAs} is null or ${t.withdrawnAs} in ('owner','manager','fo_cashier','finance'))`),
    index("refunds_open_idx").on(t.tenantId, t.branchId, t.requestedAt).where(sql`${t.state} in ('requested','approved')`),
    index("refunds_requested_idx").on(t.tenantId, t.requestedAt.desc()),
    foreignKey({ name: "refunds_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "refunds_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "refunds_invoice_fk", columns: [t.tenantId, t.branchId, t.invoiceId], foreignColumns: [invoices.tenantId, invoices.branchId, invoices.id] }).onDelete("restrict"),
    foreignKey({ name: "refunds_line_fk", columns: [t.tenantId, t.invoiceLineId], foreignColumns: [invoiceLines.tenantId, invoiceLines.id] }).onDelete("restrict"),
    foreignKey({ name: "refunds_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    foreignKey({ name: "refunds_requested_by_fk", columns: [t.tenantId, t.requestedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "refunds_paid_by_fk", columns: [t.tenantId, t.paidBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("refunds_tenant_id_id_key").on(t.tenantId, t.id),
    unique("refunds_command_key").on(t.tenantId, t.commandKey),
    unique("refunds_pay_key").on(t.tenantId, t.payKey),
    unique("refunds_approval_key").on(t.tenantId, t.approvalId),
    index("refunds_line_idx").on(t.tenantId, t.invoiceLineId),
    index("refunds_patient_idx").on(t.tenantId, t.patientId),
    check("refunds_check", sql`${t.amount} between 1 and ${sql.raw(MONEY)} and ${KEY(t.commandKey)} and (${t.payKey} is null or ${KEY(t.payKey)})
      and ${t.destination} in ('balance','cash') and ${t.state} in (${inList(REFUND_STATES)}) and ${t.vatReversed} between 0 and ${t.amount}
      and (${t.returnedQuantity} is null or ${t.returnedQuantity} between 1 and 10000)
      and length(btrim(${t.reason})) between 3 and 500 and ${t.requestedAs} in ('owner','manager','fo_cashier','finance')
      and (${t.cause} is null or ${t.cause} in ('clinic','doctor','patient')) and (${t.cause} is null) = (${t.kind} is null)
      and (${t.kind} is null or ${t.kind} in ('undelivered','returned','goodwill','harm','balance'))
      and coalesce(${t.kind} = 'harm', false) = (${t.complaintId} is not null)
      and coalesce(${t.kind} = 'balance', false) = (${t.invoiceLineId} is null) and (${t.invoiceId} is null) = (${t.invoiceLineId} is null)
      and (${t.kind} is distinct from 'balance' or ${t.destination} = 'cash' and ${t.returnedQuantity} is null and not ${t.delivered} and ${t.vatReversed} = 0)
      and (${t.goodsLeft} is null or ${t.returnedQuantity} is not null)
      and (${t.destination} = 'balance' or ${t.approvalId} is not null) and (${t.approvalId} is not null or ${t.state} = 'paid') and (${t.destination} = 'cash' or ${t.state} <> 'approved')
      and (${t.cause} is not null or (${t.destination} = 'cash') = (${t.approvalId} is not null))
      and (${t.state} = 'paid') = (${t.paidAt} is not null) and (${t.state} = 'paid' and ${t.kind} is distinct from 'balance') = (${t.balanceEntryId} is not null)
      and (${t.state} = 'paid' and ${t.destination} = 'cash') = (${t.cashEntryId} is not null)
      and (${t.state} = 'paid' and ${t.destination} = 'cash') = (${t.paidMethod} is not null)
      and (${t.paidMethod} is null or ${t.paidMethod} in ('cash','transfer') or ${t.paidMethod} = 'split' and ${t.cause} is not null)
      and (${t.cause} is not null and ${t.paidMethod} is not null) = (${t.paidCash} is not null)
      and (${t.paidCash} is null or ${t.paidCash} between 0 and ${t.amount} and (${t.paidMethod} = 'transfer') = (${t.paidCash} = 0))
      and (${t.paidDetails} is null or ${t.paidMethod} in ('transfer','split') and jsonb_typeof(${t.paidDetails}) = 'object')
      and (${t.state} = 'failed') = (${t.failureCode} is not null) and (${t.failureCode} is null or ${t.failureCode} ~ '^[a-z_]{3,40}$')
      and (${t.paidAs} is null or ${t.paidAs} in ('owner','manager','fo_cashier','finance'))`),
  ],
);

// P05 (0249, 0252): the bank account a refund is transferred to; the name and the number leave the row once the refund is paid or not going to be.
export const refundAccounts = pgTable(
  "refund_accounts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    refundId: uuid("refund_id").notNull(),
    bank: text("bank").notNull(),
    holder: text("holder"),
    number: text("number"),
    last4: text("last4").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAs: text("recorded_as").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    clearedAt: timestamp("cleared_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "refund_accounts_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "refund_accounts_refund_fk", columns: [t.tenantId, t.refundId], foreignColumns: [refunds.tenantId, refunds.id] }).onDelete("restrict"),
    foreignKey({ name: "refund_accounts_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("refund_accounts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("refund_accounts_refund_key").on(t.tenantId, t.refundId),
    check("refund_accounts_check", sql`length(btrim(${t.bank})) between 2 and 60 and (${t.holder} is null or length(btrim(${t.holder})) between 2 and 100)
      and (${t.number} is null or ${t.number} ~ '^[0-9]{5,30}$') and ${t.last4} ~ '^[0-9]{4}$'
      and (${t.number} is null) = (${t.clearedAt} is not null) and (${t.holder} is null) = (${t.number} is null)
      and ${t.recordedAs} in ('owner','manager','fo_cashier','finance')`),
  ],
);
// P05 (0249): an item taken off an issued, part-paid bill. Written once by invoice_line_take_off.
export const invoiceLineTakeOffs = pgTable(
  "invoice_line_take_offs",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    invoiceId: uuid("invoice_id").notNull(),
    invoiceLineId: uuid("invoice_line_id").notNull(),
    quantity: integer("quantity").notNull(),
    cancelledAmount: bigint("cancelled_amount", { mode: "number" }).notNull(),
    movedAmount: bigint("moved_amount", { mode: "number" }).notNull(),
    coveredAmount: bigint("covered_amount", { mode: "number" }).notNull(),
    refundId: uuid("refund_id"),
    payoutId: uuid("payout_id"),
    receiptId: uuid("receipt_id"),
    cause: text("cause", { enum: ["clinic", "doctor", "patient"] }).notNull(),
    reason: text("reason").notNull(),
    commandKey: text("command_key").notNull(),
    takenBy: uuid("taken_by").notNull(),
    takenAs: text("taken_as").notNull(),
    takenAt: timestamp("taken_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "invoice_line_take_offs_invoice_fk", columns: [t.tenantId, t.branchId, t.invoiceId], foreignColumns: [invoices.tenantId, invoices.branchId, invoices.id] }).onDelete("restrict"),
    foreignKey({ name: "invoice_line_take_offs_line_fk", columns: [t.tenantId, t.invoiceLineId], foreignColumns: [invoiceLines.tenantId, invoiceLines.id] }).onDelete("restrict"),
    foreignKey({ name: "invoice_line_take_offs_refund_fk", columns: [t.tenantId, t.refundId], foreignColumns: [refunds.tenantId, refunds.id] }).onDelete("restrict"),
    foreignKey({ name: "invoice_line_take_offs_payout_fk", columns: [t.tenantId, t.payoutId], foreignColumns: [refunds.tenantId, refunds.id] }).onDelete("restrict"),
    foreignKey({ name: "invoice_line_take_offs_receipt_fk", columns: [t.tenantId, t.receiptId], foreignColumns: [receipts.tenantId, receipts.id] }).onDelete("restrict"),
    foreignKey({ name: "invoice_line_take_offs_by_fk", columns: [t.tenantId, t.takenBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("invoice_line_take_offs_tenant_id_id_key").on(t.tenantId, t.id),
    unique("invoice_line_take_offs_command_key").on(t.tenantId, t.commandKey),
    index("invoice_line_take_offs_line_idx").on(t.tenantId, t.invoiceLineId),
    index("invoice_line_take_offs_at_idx").on(t.tenantId, t.takenAt),
    index("invoice_line_take_offs_refund_idx").on(t.tenantId, t.refundId).where(sql`${t.refundId} is not null`),
    check("invoice_line_take_offs_check", sql`${t.quantity} between 1 and 10000 and ${t.cancelledAmount} >= 1 and ${t.movedAmount} >= 0
      and ${t.coveredAmount} between 0 and ${t.movedAmount}
      and (${t.movedAmount} > 0) = (${t.refundId} is not null) and (${t.coveredAmount} > 0) = (${t.receiptId} is not null)
      and ${t.cause} in ('clinic','doctor','patient') and length(btrim(${t.reason})) between 3 and 500
      and ${KEY(t.commandKey)} and ${t.takenAs} in ('owner','manager','fo_cashier','finance')`),
  ],
);

// P06 (0259): why a line was discounted by hand; written once with the line by invoice_issue. A touch-up names the paid line it repeats.
export const DISCOUNT_REASONS = ["touch_up", "hadiah", "staf", "layanan", "setia", "janji_harga", "lain", "konten"] as const;
// P09 (0284): a line charged at the old price of a list that still hangs in the clinic; written once with the line by invoice_issue.
export const lineListedPrices = pgTable(
  "line_listed_prices",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    invoiceLineId: uuid("invoice_line_id").notNull(),
    listedPrice: bigint("listed_price", { mode: "number" }).notNull(),
    systemPrice: bigint("system_price", { mode: "number" }).notNull(), // what the line would have cost
    note: text("note").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "line_listed_prices_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "line_listed_prices_line_fk", columns: [t.tenantId, t.invoiceLineId], foreignColumns: [invoiceLines.tenantId, invoiceLines.id] }).onDelete("restrict"),
    foreignKey({ name: "line_listed_prices_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("line_listed_prices_tenant_id_id_key").on(t.tenantId, t.id),
    unique("line_listed_prices_line_key").on(t.tenantId, t.invoiceLineId),
    check("line_listed_prices_check", sql`${t.listedPrice} >= 1 and ${t.listedPrice} < ${t.systemPrice}
      and length(btrim(${t.note})) between 3 and 200 and ${t.createdAs} in ('owner','manager','fo_cashier','finance')`),
  ],
);

export const lineDiscountReasons = pgTable(
  "line_discount_reasons",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    invoiceLineId: uuid("invoice_line_id").notNull(),
    reason: text("reason", { enum: DISCOUNT_REASONS }).notNull(),
    note: text("note"),
    originalLineId: uuid("original_line_id"),
    waivesFee: boolean("waives_fee").notNull().default(false),
    promoId: uuid("promo_id"), // konten: the promo code of that person (FK promo_codes, 0501; declared there, the promo module imports this one)
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "line_discount_reasons_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "line_discount_reasons_line_fk", columns: [t.tenantId, t.invoiceLineId], foreignColumns: [invoiceLines.tenantId, invoiceLines.id] }).onDelete("restrict"),
    foreignKey({ name: "line_discount_reasons_original_fk", columns: [t.tenantId, t.originalLineId], foreignColumns: [invoiceLines.tenantId, invoiceLines.id] }).onDelete("restrict"),
    foreignKey({ name: "line_discount_reasons_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("line_discount_reasons_tenant_id_id_key").on(t.tenantId, t.id),
    unique("line_discount_reasons_line_key").on(t.tenantId, t.invoiceLineId),
    index("line_discount_reasons_promo_idx").on(t.tenantId, t.promoId).where(sql`${t.promoId} is not null`),
    index("line_discount_reasons_original_idx").on(t.tenantId, t.originalLineId).where(sql`${t.originalLineId} is not null`),
    check("line_discount_reasons_check", sql`${t.reason} in (${inList(DISCOUNT_REASONS)})
      and (${t.reason} = 'touch_up') = (${t.originalLineId} is not null) and ${t.originalLineId} is distinct from ${t.invoiceLineId}
      and (${t.note} is null or length(btrim(${t.note})) between 3 and 200) and (${t.reason} <> 'lain' or ${t.note} is not null)
      and (not ${t.waivesFee} or ${t.reason} in ('hadiah','staf','konten')) and (${t.promoId} is null or ${t.reason} = 'konten') and ${t.createdAs} in ('owner','manager','fo_cashier','finance')`),
  ],
);

// P07 (rulebook 2 to 4 and 8; migration 0262). A claim: a DP the clinic owes back, because the clinic or the doctor stopped or moved it or the patient
// declined after the explanation. It waits for the patient's choice; in the balance the right to money stays, and refund_id names the last request.
export const CLAIM_CAUSES = ["clinic", "doctor", "declined"] as const;
export const CLAIM_STATES = ["unconfirmed", "waiting", "balance", "closed"] as const;
export const depositClaims = pgTable(
  "deposit_claims",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    depositId: uuid("deposit_id").notNull(),
    visitId: uuid("visit_id"), // the visit that was stopped; null: the clinic cancelled or moved the booking, or a forfeit was corrected
    cause: text("cause", { enum: CLAIM_CAUSES }).notNull(),
    state: text("state", { enum: CLAIM_STATES }).notNull(),
    reason: text("reason"),
    refundId: uuid("refund_id"),
    openedBy: uuid("opened_by").notNull(),
    openedAs: text("opened_as").notNull(),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    confirmedBy: uuid("confirmed_by"),
    confirmedAs: text("confirmed_as"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "deposit_claims_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "deposit_claims_deposit_fk", columns: [t.tenantId, t.depositId], foreignColumns: [bookingDeposits.tenantId, bookingDeposits.id] }).onDelete("restrict"),
    foreignKey({ name: "deposit_claims_visit_fk", columns: [t.tenantId, t.visitId], foreignColumns: [visits.tenantId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "deposit_claims_refund_fk", columns: [t.tenantId, t.refundId], foreignColumns: [refunds.tenantId, refunds.id] }).onDelete("restrict"),
    foreignKey({ name: "deposit_claims_opened_by_fk", columns: [t.tenantId, t.openedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "deposit_claims_confirmed_by_fk", columns: [t.tenantId, t.confirmedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("deposit_claims_tenant_id_id_key").on(t.tenantId, t.id),
    unique("deposit_claims_deposit_key").on(t.tenantId, t.depositId),
    index("deposit_claims_open_idx").on(t.tenantId, t.branchId).where(sql`${t.state} <> 'closed'`),
    uniqueIndex("deposit_claims_refund_key").on(t.tenantId, t.refundId).where(sql`${t.refundId} is not null`),
    check("deposit_claims_check", sql`${t.cause} in (${inList(CLAIM_CAUSES)}) and ${t.state} in (${inList(CLAIM_STATES)})
      and (${t.reason} is null or length(btrim(${t.reason})) between 3 and 500) and ${t.openedAs} in ('owner','admin_pusat','manager','fo_cashier','central_cs','doctor')
      and num_nonnulls(${t.confirmedBy}, ${t.confirmedAs}, ${t.confirmedAt}) in (0, 3) and (${t.confirmedAs} is null or ${t.confirmedAs} in ('owner','admin_pusat','manager','fo_cashier','central_cs','doctor'))
      and (${t.state} not in ('waiting','balance') or ${t.confirmedAt} is not null) and (${t.state} <> 'unconfirmed' or ${t.confirmedAt} is null)`),
  ],
);
// P08 (0277, 0332): the DP terms switched on by the owner with a name and a date. The newest row counts, and only for the present text; without it DP is off
// for real patients. `lawyer`: the clinic's own legal adviser, only asked for the variant with a forfeit (from version 2).
export const depositLegalApprovals = pgTable(
  "deposit_legal_approvals",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    kind: text("kind", { enum: ["approved", "withdrawn"] }).notNull(),
    approvedOn: date("approved_on").notNull(),
    lawyer: text("lawyer"),
    responsibleName: text("responsible_name"),
    reference: text("reference"),
    termsVersion: smallint("terms_version").notNull(),
    termsText: text("terms_text").notNull(),
    forfeits: boolean("forfeits").notNull(),
    maxAmount: bigint("max_amount", { mode: "number" }).notNull(),
    commandKey: text("command_key").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAs: text("recorded_as").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "deposit_legal_approvals_recorded_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("deposit_legal_approvals_tenant_id_id_key").on(t.tenantId, t.id),
    unique("deposit_legal_approvals_command_key").on(t.tenantId, t.commandKey),
    check("deposit_legal_approvals_check", sql`${t.kind} in ('approved','withdrawn') and (${t.lawyer} is null or length(btrim(${t.lawyer})) between 3 and 120)
      and (${t.responsibleName} is null or length(btrim(${t.responsibleName})) between 3 and 120)
      and case when ${t.termsVersion} < 2 then ${t.lawyer} is not null
               else ${t.responsibleName} is not null and (${t.kind} = 'withdrawn' or not ${t.forfeits} or ${t.lawyer} is not null) end
      and (${t.reference} is null or length(btrim(${t.reference})) between 3 and 120) and ${t.termsVersion} >= 1
      and length(${t.termsText}) between 20 and 4000 and ${t.maxAmount} between 1 and ${sql.raw(MONEY)}
      and ${KEY(t.commandKey)} and ${t.recordedAs} = 'owner'`),
  ],
);
// The terms as the patient was told them, once at the booking and once at the receipt; the milder one is on the DP (booking_deposits).
export const appointmentDepositTerms = pgTable(
  "appointment_deposit_terms",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    appointmentId: uuid("appointment_id").notNull(),
    stage: text("stage", { enum: ["booking", "receipt"] }).notNull(),
    required: boolean("required").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    cutoffHours: smallint("cutoff_hours").notNull(),
    forfeits: boolean("forfeits").notNull(),
    termsVersion: smallint("terms_version").notNull(),
    body: text("body").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "appointment_deposit_terms_appointment_fk", columns: [t.tenantId, t.branchId, t.appointmentId], foreignColumns: [appointments.tenantId, appointments.branchId, appointments.id] }).onDelete("restrict"),
    unique("appointment_deposit_terms_tenant_id_id_key").on(t.tenantId, t.id),
    unique("appointment_deposit_terms_stage_key").on(t.tenantId, t.appointmentId, t.stage),
    check("appointment_deposit_terms_check", sql`${t.stage} in ('booking','receipt') and ${t.amount} between 1 and ${sql.raw(MONEY)}
      and ${t.cutoffHours} between 0 and 72 and ${t.termsVersion} >= 1 and length(${t.body}) between 20 and 4000`),
  ],
);
// A wrong forfeit corrected by a new entry; the owner may take the correction back, once.
export const depositCorrections = pgTable(
  "deposit_corrections",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    depositId: uuid("deposit_id").notNull(),
    kind: text("kind", { enum: ["mistake", "emergency"] }).notNull(),
    reason: text("reason").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    vatAmount: bigint("vat_amount", { mode: "number" }).notNull(),
    balanceEntryId: uuid("balance_entry_id").notNull(), // FK in the migration (the balance schema imports this file)
    noShow: boolean("no_show").notNull(), // the no-show mark was corrected with it
    decidedBy: uuid("decided_by").notNull(),
    decidedAs: text("decided_as").notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    reversedBy: uuid("reversed_by"),
    reversedAt: timestamp("reversed_at", { withTimezone: true }),
    reversedReason: text("reversed_reason"),
    reversalEntryId: uuid("reversal_entry_id"), // FK in the migration
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "deposit_corrections_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "deposit_corrections_deposit_fk", columns: [t.tenantId, t.depositId], foreignColumns: [bookingDeposits.tenantId, bookingDeposits.id] }).onDelete("restrict"),
    foreignKey({ name: "deposit_corrections_decided_by_fk", columns: [t.tenantId, t.decidedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "deposit_corrections_reversed_by_fk", columns: [t.tenantId, t.reversedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("deposit_corrections_tenant_id_id_key").on(t.tenantId, t.id),
    unique("deposit_corrections_deposit_key").on(t.tenantId, t.depositId),
    index("deposit_corrections_at_idx").on(t.tenantId, t.decidedAt),
    check("deposit_corrections_check", sql`${t.kind} in ('mistake','emergency') and length(btrim(${t.reason})) between 3 and 300 and ${t.amount} >= 1
      and ${t.vatAmount} between 0 and ${t.amount} and ${t.decidedAs} in ('owner','manager')
      and num_nonnulls(${t.reversedBy}, ${t.reversedAt}, ${t.reversedReason}, ${t.reversalEntryId}) in (0, 4)
      and (${t.reversedReason} is null or length(btrim(${t.reversedReason})) between 3 and 300)`),
  ],
);

export const RECEIVABLE_STATES = ["open", "collected", "written_off", "opening_reversed"] as const;
export const receivables = pgTable(
  "receivables",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    visitId: uuid("visit_id"),
    isOpening: boolean("is_opening").notNull().default(false),
    openingBatchId: uuid("opening_batch_id"),
    amount: bigint("amount", { mode: "number" }).notNull(),
    collectedAmount: bigint("collected_amount", { mode: "number" }).notNull().default(0),
    writtenOffAmount: bigint("written_off_amount", { mode: "number" }).notNull().default(0),
    state: text("state", { enum: RECEIVABLE_STATES }).notNull().default("open"),
    writeOffApprovalId: uuid("write_off_approval_id"),
    commandKey: text("command_key").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "receivables_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "receivables_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "receivables_visit_fk", columns: [t.tenantId, t.visitId], foreignColumns: [visits.tenantId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "receivables_write_off_approval_fk", columns: [t.tenantId, t.writeOffApprovalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    foreignKey({ name: "receivables_created_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("receivables_tenant_id_id_key").on(t.tenantId, t.id),
    unique("receivables_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    unique("receivables_command_key").on(t.tenantId, t.commandKey),
    index("receivables_patient_idx").on(t.tenantId, t.patientId),
    check("receivables_check", sql`${t.amount} between 1 and ${sql.raw(MONEY)} and ${KEY(t.commandKey)} and ${t.state} in (${inList(RECEIVABLE_STATES)})
      and ${t.collectedAmount} >= 0 and ${t.writtenOffAmount} >= 0 and ${t.collectedAmount} + ${t.writtenOffAmount} <= ${t.amount}
      and ((${t.state} = 'collected') = (${t.collectedAmount} = ${t.amount}))
      and ((${t.state} = 'written_off') = (${t.writtenOffAmount} > 0)) and (${t.state} <> 'written_off' or ${t.collectedAmount} + ${t.writtenOffAmount} = ${t.amount})
      and (${t.state} = 'open' or ${t.writeOffApprovalId} is null or ${t.state} = 'written_off')
      and ${t.createdAs} in ('owner','manager','fo_cashier')
      and ((not ${t.isOpening} and ${t.visitId} is not null and ${t.openingBatchId} is null and ${t.state} <> 'opening_reversed')
        or (${t.isOpening} and ${t.visitId} is null and ${t.openingBatchId} is not null))`),
  ],
);
export const receivableLines = pgTable(
  "receivable_lines",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    receivableId: uuid("receivable_id").notNull(),
    invoiceLineId: uuid("invoice_line_id").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "receivable_lines_receivable_fk", columns: [t.tenantId, t.branchId, t.receivableId], foreignColumns: [receivables.tenantId, receivables.branchId, receivables.id] }).onDelete("restrict"),
    foreignKey({ name: "receivable_lines_line_fk", columns: [t.tenantId, t.invoiceLineId], foreignColumns: [invoiceLines.tenantId, invoiceLines.id] }).onDelete("restrict"),
    unique("receivable_lines_tenant_id_id_key").on(t.tenantId, t.id),
    unique("receivable_lines_line_key").on(t.tenantId, t.invoiceLineId),
    index("receivable_lines_receivable_idx").on(t.tenantId, t.receivableId),
    check("receivable_lines_check", sql`${t.amount} between 1 and ${sql.raw(MONEY)}`),
  ],
);
export const receivableCollections = pgTable(
  "receivable_collections",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    receivableId: uuid("receivable_id").notNull(),
    receiptId: uuid("receipt_id").notNull(),
    method: text("method").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    commandKey: text("command_key").notNull(),
    receivedBy: uuid("received_by").notNull(),
    receivedAs: text("received_as").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "receivable_collections_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "receivable_collections_receivable_fk", columns: [t.tenantId, t.receivableId], foreignColumns: [receivables.tenantId, receivables.id] }).onDelete("restrict"),
    foreignKey({ name: "receivable_collections_receipt_fk", columns: [t.tenantId, t.receiptId], foreignColumns: [receipts.tenantId, receipts.id] }).onDelete("restrict"),
    foreignKey({ name: "receivable_collections_by_fk", columns: [t.tenantId, t.receivedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("receivable_collections_tenant_id_id_key").on(t.tenantId, t.id),
    unique("receivable_collections_receipt_key").on(t.tenantId, t.receiptId),
    unique("receivable_collections_command_key").on(t.tenantId, t.commandKey),
    index("receivable_collections_receivable_idx").on(t.tenantId, t.receivableId),
    check("receivable_collections_check", sql`${t.amount} between 1 and ${sql.raw(MONEY)} and ${KEY(t.commandKey)}
      and ${t.method} in ('cash','edc','transfer','balance','qris_manual','paylater') and ${t.receivedAs} in ('owner','manager','fo_cashier','finance')`),
  ],
);
export const writeOffs = pgTable(
  "write_offs",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    receivableId: uuid("receivable_id").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    reason: text("reason").notNull(),
    approvalId: uuid("approval_id").notNull(),
    ownerSelf: boolean("owner_self").notNull(),
    requestedBy: uuid("requested_by").notNull(),
    approvedBy: uuid("approved_by").notNull(),
    commandKey: text("command_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "write_offs_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "write_offs_receivable_fk", columns: [t.tenantId, t.receivableId], foreignColumns: [receivables.tenantId, receivables.id] }).onDelete("restrict"),
    foreignKey({ name: "write_offs_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    foreignKey({ name: "write_offs_requested_by_fk", columns: [t.tenantId, t.requestedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "write_offs_approved_by_fk", columns: [t.tenantId, t.approvedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("write_offs_tenant_id_id_key").on(t.tenantId, t.id),
    unique("write_offs_receivable_key").on(t.tenantId, t.receivableId),
    unique("write_offs_approval_key").on(t.tenantId, t.approvalId),
    unique("write_offs_command_key").on(t.tenantId, t.commandKey),
    check("write_offs_check", sql`${t.amount} between 1 and ${sql.raw(MONEY)} and ${KEY(t.commandKey)} and length(btrim(${t.reason})) between 3 and 500
      and (not ${t.ownerSelf} or ${t.requestedBy} = ${t.approvedBy})`),
  ],
);

// ── T-079: consultation fee (BILL-4, PR-12) and free controls (BILL-5), DATA-34 ──
export const CONSULTATION_FEE_STATES = ["charged", "waived", "recharged"] as const;
export const CONSULTATION_WAIVERS = ["purchase", "package_session", "control", "complaint", "free_work"] as const; // free_work: P06 (0259)
export const CONSULTATION_CONTROL_STATES = ["scheduled", "used", "cancelled"] as const;
// One decision per consultation visit (an examination was opened): charged, waived (purchase, package session, control,
// complaint), or a purchase waiver re-charged once from the refund that took the last qualifying purchase. FKs to packages,
// complaint tasks, refunds (deferred) and controls are declared in the migration's parts SQL (import cycles, DEFERRABLE).
export const consultationFees = pgTable(
  "consultation_fees",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    visitId: uuid("visit_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    state: text("state", { enum: CONSULTATION_FEE_STATES }).notNull(),
    waiver: text("waiver", { enum: CONSULTATION_WAIVERS }),
    feeAmount: bigint("fee_amount", { mode: "number" }),
    feeLineId: uuid("fee_line_id"),
    controlId: uuid("control_id"),
    complaintTaskId: uuid("complaint_task_id"),
    rechargeRefundId: uuid("recharge_refund_id"),
    rechargePackageId: uuid("recharge_package_id"),
    deducted: bigint("deducted", { mode: "number" }),
    decidedBy: uuid("decided_by").notNull(),
    decidedAs: text("decided_as").notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    rechargedAt: timestamp("recharged_at", { withTimezone: true }),
    commandKey: text("command_key").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "consultation_fees_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "consultation_fees_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "consultation_fees_line_fk", columns: [t.tenantId, t.feeLineId], foreignColumns: [invoiceLines.tenantId, invoiceLines.id] }).onDelete("restrict"),
    foreignKey({ name: "consultation_fees_decided_by_fk", columns: [t.tenantId, t.decidedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("consultation_fees_tenant_id_id_key").on(t.tenantId, t.id),
    unique("consultation_fees_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    unique("consultation_fees_visit_key").on(t.tenantId, t.visitId),
    unique("consultation_fees_command_key").on(t.tenantId, t.commandKey),
    unique("consultation_fees_control_key").on(t.tenantId, t.controlId),
    unique("consultation_fees_complaint_key").on(t.tenantId, t.complaintTaskId),
    unique("consultation_fees_refund_key").on(t.tenantId, t.rechargeRefundId),
    index("consultation_fees_patient_idx").on(t.tenantId, t.patientId),
    index("consultation_fees_line_idx").on(t.tenantId, t.feeLineId).where(sql`${t.feeLineId} is not null`),
    check("consultation_fees_check", sql`${t.state} in (${inList(CONSULTATION_FEE_STATES)}) and ${KEY(t.commandKey)}
      and (${t.waiver} is null or ${t.waiver} in (${inList(CONSULTATION_WAIVERS)}))
      and ((${t.state} = 'charged') = (${t.waiver} is null))
      and (${t.state} <> 'charged' or ${t.feeLineId} is not null)
      and (${t.state} <> 'waived' or ${t.feeLineId} is null)
      and ((${t.state} = 'charged' or ${t.waiver} = 'purchase') = (${t.feeAmount} is not null))
      and (${t.feeAmount} is null or ${t.feeAmount} between 1 and ${sql.raw(MONEY)})
      and ((${t.waiver} = 'control') = (${t.controlId} is not null))
      and ((${t.waiver} = 'complaint') = (${t.complaintTaskId} is not null))
      and ((${t.state} = 'recharged') = (${t.rechargedAt} is not null))
      and (${t.state} <> 'recharged' or (${t.waiver} = 'purchase' and ${t.feeLineId} is not null
           and num_nonnulls(${t.rechargeRefundId}, ${t.rechargePackageId}) = 1 and ${t.deducted} between 0 and ${t.feeAmount}))
      and (${t.state} = 'recharged' or num_nonnulls(${t.rechargeRefundId}, ${t.rechargePackageId}, ${t.deducted}) = 0)
      and ${t.decidedAs} in ('owner','admin_pusat','manager','fo_cashier','finance')`),
  ],
);
// The qualifying purchases frozen at a purchase waiver: a later purchase never decides an earlier fee (4b); the re-charge test
// reads exactly these lines.
export const consultationFeePurchases = pgTable(
  "consultation_fee_purchases",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    feeId: uuid("fee_id").notNull(),
    invoiceLineId: uuid("invoice_line_id").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "consultation_fee_purchases_fee_fk", columns: [t.tenantId, t.branchId, t.feeId], foreignColumns: [consultationFees.tenantId, consultationFees.branchId, consultationFees.id] }).onDelete("restrict"),
    foreignKey({ name: "consultation_fee_purchases_line_fk", columns: [t.tenantId, t.invoiceLineId], foreignColumns: [invoiceLines.tenantId, invoiceLines.id] }).onDelete("restrict"),
    unique("consultation_fee_purchases_tenant_id_id_key").on(t.tenantId, t.id),
    unique("consultation_fee_purchases_line_key").on(t.tenantId, t.feeId, t.invoiceLineId),
    index("consultation_fee_purchases_line_idx").on(t.tenantId, t.invoiceLineId),
  ],
);
// A free control (BILL-5) of a purchased line: per catalog control_count, dated within control_validity_days of the purchase,
// valid to the control date + SET-7 hari (snapshotted); used once by a visit, or cancelled when the source is fully refunded.
export const consultationControls = pgTable(
  "consultation_controls",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    invoiceLineId: uuid("invoice_line_id").notNull(),
    seq: smallint("seq").notNull(),
    controlDate: date("control_date").notNull(),
    validUntil: date("valid_until").notNull(),
    state: text("state", { enum: CONSULTATION_CONTROL_STATES }).notNull().default("scheduled"),
    usedVisitId: uuid("used_visit_id"),
    usedAt: timestamp("used_at", { withTimezone: true }),
    cancelCode: text("cancel_code"),
    scheduledBy: uuid("scheduled_by").notNull(),
    scheduledAs: text("scheduled_as").notNull(),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    commandKey: text("command_key").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "consultation_controls_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "consultation_controls_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "consultation_controls_line_fk", columns: [t.tenantId, t.invoiceLineId], foreignColumns: [invoiceLines.tenantId, invoiceLines.id] }).onDelete("restrict"),
    foreignKey({ name: "consultation_controls_visit_fk", columns: [t.tenantId, t.usedVisitId], foreignColumns: [visits.tenantId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "consultation_controls_by_fk", columns: [t.tenantId, t.scheduledBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("consultation_controls_tenant_id_id_key").on(t.tenantId, t.id),
    unique("consultation_controls_seq_key").on(t.tenantId, t.invoiceLineId, t.seq),
    unique("consultation_controls_command_key").on(t.tenantId, t.commandKey),
    index("consultation_controls_patient_idx").on(t.tenantId, t.patientId, t.state),
    check("consultation_controls_check", sql`${t.state} in (${inList(CONSULTATION_CONTROL_STATES)}) and ${KEY(t.commandKey)}
      and ${t.seq} between 1 and 20
      and ${t.validUntil} >= ${t.controlDate}
      and ((${t.state} = 'used') = (${t.usedVisitId} is not null)) and ((${t.state} = 'used') = (${t.usedAt} is not null))
      and ((${t.state} = 'cancelled') = (${t.cancelCode} is not null))
      and (${t.cancelCode} is null or ${t.cancelCode} in ('source_refunded','moved'))
      and ${t.scheduledAs} in ('owner','manager','fo_cashier','doctor')`),
  ],
);

// ── T-085 Tutup Kasir (PR-19, BILL-18, DATA-35/72; plan §1, r1 P1-2/P1-3).
// The FK on payments/booking_deposits/refunds.shift_id is added in the migration parts (the tables are defined above; drizzle cannot
// reference a later table from an earlier one without reordering), as T-073 did for charge_id.
export const SHIFT_STATES = ["open", "pending_approval", "recount", "closed"] as const;

export const cashShifts = pgTable(
  "cash_shifts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    cashierId: uuid("cashier_id").notNull(),
    cashierRole: text("cashier_role").notNull(),
    state: text("state", { enum: SHIFT_STATES }).notNull().default("open"),
    openingFloat: bigint("opening_float", { mode: "number" }).notNull(),
    autoOpened: boolean("auto_opened").notNull(),
    openKey: text("open_key").notNull(),
    openedBy: uuid("opened_by").notNull(),
    openedAs: text("opened_as").notNull(),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    settledAt: timestamp("settled_at", { withTimezone: true }),
    floatFrom: uuid("float_from"), // the hand-over whose float this shift started with (FK and unique index in 0273: accounting/cash)
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_shifts_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_shifts_cashier_fk", columns: [t.tenantId, t.cashierId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_shifts_opened_by_fk", columns: [t.tenantId, t.openedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("cash_shifts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("cash_shifts_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    unique("cash_shifts_open_key").on(t.tenantId, t.openKey),
    uniqueIndex("cash_shifts_one_open").on(t.tenantId, t.branchId, t.cashierId).where(sql`${t.state} = 'open'`),
    check("cash_shifts_check", sql`${t.state} in (${inList(SHIFT_STATES)}) and ${t.openingFloat} between 0 and ${sql.raw(MONEY)}
      and (${t.autoOpened} or ${KEY(t.openKey)}) and ${t.cashierRole} in ('owner','manager','fo_cashier','finance') and ${t.openedAs} = ${t.cashierRole}
      and ${t.openedBy} = ${t.cashierId} and (${t.autoOpened} = false or ${t.openingFloat} = 0 or ${t.floatFrom} is not null)
      and ((${t.state} = 'open') = (${t.closedAt} is null)) and ((${t.state} = 'closed') = (${t.settledAt} is not null))`),
  ],
);

// MF-3: a short note for the next shift; it stays until someone marks it done. read_by only grows, the text never changes (shift_notes_guard).
export const shiftNotes = pgTable(
  "shift_notes",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    body: text("body").notNull(),
    forStaffId: uuid("for_staff_id"),
    state: text("state", { enum: ["open", "done"] }).notNull().default("open"),
    readBy: uuid("read_by").array().notNull().default(sql`'{}'::uuid[]`),
    commandKey: text("command_key").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    doneBy: uuid("done_by"),
    doneAt: timestamp("done_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "shift_notes_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "shift_notes_for_fk", columns: [t.tenantId, t.forStaffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "shift_notes_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "shift_notes_done_fk", columns: [t.tenantId, t.doneBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("shift_notes_tenant_id_id_key").on(t.tenantId, t.id),
    unique("shift_notes_command_key").on(t.tenantId, t.commandKey),
    index("shift_notes_branch_idx").on(t.tenantId, t.branchId, t.state, t.createdAt),
    check("shift_notes_check", sql`length(btrim(${t.body})) between 3 and 300 and ${t.state} in ('open','done') and (${t.state} = 'done') = (${t.doneAt} is not null) and (${t.doneAt} is null) = (${t.doneBy} is null)
      and ${KEY(t.commandKey)} and ${t.createdAs} in ('owner','manager','fo_cashier') and cardinality(${t.readBy}) <= 200`),
  ],
);

export const cashShiftCounts = pgTable(
  "cash_shift_counts",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    shiftId: uuid("shift_id").notNull(),
    seq: smallint("seq").notNull(),
    countedCash: bigint("counted_cash", { mode: "number" }).notNull(),
    expectedCash: bigint("expected_cash", { mode: "number" }).notNull(),
    reason: text("reason"),
    threshold: bigint("threshold", { mode: "number" }).notNull(),
    approvalId: uuid("approval_id"),
    commandKey: text("command_key").notNull(),
    countedBy: uuid("counted_by").notNull(),
    countedAs: text("counted_as").notNull(),
    countedAt: timestamp("counted_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_shift_counts_shift_fk", columns: [t.tenantId, t.branchId, t.shiftId], foreignColumns: [cashShifts.tenantId, cashShifts.branchId, cashShifts.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_shift_counts_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_shift_counts_counted_by_fk", columns: [t.tenantId, t.countedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("cash_shift_counts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("cash_shift_counts_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    unique("cash_shift_counts_seq_key").on(t.tenantId, t.shiftId, t.seq),
    unique("cash_shift_counts_approval_key").on(t.tenantId, t.approvalId),
    unique("cash_shift_counts_command_key").on(t.tenantId, t.commandKey),
    check("cash_shift_counts_check", sql`${KEY(t.commandKey)} and ${t.seq} between 1 and 100 and ${t.countedCash} between 0 and ${sql.raw(MONEY)}
      and ${t.threshold} >= 0 and ((${t.approvalId} is null and ${t.countedCash} = ${t.expectedCash})
      or (${t.approvalId} is not null and ${t.reason} is not null and length(btrim(${t.reason})) between 3 and 500)
      or (${t.seq} = 1 and ${t.approvalId} is null and ${t.reason} is null))
      and ${t.countedAs} in ('owner','manager','fo_cashier','finance')`),
  ],
);

export const cashShiftCountLines = pgTable(
  "cash_shift_count_lines",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    countId: uuid("count_id").notNull(),
    method: text("method", { enum: PATIENT_PAYMENT_METHODS }).notNull(),
    payments: integer("payments").notNull(),
    received: bigint("received", { mode: "number" }).notNull(),
    paidOut: bigint("paid_out", { mode: "number" }).notNull(),
    expected: bigint("expected", { mode: "number" }).notNull(),
    counted: bigint("counted", { mode: "number" }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "cash_shift_count_lines_count_fk", columns: [t.tenantId, t.branchId, t.countId], foreignColumns: [cashShiftCounts.tenantId, cashShiftCounts.branchId, cashShiftCounts.id] }).onDelete("restrict"),
    unique("cash_shift_count_lines_tenant_id_id_key").on(t.tenantId, t.id),
    unique("cash_shift_count_lines_method_key").on(t.tenantId, t.countId, t.method),
    check("cash_shift_count_lines_check", sql`${t.method} in (${inList(PATIENT_PAYMENT_METHODS)}) and ${t.payments} >= 0 and ${t.received} >= 0 and ${t.paidOut} >= 0
      and (${t.method} = 'cash' or ${t.paidOut} = 0) and ((${t.method} = 'cash') = (${t.counted} is not null))`),
  ],
);

// 0356: the right method of a payment recorded with a wrong one; the payment stays. View payments_now (SQL only) reads the approved one.
export const METHOD_CORRECTION_STATES = ["pending", "approved", "rejected", "cancelled", "replaced"] as const;
// 0490 (Batalkan Pembayaran): a receipt taken back in its own shift; the money rows are payments with reverses_payment_id.
export const paymentCancellations = pgTable(
  "payment_cancellations",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    receiptId: uuid("receipt_id").notNull(),
    invoiceId: uuid("invoice_id").notNull(),
    shiftId: uuid("shift_id").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    reason: text("reason").notNull(),
    state: text("state", { enum: ["pending", "approved", "rejected", "cancelled"] }).notNull().default("pending"),
    approvalId: uuid("approval_id").notNull(),
    commandKey: text("command_key").notNull(),
    requestedBy: uuid("requested_by").notNull(),
    requestedAs: text("requested_as").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "payment_cancellations_receipt_fk", columns: [t.tenantId, t.branchId, t.receiptId], foreignColumns: [receipts.tenantId, receipts.branchId, receipts.id] }).onDelete("restrict"),
    foreignKey({ name: "payment_cancellations_invoice_fk", columns: [t.tenantId, t.branchId, t.invoiceId], foreignColumns: [invoices.tenantId, invoices.branchId, invoices.id] }).onDelete("restrict"),
    foreignKey({ name: "payment_cancellations_shift_fk", columns: [t.tenantId, t.branchId, t.shiftId], foreignColumns: [cashShifts.tenantId, cashShifts.branchId, cashShifts.id] }).onDelete("restrict"),
    foreignKey({ name: "payment_cancellations_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    foreignKey({ name: "payment_cancellations_requested_by_fk", columns: [t.tenantId, t.requestedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("payment_cancellations_tenant_id_id_key").on(t.tenantId, t.id),
    unique("payment_cancellations_command_key").on(t.tenantId, t.commandKey),
    unique("payment_cancellations_approval_key").on(t.tenantId, t.approvalId),
    uniqueIndex("payment_cancellations_live_key").on(t.tenantId, t.receiptId).where(sql`${t.state} in ('pending','approved')`),
    index("payment_cancellations_shift_idx").on(t.tenantId, t.shiftId),
    check("payment_cancellations_check", sql`${t.amount} between 1 and 6000000000000 and length(${t.reason}) between 3 and 500
      and ${t.state} in ('pending','approved','rejected','cancelled') and (${t.state} = 'pending') = (${t.decidedAt} is null)
      and ${t.requestedAs} in ('owner','manager','fo_cashier','finance') and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);
export const paymentMethodCorrections = pgTable(
  "payment_method_corrections",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    paymentId: uuid("payment_id").notNull(),
    receiptId: uuid("receipt_id").notNull(),
    shiftId: uuid("shift_id").notNull(), // the shift of the payment
    methodFrom: text("method_from").notNull(),
    methodTo: text("method_to").notNull(),
    details: jsonb("details"),
    amount: bigint("amount", { mode: "number" }).notNull(),
    reason: text("reason").notNull(),
    state: text("state", { enum: METHOD_CORRECTION_STATES }).notNull().default("pending"),
    approvalId: uuid("approval_id").notNull(),
    commandKey: text("command_key").notNull(),
    requestedBy: uuid("requested_by").notNull(),
    requestedAs: text("requested_as").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "payment_method_corrections_payment_fk", columns: [t.tenantId, t.branchId, t.paymentId], foreignColumns: [payments.tenantId, payments.branchId, payments.id] }).onDelete("restrict"),
    foreignKey({ name: "payment_method_corrections_receipt_fk", columns: [t.tenantId, t.branchId, t.receiptId], foreignColumns: [receipts.tenantId, receipts.branchId, receipts.id] }).onDelete("restrict"),
    foreignKey({ name: "payment_method_corrections_shift_fk", columns: [t.tenantId, t.branchId, t.shiftId], foreignColumns: [cashShifts.tenantId, cashShifts.branchId, cashShifts.id] }).onDelete("restrict"),
    foreignKey({ name: "payment_method_corrections_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    foreignKey({ name: "payment_method_corrections_requested_by_fk", columns: [t.tenantId, t.requestedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("payment_method_corrections_tenant_id_id_key").on(t.tenantId, t.id),
    unique("payment_method_corrections_command_key").on(t.tenantId, t.commandKey),
    unique("payment_method_corrections_approval_key").on(t.tenantId, t.approvalId),
    uniqueIndex("payment_method_corrections_live_key").on(t.tenantId, t.paymentId).where(sql`${t.state} = 'approved'`),
    uniqueIndex("payment_method_corrections_pending_key").on(t.tenantId, t.paymentId).where(sql`${t.state} = 'pending'`),
    uniqueIndex("payment_method_corrections_qris_key").on(t.tenantId, sql`upper(${t.details} ->> 'reference')`).where(sql`${t.methodTo} = 'qris_manual' and ${t.state} in ('pending','approved')`),
    index("payment_method_corrections_shift_idx").on(t.tenantId, t.shiftId),
    index("payment_method_corrections_receipt_idx").on(t.tenantId, t.receiptId),
    check("payment_method_corrections_check", sql`${t.methodFrom} in ('cash','edc','transfer','qris_manual') and ${t.methodTo} in ('cash','edc','transfer','qris_manual')
      and ${t.methodFrom} <> ${t.methodTo} and ${t.amount} between 1 and 1000000000000 and length(${t.reason}) between 3 and 500
      and ${t.state} in ('pending','approved','rejected','cancelled','replaced') and (${t.state} = 'pending') = (${t.decidedAt} is null)
      and ${t.requestedAs} in ('owner','manager','fo_cashier','finance') and (${t.details} is null or jsonb_typeof(${t.details}) = 'object')
      and (${t.methodTo} <> 'qris_manual' or coalesce(${t.details} ->> 'reference', '') ~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$')
      and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);
