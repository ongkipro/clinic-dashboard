// Inventory module schemas (DATA-25, PR-17; T-060, migration 0077). Policy kind: branch-scoped (batches, vials,
// movements, levels, counts) and tenant-shared (items); read through the policies of 0077 and written only by its
// definers. Quantities are numeric in the item's use unit (DATA-4): never summed across items; every numeric column is
// bounded (rejects NaN and Infinity) with at most 4 decimals.
//
// `stock_batches.quantity` is the branch quantity of a batch; T-061 (DATA-63) adds depots and batch holdings and
// moves each batch's quantity into the branch's gudang. Every quantity change is one `stock_movements` row in the
// same transaction (checked both ways at commit); movements are never updated or deleted.
import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, foreignKey, index, integer, numeric, pgTable, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { approvals } from "../approvals/schema";
import { catalogItems } from "../catalog/schema";
import { planItems } from "../clinical/schema";
import { rooms } from "../org/branches/schema";
import { branches, staff, tenants } from "../org/schema";
import { visits } from "../visits/schema";

export const STOCK_STORAGE_KINDS = ["ruang", "sejuk", "dingin"] as const;
// T-065 (PR-18): temperature_excursion holds like quarantine (released by the pharmacist with a reason).
export const BATCH_STATES = ["active", "quarantined", "temperature_excursion", "recalled"] as const;
export const VIAL_STATES = ["open", "finished", "lapsed"] as const;
// T-060 writes receive and adjust; the later kinds are declared now so T-061/T-062/T-065/T-066 add no CHECK change.
export const MOVEMENT_KINDS = ["receive", "adjust", "issue", "consume", "return", "waste", "transfer_out", "transfer_in", "supplier_return", "dispense"] as const;
export const RECEIVE_REASONS = ["stok_awal", "penerimaan"] as const;
export const COUNT_STATES = ["draft", "pending_approval", "applied", "rejected", "cancelled"] as const;
export const STOCK_WRITER_ROLES = ["pharmacist", "purchasing", "admin_pusat"] as const;
// T-061 (PR-89, DATA-63; migration 0078).
export const DEPOT_KINDS = ["gudang", "ruang", "apotek"] as const;
export const TRANSFER_KINDS = ["intra", "inter"] as const;
export const TRANSFER_STATES = ["posted", "sent", "received", "cancelled"] as const;
export const LEGS = ["out", "in"] as const;
// T-062 (PR-16, CLIN-008; migration 0079).
export const MATERIAL_CLASSES = ["bulk", "standard", "precise"] as const;
export const MATERIAL_REQUEST_STATES = ["open", "issued", "reconciled", "cancelled"] as const;
export const RETURN_CONDITIONS = ["unopened", "opened", "damaged"] as const;
export const RETURN_STATES = ["pending", "usable", "waste"] as const;
// 0217 (STOCK-07): one patient per opened vial, several patients, or a tool (syringe, needle, cartridge) never shared.
export const PATIENT_USES = ["one", "many", "tool"] as const;
const inList = (xs: readonly string[]) => sql.raw(xs.map((x) => `'${x}'`).join(","));
// Bounded numeric: rejects NaN/Infinity (they pass `>= 0` in PostgreSQL), at most 4 decimals.
const qty = (c: unknown, min: string, max = "1000000000") => sql`${c} between ${sql.raw(min)} and ${sql.raw(max)} and scale(${c}) <= 4`;

