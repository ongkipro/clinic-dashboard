// Promo codes (PR-77, BILL-36, DATA-68; T-081, migration 0097). Pre-approved discounts applied at the cashier (never shown on
// public pages, PR-65): they do not consume the manual SET-12 limits and are reported separately (BILL-28).
//
// - promo_codes (tenant-ledger, money_total): the stable identity; the code (upper case) unique per tenant; the quota shared
//   across versions; `used` counts reserved + consumed usages and is changed only by the one conditional UPDATE that takes a
//   use (`used < quota`) or by a release — that UPDATE is the atomic quota (two cashiers cannot exceed it).
// - promo_code_versions (tenant-ledger, money_total): the terms (period, eligible items and branches, the discount, an optional
//   per-patient limit); immutable once any usage references it — an edit inserts version + 1.
// - promo_usages (tenant-ledger, personal): one per invoice line (one promo per line); reserved at issue, consumed when the
//   line is settled (paid, or its remainder converted to a receivable), released on void, removal before payment, or a refund
//   of the full line value.
import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, foreignKey, index, integer, pgTable, smallint, text, time, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { catalogItems } from "../catalog/schema";
import { invoiceLines, invoices } from "../cashier/schema";
import { patientReferrals } from "../crm/schema";
import { branches, staff, tenants } from "../org/schema";
import { patients } from "../patients/schema";
import { balanceTopUps } from "../packages/schema";

export const PROMO_DISCOUNT_KINDS = ["percent", "rupiah", "price"] as const; // price: a fixed promo price per unit (0501)
export const PROMO_USAGE_STATES = ["reserved", "consumed", "released"] as const;
export const PROMO_RELEASE_CODES = ["void", "removed", "refunded_full"] as const;
const inList = (xs: readonly string[]) => sql.raw(xs.map((x) => `'${x}'`).join(","));
const KEY = (c: unknown) => sql`${c} ~ '^[A-Za-z0-9_.:-]{8,128}$'`;
const MONEY = "1000000000000";
const MANAGERS = "('owner','admin_pusat','marketing')";

// q-market-5: a voucher is a code with one use and one patient (VCR-…); why it was given.
export const VOUCHER_REASONS = ["maaf", "ulang_tahun", "terima_kasih", "ajak_teman", "lain"] as const;

export const promoCodes = pgTable(
  "promo_codes",
  {
    patientId: uuid("patient_id"),
    voucherReason: text("voucher_reason", { enum: VOUCHER_REASONS }),
    voucherNote: text("voucher_note"),
    referralId: uuid("referral_id"),
    member: boolean("member").notNull().default(false), // 0517: the percent of a member level, only for its members
    platformId: uuid("platform_id"), // 0529: the price of an offer on a voucher platform
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    code: text("code").notNull(),
    quota: integer("quota").notNull(),
    used: integer("used").notNull().default(0),
    active: boolean("active").notNull().default(true),
    commandKey: text("command_key").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "promo_codes_created_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "promo_codes_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "promo_codes_referral_fk", columns: [t.tenantId, t.referralId], foreignColumns: [patientReferrals.tenantId, patientReferrals.id] }).onDelete("restrict"),
    index("promo_codes_patient_idx").on(t.tenantId, t.patientId).where(sql`${t.patientId} is not null`),
    uniqueIndex("promo_codes_referral_key").on(t.tenantId, t.referralId).where(sql`${t.referralId} is not null and ${t.active}`),
    check("promo_codes_voucher_check", sql`case when ${t.patientId} is null then num_nonnulls(${t.voucherReason}, ${t.voucherNote}, ${t.referralId}) = 0
       else ${t.quota} = 1 and coalesce(${t.voucherReason} in (${inList(VOUCHER_REASONS)}), false) and ${t.createdAs} in ('owner','manager')
            and (${t.voucherReason} = 'ajak_teman') = (${t.referralId} is not null) and (${t.voucherReason} <> 'lain' or ${t.voucherNote} is not null)
            and (${t.voucherNote} is null or length(btrim(${t.voucherNote})) between 3 and 200) end`),
    check("promo_codes_member_check", sql`not ${t.member} or ${t.patientId} is null and ${t.createdAs} = 'owner'`),
    unique("promo_codes_tenant_id_id_key").on(t.tenantId, t.id),
    unique("promo_codes_code_key").on(t.tenantId, t.code),
    unique("promo_codes_command_key").on(t.tenantId, t.commandKey),
    check("promo_codes_check", sql`${t.code} ~ '^[A-Z0-9-]{3,32}$' and ${t.quota} between 1 and 1000000 and ${t.used} between 0 and ${t.quota}
      and ${KEY(t.commandKey)} and (${t.createdAs} in ${sql.raw(MANAGERS)} or ${t.createdAs} = 'manager' and ${t.patientId} is not null)`),
  ],
);

