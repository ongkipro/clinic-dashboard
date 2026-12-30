// Patients (PR-5, DATA-13, DATA-8; T-037). Policy kind: tenant-shared. One patient belongs to one
// tenant (DATA-56) and one MRN serves all branches. The identity number (NIK, passport, KITAS) is
// stored only encrypted (identity_enc, AES-256-GCM under the tenant data key) with a blind index
// (identity_bidx, HMAC) for equality lookup; clinic_app cannot select either column. Patients are
// never deleted (PRIV-3, S-05). Writes go only through patient_register (migration 0058).
import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, bigint, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { branches, staff, tenants } from "../org/schema";

export const IDENTITY_TYPES = ["nik", "passport", "kitas", "newborn_via_guardian", "online_pending", "opening_import"] as const;
export const SEXES = ["female", "male"] as const;
// Permenkes 24/2022 Pasal 14(4) social data; closed lists with "lainnya". "belum_diisi" (0226): nobody was asked (online booking, a caller,
// the opening import); registration refuses it and patient_update never goes back to it.
export const RELIGIONS = ["islam", "kristen", "katolik", "hindu", "buddha", "konghucu", "lainnya", "belum_diisi"] as const;
export const EDUCATIONS = ["tidak_sekolah", "sd", "smp", "sma", "diploma", "s1", "s2", "s3", "lainnya", "belum_diisi"] as const;
export const MARITAL_STATUSES = ["belum_kawin", "kawin", "cerai_hidup", "cerai_mati", "belum_diisi"] as const;
export const GUARDIAN_RELATIONS = ["ayah", "ibu", "wali", "lainnya"] as const;
// Which paper of the guardian was seen at registration (0243, rule 191); never its number or a copy.
export const GUARDIAN_DOCUMENTS = ["ktp", "kartu_keluarga", "akta_lahir", "penetapan_wali"] as const;

// Tenant data keys (DATA-8, ARCH-7): one wrapped DEK per tenant and version. Platform table: no
// grant to the app; wrapped values are useless without the KEK, which never touches the database.
export const tenantDataKeys = pgTable(
  "tenant_data_keys",
  {
    tenantId: uuid("tenant_id").notNull(),
    version: integer("version").notNull(),
    wrapped: text("wrapped").notNull(),
    isCurrent: boolean("is_current").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.version] }),
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    uniqueIndex("tenant_data_keys_one_current").on(t.tenantId).where(sql`${t.isCurrent}`),
    check("tenant_data_keys_version_check", sql`${t.version} >= 1`),
    check("tenant_data_keys_wrapped_check", sql`${t.wrapped} ~ '^k1\\.[1-9][0-9]{0,8}\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$'`),
  ],
);

// The gap-free MRN counter per tenant (19:340, class F). Platform table: no grant.
export const patientMrnCounters = pgTable(
  "patient_mrn_counters",
  {
    tenantId: uuid("tenant_id").primaryKey(),
    lastSeq: bigint("last_seq", { mode: "number" }).notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    check("patient_mrn_counters_seq_check", sql`${t.lastSeq} >= 1`),
  ],
);