export const stockItems = pgTable(
  "stock_items",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    catalogItemId: uuid("catalog_item_id").notNull(),
    unit: text("unit").notNull(),
    vialSize: numeric("vial_size"),
    openedUseHours: integer("opened_use_hours"),
    openedUseSource: text("opened_use_source"), // P10 (0329): the leaflet the hours come from
    storage: text("storage", { enum: STOCK_STORAGE_KINDS }).notNull().default("ruang"),
    registrationNo: text("registration_no"),
    highValue: boolean("high_value").notNull().default(false),
    // T-062: how a treatment uses the item (PR-16 "per item class"): bulk (issued by pack, room counts), standard
    // (per-treatment standard quantity), precise (actual quantity and batch).
    materialClass: text("material_class", { enum: MATERIAL_CLASSES }).notNull().default("standard"),
    active: boolean("active").notNull().default(true),
    // 0217: the unit it is bought in and the use units in one pack (N08); the toxin mark (counted daily) and who may share an opened vial.
    purchaseUnit: text("purchase_unit"),
    packSize: numeric("pack_size"),
    toxin: boolean("toxin").notNull().default(false),
    patientUse: text("patient_use", { enum: PATIENT_USES }),
    // 0388: until when the registration number holds and when somebody last looked it up; the code printed on the pack (upper case, unique in the clinic)
    registrationUntil: date("registration_until"),
    registrationCheckedOn: date("registration_checked_on"),
    barcode: text("barcode"),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    updatedBy: uuid("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_items_catalog_fk", columns: [t.tenantId, t.catalogItemId], foreignColumns: [catalogItems.tenantId, catalogItems.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_items_created_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_items_updated_by_fk", columns: [t.tenantId, t.updatedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("stock_items_tenant_id_id_key").on(t.tenantId, t.id),
    unique("stock_items_tenant_catalog_key").on(t.tenantId, t.catalogItemId),
    uniqueIndex("stock_items_barcode_key").on(t.tenantId, t.barcode),
    check("stock_items_registration_dates_check", sql`(${t.registrationUntil} is null and ${t.registrationCheckedOn} is null) or ${t.registrationNo} is not null`),
    check("stock_items_barcode_check", sql`${t.barcode} is null or ${t.barcode} ~ '^[A-Z0-9][A-Z0-9._/-]{3,47}$'`),
    check("stock_items_unit_check", sql`${t.unit} ~ '^[a-zA-Z][a-zA-Z0-9.]{0,11}$'`),
    check("stock_items_vial_check", sql`((${t.vialSize} is null) = (${t.openedUseHours} is null))
      and (${t.vialSize} is null or ${qty(t.vialSize, "0.0001", "100000")} and ${t.vialSize} > 0)
      and (${t.openedUseHours} is null or ${t.openedUseHours} between 1 and 8760)`),
    check("stock_items_storage_check", sql`${t.storage} in (${inList(STOCK_STORAGE_KINDS)})`),
    check("stock_items_registration_check", sql`${t.registrationNo} is null or ${t.registrationNo} ~ '^[A-Za-z0-9./ -]{3,40}$'`),
    check("stock_items_pack_check", sql`((${t.purchaseUnit} is null) = (${t.packSize} is null))
      and (${t.purchaseUnit} is null or ${t.purchaseUnit} ~ '^[a-zA-Z][a-zA-Z0-9.]{0,11}$')
      and (${t.packSize} is null or ${t.packSize} between 0.0001 and 1000000 and scale(${t.packSize}) <= 4)`),
    check("stock_items_patient_use_check", sql`${t.patientUse} is null or ${t.patientUse} in (${inList(PATIENT_USES)})`),
    check("stock_items_opened_use_source_check", sql`${t.openedUseSource} is null or length(btrim(${t.openedUseSource})) between 5 and 200`),
    check("stock_items_material_class_check", sql`${t.materialClass} in (${inList(MATERIAL_CLASSES)})`),
  ],
);

export const stockBatches = pgTable(
  "stock_batches",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id").notNull(),
    batchNo: text("batch_no").notNull(),
    expiry: date("expiry").notNull(),
    quantity: numeric("quantity").notNull(),
    state: text("state", { enum: BATCH_STATES }).notNull().default("active"),
    holdReason: text("hold_reason"),
    heldBy: uuid("held_by"),
    heldAt: timestamp("held_at", { withTimezone: true }),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    // P05 (0249, rulebook 31): goods a patient brought back stand in a batch of their own; the batch they came from (FK in 0249) and whether they left the clinic
    returnedFrom: uuid("returned_from"),
    returnedLeft: boolean("returned_left"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_batches_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_batches_item_fk", columns: [t.tenantId, t.itemId], foreignColumns: [stockItems.tenantId, stockItems.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_batches_held_by_fk", columns: [t.tenantId, t.heldBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("stock_batches_tenant_id_id_key").on(t.tenantId, t.id),
    unique("stock_batches_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    unique("stock_batches_tenant_branch_item_id_key").on(t.tenantId, t.branchId, t.itemId, t.id),
    unique("stock_batches_identity_key").on(t.tenantId, t.branchId, t.itemId, t.batchNo, t.expiry),
    index("stock_batches_fefo_idx").on(t.tenantId, t.branchId, t.itemId, t.expiry, t.receivedAt),
    check("stock_batches_no_check", sql`${t.batchNo} ~ '^[A-Za-z0-9][A-Za-z0-9./-]{0,39}$'`),
    check("stock_batches_quantity_check", qty(t.quantity, "0")),
    check("stock_batches_state_check", sql`${t.state} in (${inList(BATCH_STATES)})
      and ((${t.state} = 'active') = (${t.holdReason} is null)) and num_nonnulls(${t.holdReason}, ${t.heldBy}, ${t.heldAt}) in (0, 3)
      and (${t.holdReason} is null or length(btrim(${t.holdReason})) between 3 and 300)`),
    check("stock_batches_returned_check", sql`(${t.returnedFrom} is null) = (${t.returnedLeft} is null)`),
  ],
);

// Depots of a branch (PR-89, DATA-63; T-061). One active default gudang per branch (seeded when the branch is
// created); a ruang depot may name a treatment room of the same branch. Never deleted; created_by null when seeded.
export const depots = pgTable(
  "depots",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    name: text("name").notNull(),
    kind: text("kind", { enum: DEPOT_KINDS }).notNull(),
    roomId: uuid("room_id"),
    isDefault: boolean("is_default").notNull().default(false),
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "depots_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "depots_room_fk", columns: [t.tenantId, t.branchId, t.roomId], foreignColumns: [rooms.tenantId, rooms.branchId, rooms.id] }).onDelete("restrict"),
    foreignKey({ name: "depots_created_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("depots_tenant_id_id_key").on(t.tenantId, t.id),
    unique("depots_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    unique("depots_branch_name_key").on(t.tenantId, t.branchId, t.name),
    uniqueIndex("depots_one_default").on(t.tenantId, t.branchId).where(sql`is_default`),
    check("depots_check", sql`${t.kind} in (${inList(DEPOT_KINDS)}) and length(btrim(${t.name})) between 2 and 60
      and (not ${t.isDefault} or (${t.kind} = 'gudang' and ${t.active})) and (${t.roomId} is null or ${t.kind} = 'ruang')`),
  ],
);

export const openedVials = pgTable(
  "opened_vials",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    depotId: uuid("depot_id").notNull(),
    openedBy: uuid("opened_by").notNull(),
    openedAs: text("opened_as").notNull(),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    useBy: timestamp("use_by", { withTimezone: true }).notNull(),
    remaining: numeric("remaining").notNull(),
    state: text("state", { enum: VIAL_STATES }).notNull().default("open"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "opened_vials_batch_fk", columns: [t.tenantId, t.branchId, t.batchId], foreignColumns: [stockBatches.tenantId, stockBatches.branchId, stockBatches.id] }).onDelete("restrict"),
    foreignKey({ name: "opened_vials_by_fk", columns: [t.tenantId, t.openedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "opened_vials_depot_fk", columns: [t.tenantId, t.branchId, t.depotId], foreignColumns: [depots.tenantId, depots.branchId, depots.id] }).onDelete("restrict"),
    unique("opened_vials_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("opened_vials_one_open").on(t.tenantId, t.batchId, t.depotId).where(sql`state = 'open'`),
    check("opened_vials_check", sql`${qty(t.remaining, "0", "100000")} and ${t.useBy} > ${t.openedAt}
      and ${t.state} in (${inList(VIAL_STATES)}) and ((${t.state} = 'open') = (${t.closedAt} is null))
      and ${t.openedAs} in ('pharmacist','doctor','nurse','therapist')`),
  ],
);

export const stockCounts = pgTable(
  "stock_counts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    blind: boolean("blind").notNull(),
    state: text("state", { enum: COUNT_STATES }).notNull().default("draft"),
    reason: text("reason"),
    thresholdPct: numeric("threshold_pct"),
    exceeds: boolean("exceeds"),
    waitCodes: text("wait_codes").array(), // 0217: why it waited; null for counts from before
    approvalId: uuid("approval_id"),
    startedBy: uuid("started_by").notNull(),
    startedAs: text("started_as").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_counts_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_counts_by_fk", columns: [t.tenantId, t.startedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_counts_approval_fk", columns: [t.tenantId, t.approvalId], foreignColumns: [approvals.tenantId, approvals.id] }).onDelete("restrict"),
    unique("stock_counts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("stock_counts_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    unique("stock_counts_approval_key").on(t.tenantId, t.approvalId),
    index("stock_counts_branch_idx").on(t.tenantId, t.branchId, t.state, t.startedAt),
    check("stock_counts_check", sql`${t.state} in (${inList(COUNT_STATES)}) and ${t.startedAs} in ('pharmacist','manager')
      and (${t.state} <> 'draft' or ${t.submittedAt} is null) and (${t.state} not in ('pending_approval','applied','rejected') or ${t.submittedAt} is not null)
      and ((${t.state} in ('draft','pending_approval')) = (${t.closedAt} is null))
      and ((${t.submittedAt} is null) = (${t.reason} is null)) and (${t.reason} is null or length(btrim(${t.reason})) between 3 and 500)
      and num_nonnulls(${t.thresholdPct}, ${t.exceeds}, ${t.submittedAt}) in (0, 3)
      and (${t.thresholdPct} is null or ${qty(t.thresholdPct, "0", "100")})
      and ((${t.approvalId} is not null) = coalesce(${t.exceeds}, false))
      and (${t.state} <> 'pending_approval' or ${t.approvalId} is not null)
      and (${t.state} <> 'rejected' or ${t.approvalId} is not null)`),
  ],
);

export const stockCountLines = pgTable(
  "stock_count_lines",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    countId: uuid("count_id").notNull(),
    itemId: uuid("item_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    depotId: uuid("depot_id").notNull(),
    systemQty: numeric("system_qty").notNull(),
    countedQty: numeric("counted_qty"),
    countedAt: timestamp("counted_at", { withTimezone: true }),
    countedBy: uuid("counted_by"), // 0217: whoever counted never approves
    counters: uuid("counters").array().notNull().default(sql`'{}'`), // 0230: everyone who counted the line, also when it was corrected later
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_count_lines_count_fk", columns: [t.tenantId, t.branchId, t.countId], foreignColumns: [stockCounts.tenantId, stockCounts.branchId, stockCounts.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_count_lines_batch_fk", columns: [t.tenantId, t.branchId, t.itemId, t.batchId], foreignColumns: [stockBatches.tenantId, stockBatches.branchId, stockBatches.itemId, stockBatches.id] }).onDelete("restrict"),
    unique("stock_count_lines_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({ name: "stock_count_lines_depot_fk", columns: [t.tenantId, t.branchId, t.depotId], foreignColumns: [depots.tenantId, depots.branchId, depots.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_count_lines_by_fk", columns: [t.tenantId, t.countedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("stock_count_lines_batch_key").on(t.tenantId, t.countId, t.batchId, t.depotId),
    check("stock_count_lines_check", sql`${qty(t.systemQty, "0")} and (${t.countedQty} is null or ${qty(t.countedQty, "0")})
      and ((${t.countedQty} is null) = (${t.countedAt} is null))`),
  ],
);

export const stockMovements = pgTable(
  "stock_movements",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    // Order of movements (uuid v7 does not order within one millisecond); per batch the writers hold the batch row.
    seq: bigint("seq", { mode: "number" }).notNull().generatedAlwaysAsIdentity(),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    // T-061: the depot the movement moves stock in or out of, its holding balance after, and the transfer leg.
    depotId: uuid("depot_id").notNull(),
    kind: text("kind", { enum: MOVEMENT_KINDS }).notNull(),
    quantity: numeric("quantity").notNull(),
    balanceAfter: numeric("balance_after").notNull(),
    depotBalanceAfter: numeric("depot_balance_after").notNull(),
    leg: text("leg", { enum: LEGS }),
    reason: text("reason"),
    sourceKind: text("source_kind").notNull(),
    sourceId: uuid("source_id").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_movements_batch_fk", columns: [t.tenantId, t.branchId, t.itemId, t.batchId], foreignColumns: [stockBatches.tenantId, stockBatches.branchId, stockBatches.itemId, stockBatches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_movements_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("stock_movements_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({ name: "stock_movements_depot_fk", columns: [t.tenantId, t.branchId, t.depotId], foreignColumns: [depots.tenantId, depots.branchId, depots.id] }).onDelete("restrict"),
    unique("stock_movements_source_key").on(t.tenantId, t.sourceKind, t.sourceId, t.batchId, t.depotId, t.leg).nullsNotDistinct(),
    index("stock_movements_depot_idx").on(t.tenantId, t.batchId, t.depotId, t.seq),
    index("stock_movements_created_idx").on(t.tenantId, t.createdAt), // 0187 (HYG-AUDIT-109)
    index("stock_movements_card_idx").on(t.tenantId, t.branchId, t.itemId, t.createdAt),
    index("stock_movements_batch_idx").on(t.tenantId, t.batchId, t.seq),
    check("stock_movements_check", sql`${t.kind} in (${inList(MOVEMENT_KINDS)}) and ${qty(t.quantity, "-1000000000")} and ${t.quantity} <> 0
      and ${qty(t.balanceAfter, "0")} and ${t.sourceKind} ~ '^[a-z][a-z_]{1,40}$'
      and (${t.reason} is null or length(btrim(${t.reason})) between 3 and 500)
      and ${qty(t.depotBalanceAfter, "0")}
      and (${t.kind} = 'receive' and ${t.leg} is null and ${t.quantity} > 0
           or ${t.kind} = 'adjust' and ${t.leg} is null
           or ${t.kind} in ('consume','waste','supplier_return','dispense') and ${t.leg} is null and ${t.quantity} < 0
           or ${t.kind} = 'transfer_out' and ${t.leg} is not distinct from 'out' and ${t.quantity} < 0
           or ${t.kind} = 'transfer_in' and ${t.leg} is not distinct from 'in' and ${t.quantity} > 0
           or ${t.kind} in ('issue','return') and (${t.leg} is not distinct from 'out' and ${t.quantity} < 0
                                                  or ${t.leg} is not distinct from 'in' and ${t.quantity} > 0)
           -- T-078 (DATA-61, scenario 15 J2): a product a patient returns on a refund comes back with no leg.
           or ${t.kind} = 'return' and ${t.leg} is null and ${t.quantity} > 0 and ${t.sourceKind} = 'refund')`),
  ],
);

export const stockLevels = pgTable(
  "stock_levels",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id").notNull(),
    minQty: numeric("min_qty").notNull(),
    targetQty: numeric("target_qty").notNull(),
    updatedBy: uuid("updated_by").notNull(),
    updatedAs: text("updated_as").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_levels_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_levels_item_fk", columns: [t.tenantId, t.itemId], foreignColumns: [stockItems.tenantId, stockItems.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_levels_by_fk", columns: [t.tenantId, t.updatedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("stock_levels_tenant_id_id_key").on(t.tenantId, t.id),
    unique("stock_levels_branch_item_key").on(t.tenantId, t.branchId, t.itemId),
    check("stock_levels_check", sql`${qty(t.minQty, "0")} and ${qty(t.targetQty, "0")} and ${t.targetQty} >= ${t.minQty}
      and ${t.updatedAs} in ('pharmacist','purchasing')`),
  ],
);

// The quantity of a batch held in a depot (DATA-63). Σ holdings of a batch = the batch quantity: every movement moves
// both by the same amount (its insert trigger sets both; the holding guard accepts only that).
export const batchHoldings = pgTable(
  "batch_holdings",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    depotId: uuid("depot_id").notNull(),
    itemId: uuid("item_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    quantity: numeric("quantity").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "batch_holdings_depot_fk", columns: [t.tenantId, t.branchId, t.depotId], foreignColumns: [depots.tenantId, depots.branchId, depots.id] }).onDelete("restrict"),
    foreignKey({ name: "batch_holdings_batch_fk", columns: [t.tenantId, t.branchId, t.itemId, t.batchId], foreignColumns: [stockBatches.tenantId, stockBatches.branchId, stockBatches.itemId, stockBatches.id] }).onDelete("restrict"),
    unique("batch_holdings_tenant_id_id_key").on(t.tenantId, t.id),
    unique("batch_holdings_depot_batch_key").on(t.tenantId, t.depotId, t.batchId),
    index("batch_holdings_batch_idx").on(t.tenantId, t.batchId),
    check("batch_holdings_quantity_check", qty(t.quantity, "0")),
  ],
);

// One transfer record (DATA-63): intra-branch posts at once (two linked legs per line); inter-branch is sent (out
// legs) then received (in legs on the destination batch of the same item, number and expiry) or cancelled (in legs
// back on the source). Never deleted.
export const depotTransfers = pgTable(
  "depot_transfers",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    kind: text("kind", { enum: TRANSFER_KINDS }).notNull(),
    fromBranchId: uuid("from_branch_id").notNull(),
    fromDepotId: uuid("from_depot_id").notNull(),
    toBranchId: uuid("to_branch_id").notNull(),
    toDepotId: uuid("to_depot_id"),
    state: text("state", { enum: TRANSFER_STATES }).notNull(),
    commandKey: text("command_key").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    closedBy: uuid("closed_by"),
    closedAs: text("closed_as"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfers_from_fk", columns: [t.tenantId, t.fromBranchId, t.fromDepotId], foreignColumns: [depots.tenantId, depots.branchId, depots.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfers_to_branch_fk", columns: [t.tenantId, t.toBranchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfers_to_fk", columns: [t.tenantId, t.toBranchId, t.toDepotId], foreignColumns: [depots.tenantId, depots.branchId, depots.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfers_created_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfers_closed_by_fk", columns: [t.tenantId, t.closedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("depot_transfers_tenant_id_id_key").on(t.tenantId, t.id),
    unique("depot_transfers_branches_key").on(t.tenantId, t.id, t.fromBranchId, t.toBranchId),
    unique("depot_transfers_command_key").on(t.tenantId, t.commandKey),
    index("depot_transfers_from_idx").on(t.tenantId, t.fromBranchId, t.state, t.createdAt),
    index("depot_transfers_to_idx").on(t.tenantId, t.toBranchId, t.state, t.createdAt),
    check("depot_transfers_check", sql`${t.kind} in (${inList(TRANSFER_KINDS)}) and ${t.state} in (${inList(TRANSFER_STATES)})
      and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$' and ${t.createdAs} in ('pharmacist','purchasing')
      and (${t.kind} = 'intra' and ${t.fromBranchId} = ${t.toBranchId} and ${t.state} = 'posted' and ${t.toDepotId} is not null and ${t.toDepotId} <> ${t.fromDepotId}
           or ${t.kind} = 'inter' and ${t.fromBranchId} <> ${t.toBranchId} and ${t.state} in ('sent','received','cancelled')
              and ((${t.state} = 'received') = (${t.toDepotId} is not null)))
      and ((${t.state} in ('received','cancelled')) = (${t.closedAt} is not null)) and num_nonnulls(${t.closedBy}, ${t.closedAs}, ${t.closedAt}) in (0, 3)
      and (${t.closedAs} is null or ${t.closedAs} in ('pharmacist','purchasing'))`),
  ],
);

export const depotTransferLines = pgTable(
  "depot_transfer_lines",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    transferId: uuid("transfer_id").notNull(),
    fromBranchId: uuid("from_branch_id").notNull(),
    toBranchId: uuid("to_branch_id").notNull(),
    itemId: uuid("item_id").notNull(),
    sourceBatchId: uuid("source_batch_id").notNull(),
    destinationBatchId: uuid("destination_batch_id"),
    quantity: numeric("quantity").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_lines_transfer_fk", columns: [t.tenantId, t.transferId, t.fromBranchId, t.toBranchId],
      foreignColumns: [depotTransfers.tenantId, depotTransfers.id, depotTransfers.fromBranchId, depotTransfers.toBranchId] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_lines_source_fk", columns: [t.tenantId, t.fromBranchId, t.itemId, t.sourceBatchId],
      foreignColumns: [stockBatches.tenantId, stockBatches.branchId, stockBatches.itemId, stockBatches.id] }).onDelete("restrict"),
    foreignKey({ name: "depot_transfer_lines_destination_fk", columns: [t.tenantId, t.toBranchId, t.itemId, t.destinationBatchId],
      foreignColumns: [stockBatches.tenantId, stockBatches.branchId, stockBatches.itemId, stockBatches.id] }).onDelete("restrict"),
    unique("depot_transfer_lines_tenant_id_id_key").on(t.tenantId, t.id),
    unique("depot_transfer_lines_batch_key").on(t.tenantId, t.transferId, t.sourceBatchId),
    check("depot_transfer_lines_check", sql`${qty(t.quantity, "0.0001")} and ${t.quantity} > 0`),
  ],
);

// ── T-062 material lifecycle (PR-16, CLIN-008, DATA-25; migration 0079) ────────────────────────────────────────
// A request names stock items for an open visit and a room depot and moves no stock. One issue per request moves the
// picked batches from a source depot into the room depot (two linked `issue` legs per batch; the batch quantity is
// unchanged). One consumption per request uses them: standard and precise lines write `consume` from the room depot;
// a bulk line records an estimate and no movement (room counts own bulk items). Returns (pending until the
// pharmacist decides usable or waste) and wastes close the rest. Child rows name (tenant, branch, request, item, line)
// and a batch of that item at that branch, so the database ties each one to its request line. All rows are written
// by the 0079 definers; children are insert-only.
const ROOM_ROLES = sql.raw("'doctor','nurse','therapist'");
const KEY = (c: unknown) => sql`${c} ~ '^[A-Za-z0-9_.:-]{8,128}$'`;

export const materialRequests = pgTable(
  "material_requests",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    visitId: uuid("visit_id").notNull(),
    planItemId: uuid("plan_item_id"),
    roomDepotId: uuid("room_depot_id").notNull(),
    state: text("state", { enum: MATERIAL_REQUEST_STATES }).notNull().default("open"),
    commandKey: text("command_key").notNull(),
    requestedBy: uuid("requested_by").notNull(),
    requestedAs: text("requested_as").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "material_requests_visit_fk", columns: [t.tenantId, t.branchId, t.visitId], foreignColumns: [visits.tenantId, visits.branchId, visits.id] }).onDelete("restrict"),
    foreignKey({ name: "material_requests_plan_item_fk", columns: [t.tenantId, t.planItemId], foreignColumns: [planItems.tenantId, planItems.id] }).onDelete("restrict"),
    foreignKey({ name: "material_requests_room_fk", columns: [t.tenantId, t.branchId, t.roomDepotId], foreignColumns: [depots.tenantId, depots.branchId, depots.id] }).onDelete("restrict"),
    foreignKey({ name: "material_requests_by_fk", columns: [t.tenantId, t.requestedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("material_requests_tenant_id_id_key").on(t.tenantId, t.id),
    unique("material_requests_branch_key").on(t.tenantId, t.branchId, t.id),
    unique("material_requests_visit_key").on(t.tenantId, t.visitId, t.id),
    unique("material_requests_command_key").on(t.tenantId, t.commandKey),
    index("material_requests_queue_idx").on(t.tenantId, t.branchId, t.state, t.requestedAt),
    check("material_requests_check", sql`${t.state} in (${inList(MATERIAL_REQUEST_STATES)}) and ${KEY(t.commandKey)}
      and ${t.requestedAs} in (${ROOM_ROLES},'pharmacist') and ((${t.state} in ('reconciled','cancelled')) = (${t.closedAt} is not null))`),
  ],
);

export const materialRequestLines = pgTable(
  "material_request_lines",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    requestId: uuid("request_id").notNull(),
    itemId: uuid("item_id").notNull(),
    // The item's class when requested: the whole lifecycle of the line follows it.
    materialClass: text("material_class", { enum: MATERIAL_CLASSES }).notNull(),
    requestedQty: numeric("requested_qty").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "material_request_lines_request_fk", columns: [t.tenantId, t.branchId, t.requestId], foreignColumns: [materialRequests.tenantId, materialRequests.branchId, materialRequests.id] }).onDelete("restrict"),
    foreignKey({ name: "material_request_lines_item_fk", columns: [t.tenantId, t.itemId], foreignColumns: [stockItems.tenantId, stockItems.id] }).onDelete("restrict"),
    unique("material_request_lines_tenant_id_id_key").on(t.tenantId, t.id),
    unique("material_request_lines_item_key").on(t.tenantId, t.requestId, t.itemId),
    unique("material_request_lines_scope_key").on(t.tenantId, t.branchId, t.requestId, t.itemId, t.id),
    check("material_request_lines_check", sql`${t.materialClass} in (${inList(MATERIAL_CLASSES)}) and ${qty(t.requestedQty, "0.0001")} and ${t.requestedQty} > 0`),
  ],
);

