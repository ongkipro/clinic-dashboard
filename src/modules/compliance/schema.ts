// Compliance register (PR-97, DATA-71, P-26). Experts never log in: their output enters
// as evidence. Policy kinds (DATA-71):
// - compliance_obligations, feature_gates, compliance_config_versions: platform registries
//   (the PR-97 obligation catalogue, which obligations each gated feature needs, and the
//   configuration versions approvals bind to);
// - vendor_evidence_items: platform rows for vendor-level obligations (vendor staff only;
//   the vendor console keeps the documents; a tenant sees their status through
//   compliance_register());
// - compliance_config_versions (migration 0030): the configuration versions approvals bind
//   to, written by their owners (posting map task, vendor profile);
// - evidence_items / evidence_files / evidence_approvals: tenant-shared rows for tenant
//   obligations, composite tenant keys (05 §3.1).
// An approval names the evidence file version (and, where the obligation has one, the
// configuration version) it covers: a newer file or configuration re-opens the gate until
// approved again; expiry or revocation closes it. Gates are evaluated server-side on every
// gated action (assertFeatureGate locks the evidence it read until the action commits).
import { sql } from "drizzle-orm";
import { bigint, boolean, check, customType, date, foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { branches, staff, tenants } from "../org/schema";

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

export const EVIDENCE_STATES = ["submitted", "approved", "rejected", "revoked"] as const;

export const complianceObligations = pgTable(
  "compliance_obligations",
  {
    key: text("key").primaryKey(),
    scope: text("scope", { enum: ["vendor", "tenant"] }).notNull(),
    label: text("label").notNull(), // Indonesian, shown in Kepatuhan
    // Who uploads and approves tenant items (07 "Compliance register"): the owner always;
    // the facility head clinical items, finance tax and accounting items.
    area: text("area", { enum: ["legal", "tax", "accounting", "clinical", "privacy", "operations"] }).notNull(),
    // An approval covers a configuration version as well (posting map, residency
    // locations); a newer configuration re-opens the gate.
    configKind: text("config_kind"),
    // How long an approved item stays valid, in months (null = until revoked).
    validMonths: integer("valid_months"),
  },
  (t) => [
    check("compliance_obligations_key_check", sql`${t.key} ~ '^[a-z][a-z0-9_]{2,60}$'`),
    check("compliance_obligations_scope_check", sql`${t.scope} in ('vendor','tenant')`),
    check("compliance_obligations_area_check", sql`${t.area} in ('legal','tax','accounting','clinical','privacy','operations')`),
    check("compliance_obligations_valid_check", sql`${t.validMonths} is null or ${t.validMonths} between 1 and 120`),
  ],
);

// The app's own researched proposal per obligation and version (0326): what a named person of the clinic reads and signs where the clinic has no
// adviser's paper. Written by migrations only; a change is a new version.
export type ProposalBody = { rule: string[]; effect: string[]; duties: string[]; sources: string[]; confidence: string; change: string };
export const complianceProposals = pgTable(
  "compliance_proposals",
  {
    obligationKey: text("obligation_key").notNull().references(() => complianceObligations.key, { onDelete: "restrict" }),
    version: integer("version").notNull(),
    title: text("title").notNull(),
    researchedOn: date("researched_on", { mode: "string" }).notNull(),
    body: jsonb("body").$type<ProposalBody>().notNull(),
  },
  (t) => [
    unique("compliance_proposals_key").on(t.obligationKey, t.version),
    check("compliance_proposals_check", sql`${t.version} between 1 and 999 and length(btrim(${t.title})) between 3 and 160 and jsonb_typeof(${t.body}) = 'object'
      and jsonb_typeof(${t.body} -> 'rule') = 'array' and jsonb_typeof(${t.body} -> 'sources') = 'array' and jsonb_typeof(${t.body} -> 'effect') = 'array'
      and jsonb_typeof(${t.body} -> 'duties') = 'array' and jsonb_typeof(${t.body} -> 'confidence') = 'string' and jsonb_typeof(${t.body} -> 'change') = 'string'`),
  ],
);

export const featureGates = pgTable(
  "feature_gates",
  {
    key: text("key").notNull(),
    obligationKey: text("obligation_key")
      .notNull()
      .references(() => complianceObligations.key, { onDelete: "restrict" }),
  },
  (t) => [
    unique("feature_gates_key_obligation_key").on(t.key, t.obligationKey),
    check("feature_gates_key_check", sql`${t.key} ~ '^[a-z][a-z0-9_]{2,60}$'`),
  ],
);

// Vendor-level evidence (platform): one row per vendor obligation, written by the vendor
// console (T-020+; the platform operator until then).
export const vendorEvidenceItems = pgTable(
  "vendor_evidence_items",
  {
    obligationKey: text("obligation_key")
      .primaryKey()
      .references(() => complianceObligations.key, { onDelete: "restrict" }),
    state: text("state", { enum: EVIDENCE_STATES }).notNull(),
    validUntil: date("valid_until", { mode: "string" }),
    configVersion: text("config_version"),
    fileSha256: text("file_sha256"), // the approved document's checksum (file kept by the vendor console)
    decidedBy: text("decided_by"), // vendor staff display name
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("vendor_evidence_items_state_check", sql`${t.state} in ('submitted','approved','rejected','revoked')`),
    check("vendor_evidence_items_sha_check", sql`${t.fileSha256} is null or ${t.fileSha256} ~ '^[0-9a-f]{64}$'`),
  ],
);

export const evidenceItems = pgTable(
  "evidence_items",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    obligationKey: text("obligation_key")
      .notNull()
      .references(() => complianceObligations.key, { onDelete: "restrict" }),
    state: text("state", { enum: EVIDENCE_STATES }).notNull().default("submitted"),
    validUntil: date("valid_until", { mode: "string" }), // set on approval (from the obligation or the approver)
    configVersion: text("config_version"), // the configuration version the current approval covers
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    unique("evidence_items_tenant_id_id_key").on(t.tenantId, t.id),
    unique("evidence_items_one_per_obligation").on(t.tenantId, t.obligationKey),
    check("evidence_items_state_check", sql`${t.state} in ('submitted','approved','rejected','revoked')`),
  ],
);

