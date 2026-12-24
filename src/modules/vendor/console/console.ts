// T-129 + HYG-024 (PR-87, 19 §3, ADR-7): Vendor Console readers & template writer.
// Every call runs on clinic_vendor and wraps late wall-clock authority refusals in withAuthorityRecheck
// so a rolled-back statement still commits a durable denied audit row (HYG-008b, SEC-16).
import type pg from "pg";
import { type ConsoleRefusal, withAuthorityRecheck } from "../authority";
import type { ConsoleCall } from "../tenants/tenants";

export type CodeCount = { code: string; count: number };

export type WabaQuality = "unknown" | "green" | "yellow" | "red";
export type IntegrationBranchRow = { branchId: string | null; code: string | null; name: string | null; state: string; quality: WabaQuality };

export type IntegrationTenantRow = {
  tenantId: string;
  legalName: string | null;
  state: string;
  whatsapp: {
    accountsCount: number; activeAccounts: number; failed24h: number; codes: CodeCount[];
    // HYG-AUDIT-12 (0152): worst quality of the non-revoked numbers (null without a number), the WABA's messaging limit (null without
    // a WABA), and one row per non-revoked number with its branch (null branch = brand-wide). Never a phone number or Meta id.
    quality: WabaQuality | null; limit: number | null; branches: IntegrationBranchRow[];
  };
  satusehat: { queued: number; failed24h: number; codes: CodeCount[] };
  payments: { rejected24h: number; codes: CodeCount[] };
};

export type VendorActionRow = {
  id: string;
  at: string;
  actorName: string | null; // G-34: vendor staff display name (null on service rows)
  actorRole: string | null;
  action: string;
  tenantId: string | null;
  tenantName: string | null;
  outcome: "success" | "denied";
  reasonCode: string | null;
  clientIp: string | null;
};

export type VendorProfileView = {
  legalName: string;
  nib: string;
  pseNumber: string;
  npwp: string;
  metaBusinessId: string;
  website: string;
  privacyUrl: string;
  supportEmail: string;
  supportPhone: string;
  placeholderFields: string[];
  storageLocations: { kind: string; provider: string; region: string; country: string }[];
  isPkp: boolean;
  pkpEffectiveFrom: string | null;
  residencyOpinionOutcome: string | null;
  residencyOpinionDate: string | null;
  residencyOpinionRef: string | null;
  residencyOpinionChecksum: string | null;
  updatedAt: string;
};

// PR-97 vendor-level evidence (A-19): one row per vendor obligation; `missing` when nothing was submitted.
export type VendorEvidenceRow = {
  obligation: string;
  label: string;
  state: "missing" | "submitted" | "approved" | "rejected" | "revoked";
  validUntil: string | null;
  sha256: string | null;
  decidedBy: string | null;
  updatedAt: string | null;
  current: boolean;
  mine: boolean;
  gates: string[];
};

// ipEnforced / allowlistCount: the DEC-042 console IP switch (A-01) and how many ranges are listed; allowlist (HYG-AUDIT-50, 0166):
// the ranges, `mine` when a range holds the caller's current address.
export type AllowlistRange = { cidr: string; label: string; addedAt: string; mine: boolean };
export type ProfileRead = {
  profile: VendorProfileView; goLiveBlockers: string[]; evidence: VendorEvidenceRow[]; ipEnforced: boolean; allowlistCount: number;
  allowlist: AllowlistRange[];
};

export type LegalTemplateKind = "kebijakan-privasi" | "syarat-ketentuan" | "kebijakan-pembatalan";
export type LegalTemplateRow = {
  id: string;
  kind: LegalTemplateKind;
  version: number;
  sha256: string;
  isActive: boolean;
  updatedAt: string;
  body: string;
};

export type FeatureFlagCatalogueRow = { key: string; label: string; description: string; tenderRef: string };
export type FeatureFlagAssignmentRow = { tenantId: string; flagKey: string; enabled: boolean; decisionRef: string; updatedAt: string };

type RawResult<T> = ({ ok: true } & T) | { ok: false; code: string; reason: string; count?: number; max?: number };
export type ConsoleAnswer<T> = { ok: true; data: T } | { ok: false; code: string; reason: string; count?: number; max?: number } | ConsoleRefusal;

function wrap<T>(raw: RawResult<T>): ConsoleAnswer<T> {
  if (raw.ok) return { ok: true, data: raw };
  return { ok: false, code: raw.code, reason: raw.reason, ...(raw.count !== undefined ? { count: raw.count, max: raw.max } : {}) };
}