export const materialIssues = pgTable(
  "material_issues",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    requestId: uuid("request_id").notNull(),
    fromDepotId: uuid("from_depot_id").notNull(),
    commandKey: text("command_key").notNull(),
    issuedBy: uuid("issued_by").notNull(),
    issuedAs: text("issued_as").notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "material_issues_request_fk", columns: [t.tenantId, t.branchId, t.requestId], foreignColumns: [materialRequests.tenantId, materialRequests.branchId, materialRequests.id] }).onDelete("restrict"),
    foreignKey({ name: "material_issues_depot_fk", columns: [t.tenantId, t.branchId, t.fromDepotId], foreignColumns: [depots.tenantId, depots.branchId, depots.id] }).onDelete("restrict"),
    foreignKey({ name: "material_issues_by_fk", columns: [t.tenantId, t.issuedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("material_issues_tenant_id_id_key").on(t.tenantId, t.id),
    unique("material_issues_request_key").on(t.tenantId, t.requestId),
    unique("material_issues_scope_key").on(t.tenantId, t.requestId, t.id),
    unique("material_issues_command_key").on(t.tenantId, t.commandKey),
    check("material_issues_check", sql`${KEY(t.commandKey)} and ${t.issuedAs} = 'pharmacist'`),
  ],
);

export const materialIssueLines = pgTable(
  "material_issue_lines",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    requestId: uuid("request_id").notNull(),
    issueId: uuid("issue_id").notNull(),
    requestLineId: uuid("request_line_id").notNull(),
    itemId: uuid("item_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    quantity: numeric("quantity").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "material_issue_lines_issue_fk", columns: [t.tenantId, t.requestId, t.issueId], foreignColumns: [materialIssues.tenantId, materialIssues.requestId, materialIssues.id] }).onDelete("restrict"),
    foreignKey({ name: "material_issue_lines_line_fk", columns: [t.tenantId, t.branchId, t.requestId, t.itemId, t.requestLineId],
      foreignColumns: [materialRequestLines.tenantId, materialRequestLines.branchId, materialRequestLines.requestId, materialRequestLines.itemId, materialRequestLines.id] }).onDelete("restrict"),
    foreignKey({ name: "material_issue_lines_batch_fk", columns: [t.tenantId, t.branchId, t.itemId, t.batchId], foreignColumns: [stockBatches.tenantId, stockBatches.branchId, stockBatches.itemId, stockBatches.id] }).onDelete("restrict"),
    unique("material_issue_lines_tenant_id_id_key").on(t.tenantId, t.id),
    unique("material_issue_lines_batch_key").on(t.tenantId, t.issueId, t.batchId),
    check("material_issue_lines_check", sql`${qty(t.quantity, "0.0001")} and ${t.quantity} > 0`),
  ],
);

export const materialConsumptions = pgTable(
  "material_consumptions",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    requestId: uuid("request_id").notNull(),
    commandKey: text("command_key").notNull(),
    consumedBy: uuid("consumed_by").notNull(),
    consumedAs: text("consumed_as").notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "material_consumptions_request_fk", columns: [t.tenantId, t.branchId, t.requestId], foreignColumns: [materialRequests.tenantId, materialRequests.branchId, materialRequests.id] }).onDelete("restrict"),
    foreignKey({ name: "material_consumptions_by_fk", columns: [t.tenantId, t.consumedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("material_consumptions_tenant_id_id_key").on(t.tenantId, t.id),
    // CLIN-008 / DATA-25: one consumption per request (T-064's execution binds 1:1 to its request).
    unique("material_consumptions_request_key").on(t.tenantId, t.requestId),
    unique("material_consumptions_scope_key").on(t.tenantId, t.requestId, t.id),
    unique("material_consumptions_command_key").on(t.tenantId, t.commandKey),
    check("material_consumptions_check", sql`${KEY(t.commandKey)} and ${t.consumedAs} in (${ROOM_ROLES})`),
  ],
);

export const materialConsumptionLines = pgTable(
  "material_consumption_lines",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    requestId: uuid("request_id").notNull(),
    consumptionId: uuid("consumption_id").notNull(),
    requestLineId: uuid("request_line_id").notNull(),
    itemId: uuid("item_id").notNull(),
    // null for a bulk estimate and for a line used 0 (nothing moved).
    batchId: uuid("batch_id"),
    quantity: numeric("quantity").notNull(),
    classUsed: text("class_used", { enum: MATERIAL_CLASSES }).notNull(),
    estimated: boolean("estimated").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "material_consumption_lines_header_fk", columns: [t.tenantId, t.requestId, t.consumptionId], foreignColumns: [materialConsumptions.tenantId, materialConsumptions.requestId, materialConsumptions.id] }).onDelete("restrict"),
    foreignKey({ name: "material_consumption_lines_line_fk", columns: [t.tenantId, t.branchId, t.requestId, t.itemId, t.requestLineId],
      foreignColumns: [materialRequestLines.tenantId, materialRequestLines.branchId, materialRequestLines.requestId, materialRequestLines.itemId, materialRequestLines.id] }).onDelete("restrict"),
    foreignKey({ name: "material_consumption_lines_batch_fk", columns: [t.tenantId, t.branchId, t.itemId, t.batchId], foreignColumns: [stockBatches.tenantId, stockBatches.branchId, stockBatches.itemId, stockBatches.id] }).onDelete("restrict"),
    unique("material_consumption_lines_tenant_id_id_key").on(t.tenantId, t.id),
    unique("material_consumption_lines_batch_key").on(t.tenantId, t.consumptionId, t.requestLineId, t.batchId).nullsNotDistinct(),
    check("material_consumption_lines_check", sql`${t.classUsed} in (${inList(MATERIAL_CLASSES)}) and ${qty(t.quantity, "0")}
      and ${t.estimated} = (${t.classUsed} = 'bulk') and ((${t.batchId} is null) = (${t.estimated} or ${t.quantity} = 0))`),
  ],
);