export const patients = pgTable(
  "patients",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    mrn: text("mrn").notNull(),
    fullName: text("full_name").notNull(),
    birthDate: date("birth_date").notNull(),
    sex: text("sex", { enum: SEXES }).notNull(),
    identityType: text("identity_type", { enum: IDENTITY_TYPES }).notNull(),
    identityEnc: text("identity_enc"),
    identityBidx: text("identity_bidx"),
    noIdentityReason: text("no_identity_reason"),
    religion: text("religion", { enum: RELIGIONS }).notNull(),
    occupation: text("occupation").notNull(),
    education: text("education", { enum: EDUCATIONS }).notNull(),
    maritalStatus: text("marital_status", { enum: MARITAL_STATUSES }).notNull(),
    address: text("address"),
    ihsPatientId: text("ihs_patient_id"), // SATUSEHAT, later milestone
    registeredBranchId: uuid("registered_branch_id").notNull(),
    openingBatchId: uuid("opening_batch_id"),
    openingReversed: boolean("opening_reversed").notNull().default(false),
    createdBy: uuid("created_by"),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.registeredBranchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("patients_tenant_id_id_key").on(t.tenantId, t.id),
    unique("patients_tenant_mrn_key").on(t.tenantId, t.mrn),
    uniqueIndex("patients_tenant_identity_key").on(t.tenantId, t.identityBidx).where(sql`${t.identityBidx} is not null`),
    check("patients_mrn_check", sql`${t.mrn} ~ '^RM-[0-9]{6,}$'`),
    check("patients_name_check", sql`length(btrim(${t.fullName})) between 2 and 120`),
    check("patients_birth_check", sql`${t.birthDate} >= date '1900-01-01'`),
    check("patients_sex_check", sql`${t.sex} in ('female','male')`),
    check("patients_identity_check", sql`(${t.identityType} = 'nik' and ${t.identityEnc} is not null and ${t.identityBidx} is not null and ${t.noIdentityReason} is null)
      or (${t.identityType} in ('passport','kitas') and ${t.identityEnc} is not null and ${t.identityBidx} is not null and length(btrim(coalesce(${t.noIdentityReason}, ''))) between 3 and 300)
      or (${t.identityType} = 'newborn_via_guardian' and ${t.identityEnc} is null and ${t.identityBidx} is null and length(btrim(coalesce(${t.noIdentityReason}, ''))) between 3 and 300)
      or (${t.identityType} = 'online_pending' and ${t.createdAs} = 'patient_online' and ${t.createdBy} is null and ${t.identityEnc} is null and ${t.identityBidx} is null and ${t.noIdentityReason} = 'Pendaftaran awal booking online, lengkapi identitas di Front Office')
      or (${t.identityType} = 'online_pending' and ${t.createdAs} in ('fo_cashier','central_cs') and ${t.createdBy} is not null and ${t.identityEnc} is null and ${t.identityBidx} is null and ${t.noIdentityReason} = 'Pendaftaran awal lewat telepon, lengkapi identitas saat datang')
      or (${t.identityType} = 'opening_import' and ${t.openingBatchId} is not null and ${t.createdAs} = 'owner' and ${t.createdBy} is not null and ${t.identityEnc} is null and ${t.identityBidx} is null and ${t.noIdentityReason} = 'Impor data awal klinik, lengkapi identitas saat kunjungan')`),
    check("patients_created_as_check", sql`(${t.createdAs} <> 'patient_online' and ${t.createdBy} is not null) or (${t.createdAs} = 'patient_online' and ${t.createdBy} is null)`),
    check("patients_identity_enc_check", sql`${t.identityEnc} is null or ${t.identityEnc} ~ '^v1\\.[1-9][0-9]{0,8}\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$'`),
    check("patients_identity_bidx_check", sql`${t.identityBidx} is null or ${t.identityBidx} ~ '^[A-Za-z0-9_-]{43}$'`),
    check("patients_social_check", sql`${t.religion} in ('islam','kristen','katolik','hindu','buddha','konghucu','lainnya','belum_diisi')
      and ${t.education} in ('tidak_sekolah','sd','smp','sma','diploma','s1','s2','s3','lainnya','belum_diisi')
      and ${t.maritalStatus} in ('belum_kawin','kawin','cerai_hidup','cerai_mati','belum_diisi')
      and length(btrim(${t.occupation})) between 2 and 80`),
    check("patients_address_check", sql`${t.address} is null or length(${t.address}) <= 300`),
  ],
);

export const contactPoints = pgTable(
  "contact_points",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    kind: text("kind", { enum: ["phone"] }).notNull(),
    value: text("value").notNull(), // E.164, not unique across patients (PR-5)
    isPrimary: boolean("is_primary").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    unique("contact_points_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("contact_points_one_primary").on(t.tenantId, t.patientId, t.kind).where(sql`${t.isPrimary}`),
    index("contact_points_value_idx").on(t.tenantId, t.value), // 0672
    index("contact_points_patient_idx").on(t.tenantId, t.patientId), // 0672
    check("contact_points_kind_check", sql`${t.kind} in ('phone')`),
    check("contact_points_phone_check", sql`${t.kind} <> 'phone' or ${t.value} ~ '^\\+[1-9][0-9]{7,14}$'`),
  ],
);

export const guardians = pgTable(
  "guardians",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    guardianName: text("guardian_name").notNull(),
    relation: text("relation", { enum: GUARDIAN_RELATIONS }).notNull(),
    phone: text("phone"),
    guardianPatientId: uuid("guardian_patient_id"),
    documentSeen: text("document_seen", { enum: GUARDIAN_DOCUMENTS }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.guardianPatientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    unique("guardians_tenant_id_id_key").on(t.tenantId, t.id),
    check("guardians_document_check", sql`${t.documentSeen} is null or ${t.documentSeen} in ('ktp','kartu_keluarga','akta_lahir','penetapan_wali')`),
    check("guardians_name_check", sql`length(btrim(${t.guardianName})) between 2 and 120`),
    check("guardians_relation_check", sql`${t.relation} in ('ayah','ibu','wali','lainnya')`),
    check("guardians_phone_check", sql`${t.phone} is null or ${t.phone} ~ '^\\+[1-9][0-9]{7,14}$'`),
    check("guardians_self_check", sql`${t.guardianPatientId} is null or ${t.guardianPatientId} <> ${t.patientId}`),
  ],
);