export const promoCodeVersions = pgTable(
  "promo_code_versions",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    promoId: uuid("promo_id").notNull(),
    version: smallint("version").notNull(),
    validFrom: date("valid_from", { mode: "string" }).notNull(),
    validTo: date("valid_to", { mode: "string" }).notNull(),
    discountKind: text("discount_kind", { enum: PROMO_DISCOUNT_KINDS }).notNull(),
    discountValue: bigint("discount_value", { mode: "number" }).notNull(),
    maxDiscount: bigint("max_discount", { mode: "number" }),
    itemIds: uuid("item_ids").array().notNull(), // empty: a voucher, for any item but a medicine
    minSpend: bigint("min_spend", { mode: "number" }), // 0327: the ordinary conditions
    payMethod: text("pay_method", { enum: ["edc", "qris", "voucher"] }),
    payBank: text("pay_bank"),
    birthdayMonth: boolean("birthday_month").notNull().default(false),
    onDays: smallint("on_days").array().notNull().default(sql`'{}'::smallint[]`), // 0501: ISO weekdays; empty = every day
    fromTime: time("from_time"), // branch time; the closing hour itself is outside
    toTime: time("to_time"),
    firstTime: boolean("first_time").notNull().default(false),
    withItemIds: uuid("with_item_ids").array().notNull().default(sql`'{}'::uuid[]`), // one of these stands on the same bill
    minItems: smallint("min_items"), // treatments on the bill
    capPct: smallint("cap_pct"), // a manager's voucher: at most this percent of the line
    branchIds: uuid("branch_ids").array().notNull().default(sql`'{}'::uuid[]`), // empty = every branch
    perPatientLimit: smallint("per_patient_limit"),
    commandKey: text("command_key").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "promo_code_versions_promo_fk", columns: [t.tenantId, t.promoId], foreignColumns: [promoCodes.tenantId, promoCodes.id] }).onDelete("restrict"),
    foreignKey({ name: "promo_code_versions_created_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("promo_code_versions_tenant_id_id_key").on(t.tenantId, t.id),
    unique("promo_code_versions_version_key").on(t.tenantId, t.promoId, t.version),
    unique("promo_code_versions_command_key").on(t.tenantId, t.commandKey),
    check("promo_code_versions_check", sql`${t.version} between 1 and 1000 and ${t.validFrom} <= ${t.validTo}
      and ${t.discountKind} in (${inList(PROMO_DISCOUNT_KINDS)})
      and (${t.discountKind} = 'percent' and ${t.discountValue} between 1 and 100 or ${t.discountKind} in ('rupiah','price') and ${t.discountValue} between 1 and ${sql.raw(MONEY)}) and (${t.discountKind} <> 'price' or ${t.maxDiscount} is null)
      and (${t.maxDiscount} is null or ${t.maxDiscount} between 1 and ${sql.raw(MONEY)})
      and cardinality(${t.itemIds}) <= 200 and cardinality(${t.branchIds}) <= 50 and (${t.capPct} is null or ${t.capPct} between 1 and 100)
      and (${t.perPatientLimit} is null or ${t.perPatientLimit} between 1 and 1000)
      and ${KEY(t.commandKey)} and (cardinality(${t.itemIds}) >= 1 and ${t.createdAs} in ${sql.raw(MANAGERS)}
        or cardinality(${t.itemIds}) = 0 and ${t.discountKind} = 'rupiah' and ${t.version} = 1 and ${t.createdAs} in ('owner','manager')
        or cardinality(${t.itemIds}) = 0 and ${t.discountKind} = 'percent' and ${t.version} = 1 and ${t.createdAs} = 'owner')`),
    check("promo_code_versions_forms_check", sql`${t.onDays} <@ array[1,2,3,4,5,6,7]::smallint[] and cardinality(${t.onDays}) <= 6 and (${t.fromTime} is null) = (${t.toTime} is null)
      and (${t.fromTime} is null or ${t.fromTime} < ${t.toTime}) and cardinality(${t.withItemIds}) <= 200 and (${t.minItems} is null or ${t.minItems} between 2 and 50)`),
    check("promo_code_versions_terms_check", sql`(${t.minSpend} is null or ${t.minSpend} between 1 and ${sql.raw(MONEY)}) and (${t.payMethod} is null or ${t.payMethod} in ('edc','qris','voucher'))
      and (${t.payBank} is null or ${t.payMethod} = 'edc' and length(btrim(${t.payBank})) between 2 and 40)`),
  ],
);