export const materialReturns = pgTable(
  "material_returns",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    requestId: uuid("request_id").notNull(),
    condition: text("condition", { enum: RETURN_CONDITIONS }).notNull(),
    state: text("state", { enum: RETURN_STATES }).notNull().default("pending"),
    toDepotId: uuid("to_depot_id"),
    commandKey: text("command_key").notNull(),
    proposedBy: uuid("proposed_by").notNull(),
    proposedAs: text("proposed_as").notNull(),
    proposedAt: timestamp("proposed_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    decidedBy: uuid("decided_by"),
    decidedAs: text("decided_as"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    coldConfirmed: boolean("cold_confirmed"), // 0217 (STOCK-27)
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "material_returns_request_fk", columns: [t.tenantId, t.branchId, t.requestId], foreignColumns: [materialRequests.tenantId, materialRequests.branchId, materialRequests.id] }).onDelete("restrict"),
    foreignKey({ name: "material_returns_depot_fk", columns: [t.tenantId, t.branchId, t.toDepotId], foreignColumns: [depots.tenantId, depots.branchId, depots.id] }).onDelete("restrict"),
    foreignKey({ name: "material_returns_by_fk", columns: [t.tenantId, t.proposedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "material_returns_decided_by_fk", columns: [t.tenantId, t.decidedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("material_returns_tenant_id_id_key").on(t.tenantId, t.id),
    unique("material_returns_scope_key").on(t.tenantId, t.requestId, t.id),
    unique("material_returns_command_key").on(t.tenantId, t.commandKey),
    index("material_returns_queue_idx").on(t.tenantId, t.branchId, t.state),
    check("material_returns_check", sql`${t.condition} in (${inList(RETURN_CONDITIONS)}) and ${t.state} in (${inList(RETURN_STATES)}) and ${KEY(t.commandKey)}
      and ${t.proposedAs} in (${ROOM_ROLES}) and ((${t.state} = 'usable') = (${t.toDepotId} is not null))
      and (${t.state} <> 'usable' or ${t.condition} <> 'damaged')
      and ((${t.state} = 'pending') = (${t.decidedAt} is null)) and num_nonnulls(${t.decidedBy}, ${t.decidedAs}, ${t.decidedAt}) in (0, 3)
      and (${t.decidedAs} is null or ${t.decidedAs} = 'pharmacist')`),
  ],
);

export const materialReturnLines = pgTable(
  "material_return_lines",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    requestId: uuid("request_id").notNull(),
    returnId: uuid("return_id").notNull(),
    requestLineId: uuid("request_line_id").notNull(),
    itemId: uuid("item_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    quantity: numeric("quantity").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "material_return_lines_header_fk", columns: [t.tenantId, t.requestId, t.returnId], foreignColumns: [materialReturns.tenantId, materialReturns.requestId, materialReturns.id] }).onDelete("restrict"),
    foreignKey({ name: "material_return_lines_line_fk", columns: [t.tenantId, t.branchId, t.requestId, t.itemId, t.requestLineId],
      foreignColumns: [materialRequestLines.tenantId, materialRequestLines.branchId, materialRequestLines.requestId, materialRequestLines.itemId, materialRequestLines.id] }).onDelete("restrict"),
    foreignKey({ name: "material_return_lines_batch_fk", columns: [t.tenantId, t.branchId, t.itemId, t.batchId], foreignColumns: [stockBatches.tenantId, stockBatches.branchId, stockBatches.itemId, stockBatches.id] }).onDelete("restrict"),
    unique("material_return_lines_tenant_id_id_key").on(t.tenantId, t.id),
    unique("material_return_lines_batch_key").on(t.tenantId, t.returnId, t.batchId),
    check("material_return_lines_check", sql`${qty(t.quantity, "0.0001")} and ${t.quantity} > 0`),
  ],
);

export const materialWastes = pgTable(
  "material_wastes",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    requestId: uuid("request_id").notNull(),
    reason: text("reason").notNull(),
    commandKey: text("command_key").notNull(),
    wastedBy: uuid("wasted_by").notNull(),
    wastedAs: text("wasted_as").notNull(),
    wastedAt: timestamp("wasted_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "material_wastes_request_fk", columns: [t.tenantId, t.branchId, t.requestId], foreignColumns: [materialRequests.tenantId, materialRequests.branchId, materialRequests.id] }).onDelete("restrict"),
    foreignKey({ name: "material_wastes_by_fk", columns: [t.tenantId, t.wastedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("material_wastes_tenant_id_id_key").on(t.tenantId, t.id),
    unique("material_wastes_scope_key").on(t.tenantId, t.requestId, t.id),
    unique("material_wastes_command_key").on(t.tenantId, t.commandKey),
    check("material_wastes_check", sql`${KEY(t.commandKey)} and ${t.wastedAs} in (${ROOM_ROLES}) and length(btrim(${t.reason})) between 3 and 500`),
  ],
);

export const materialWasteLines = pgTable(
  "material_waste_lines",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    requestId: uuid("request_id").notNull(),
    wasteId: uuid("waste_id").notNull(),
    requestLineId: uuid("request_line_id").notNull(),
    itemId: uuid("item_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    quantity: numeric("quantity").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "material_waste_lines_header_fk", columns: [t.tenantId, t.requestId, t.wasteId], foreignColumns: [materialWastes.tenantId, materialWastes.requestId, materialWastes.id] }).onDelete("restrict"),
    foreignKey({ name: "material_waste_lines_line_fk", columns: [t.tenantId, t.branchId, t.requestId, t.itemId, t.requestLineId],
      foreignColumns: [materialRequestLines.tenantId, materialRequestLines.branchId, materialRequestLines.requestId, materialRequestLines.itemId, materialRequestLines.id] }).onDelete("restrict"),
    foreignKey({ name: "material_waste_lines_batch_fk", columns: [t.tenantId, t.branchId, t.itemId, t.batchId], foreignColumns: [stockBatches.tenantId, stockBatches.branchId, stockBatches.itemId, stockBatches.id] }).onDelete("restrict"),
    unique("material_waste_lines_tenant_id_id_key").on(t.tenantId, t.id),
    unique("material_waste_lines_batch_key").on(t.tenantId, t.wasteId, t.batchId),
    check("material_waste_lines_check", sql`${qty(t.quantity, "0.0001")} and ${t.quantity} > 0`),
  ],
);

// ── T-063 moving average cost per item per branch (PR-46, A-13, BILL-26, BILL-35; migration 0080) ──────────────────
// Written only by the AFTER INSERT trigger stock_movements_value: one value row per movement (signed value, signed
// uncosted units, and the afters of its (branch, item)), then the cost row moves to those afters. Money in integer
// rupiah (bigint); the average is a rate over the costed units (value / (quantity − uncosted)). Costed units leave
// first; uncosted units (receipts without a cost, the 0080 backfill) carry value 0.
const MONEY = "1000000000000000000";
export const stockCosts = pgTable(
  "stock_costs",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id").notNull(),
    quantity: numeric("quantity").notNull().default("0"),
    value: bigint("value", { mode: "number" }).notNull().default(0),
    uncostedQuantity: numeric("uncosted_quantity").notNull().default("0"),
    lastUnitCost: numeric("last_unit_cost"),
    lastSeq: bigint("last_seq", { mode: "number" }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_costs_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_costs_item_fk", columns: [t.tenantId, t.itemId], foreignColumns: [stockItems.tenantId, stockItems.id] }).onDelete("restrict"),
    unique("stock_costs_tenant_id_id_key").on(t.tenantId, t.id),
    unique("stock_costs_item_key").on(t.tenantId, t.branchId, t.itemId),
    check("stock_costs_check", sql`${qty(t.quantity, "0", "1000000000000")} and ${qty(t.uncostedQuantity, "0", "1000000000000")} and ${t.uncostedQuantity} <= ${t.quantity}
      and ${t.value} between 0 and ${sql.raw(MONEY)} and (${t.quantity} > ${t.uncostedQuantity} or ${t.value} = 0)
      and (${t.lastUnitCost} is null or ${t.lastUnitCost} between 0 and 1000000000 and scale(${t.lastUnitCost}) <= 4)`),
  ],
);

export const stockMovementValues = pgTable(
  "stock_movement_values",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id").notNull(),
    movementId: uuid("movement_id").notNull(),
    seq: bigint("seq", { mode: "number" }).notNull(),
    quantity: numeric("quantity").notNull(),
    value: bigint("value", { mode: "number" }).notNull(),
    uncostedQty: numeric("uncosted_qty").notNull(),
    unitCost: numeric("unit_cost"),
    quantityAfter: numeric("quantity_after").notNull(),
    valueAfter: bigint("value_after", { mode: "number" }).notNull(),
    uncostedAfter: numeric("uncosted_after").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_movement_values_movement_fk", columns: [t.tenantId, t.movementId], foreignColumns: [stockMovements.tenantId, stockMovements.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_movement_values_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_movement_values_item_fk", columns: [t.tenantId, t.itemId], foreignColumns: [stockItems.tenantId, stockItems.id] }).onDelete("restrict"),
    unique("stock_movement_values_tenant_id_id_key").on(t.tenantId, t.id),
    unique("stock_movement_values_movement_key").on(t.tenantId, t.movementId),
    index("stock_movement_values_item_idx").on(t.tenantId, t.branchId, t.itemId, t.seq),
    check("stock_movement_values_check", sql`${qty(t.quantity, "-1000000000")} and ${t.quantity} <> 0
      and ${qty(t.uncostedQty, "-1000000000")} and abs(${t.uncostedQty}) <= abs(${t.quantity}) and sign(${t.uncostedQty}) in (0, sign(${t.quantity}))
      and ${t.value} between -${sql.raw(MONEY)} and ${sql.raw(MONEY)} and sign(${t.value}) in (0, sign(${t.quantity}))
      and (${t.unitCost} is null or ${t.unitCost} between 0 and 1000000000 and scale(${t.unitCost}) <= 4)
      and ${qty(t.quantityAfter, "0", "1000000000000")} and ${qty(t.uncostedAfter, "0", "1000000000000")} and ${t.uncostedAfter} <= ${t.quantityAfter}
      and ${t.valueAfter} between 0 and ${sql.raw(MONEY)} and (${t.quantityAfter} > ${t.uncostedAfter} or ${t.valueAfter} = 0)`),
  ],
);

export const stockReceiptCosts = pgTable(
  "stock_receipt_costs",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id").notNull(),
    sourceKind: text("source_kind").notNull(),
    sourceId: uuid("source_id").notNull(),
    unitCost: bigint("unit_cost", { mode: "number" }).notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_receipt_costs_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_receipt_costs_item_fk", columns: [t.tenantId, t.itemId], foreignColumns: [stockItems.tenantId, stockItems.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_receipt_costs_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("stock_receipt_costs_tenant_id_id_key").on(t.tenantId, t.id),
    unique("stock_receipt_costs_source_key").on(t.tenantId, t.sourceKind, t.sourceId, t.itemId),
    check("stock_receipt_costs_check", sql`${t.unitCost} between 0 and 1000000000 and ${t.sourceKind} ~ '^[a-z][a-z_]{1,40}$'
      and ${t.createdAs} in ('pharmacist','purchasing')`),
  ],
);

// Stock alerts (PR-89, RES3B-04; migration 0199): one row per item below its minimum until it recovers, per batch and warning term, and per
// opened vial past its use-by. Written by the daily scan only; read through stock_alert_list.
export const STOCK_ALERT_KINDS = ["low", "near_expiry", "vial_lapsed", "empty"] as const; // empty: 0217, one more message at zero
export const stockAlerts = pgTable(
  "stock_alerts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    kind: text("kind", { enum: STOCK_ALERT_KINDS }).notNull(),
    itemId: uuid("item_id").notNull(),
    batchId: uuid("batch_id"),
    vialId: uuid("vial_id"),
    thresholdQty: numeric("threshold_qty"),
    thresholdDays: integer("threshold_days"),
    alertedAt: timestamp("alerted_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_alerts_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_alerts_item_fk", columns: [t.tenantId, t.itemId], foreignColumns: [stockItems.tenantId, stockItems.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_alerts_batch_fk", columns: [t.tenantId, t.branchId, t.itemId, t.batchId],
                 foreignColumns: [stockBatches.tenantId, stockBatches.branchId, stockBatches.itemId, stockBatches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_alerts_vial_fk", columns: [t.tenantId, t.vialId], foreignColumns: [openedVials.tenantId, openedVials.id] }).onDelete("restrict"),
    unique("stock_alerts_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("stock_alerts_low_open").on(t.tenantId, t.branchId, t.itemId).where(sql`kind = 'low' and resolved_at is null`),
    uniqueIndex("stock_alerts_empty_open").on(t.tenantId, t.branchId, t.itemId).where(sql`kind = 'empty' and resolved_at is null`),
    uniqueIndex("stock_alerts_batch_once").on(t.tenantId, t.batchId, t.thresholdDays).where(sql`kind = 'near_expiry'`),
    uniqueIndex("stock_alerts_vial_once").on(t.tenantId, t.vialId).where(sql`kind = 'vial_lapsed'`),
    check("stock_alerts_kind_check", sql`case ${t.kind}
        when 'low' then ${t.thresholdQty} is not null and num_nonnulls(${t.batchId}, ${t.vialId}, ${t.thresholdDays}) = 0
        when 'empty' then ${t.thresholdQty} is not null and num_nonnulls(${t.batchId}, ${t.vialId}, ${t.thresholdDays}) = 0
        when 'near_expiry' then num_nonnulls(${t.batchId}, ${t.thresholdDays}) = 2 and num_nonnulls(${t.vialId}, ${t.thresholdQty}, ${t.resolvedAt}) = 0
        when 'vial_lapsed' then num_nonnulls(${t.batchId}, ${t.vialId}) = 2 and num_nonnulls(${t.thresholdQty}, ${t.thresholdDays}, ${t.resolvedAt}) = 0
        else false end`),
  ],
);

// ── 0217 (P16, N08): append-only histories, written and read by their definers only ───────────────────────────────────────────────────────────
const written = {
  by: uuid("by").notNull(),
  as: text("as").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
};
// Setting and removing the marks 'toksin' and 'nilai tinggi' (STOCK-12): a removal has a reason.
export const stockItemMarks = pgTable(
  "stock_item_marks",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    itemId: uuid("item_id").notNull(),
    mark: text("mark").notNull(),
    active: boolean("active").notNull(),
    reason: text("reason"),
    ...written,
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_item_marks_item_fk", columns: [t.tenantId, t.itemId], foreignColumns: [stockItems.tenantId, stockItems.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_item_marks_by_fk", columns: [t.tenantId, t.by], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("stock_item_marks_tenant_id_id_key").on(t.tenantId, t.id),
    index("stock_item_marks_item_idx").on(t.tenantId, t.itemId, t.at),
    check("stock_item_marks_check", sql`${t.mark} in ('toxin','high_value') and (${t.active} or ${t.reason} is not null)
      and (${t.reason} is null or length(btrim(${t.reason})) between 3 and 300)`),
  ],
);
// How many days one unit of a cosmetic lasts (0243, rule 147): append-only; the value in force on the day of handover counts, null = no reminder.
export const stockRefillDays = pgTable(
  "stock_refill_days",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    itemId: uuid("item_id").notNull(),
    days: smallint("days"),
    commandKey: text("command_key").notNull(),
    ...written,
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_refill_days_item_fk", columns: [t.tenantId, t.itemId], foreignColumns: [stockItems.tenantId, stockItems.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_refill_days_by_fk", columns: [t.tenantId, t.by], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("stock_refill_days_tenant_id_id_key").on(t.tenantId, t.id),
    unique("stock_refill_days_command_key").on(t.tenantId, t.commandKey),
    index("stock_refill_days_item_idx").on(t.tenantId, t.itemId, t.at),
    check("stock_refill_days_check", sql`(${t.days} is null or ${t.days} between 1 and 365) and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);
// 0253 (P17, STOCK-19, 20, 22): what a product is and what stands on its pack; append-only, the newest row counts. Set by the pharmacist.
export const PRODUCT_GROUPS = ["prescription", "otc", "cosmetic", "device", "compounded"] as const;
export const stockItemProfiles = pgTable(
  "stock_item_profiles",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    itemId: uuid("item_id").notNull(),
    productGroup: text("product_group", { enum: PRODUCT_GROUPS }).notNull(),
    injectable: boolean("injectable").notNull(),
    noPackNumber: boolean("no_pack_number").notNull(),
    maker: text("maker"),
    form: text("form"),
    strength: text("strength"),
    packContent: text("pack_content"),
    commandKey: text("command_key").notNull(),
    ...written,
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_item_profiles_item_fk", columns: [t.tenantId, t.itemId], foreignColumns: [stockItems.tenantId, stockItems.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_item_profiles_by_fk", columns: [t.tenantId, t.by], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("stock_item_profiles_tenant_id_id_key").on(t.tenantId, t.id),
    unique("stock_item_profiles_command_key").on(t.tenantId, t.commandKey),
    index("stock_item_profiles_item_idx").on(t.tenantId, t.itemId, t.at),
    check("stock_item_profiles_check", sql`${t.productGroup} in ('prescription','otc','cosmetic','device','compounded')
      and (${t.as} = 'pharmacist' or ${t.as} = 'facility_head' and ${t.productGroup} in ('cosmetic','device'))
      and not (${t.injectable} and ${t.productGroup} = 'cosmetic')
      and (${t.maker} is null or length(btrim(${t.maker})) between 2 and 120)
      and (${t.form} is null or length(btrim(${t.form})) between 2 and 60)
      and (${t.strength} is null or length(btrim(${t.strength})) between 1 and 60)
      and (${t.packContent} is null or length(btrim(${t.packContent})) between 1 and 60)
      and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);
// 0253: from which day the clinic refuses a product without a group or a number, and a medicine without its days. No row = not in force.
export const pharmacyRuleStarts = pgTable(
  "pharmacy_rule_starts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    startsOn: date("starts_on").notNull(),
    active: boolean("active").notNull(),
    commandKey: text("command_key").notNull(),
    ...written,
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "pharmacy_rule_starts_by_fk", columns: [t.tenantId, t.by], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("pharmacy_rule_starts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("pharmacy_rule_starts_command_key").on(t.tenantId, t.commandKey),
    index("pharmacy_rule_starts_at_idx").on(t.tenantId, t.at),
    check("pharmacy_rule_starts_check", sql`${t.as} in ('owner','pharmacist') and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);
// The reason of a count line that differs (STOCK-13); the newest one counts.
export const stockCountLineNotes = pgTable(
  "stock_count_line_notes",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    countId: uuid("count_id").notNull(),
    lineId: uuid("line_id").notNull(),
    note: text("note").notNull(),
    ...written,
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_count_line_notes_count_fk", columns: [t.tenantId, t.branchId, t.countId], foreignColumns: [stockCounts.tenantId, stockCounts.branchId, stockCounts.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_count_line_notes_line_fk", columns: [t.tenantId, t.lineId], foreignColumns: [stockCountLines.tenantId, stockCountLines.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_count_line_notes_by_fk", columns: [t.tenantId, t.by], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("stock_count_line_notes_tenant_id_id_key").on(t.tenantId, t.id),
    index("stock_count_line_notes_line_idx").on(t.tenantId, t.lineId, t.at),
    check("stock_count_line_notes_check", sql`length(btrim(${t.note})) between 3 and 300`),
  ],
);
// The papers of a disposal that was carried out (STOCK-18): packaging destroyed, the waste handler and its hand-over note.
export const stockDisposalPapers = pgTable(
  "stock_disposal_papers",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    disposalId: uuid("disposal_id").notNull(), // stock_disposals (0147) has no Drizzle table; its foreign key is in the migration
    packagingDestroyed: boolean("packaging_destroyed").notNull(),
    handlerName: text("handler_name"),
    handoverNo: text("handover_no"),
    ...written,
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_disposal_papers_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_disposal_papers_by_fk", columns: [t.tenantId, t.by], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("stock_disposal_papers_tenant_id_id_key").on(t.tenantId, t.id),
    index("stock_disposal_papers_idx").on(t.tenantId, t.disposalId, t.at),
    check("stock_disposal_papers_check", sql`((${t.handlerName} is null) = (${t.handoverNo} is null))
      and (${t.handlerName} is null or length(btrim(${t.handlerName})) between 2 and 120)
      and (${t.handoverNo} is null or length(btrim(${t.handoverNo})) between 1 and 60)`),
  ],
);
// The doctor's reason to use an opened single-patient vial for a second patient (STOCK-07).
export const materialVialReasons = pgTable(
  "material_vial_reasons",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    requestId: uuid("request_id").notNull(),
    vialId: uuid("vial_id").notNull(),
    reason: text("reason").notNull(),
    ...written,
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "material_vial_reasons_request_fk", columns: [t.tenantId, t.branchId, t.requestId], foreignColumns: [materialRequests.tenantId, materialRequests.branchId, materialRequests.id] }).onDelete("restrict"),
    foreignKey({ name: "material_vial_reasons_vial_fk", columns: [t.tenantId, t.vialId], foreignColumns: [openedVials.tenantId, openedVials.id] }).onDelete("restrict"),
    foreignKey({ name: "material_vial_reasons_by_fk", columns: [t.tenantId, t.by], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("material_vial_reasons_tenant_id_id_key").on(t.tenantId, t.id),
    index("material_vial_reasons_idx").on(t.tenantId, t.requestId, t.vialId),
    check("material_vial_reasons_check", sql`length(btrim(${t.reason})) between 3 and 500 and ${t.as} = 'doctor'`),
  ],
);

// 0233 (P03, rulebook 26): a tester or sachet out of stock: which batch, how much, who used it. Insert-only; never a medicine.
export const stockSamples = pgTable(
  "stock_samples",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    depotId: uuid("depot_id").notNull(),
    quantity: numeric("quantity").notNull(),
    usedBy: uuid("used_by").notNull(),
    note: text("note"),
    commandKey: text("command_key").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAs: text("recorded_as").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_samples_batch_fk", columns: [t.tenantId, t.batchId], foreignColumns: [stockBatches.tenantId, stockBatches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_samples_item_fk", columns: [t.tenantId, t.itemId], foreignColumns: [stockItems.tenantId, stockItems.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_samples_depot_fk", columns: [t.tenantId, t.branchId, t.depotId], foreignColumns: [depots.tenantId, depots.branchId, depots.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_samples_used_by_fk", columns: [t.tenantId, t.usedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_samples_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("stock_samples_tenant_id_id_key").on(t.tenantId, t.id),
    unique("stock_samples_command_key").on(t.tenantId, t.commandKey),
    index("stock_samples_branch_idx").on(t.tenantId, t.branchId, t.recordedAt),
    check("stock_samples_check", sql`${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$' and ${t.recordedAs} = 'pharmacist'
      and ${t.quantity} > 0 and scale(${t.quantity}) <= 4 and (${t.note} is null or length(btrim(${t.note})) between 3 and 300)`),
  ],
);
// 0388: goods that broke or that the clinic used itself: which batch, how much, why, and its value then. Insert-only; never medicine, toxin or high value.
export const stockOuts = pgTable(
  "stock_outs",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    depotId: uuid("depot_id").notNull(),
    quantity: numeric("quantity").notNull(),
    reason: text("reason", { enum: ["broken", "clinic_use"] }).notNull(),
    note: text("note"),
    valueRupiah: bigint("value_rupiah", { mode: "number" }).notNull(),
    commandKey: text("command_key").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAs: text("recorded_as").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_outs_batch_fk", columns: [t.tenantId, t.batchId], foreignColumns: [stockBatches.tenantId, stockBatches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_outs_item_fk", columns: [t.tenantId, t.itemId], foreignColumns: [stockItems.tenantId, stockItems.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_outs_depot_fk", columns: [t.tenantId, t.branchId, t.depotId], foreignColumns: [depots.tenantId, depots.branchId, depots.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_outs_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("stock_outs_tenant_id_id_key").on(t.tenantId, t.id),
    unique("stock_outs_command_key").on(t.tenantId, t.commandKey),
    index("stock_outs_branch_idx").on(t.tenantId, t.branchId, t.recordedAt),
    check("stock_outs_check", sql`${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$' and ${t.recordedAs} = 'pharmacist' and ${t.reason} in ('broken','clinic_use')
      and ${t.quantity} > 0 and scale(${t.quantity}) <= 4 and ${t.valueRupiah} >= 0 and (${t.note} is null or length(btrim(${t.note})) between 3 and 300)`),
  ],
);
// 0388: whether a product whose registration number has ended may still be sold; the pharmacist's choice for the clinic, append-only, no row = it may.
export const registrationEndChoices = pgTable(
  "registration_end_choices",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    active: boolean("active").notNull(),
    commandKey: text("command_key").notNull(),
    by: uuid("by").notNull(),
    as: text("as").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "registration_end_choices_by_fk", columns: [t.tenantId, t.by], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("registration_end_choices_tenant_id_id_key").on(t.tenantId, t.id),
    unique("registration_end_choices_command_key").on(t.tenantId, t.commandKey),
    index("registration_end_choices_at_idx").on(t.tenantId, t.at),
    check("registration_end_choices_check", sql`${t.as} = 'pharmacist' and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);
// P14 (0330): the letter behind a recalled batch and when the goods went back; every save is a new row, the newest counts.
export const stockRecallLetters = pgTable(
  "stock_recall_letters",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    recallClass: text("recall_class", { enum: ["I", "II", "III"] }),
    letterNo: text("letter_no"),
    letterDate: date("letter_date"),
    returnBy: date("return_by"),
    returnedOn: date("returned_on"),
    note: text("note"),
    commandKey: text("command_key").notNull(),
    ...written,
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_recall_letters_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_recall_letters_by_fk", columns: [t.tenantId, t.by], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_recall_letters_batch_fk", columns: [t.tenantId, t.branchId, t.batchId], foreignColumns: [stockBatches.tenantId, stockBatches.branchId, stockBatches.id] }).onDelete("restrict"),
    unique("stock_recall_letters_tenant_id_id_key").on(t.tenantId, t.id),
    unique("stock_recall_letters_command_key").on(t.tenantId, t.commandKey),
    index("stock_recall_letters_batch_idx").on(t.tenantId, t.batchId, t.at),
    check("stock_recall_letters_check", sql`num_nonnulls(${t.recallClass}, ${t.letterNo}, ${t.letterDate}, ${t.returnBy}, ${t.returnedOn}) > 0
      and (${t.recallClass} is null or ${t.recallClass} in ('I','II','III')) and (${t.letterNo} is null or length(btrim(${t.letterNo})) between 1 and 80)
      and (${t.returnBy} is null or ${t.letterDate} is null or ${t.returnBy} >= ${t.letterDate}) and (${t.note} is null or length(btrim(${t.note})) between 3 and 300)
      and ${t.as} = 'pharmacist' and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);
// P15 (0330): to whom a carried out destruction was reported, when and under which number; the newest row counts.
export const stockDisposalNotices = pgTable(
  "stock_disposal_notices",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    disposalId: uuid("disposal_id").notNull(), // stock_disposals (0147) has no Drizzle table; its foreign key is in the migration
    reportedTo: text("reported_to").notNull(),
    reportedOn: date("reported_on").notNull(),
    reportNo: text("report_no"),
    commandKey: text("command_key").notNull(),
    ...written,
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_disposal_notices_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "stock_disposal_notices_by_fk", columns: [t.tenantId, t.by], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("stock_disposal_notices_tenant_id_id_key").on(t.tenantId, t.id),
    unique("stock_disposal_notices_command_key").on(t.tenantId, t.commandKey),
    index("stock_disposal_notices_disposal_idx").on(t.tenantId, t.disposalId, t.at),
    check("stock_disposal_notices_check", sql`length(btrim(${t.reportedTo})) between 3 and 120 and (${t.reportNo} is null or length(btrim(${t.reportNo})) between 1 and 80)
      and ${t.as} = 'pharmacist' and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'`),
  ],
);