// Consents (PR-4, DATA-14, DATA-66; T-038, DEC-052). Purposes from the PRIV-1 matrix; `procedure` texts
// may be published but procedure consent itself is captured per plan item and dose by UX-39 (T-054).
export const CONSENT_PURPOSES = ["care_notice", "procedure", "clinical_photo", "marketing_wa", "publication"] as const;
export const CONSENT_CHANNELS = ["in_person", "paper", "whatsapp", "phone"] as const;

// Consent texts: insert-only versions per tenant and purpose (a change is a new version).
export const consentTexts = pgTable(
  "consent_texts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    purpose: text("purpose", { enum: CONSENT_PURPOSES }).notNull(),
    version: integer("version").notNull(),
    body: text("body").notNull(),
    effectiveFrom: timestamp("effective_from", { withTimezone: true }).notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("consent_texts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("consent_texts_tenant_id_id_purpose_key").on(t.tenantId, t.id, t.purpose),
    unique("consent_texts_version_key").on(t.tenantId, t.purpose, t.version),
    check("consent_texts_purpose_check", sql`${t.purpose} in ('care_notice','procedure','clinical_photo','marketing_wa','publication')`),
    check("consent_texts_version_check", sql`${t.version} >= 1`),
    check("consent_texts_body_check", sql`length(btrim(${t.body})) between 1 and 8000`),
    check("consent_texts_created_as_check", sql`${t.createdAs} in ('owner','admin_pusat')`),
    check("consent_texts_effective_check", sql`${t.effectiveFrom} >= ${t.createdAt}`),
  ],
);