export const evidenceFiles = pgTable(
  "evidence_files",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    itemId: uuid("item_id").notNull(),
    version: integer("version").notNull(),
    fileName: text("file_name").notNull(),
    mediaType: text("media_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    // lazy: the file bytes live in the database (≤ 5 MB, a few documents per tenant) until
    // the object-storage adapter exists (ARCH-9); then this column becomes a storage key.
    content: bytea("content").notNull(),
    expertName: text("expert_name").notNull(), // who wrote it (consultant, accountant, lawyer); of a proposal: who signed it
    documentDate: date("document_date", { mode: "string" }).notNull(),
    uploadedBy: uuid("uploaded_by").notNull(),
    uploadedAs: text("uploaded_as").notNull(),
    uploadedName: text("uploaded_name").notNull(),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
    proposalVersion: integer("proposal_version"), // 0326: the signed text of compliance_proposals, not an uploaded file
    signerPosition: text("signer_position"),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.itemId], foreignColumns: [evidenceItems.tenantId, evidenceItems.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.uploadedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("evidence_files_tenant_id_id_key").on(t.tenantId, t.id),
    unique("evidence_files_tenant_item_id_key").on(t.tenantId, t.itemId, t.id),
    unique("evidence_files_item_version_key").on(t.itemId, t.version),
    check("evidence_files_sha_check", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check("evidence_files_checksum_check", sql`${t.sha256} = encode(sha256(${t.content}), 'hex')`),
    check("evidence_files_size_check", sql`${t.sizeBytes} between 1 and 5242880 and ${t.sizeBytes} = octet_length(${t.content})`),
    check("evidence_files_media_check", sql`${t.mediaType} in ('application/pdf','image/png','image/jpeg') and num_nonnulls(${t.proposalVersion}, ${t.signerPosition}) = 0
      or ${t.mediaType} = 'text/plain' and ${t.proposalVersion} is not null and length(btrim(${t.signerPosition})) between 2 and 120`),
    check("evidence_files_name_check", sql`length(${t.fileName}) between 1 and 200 and ${t.fileName} !~ '[/\\\\]'`),
    check("evidence_files_expert_check", sql`length(btrim(${t.expertName})) between 2 and 120`),
  ],
);

export const evidenceApprovals = pgTable(
  "evidence_approvals",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    // Decision order (monotonic, unlike timestamps taken at transaction start).
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
    tenantId: uuid("tenant_id").notNull(),
    itemId: uuid("item_id").notNull(),
    fileId: uuid("file_id").notNull(), // a file of this item (composite FK below)
    configVersion: text("config_version"),
    decision: text("decision", { enum: ["approved", "rejected", "revoked"] }).notNull(),
    reason: text("reason"),
    validUntil: date("valid_until", { mode: "string" }),
    decidedBy: uuid("decided_by").notNull(),
    decidedAs: text("decided_as").notNull(),
    decidedName: text("decided_name").notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.itemId], foreignColumns: [evidenceItems.tenantId, evidenceItems.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.itemId, t.fileId], foreignColumns: [evidenceFiles.tenantId, evidenceFiles.itemId, evidenceFiles.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.decidedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("evidence_approvals_tenant_id_id_key").on(t.tenantId, t.id),
    check("evidence_approvals_decision_check", sql`${t.decision} in ('approved','rejected','revoked')`),
    check("evidence_approvals_reason_check", sql`${t.decision} = 'approved' or length(btrim(coalesce(${t.reason}, ''))) >= 3`),
    index("evidence_approvals_item_idx").on(t.itemId, t.seq),
  ],
);