export const promoUsages = pgTable(
  "promo_usages",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    promoId: uuid("promo_id").notNull(),
    versionId: uuid("version_id").notNull(),
    invoiceId: uuid("invoice_id").notNull(),
    invoiceLineId: uuid("invoice_line_id").notNull(),
    patientId: uuid("patient_id"), // canonical at issue; null for a counter sale without a patient
    discount: bigint("discount", { mode: "number" }).notNull(),
    state: text("state", { enum: PROMO_USAGE_STATES }).notNull().default("reserved"),
    reservedAt: timestamp("reserved_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    releasedAt: timestamp("released_at", { withTimezone: true }),
    releaseCode: text("release_code", { enum: PROMO_RELEASE_CODES }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "promo_usages_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "promo_usages_promo_fk", columns: [t.tenantId, t.promoId], foreignColumns: [promoCodes.tenantId, promoCodes.id] }).onDelete("restrict"),
    foreignKey({ name: "promo_usages_version_fk", columns: [t.tenantId, t.versionId], foreignColumns: [promoCodeVersions.tenantId, promoCodeVersions.id] }).onDelete("restrict"),
    foreignKey({ name: "promo_usages_invoice_fk", columns: [t.tenantId, t.invoiceId], foreignColumns: [invoices.tenantId, invoices.id] }).onDelete("restrict"),
    foreignKey({ name: "promo_usages_line_fk", columns: [t.tenantId, t.invoiceLineId], foreignColumns: [invoiceLines.tenantId, invoiceLines.id] }).onDelete("restrict"),
    foreignKey({ name: "promo_usages_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    unique("promo_usages_tenant_id_id_key").on(t.tenantId, t.id),
    unique("promo_usages_line_key").on(t.tenantId, t.invoiceLineId),
    index("promo_usages_promo_patient_idx").on(t.tenantId, t.promoId, t.patientId),
    index("promo_usages_invoice_idx").on(t.tenantId, t.invoiceId),
    check("promo_usages_check", sql`${t.discount} between 1 and ${sql.raw(MONEY)} and ${t.state} in (${inList(PROMO_USAGE_STATES)})
      and (${t.state} <> 'reserved' or ${t.consumedAt} is null and ${t.releasedAt} is null)
      and (${t.state} <> 'consumed' or ${t.consumedAt} is not null and ${t.releasedAt} is null)
      and ((${t.state} = 'released') = (${t.releasedAt} is not null)) and ((${t.state} = 'released') = (${t.releaseCode} is not null))
      and (${t.releaseCode} is null or ${t.releaseCode} in (${inList(PROMO_RELEASE_CODES)}))
      and (${t.releaseCode} is distinct from 'refunded_full' or ${t.consumedAt} is not null)`),
  ],
);

// 0517 (MF-5) Program Member: a level names a deposit, a number of days, and the percent as a promo code of its own. Its terms never change; ending it keeps its members.
export const memberLevels = pgTable(
  "member_levels",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    promoId: uuid("promo_id").notNull(),
    name: text("name").notNull(),
    deposit: bigint("deposit", { mode: "number" }).notNull(),
    days: integer("days").notNull(),
    active: boolean("active").notNull().default(true),
    endedBy: uuid("ended_by"),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    commandKey: text("command_key").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "member_levels_promo_fk", columns: [t.tenantId, t.promoId], foreignColumns: [promoCodes.tenantId, promoCodes.id] }).onDelete("restrict"),
    foreignKey({ name: "member_levels_created_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "member_levels_ended_by_fk", columns: [t.tenantId, t.endedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("member_levels_tenant_id_id_key").on(t.tenantId, t.id),
    unique("member_levels_command_key").on(t.tenantId, t.commandKey),
    unique("member_levels_promo_key").on(t.tenantId, t.promoId),
    uniqueIndex("member_levels_name_key").on(t.tenantId, sql`lower(btrim(${t.name}))`).where(sql`${t.active}`),
    check("member_levels_check", sql`length(btrim(${t.name})) between 2 and 40 and ${t.deposit} between 1 and ${sql.raw(MONEY)} and ${t.days} between 1 and 1095
      and ${t.active} = (${t.endedAt} is null) and ${t.active} = (${t.endedBy} is null) and ${KEY(t.commandKey)}`),
  ],
);

// One period of a patient at a level, opened by a deposit that is ordinary Saldo (balance_top_ups).
export const patientMembers = pgTable(
  "patient_members",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    levelId: uuid("level_id").notNull(),
    topUpId: uuid("top_up_id").notNull(),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    endsOn: date("ends_on", { mode: "string" }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedCause: text("ended_cause", { enum: ["cash_out", "replaced"] }),
    joinedBy: uuid("joined_by").notNull(),
    joinedAs: text("joined_as").notNull(),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_members_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_members_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_members_level_fk", columns: [t.tenantId, t.levelId], foreignColumns: [memberLevels.tenantId, memberLevels.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_members_top_up_fk", columns: [t.tenantId, t.topUpId], foreignColumns: [balanceTopUps.tenantId, balanceTopUps.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_members_joined_by_fk", columns: [t.tenantId, t.joinedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("patient_members_tenant_id_id_key").on(t.tenantId, t.id),
    unique("patient_members_top_up_key").on(t.tenantId, t.topUpId),
    index("patient_members_patient_idx").on(t.tenantId, t.patientId, t.endsOn),
    index("patient_members_level_idx").on(t.tenantId, t.levelId, t.endsOn),
    check("patient_members_check", sql`${t.startsOn} <= ${t.endsOn} and (${t.endedAt} is null) = (${t.endedCause} is null) and (${t.endedCause} is null or ${t.endedCause} in ('cash_out','replaced'))`),
  ],
);

// 0529 (MF-6) Voucher Platform: the platforms whose vouchers the clinic takes, and what is sold there. An offer is a promo code of kind price that asks for that voucher.
const PLATFORM_KEY = (c: unknown) => sql`${c} ~ '^[A-Za-z0-9_.:-]{8,120}$'`;
export const voucherPlatforms = pgTable(
  "voucher_platforms",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    commandKey: text("command_key").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "voucher_platforms_created_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("voucher_platforms_tenant_id_id_key").on(t.tenantId, t.id),
    unique("voucher_platforms_command_key").on(t.tenantId, t.commandKey),
    uniqueIndex("voucher_platforms_name_key").on(t.tenantId, sql`upper(${t.name})`),
    check("voucher_platforms_check", sql`${t.name} = btrim(${t.name}) and length(${t.name}) between 2 and 30 and ${PLATFORM_KEY(t.commandKey)}`),
  ],
);
export const platformOffers = pgTable(
  "platform_offers",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    platformId: uuid("platform_id").notNull(),
    promoId: uuid("promo_id").notNull(),
    name: text("name").notNull(),
    itemId: uuid("item_id").notNull(),
    price: bigint("price", { mode: "number" }).notNull(),
    active: boolean("active").notNull().default(true),
    endedBy: uuid("ended_by"),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    commandKey: text("command_key").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "platform_offers_platform_fk", columns: [t.tenantId, t.platformId], foreignColumns: [voucherPlatforms.tenantId, voucherPlatforms.id] }).onDelete("restrict"),
    foreignKey({ name: "platform_offers_promo_fk", columns: [t.tenantId, t.promoId], foreignColumns: [promoCodes.tenantId, promoCodes.id] }).onDelete("restrict"),
    foreignKey({ name: "platform_offers_item_fk", columns: [t.tenantId, t.itemId], foreignColumns: [catalogItems.tenantId, catalogItems.id] }).onDelete("restrict"),
    foreignKey({ name: "platform_offers_created_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "platform_offers_ended_by_fk", columns: [t.tenantId, t.endedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("platform_offers_tenant_id_id_key").on(t.tenantId, t.id),
    unique("platform_offers_command_key").on(t.tenantId, t.commandKey),
    unique("platform_offers_promo_key").on(t.tenantId, t.promoId),
    index("platform_offers_platform_idx").on(t.tenantId, t.platformId),
    check("platform_offers_check", sql`length(btrim(${t.name})) between 3 and 120 and ${t.price} between 1 and ${sql.raw(MONEY)} and ${t.active} = (${t.endedAt} is null) and ${t.active} = (${t.endedBy} is null)
      and ${t.createdAs} in ${sql.raw(MANAGERS)} and ${PLATFORM_KEY(t.commandKey)}`),
  ],
);