// The consent ledger: one row per grant; withdrawal fields are set once. A new grant after a
// withdrawal is a new row, so the rows are the history.
export const consents = pgTable(
  "consents",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    purpose: text("purpose", { enum: CONSENT_PURPOSES }).notNull(),
    consentTextId: uuid("consent_text_id").notNull(),
    grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    grantedBy: uuid("granted_by").notNull(),
    grantedAs: text("granted_as").notNull(),
    grantChannel: text("grant_channel", { enum: CONSENT_CHANNELS }).notNull(),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    withdrawnBy: uuid("withdrawn_by"),
    withdrawnAs: text("withdrawn_as"),
    withdrawChannel: text("withdraw_channel", { enum: CONSENT_CHANNELS }),
    withdrawReason: text("withdraw_reason"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    // Named explicitly: the generated name exceeds PostgreSQL's 63-character identifier limit.
    foreignKey({ name: "consents_text_purpose_fk", columns: [t.tenantId, t.consentTextId, t.purpose], foreignColumns: [consentTexts.tenantId, consentTexts.id, consentTexts.purpose] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.grantedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.withdrawnBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("consents_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("consents_one_active").on(t.tenantId, t.patientId, t.purpose).where(sql`${t.withdrawnAt} is null`),
    check("consents_purpose_check", sql`${t.purpose} in ('care_notice','clinical_photo','marketing_wa','publication')`),
    check("consents_channel_check", sql`${t.grantChannel} in ('in_person','paper','whatsapp','phone') and (${t.withdrawChannel} is null or ${t.withdrawChannel} in ('in_person','paper','whatsapp','phone'))`),
    check("consents_role_check", sql`${t.grantedAs} in ('fo_cashier','central_cs','bc','doctor','records_officer','manager') and (${t.withdrawnAs} is null or ${t.withdrawnAs} in ('fo_cashier','central_cs','bc','doctor','records_officer','manager'))`),
    check("consents_withdrawal_check", sql`(${t.withdrawnAt} is null and ${t.withdrawnBy} is null and ${t.withdrawnAs} is null and ${t.withdrawChannel} is null and ${t.withdrawReason} is null)
      or (${t.withdrawnAt} is not null and ((${t.withdrawnBy} is not null and ${t.withdrawnAs} is not null)
            or (${t.withdrawnBy} is null and ${t.withdrawnAs} is null and ${t.withdrawChannel} = 'whatsapp' and ${t.purpose} = 'marketing_wa'))
          and ${t.withdrawChannel} is not null
          and ${t.withdrawReason} is not null and length(btrim(${t.withdrawReason})) between 3 and 500 and ${t.withdrawnAt} >= ${t.grantedAt})`),
  ],
);

// Patient search log (PR-76; T-041, DEC-060): one row per search, never the query text; append-only. Used
// for the per-staff rate limit (30 a minute) and the hourly abuse alert to the facility head (over 200).
export const patientSearchLog = pgTable(
  "patient_search_log",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    role: text("role").notNull(),
    branchId: uuid("branch_id"),
    searchedAt: timestamp("searched_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_search_log_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_search_log_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    unique("patient_search_log_tenant_id_id_key").on(t.tenantId, t.id),
    index("patient_search_log_staff_idx").on(t.tenantId, t.staffId, t.searchedAt),
  ],
);

// Saved segments of Daftar Pasien (T-041): filters only (never a search text), private to their owner.
export const patientSegments = pgTable(
  "patient_segments",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    name: text("name").notNull(),
    filters: jsonb("filters").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_segments_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("patient_segments_tenant_id_id_key").on(t.tenantId, t.id),
    unique("patient_segments_name_key").on(t.tenantId, t.staffId, t.name),
    check("patient_segments_name_check", sql`length(btrim(${t.name})) between 2 and 60`),
    check("patient_segments_filters_check", sql`jsonb_typeof(${t.filters}) = 'object' and ${t.filters} - 'branch_id' - 'last_visit' - 'visiting_now' - 'has_guardian' = '{}'::jsonb and ${t.filters} <> '{}'::jsonb`),
  ],
);

// Duplicate patient merges (PR-85; T-042, DEC-061): a redirect record, never a move of rows. While active,
// readers resolve the duplicate (merged_id) to the survivor; undoing it stamps the row and gives the second
// person's open money back (patientMergeMoves); every other linked row stays exactly where it was. Insert-only except the undo stamp; never deleted.
export const patientMerges = pgTable(
  "patient_merges",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    survivorId: uuid("survivor_id").notNull(),
    mergedId: uuid("merged_id").notNull(),
    reason: text("reason").notNull(),
    mergedBy: uuid("merged_by").notNull(),
    mergedAs: text("merged_as").notNull(),
    mergedAt: timestamp("merged_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    undoneBy: uuid("undone_by"),
    undoneAs: text("undone_as"),
    undoReason: text("undo_reason"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_merges_survivor_fk", columns: [t.tenantId, t.survivorId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_merges_merged_fk", columns: [t.tenantId, t.mergedId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_merges_merged_by_fk", columns: [t.tenantId, t.mergedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_merges_undone_by_fk", columns: [t.tenantId, t.undoneBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("patient_merges_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("patient_merges_one_active").on(t.tenantId, t.mergedId).where(sql`${t.undoneAt} is null`),
    index("patient_merges_survivor_idx").on(t.tenantId, t.survivorId).where(sql`${t.undoneAt} is null`),
    check("patient_merges_pair_check", sql`${t.survivorId} <> ${t.mergedId}`),
    check("patient_merges_reason_check", sql`length(btrim(${t.reason})) between 10 and 500 and ${t.mergedAs} = 'records_officer'`),
    check("patient_merges_undo_check", sql`(${t.undoneAt} is null and ${t.undoneBy} is null and ${t.undoneAs} is null and ${t.undoReason} is null)
      or (${t.undoneAt} is not null and ${t.undoneBy} is not null and ${t.undoneAs} = 'records_officer' and length(btrim(coalesce(${t.undoReason}, ''))) between 10 and 500 and ${t.undoneAt} >= ${t.mergedAt})`),
  ],
);

// What an undone merge gave back (P19, rulebook 33): role 'source' = the records officer said this record belongs to the second person,
// 'moved' = an object whose patient changed with the undo, 'used' = a session one person used of the other's package. Insert-only, no app grant.
// The shortage of an undone merge is patientMergeShortages in ../balance/schema.
export const patientMergeMoves = pgTable(
  "patient_merge_moves",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    mergeId: uuid("merge_id").notNull(),
    role: text("role", { enum: ["source", "moved", "used"] }).notNull(),
    objectKind: text("object_kind").notNull(),
    objectId: uuid("object_id").notNull(),
    amount: bigint("amount", { mode: "number" }), // rupiah at the undo
    movedBy: uuid("moved_by").notNull(),
    movedAs: text("moved_as").notNull(),
    movedAt: timestamp("moved_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_merge_moves_merge_fk", columns: [t.tenantId, t.mergeId], foreignColumns: [patientMerges.tenantId, patientMerges.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_merge_moves_by_fk", columns: [t.tenantId, t.movedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("patient_merge_moves_tenant_id_id_key").on(t.tenantId, t.id),
    unique("patient_merge_moves_object_key").on(t.tenantId, t.mergeId, t.role, t.objectKind, t.objectId),
    index("patient_merge_moves_object_idx").on(t.tenantId, t.objectKind, t.objectId),
    check("patient_merge_moves_check", sql`(${t.role} = 'source' and ${t.objectKind} in ('appointment','visit','invoice','balance_top_up','refund','receivable','package','booking_deposit') and ${t.amount} is null
        or ${t.role} = 'moved' and ${t.objectKind} in ('package','booking_deposit','receivable','refund','instalment_schedule','invoice')
        or ${t.role} = 'used' and ${t.objectKind} = 'package_session' and ${t.amount} is not null)
      and (${t.amount} is null or ${t.amount} >= 0)`),
  ],
);

// Ubah Data revisions (HYG-AUDIT-22, PRIV-2; migration 0158): one immutable row per patient_update with the demographic
// snapshot before and after, the changed field names, reason, editor and role. No app grant (earlier personal values).
export const patientRevisions = pgTable(
  "patient_revisions",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    revision: integer("revision").notNull(),
    changed: text("changed").array().notNull(),
    before: jsonb("before").notNull(),
    after: jsonb("after").notNull(),
    reason: text("reason").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    txid: bigint("txid", { mode: "number" }).notNull().default(sql`txid_current()`),
    // 0169 (Pasal 30(7)): 'change' (a real-world change) or 'error_fix' (a wrong input); NULL before 0169.
    kind: text("kind", { enum: ["change", "error_fix"] }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_revisions_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "patient_revisions_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("patient_revisions_tenant_id_id_key").on(t.tenantId, t.id),
    unique("patient_revisions_patient_revision_key").on(t.tenantId, t.patientId, t.revision),
    check("patient_revisions_check", sql`${t.revision} >= 1 and cardinality(${t.changed}) >= 1 and jsonb_typeof(${t.before}) = 'object' and jsonb_typeof(${t.after}) = 'object'
      and length(btrim(${t.reason})) between 3 and 300 and ${t.createdAs} in ('owner','manager','facility_head','records_officer','fo_cashier','doctor','central_cs')`), // 0170: central_cs corrects a NIK it registered
    check("patient_revisions_kind_check", sql`${t.kind} is null or ${t.kind} in ('change','error_fix')`),
  ],
);

// FF-6 (0545): how a patient wants to be served and reached. Insert only, the newest row of her merge cluster counts. Not health, not a judgement.
export const patientServiceWishes = pgTable(
  "patient_service_wishes",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    staffId: uuid("staff_id"),
    closedRoom: boolean("closed_room").notNull().default(false),
    noCalls: boolean("no_calls").notNull().default(false),
    reminder: text("reminder", { enum: ["whatsapp", "phone", "none"] }).notNull().default("whatsapp"),
    special: boolean("special").notNull().default(false), // Tamu khusus: set by the manager or the owner
    note: text("note"),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAs: text("recorded_as").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    unique("patient_service_wishes_tenant_id_id_key").on(t.tenantId, t.id),
    index("patient_service_wishes_patient_idx").on(t.tenantId, t.patientId, t.recordedAt),
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    check("patient_service_wishes_check", sql`${t.reminder} in ('whatsapp','phone','none') and not (${t.noCalls} and ${t.reminder} = 'phone') and (${t.note} is null or length(btrim(${t.note})) between 3 and 140)`),
  ],
);
// FF-6 (0545): Catat Kontak, a call or a talk outside the app and how it ended. Insert only.
export const patientContacts = pgTable(
  "patient_contacts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    channel: text("channel", { enum: ["phone", "whatsapp", "in_person"] }).notNull(),
    result: text("result", { enum: ["dijawab", "tidak_merespons", "minta_dihubungi_lagi"] }).notNull(),
    nextOn: date("next_on"),
    note: text("note"),
    madeBy: uuid("made_by").notNull(),
    madeAs: text("made_as").notNull(),
    madeAt: timestamp("made_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    unique("patient_contacts_tenant_id_id_key").on(t.tenantId, t.id),
    index("patient_contacts_patient_idx").on(t.tenantId, t.patientId, t.madeAt),
    index("patient_contacts_next_idx").on(t.tenantId, t.branchId, t.nextOn).where(sql`${t.nextOn} is not null`),
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.madeBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    check("patient_contacts_check", sql`${t.channel} in ('phone','whatsapp','in_person') and ${t.result} in ('dijawab','tidak_merespons','minta_dihubungi_lagi')
      and (${t.result} = 'minta_dihubungi_lagi') = (${t.nextOn} is not null) and (${t.note} is null or length(btrim(${t.note})) between 3 and 200)`),
  ],
);