export async function readIntegrations(
  db: pg.Pool | pg.ClientBase,
  c: ConsoleCall,
  tenantId: string | null = null,
): Promise<ConsoleAnswer<{ at: string; rows: IntegrationTenantRow[] }>> {
  return withAuthorityRecheck(db, c, "vendor_console_integrations", { tenant: tenantId }, async () => {
    const r = await db.query<{ r: RawResult<{ at: string; rows: IntegrationTenantRow[] }> }>(
      `select vendor_console_integrations($1, $2, $3::uuid) as r`,
      [c.token, c.ip, tenantId],
    );
    return wrap(r.rows[0].r);
  });
}

export async function listVendorActions(
  db: pg.Pool | pg.ClientBase,
  c: ConsoleCall,
  opts: { tenantId?: string | null; from?: string | null; to?: string | null; limit?: number; changesOnly?: boolean } = {},
): Promise<ConsoleAnswer<{ rows: VendorActionRow[] }>> {
  const tenant = opts.tenantId ?? null;
  return withAuthorityRecheck(db, c, "vendor_console_actions_list", { tenant }, async () => {
    const r = await db.query<{ r: RawResult<{ rows: VendorActionRow[] }> }>(
      `select vendor_console_actions_list($1, $2, $3::uuid, $4::timestamptz, $5::timestamptz, $6::int, $7::boolean) as r`,
      [c.token, c.ip, tenant, opts.from ?? null, opts.to ?? null, opts.limit ?? 100, opts.changesOnly ?? false],
    );
    return wrap(r.rows[0].r);
  });
}

export async function readVendorProfile(
  db: pg.Pool | pg.ClientBase,
  c: ConsoleCall,
): Promise<ConsoleAnswer<ProfileRead>> {
  return withAuthorityRecheck(db, c, "vendor_console_profile", { tenant: null }, async () => {
    const r = await db.query<{ r: RawResult<ProfileRead> }>(
      `select vendor_console_profile($1, $2) as r`,
      [c.token, c.ip],
    );
    return wrap(r.rows[0].r);
  });
}

export async function listFeatureFlags(
  db: pg.Pool | pg.ClientBase,
  c: ConsoleCall,
): Promise<ConsoleAnswer<{ writesOpen: boolean; catalogue: FeatureFlagCatalogueRow[]; assignments: FeatureFlagAssignmentRow[] }>> {
  return withAuthorityRecheck(db, c, "vendor_console_flags", { tenant: null }, async () => {
    const r = await db.query<{
      r: RawResult<{ writesOpen: boolean; catalogue: FeatureFlagCatalogueRow[]; assignments: FeatureFlagAssignmentRow[] }>;
    }>(`select vendor_console_flags($1, $2) as r`, [c.token, c.ip]);
    return wrap(r.rows[0].r);
  });
}

export async function listLegalTemplates(
  db: pg.Pool | pg.ClientBase,
  c: ConsoleCall,
): Promise<ConsoleAnswer<{ rows: LegalTemplateRow[] }>> {
  return withAuthorityRecheck(db, c, "vendor_console_templates_list", { tenant: null }, async () => {
    const r = await db.query<{ r: RawResult<{ rows: LegalTemplateRow[] }> }>(
      `select vendor_console_templates_list($1, $2) as r`,
      [c.token, c.ip],
    );
    return wrap(r.rows[0].r);
  });
}

export async function saveLegalTemplate(
  db: pg.Pool | pg.ClientBase,
  c: ConsoleCall,
  input: { kind: string; body: string; activate?: boolean },
): Promise<ConsoleAnswer<{ id: string; kind: LegalTemplateKind; version: number; sha256: string; isActive: boolean }>> {
  return withAuthorityRecheck(db, c, "vendor_console_template_save", { tenant: null }, async () => {
    const r = await db.query<{
      r: RawResult<{ id: string; kind: LegalTemplateKind; version: number; sha256: string; isActive: boolean }>;
    }>(`select vendor_console_template_save($1, $2, $3, $4, $5) as r`, [
      c.token,
      c.ip,
      input.kind,
      input.body,
      Boolean(input.activate),
    ]);
    return wrap(r.rows[0].r);
  });
}

// G-28 Profil Vendor › Simpan Profil (UX-34, PR-55): the database validates every value, clears the saved fields' placeholder
// marks and writes one vendor_profile_changes row per changed field. `storage` null keeps the storage locations.
export type ProfileFields = Partial<Record<
  "legal_name" | "nib" | "pse_number" | "npwp" | "meta_business_id" | "website" | "privacy_url" | "support_email" | "support_phone",
  string
