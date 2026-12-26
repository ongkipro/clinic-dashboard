// Transfers with a difference and the release of a held batch (0247). Written only by the 0247 definers; the app role has no grant on any of them.
// Rows are never changed or deleted; a decision that waited for approval closes once.
//
// - depot_transfer_receipts: how a transfer arrived; due_on = the last day to decide its differences.
// - depot_transfer_differences: units that did not arrive good, per batch, with the value they left with.
// - depot_transfer_decisions: what a part of a difference turned out to be. depot_transfer_loss_moves: the owner moved a loss to the other branch.
// - depot_transfer_disposals: damaged units destroyed at the receiver. depot_transfer_requests: why medicine was moved (the newest counts).
// - depot_transfer_papers, stock_batch_release_papers: the photo or PDF of the row named by subject_id or hold_id.
import { sql } from "drizzle-orm";
import { bigint, boolean, check, customType, date, foreignKey, index, integer, numeric, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { approvals } from "../../approvals/schema";
import { branches, staff, tenants } from "../../org/schema";
import { stockBatchHolds } from "../../pharmacy/schema";
import { depotTransferLines, depotTransfers, stockBatches } from "../schema";

export const DIFFERENCE_KINDS = ["damaged", "missing"] as const;
export const SHORTAGES = ["urgent", "outside_area", "distributor_empty"] as const;
const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

export const depotTransferReceipts = pgTable(
  "depot_transfer_receipts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    transferId: uuid("transfer_id").notNull(),
    labelsChecked: boolean("labels_checked").notNull(),
    temperature: numeric("temperature"),
    reason: text("reason"),
    dueOn: date("due_on"),
    commandKey: text("command_key"),
    receivedBy: uuid("received_by").notNull(),
    receivedAs: text("received_as").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_receipts_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_receipts_transfer_fk", columns: [t.tenantId, t.transferId], foreignColumns: [depotTransfers.tenantId, depotTransfers.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_receipts_by_fk", columns: [t.tenantId, t.receivedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("depot_transfer_receipts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("depot_transfer_receipts_transfer_key").on(t.tenantId, t.transferId),
    unique("depot_transfer_receipts_command_key").on(t.tenantId, t.commandKey),
    index("depot_transfer_receipts_due_idx").on(t.tenantId, t.dueOn).where(sql`${t.dueOn} is not null`),
    check("depot_transfer_receipts_check", sql`(${t.commandKey} is null or ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$') and (${t.commandKey} is null) = (not ${t.labelsChecked})
      and (${t.temperature} is null or ${t.temperature} between -80 and 60 and scale(${t.temperature}) <= 1)
      and (${t.dueOn} is null) = (${t.reason} is null) and (${t.reason} is null or length(btrim(${t.reason})) between 3 and 500) and ${t.receivedAs} in ('pharmacist','purchasing')`),
  ],
);

export const depotTransferDifferences = pgTable(
  "depot_transfer_differences",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    transferId: uuid("transfer_id").notNull(),
    lineId: uuid("line_id").notNull(),
    kind: text("kind").notNull(),
    quantity: numeric("quantity").notNull(),
    value: bigint("value", { mode: "number" }).notNull(),
    uncostedQty: numeric("uncosted_qty").notNull(),
    special: boolean("special").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_differences_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_differences_transfer_fk", columns: [t.tenantId, t.transferId], foreignColumns: [depotTransfers.tenantId, depotTransfers.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_differences_line_fk", columns: [t.tenantId, t.lineId], foreignColumns: [depotTransferLines.tenantId, depotTransferLines.id] }).onDelete("restrict"),
    unique("depot_transfer_differences_tenant_id_id_key").on(t.tenantId, t.id),
    unique("depot_transfer_differences_line_key").on(t.tenantId, t.lineId, t.kind),
    index("depot_transfer_differences_transfer_idx").on(t.tenantId, t.transferId),
    check("depot_transfer_differences_check", sql`${t.kind} in ('damaged','missing') and ${t.quantity} > 0 and ${t.quantity} between 0 and 1000000000 and scale(${t.quantity}) <= 4 and ${t.value} between 0 and 1000000000000000000
      and ${t.uncostedQty} between 0 and ${t.quantity} and scale(${t.uncostedQty}) <= 4`),
  ],
);

