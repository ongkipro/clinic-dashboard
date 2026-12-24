// Purchasing rules (0234; STOCK-28, STOCK-29, STOCK-33, BILLING-PO-BYPASS). Written only by the 0234 definers; the app role has no grant on any
// of them. Rows are never deleted: insert-only, or closed once (delegations, prepared receipts, owner reviews).
//
// - purchasing_rule_starts: from which local date the medicine rules hold at a branch; the newest date that has come counts.
// - supplier_licences: licence and certificate of a supplier; the newest record counts, an expired one is none.
// - purchase_order_signatures: the pharmacist's signature on what the order said (version = po_version at that moment).
// - receiving_delegations: the written delegation (with its file) by which a pharmacy worker without SIPA confirms medicine.
// - goods_receipt_drafts: a receipt prepared by purchasing, waiting for the pharmacist. goods_receipt_checks: what was checked on arrival.
// - goods_receipt_reversals: a wrong receipt taken back while nothing of it was used. goods_receipt_reviews: goods without an order the owner decides on.
// - supplier_invoice_papers: photos or PDFs of a supplier invoice.
import { sql } from "drizzle-orm";
import { bigint, boolean, check, customType, date, foreignKey, index, jsonb, numeric, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { approvals } from "../../approvals/schema";
import { branches, staff, tenants } from "../../org/schema";
import { goodsReceipts, purchaseOrders, supplierInvoices, suppliers } from "../schema";

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

export const purchasingRuleStarts = pgTable(
  "purchasing_rule_starts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    startsOn: date("starts_on").notNull(),
    active: boolean("active").notNull(),
    commandKey: text("command_key").notNull(),
    setBy: uuid("set_by").notNull(),
    setAs: text("set_as").notNull(),
    setAt: timestamp("set_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "purchasing_rule_starts_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "purchasing_rule_starts_by_fk", columns: [t.tenantId, t.setBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("purchasing_rule_starts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("purchasing_rule_starts_command_key").on(t.tenantId, t.commandKey),
    index("purchasing_rule_starts_branch_idx").on(t.tenantId, t.branchId, t.startsOn),
    check("purchasing_rule_starts_check", sql`${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$' and ${t.setAs} in ('owner','pharmacist')`),
  ],
);

export const supplierLicences = pgTable(
  "supplier_licences",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    supplierId: uuid("supplier_id").notNull(),
    kind: text("kind").notNull(),
    licenceNo: text("licence_no").notNull(),
    licenceUntil: date("licence_until"),
    certificateNo: text("certificate_no").notNull(),
    certificateUntil: date("certificate_until").notNull(),
    commandKey: text("command_key").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAs: text("recorded_as").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "supplier_licences_supplier_fk", columns: [t.tenantId, t.supplierId], foreignColumns: [suppliers.tenantId, suppliers.id] }).onDelete("restrict"),
    foreignKey({ name: "supplier_licences_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("supplier_licences_tenant_id_id_key").on(t.tenantId, t.id),
    unique("supplier_licences_command_key").on(t.tenantId, t.commandKey),
    index("supplier_licences_supplier_idx").on(t.tenantId, t.supplierId, t.recordedAt),
    check("supplier_licences_check", sql`${t.kind} in ('produsen','distributor') and length(btrim(${t.licenceNo})) between 3 and 80 and length(btrim(${t.certificateNo})) between 3 and 80 and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);

export const purchaseOrderSignatures = pgTable(
  "purchase_order_signatures",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    poId: uuid("po_id").notNull(),
    version: text("version").notNull(),
    sipaNumber: text("sipa_number").notNull(),
    commandKey: text("command_key").notNull(),
    signedBy: uuid("signed_by").notNull(),
    signedAt: timestamp("signed_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "purchase_order_signatures_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "purchase_order_signatures_po_fk", columns: [t.tenantId, t.poId], foreignColumns: [purchaseOrders.tenantId, purchaseOrders.id] }).onDelete("restrict"),
    foreignKey({ name: "purchase_order_signatures_by_fk", columns: [t.tenantId, t.signedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("purchase_order_signatures_tenant_id_id_key").on(t.tenantId, t.id),
    unique("purchase_order_signatures_version_key").on(t.tenantId, t.poId, t.version),
    unique("purchase_order_signatures_command_key").on(t.tenantId, t.commandKey),
    check("purchase_order_signatures_check", sql`${t.version} ~ '^[0-9a-f]{32}$' and length(btrim(${t.sipaNumber})) between 2 and 80 and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);

export const receivingDelegations = pgTable(
  "receiving_delegations",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    validFrom: date("valid_from").notNull(),
    validUntil: date("valid_until").notNull(),
    paperRef: text("paper_ref").notNull(),
    fileName: text("file_name").notNull(),
    mediaType: text("media_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    content: bytea("content").notNull(),
    commandKey: text("command_key").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by"),
    revokeReason: text("revoke_reason"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "receiving_delegations_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "receiving_delegations_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "receiving_delegations_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "receiving_delegations_revoked_by_fk", columns: [t.tenantId, t.revokedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("receiving_delegations_tenant_id_id_key").on(t.tenantId, t.id),
    unique("receiving_delegations_command_key").on(t.tenantId, t.commandKey),
    check("receiving_delegations_check", sql`${t.validUntil} >= ${t.validFrom} and ${t.staffId} <> ${t.recordedBy} and length(btrim(${t.paperRef})) between 2 and 120 and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and num_nonnulls(${t.revokedAt}, ${t.revokedBy}, ${t.revokeReason}) in (0, 3) and (${t.revokeReason} is null or length(btrim(${t.revokeReason})) between 3 and 300)
      and ${t.sha256} = encode(sha256(${t.content}), 'hex') and ${t.sizeBytes} between 1 and 5242880 and ${t.sizeBytes} = octet_length(${t.content})
      and ${t.mediaType} in ('application/pdf','image/png','image/jpeg') and length(${t.fileName}) between 1 and 200 and ${t.fileName} !~ '[/\\\\]'`),
  ],
);

export const goodsReceiptDrafts = pgTable(
  "goods_receipt_drafts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    supplierId: uuid("supplier_id").notNull(),
    poId: uuid("po_id"),
    receipt: jsonb("receipt").notNull(),
    checks: jsonb("checks").notNull(),
    commandKey: text("command_key").notNull(),
    preparedBy: uuid("prepared_by").notNull(),
    preparedAt: timestamp("prepared_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    receiptId: uuid("receipt_id"),
    closedBy: uuid("closed_by"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closeReason: text("close_reason"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "goods_receipt_drafts_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "goods_receipt_drafts_supplier_fk", columns: [t.tenantId, t.supplierId], foreignColumns: [suppliers.tenantId, suppliers.id] }).onDelete("restrict"),
    foreignKey({ name: "goods_receipt_drafts_po_fk", columns: [t.tenantId, t.poId], foreignColumns: [purchaseOrders.tenantId, purchaseOrders.id] }).onDelete("restrict"),
    foreignKey({ name: "goods_receipt_drafts_receipt_fk", columns: [t.tenantId, t.receiptId], foreignColumns: [goodsReceipts.tenantId, goodsReceipts.id] }).onDelete("restrict"),
    foreignKey({ name: "goods_receipt_drafts_by_fk", columns: [t.tenantId, t.preparedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "goods_receipt_drafts_closed_by_fk", columns: [t.tenantId, t.closedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("goods_receipt_drafts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("goods_receipt_drafts_command_key").on(t.tenantId, t.commandKey),
    uniqueIndex("goods_receipt_drafts_po_key").on(t.tenantId, t.poId).where(sql`${t.closedAt} is null and ${t.poId} is not null`),
    check("goods_receipt_drafts_check", sql`jsonb_typeof(${t.receipt}) = 'object' and jsonb_typeof(${t.checks}) = 'object' and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and (${t.closedAt} is null) = (${t.closedBy} is null) and num_nonnulls(${t.receiptId}, ${t.closeReason}) = case when ${t.closedAt} is null then 0 else 1 end
      and (${t.closeReason} is null or length(btrim(${t.closeReason})) between 3 and 300)`),
  ],
);

export const goodsReceiptChecks = pgTable(
  "goods_receipt_checks",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    receiptId: uuid("receipt_id").notNull(),
    checked: boolean("checked").notNull(),
    temperature: numeric("temperature"),
    mismatch: text("mismatch"),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "goods_receipt_checks_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "goods_receipt_checks_receipt_fk", columns: [t.tenantId, t.receiptId], foreignColumns: [goodsReceipts.tenantId, goodsReceipts.id] }).onDelete("restrict"),
    foreignKey({ name: "goods_receipt_checks_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("goods_receipt_checks_tenant_id_id_key").on(t.tenantId, t.id),
    unique("goods_receipt_checks_receipt_key").on(t.tenantId, t.receiptId),
    check("goods_receipt_checks_check", sql`(${t.temperature} is null or ${t.temperature} between -80 and 60 and scale(${t.temperature}) <= 1) and (${t.mismatch} is null or length(btrim(${t.mismatch})) between 3 and 500)`),
  ],
);

export const goodsReceiptReversals = pgTable(
  "goods_receipt_reversals",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    receiptId: uuid("receipt_id").notNull(),
    value: bigint("value", { mode: "number" }).notNull(),
    grni: bigint("grni", { mode: "number" }).notNull(),
    reason: text("reason").notNull(),
    commandKey: text("command_key").notNull(),
    reversedBy: uuid("reversed_by").notNull(),
    reversedAs: text("reversed_as").notNull(),
    reversedAt: timestamp("reversed_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "goods_receipt_reversals_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "goods_receipt_reversals_receipt_fk", columns: [t.tenantId, t.receiptId], foreignColumns: [goodsReceipts.tenantId, goodsReceipts.id] }).onDelete("restrict"),
    foreignKey({ name: "goods_receipt_reversals_by_fk", columns: [t.tenantId, t.reversedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("goods_receipt_reversals_tenant_id_id_key").on(t.tenantId, t.id),
    unique("goods_receipt_reversals_receipt_key").on(t.tenantId, t.receiptId),
    unique("goods_receipt_reversals_command_key").on(t.tenantId, t.commandKey),
    check("goods_receipt_reversals_check", sql`${t.value} between 0 and 1000000000000000000 and ${t.grni} between 0 and 1000000000000000000 and length(btrim(${t.reason})) between 3 and 300 and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$' and ${t.reversedAs} in ('pharmacist','purchasing')`),
  ],
);

export const goodsReceiptReviews = pgTable(
  "goods_receipt_reviews",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    supplierId: uuid("supplier_id").notNull(),
    sourceKind: text("source_kind").notNull(),
    sourceId: uuid("source_id").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    ownerFrom: bigint("owner_from", { mode: "number" }).notNull(),
    state: text("state").notNull().default("pending"),
    approvalId: uuid("approval_id").notNull(),
    requestedBy: uuid("requested_by").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "goods_receipt_reviews_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "goods_receipt_reviews_supplier_fk", columns: [t.tenantId, t.supplierId], foreignColumns: [suppliers.tenantId, suppliers.id] }).onDelete("restrict"),
    foreignKey({ name: "goods_receipt_reviews_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    foreignKey({ name: "goods_receipt_reviews_by_fk", columns: [t.tenantId, t.requestedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("goods_receipt_reviews_tenant_id_id_key").on(t.tenantId, t.id),
    unique("goods_receipt_reviews_approval_key").on(t.tenantId, t.approvalId),
    uniqueIndex("goods_receipt_reviews_live_key").on(t.tenantId, t.sourceId).where(sql`${t.state} in ('pending','approved')`),
    check("goods_receipt_reviews_check", sql`${t.sourceKind} in ('goods_receipt','supplier_receipt') and ${t.amount} between 0 and 1000000000000000000 and ${t.ownerFrom} between 0 and ${t.amount}
      and ${t.state} in ('pending','approved','rejected','cancelled') and (${t.state} = 'pending') = (${t.closedAt} is null)`),
  ],
);

export const supplierInvoicePapers = pgTable(
  "supplier_invoice_papers",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    invoiceId: uuid("invoice_id").notNull(),
    fileName: text("file_name").notNull(),
    mediaType: text("media_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    content: bytea("content").notNull(),
    commandKey: text("command_key").notNull(),
    uploadedBy: uuid("uploaded_by").notNull(),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "supplier_invoice_papers_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "supplier_invoice_papers_invoice_fk", columns: [t.tenantId, t.invoiceId], foreignColumns: [supplierInvoices.tenantId, supplierInvoices.id] }).onDelete("restrict"),
    foreignKey({ name: "supplier_invoice_papers_by_fk", columns: [t.tenantId, t.uploadedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("supplier_invoice_papers_tenant_id_id_key").on(t.tenantId, t.id),
    unique("supplier_invoice_papers_command_key").on(t.tenantId, t.commandKey),
    index("supplier_invoice_papers_invoice_idx").on(t.tenantId, t.invoiceId),
    check("supplier_invoice_papers_check", sql`${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$' and ${t.sha256} = encode(sha256(${t.content}), 'hex') and ${t.sizeBytes} between 1 and 5242880 and ${t.sizeBytes} = octet_length(${t.content})
      and ${t.mediaType} in ('application/pdf','image/png','image/jpeg') and length(${t.fileName}) between 1 and 200 and ${t.fileName} !~ '[/\\\\]'`),
  ],
);