// Dated papers per branch (owner answer Q22; 0213): the standard certificate, the accreditation, the medical waste contract and the report of a
// change of doctor or responsible person. A reminder only: nothing reads these rows to lock a feature. Every record is a new row and the newest
// of a branch and kind is the current one. Written and read through definer functions only (branch_paper_*, src/modules/compliance/papers.ts).
export const PAPER_KINDS = ["sertifikat_standar", "akreditasi", "kontrak_limbah", "laporan_penanggung_jawab"] as const;

export const branchPapers = pgTable(
  "branch_papers",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    kind: text("kind", { enum: PAPER_KINDS }).notNull(),
    number: text("number"),
    issuer: text("issuer").notNull(), // who issued it, or the other party of the contract
    documentDate: date("document_date", { mode: "string" }).notNull(),
    validUntil: date("valid_until", { mode: "string" }), // as printed on the paper; the app assumes no fixed period
    note: text("note"),
    fileName: text("file_name").notNull(),
    mediaType: text("media_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    content: bytea("content").notNull(), // lazy: as evidence_files.content
    recordedBy: uuid("recorded_by").notNull(),
    recordedAs: text("recorded_as").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    title: text("title"), // 0387: the name of an SOP, a contract or another paper
    private: boolean("private").notNull().default(false), // 0387: a contract for Owner and Admin Pusat only
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "branch_papers_branch_fk", columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "branch_papers_recorded_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("branch_papers_tenant_id_id_key").on(t.tenantId, t.id),
    index("branch_papers_current_idx").on(t.tenantId, t.branchId, t.kind, t.recordedAt),
    check("branch_papers_kind_check", sql`${t.kind} in ('sertifikat_standar','akreditasi','kontrak_limbah','laporan_penanggung_jawab','sop','perjanjian','lain')
      and (${t.kind} not in ('akreditasi','kontrak_limbah') or ${t.validUntil} is not null)`),
    check("branch_papers_title_check", sql`(${t.kind} in ('sop','perjanjian','lain')) = (${t.title} is not null)
      and (${t.title} is null or length(btrim(${t.title})) between 2 and 120) and (not ${t.private} or ${t.kind} = 'perjanjian')`),
    check("branch_papers_text_check", sql`(${t.number} is null or length(btrim(${t.number})) between 2 and 80) and length(btrim(${t.issuer})) between 2 and 120
      and (${t.note} is null or length(btrim(${t.note})) between 1 and 300) and (${t.validUntil} is null or ${t.validUntil} >= ${t.documentDate})`),
    check("branch_papers_file_check", sql`${t.sha256} = encode(sha256(${t.content}), 'hex') and ${t.sizeBytes} between 1 and 5242880 and ${t.sizeBytes} = octet_length(${t.content})
      and ${t.mediaType} in ('application/pdf','image/png','image/jpeg') and length(${t.fileName}) between 1 and 200 and ${t.fileName} !~ '[/\\\\]'`),
  ],
);

// One row per reminder sent (60, 30, 7 days before valid_until); read by no app role.
export const branchPaperAlerts = pgTable(
  "branch_paper_alerts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    paperId: uuid("paper_id").notNull(),
    threshold: integer("threshold").notNull(),
    alertedOn: date("alerted_on", { mode: "string" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "branch_paper_alerts_paper_fk", columns: [t.tenantId, t.paperId], foreignColumns: [branchPapers.tenantId, branchPapers.id] }).onDelete("restrict"),
    unique("branch_paper_alerts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("branch_paper_alerts_once_key").on(t.tenantId, t.paperId, t.threshold),
    check("branch_paper_alerts_threshold_check", sql`${t.threshold} in (60, 30, 7)`),
  ],
);

// Who started or stopped practising at a branch, and who became its responsible person, as the daily scan saw it (0387). Written by the scan only.
export const branchPracticeChanges = pgTable("branch_practice_changes", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  staffId: uuid("staff_id").notNull(),
  part: text("part", { enum: ["doctor", "responsible"] }).notNull(),
  change: text("change", { enum: ["start", "stop"] }).notNull(),
  toReport: boolean("to_report").notNull(), // false: seen for the first time, or while the clinic is still being set up
  noticedAt: timestamp("noticed_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
}, (t) => [
  unique("branch_practice_changes_tenant_id_id_key").on(t.tenantId, t.id),
  index("branch_practice_changes_last_idx").on(t.tenantId, t.branchId, t.part, t.staffId, t.noticedAt.desc()),
]);