>>;
export type StorageRow = { kind: string; provider: string; region: string; country: string };
export async function saveVendorProfile(
  db: pg.Pool | pg.ClientBase,
  c: ConsoleCall,
  input: { fields: ProfileFields; storage: StorageRow[] | null; reason: string },
): Promise<ConsoleAnswer<{ changed: number }>> {
  return withAuthorityRecheck(db, c, "vendor_console_profile_save", { tenant: null }, async () => {
    const r = await db.query<{ r: RawResult<{ changed: number }> }>(`select vendor_console_profile_save($1, $2, $3::jsonb, $4::jsonb, $5) as r`, [
      c.token, c.ip, JSON.stringify(input.fields), input.storage === null ? null : JSON.stringify(input.storage), input.reason,
    ]);
    return wrap(r.rows[0].r);
  });
}

// H-02d: the residency opinion (reference, date, outcome, SHA-256 of the opinion file), platform owner only.
export async function setVendorResidencyOpinion(
  db: pg.Pool | pg.ClientBase,
  c: ConsoleCall,
  o: { ref: string; date: string | null; outcome: string; sha256: string; reason: string },
): Promise<ConsoleAnswer<object>> {
  return withAuthorityRecheck(db, c, "vendor_console_residency_opinion_set", { tenant: null }, async () => {
    const r = await db.query<{ r: RawResult<object> }>(`select vendor_console_residency_opinion_set($1, $2, $3, $4::date, $5, $6, $7) as r`, [
      c.token, c.ip, o.ref, o.date, o.outcome, o.sha256, o.reason,
    ]);
    return wrap(r.rows[0].r);
  });
}

// A-19 PR-97 vendor-level evidence: one platform owner submits the document checksum, another approves (PR-57).
export async function submitVendorEvidence(
  db: pg.Pool | pg.ClientBase,
  c: ConsoleCall,
  e: { obligation: string; sha256: string; validUntil: string | null },
): Promise<ConsoleAnswer<{ state: string }>> {
  return withAuthorityRecheck(db, c, "vendor_console_evidence_submit", { tenant: null }, async () => {
    const r = await db.query<{ r: RawResult<{ state: string }> }>(`select vendor_console_evidence_submit($1, $2, $3, $4, $5::date) as r`, [
      c.token, c.ip, e.obligation, e.sha256, e.validUntil,
    ]);
    return wrap(r.rows[0].r);
  });
}

export async function decideVendorEvidence(
  db: pg.Pool | pg.ClientBase,
  c: ConsoleCall,
  d: { obligation: string; sha256: string; decision: string; reason: string },
): Promise<ConsoleAnswer<{ state: string }>> {
  return withAuthorityRecheck(db, c, "vendor_console_evidence_decide", { tenant: null }, async () => {
    const r = await db.query<{ r: RawResult<{ state: string }> }>(`select vendor_console_evidence_decide($1, $2, $3, $4, $5, $6) as r`, [
      c.token, c.ip, d.obligation, d.sha256, d.decision, d.reason,
    ]);
    return wrap(r.rows[0].r);
  });
}

// A-01 DEC-042: switch console IP allowlist enforcement on or off (platform owner, step-up, logged; on refuses a self-lockout).
export async function setIpEnforcement(db: pg.Pool | pg.ClientBase, c: ConsoleCall, on: boolean, reason: string): Promise<ConsoleAnswer<{ ipEnforced: boolean }>> {
  return withAuthorityRecheck(db, c, "vendor_console_ip_enforcement_set", { tenant: null }, async () => {
    const r = await db.query<{ r: RawResult<{ ipEnforced: boolean }> }>(`select vendor_console_ip_enforcement_set($1, $2, $3, $4) as r`, [c.token, c.ip, on, reason]);
    return wrap(r.rows[0].r);
  });
}

// HYG-AUDIT-50 (0166): add or remove one console IP range (platform owner, step-up, logged; removing the range that alone holds the
// caller's address is refused `own_range`).
export async function setIpAllowlistRange(db: pg.Pool | pg.ClientBase, c: ConsoleCall, cidr: string, label: string, add: boolean): Promise<ConsoleAnswer<{ cidr: string }>> {
  return withAuthorityRecheck(db, c, "vendor_console_ip_allowlist_set", { tenant: null }, async () => {
    const r = await db.query<{ r: RawResult<{ cidr: string }> }>(`select vendor_console_ip_allowlist_set($1, $2, $3, $4, $5) as r`, [c.token, c.ip, cidr, label, add]);
    return wrap(r.rows[0].r);
  });
}

export async function isFeatureFlagOn(db: pg.ClientBase, key: string): Promise<boolean> {
  const r = await db.query<{ on: boolean }>(`select feature_flag_on($1) as on`, [key]);
  return Boolean(r.rows[0]?.on);
}