export const depotTransferDecisions = pgTable(
  "depot_transfer_decisions",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    transferId: uuid("transfer_id").notNull(),
    differenceId: uuid("difference_id").notNull(),
    kind: text("kind").notNull(),
    foundFrom: numeric("found_from").notNull(),
    foundFromValue: bigint("found_from_value", { mode: "number" }).notNull(),
    foundFromUncosted: numeric("found_from_uncosted").notNull(),
    foundTo: numeric("found_to").notNull(),
    foundToValue: bigint("found_to_value", { mode: "number" }).notNull(),
    foundToUncosted: numeric("found_to_uncosted").notNull(),
    lost: numeric("lost").notNull(),
    lostValue: bigint("lost_value", { mode: "number" }).notNull(),
    lostUncosted: numeric("lost_uncosted").notNull(),
    reason: text("reason").notNull(),
    level: text("level").notNull(),
    state: text("state").notNull(),
    approvalId: uuid("approval_id"),
    commandKey: text("command_key").notNull(),
    decidedBy: uuid("decided_by").notNull(),
    decidedAs: text("decided_as").notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_decisions_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_decisions_transfer_fk", columns: [t.tenantId, t.transferId], foreignColumns: [depotTransfers.tenantId, depotTransfers.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_decisions_difference_fk", columns: [t.tenantId, t.differenceId], foreignColumns: [depotTransferDifferences.tenantId, depotTransferDifferences.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_decisions_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_decisions_by_fk", columns: [t.tenantId, t.decidedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("depot_transfer_decisions_tenant_id_id_key").on(t.tenantId, t.id),
    unique("depot_transfer_decisions_command_key").on(t.tenantId, t.commandKey),
    index("depot_transfer_decisions_transfer_idx").on(t.tenantId, t.transferId),
    uniqueIndex("depot_transfer_decisions_pending_key").on(t.tenantId, t.differenceId).where(sql`${t.state} = 'pending_approval'`),
    uniqueIndex("depot_transfer_decisions_approval_key").on(t.tenantId, t.approvalId).where(sql`${t.approvalId} is not null`),
    check("depot_transfer_decisions_check", sql`${t.kind} in ('decide','release') and ${t.foundFrom} between 0 and 1000000000 and scale(${t.foundFrom}) <= 4 and ${t.foundTo} between 0 and 1000000000 and scale(${t.foundTo}) <= 4 and ${t.lost} between 0 and 1000000000 and scale(${t.lost}) <= 4 and ${t.foundFrom} + ${t.foundTo} + ${t.lost} > 0
      and ${t.foundFromValue} >= 0 and ${t.foundToValue} >= 0 and ${t.lostValue} >= 0
      and ${t.foundFromUncosted} between 0 and ${t.foundFrom} and ${t.foundToUncosted} between 0 and ${t.foundTo} and ${t.lostUncosted} between 0 and ${t.lost}
      and length(btrim(${t.reason})) between 3 and 500 and ${t.level} in ('none','second','owner') and (${t.lost} > 0 or ${t.level} = 'none')
      and ${t.state} in ('posted','pending_approval','rejected','cancelled') and (${t.state} = 'pending_approval') = (${t.closedAt} is null)
      and (${t.kind} = 'release' and ${t.foundFrom} = 0 and ${t.lost} = 0 and ${t.decidedAs} = 'pharmacist' or ${t.kind} = 'decide' and ${t.decidedAs} in ('owner','manager'))
      and (${t.approvalId} is not null) = (${t.level} <> 'none' and ${t.decidedAs} <> 'owner') and (${t.approvalId} is not null or ${t.state} = 'posted') and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);

export const depotTransferLossMoves = pgTable(
  "depot_transfer_loss_moves",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    transferId: uuid("transfer_id").notNull(),
    decisionId: uuid("decision_id").notNull(),
    seq: integer("seq").notNull(),
    bearer: text("bearer").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    reason: text("reason").notNull(),
    commandKey: text("command_key").notNull(),
    movedBy: uuid("moved_by").notNull(),
    movedAt: timestamp("moved_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_loss_moves_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_loss_moves_transfer_fk", columns: [t.tenantId, t.transferId], foreignColumns: [depotTransfers.tenantId, depotTransfers.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_loss_moves_decision_fk", columns: [t.tenantId, t.decisionId], foreignColumns: [depotTransferDecisions.tenantId, depotTransferDecisions.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_loss_moves_by_fk", columns: [t.tenantId, t.movedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("depot_transfer_loss_moves_tenant_id_id_key").on(t.tenantId, t.id),
    unique("depot_transfer_loss_moves_seq_key").on(t.tenantId, t.decisionId, t.seq),
    unique("depot_transfer_loss_moves_command_key").on(t.tenantId, t.commandKey),
    check("depot_transfer_loss_moves_check", sql`${t.bearer} = case when ${t.seq} % 2 = 1 then 'to' else 'from' end and ${t.seq} > 0 and ${t.amount} >= 0 and length(btrim(${t.reason})) between 3 and 500 and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);

export const depotTransferDisposals = pgTable(
  "depot_transfer_disposals",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    transferId: uuid("transfer_id").notNull(),
    decisionId: uuid("decision_id").notNull(),
    witnessId: uuid("witness_id").notNull(),
    packagingDestroyed: boolean("packaging_destroyed").notNull(),
    handlerName: text("handler_name"),
    handoverNo: text("handover_no"),
    commandKey: text("command_key").notNull(),
    disposedBy: uuid("disposed_by").notNull(),
    disposedAt: timestamp("disposed_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_disposals_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_disposals_transfer_fk", columns: [t.tenantId, t.transferId], foreignColumns: [depotTransfers.tenantId, depotTransfers.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_disposals_decision_fk", columns: [t.tenantId, t.decisionId], foreignColumns: [depotTransferDecisions.tenantId, depotTransferDecisions.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_disposals_witness_fk", columns: [t.tenantId, t.witnessId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_disposals_by_fk", columns: [t.tenantId, t.disposedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("depot_transfer_disposals_tenant_id_id_key").on(t.tenantId, t.id),
    unique("depot_transfer_disposals_decision_key").on(t.tenantId, t.decisionId),
    unique("depot_transfer_disposals_command_key").on(t.tenantId, t.commandKey),
    check("depot_transfer_disposals_check", sql`${t.witnessId} <> ${t.disposedBy} and num_nonnulls(${t.handlerName}, ${t.handoverNo}) in (0, 2) and (${t.handlerName} is null or length(btrim(${t.handlerName})) between 2 and 120)
      and (${t.handoverNo} is null or length(btrim(${t.handoverNo})) between 1 and 60) and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);

export const depotTransferRequests = pgTable(
  "depot_transfer_requests",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    transferId: uuid("transfer_id").notNull(),
    shortage: text("shortage").notNull(),
    requestNo: text("request_no").notNull(),
    requestedOn: date("requested_on").notNull(),
    pharmacistName: text("pharmacist_name").notNull(),
    commandKey: text("command_key").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAs: text("recorded_as").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_requests_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_requests_transfer_fk", columns: [t.tenantId, t.transferId], foreignColumns: [depotTransfers.tenantId, depotTransfers.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_requests_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("depot_transfer_requests_tenant_id_id_key").on(t.tenantId, t.id),
    unique("depot_transfer_requests_command_key").on(t.tenantId, t.commandKey),
    index("depot_transfer_requests_transfer_idx").on(t.tenantId, t.transferId, t.recordedAt),
    check("depot_transfer_requests_check", sql`${t.shortage} in ('urgent','outside_area','distributor_empty') and length(btrim(${t.requestNo})) between 1 and 60 and length(btrim(${t.pharmacistName})) between 3 and 120
      and ${t.recordedAs} in ('pharmacist','purchasing') and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);

export const depotTransferPapers = pgTable(
  "depot_transfer_papers",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    transferId: uuid("transfer_id").notNull(),
    purpose: text("purpose").notNull(),
    subjectId: uuid("subject_id").notNull(),
    fileName: text("file_name").notNull(),
    mediaType: text("media_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    content: bytea("content").notNull(),
    uploadedBy: uuid("uploaded_by").notNull(),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_papers_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_papers_transfer_fk", columns: [t.tenantId, t.transferId], foreignColumns: [depotTransfers.tenantId, depotTransfers.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_papers_by_fk", columns: [t.tenantId, t.uploadedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("depot_transfer_papers_tenant_id_id_key").on(t.tenantId, t.id),
    unique("depot_transfer_papers_subject_key").on(t.tenantId, t.subjectId),
    index("depot_transfer_papers_transfer_idx").on(t.tenantId, t.transferId),
    check("depot_transfer_papers_check", sql`${t.purpose} in ('parcel','request','release') and ${t.sha256} = encode(sha256(${t.content}), 'hex') and ${t.sizeBytes} between 1 and 5242880 and ${t.sizeBytes} = octet_length(${t.content})
      and ${t.mediaType} in ('application/pdf','image/png','image/jpeg') and length(${t.fileName}) between 1 and 200 and ${t.fileName} !~ '[/\\\\]'`),
  ],
);

export const stockBatchReleasePapers = pgTable(
  "stock_batch_release_papers",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    holdId: uuid("hold_id").notNull(),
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
    foreignKey({ name: "stock_batch_release_papers_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_batch_release_papers_batch_fk", columns: [t.tenantId, t.batchId], foreignColumns: [stockBatches.tenantId, stockBatches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_batch_release_papers_hold_fk", columns: [t.tenantId, t.holdId], foreignColumns: [stockBatchHolds.tenantId, stockBatchHolds.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_batch_release_papers_by_fk", columns: [t.tenantId, t.uploadedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("stock_batch_release_papers_tenant_id_id_key").on(t.tenantId, t.id),
    unique("stock_batch_release_papers_hold_key").on(t.tenantId, t.holdId),
    unique("stock_batch_release_papers_command_key").on(t.tenantId, t.commandKey),
    index("stock_batch_release_papers_batch_idx").on(t.tenantId, t.batchId),
    check("stock_batch_release_papers_check", sql`${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$' and ${t.sha256} = encode(sha256(${t.content}), 'hex') and ${t.sizeBytes} between 1 and 5242880 and ${t.sizeBytes} = octet_length(${t.content})
      and ${t.mediaType} in ('application/pdf','image/png','image/jpeg') and length(${t.fileName}) between 1 and 200 and ${t.fileName} !~ '[/\\\\]'`),
  ],
);
