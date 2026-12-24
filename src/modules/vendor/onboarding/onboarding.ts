// Onboarding grant (T-024, PR-58, TEN-13). The vendor side names the caller by its vendor
// session token; the database runs vendor_guard and the grant check (active, configuration
// kind) and logs every outcome in the vendor log and the tenant's audit chain. The clinic
// Owner side runs in the Owner's tenant context (withTenantContext).
import type pg from "pg";
import { call as orgCall } from "../../org/access/access";
import type { ConsoleCall, Result } from "../tenants/tenants";
import { type RefusalSubject, withAuthorityRecheck } from "../authority";

export const GRANT_KINDS = ["branches", "catalog", "imports", "branding", "templates"] as const;
export type GrantKind = (typeof GRANT_KINDS)[number];

async function call<T>(db: pg.Pool, sql: string, args: unknown[], subject: RefusalSubject = { object: null }): Promise<Result<T>> {
  // HYG-008b: the entry point re-reads its caller's authority after its last wait; a refusal
  // there rolls the statement back and is logged in its own transaction, attributed to `subject`
  // (withAuthorityRecheck). Calls that are not console entry points never raise it.
  const fn = /select (vendor_console_[a-z_]+)\(/.exec(sql)?.[1];
  const once = async () => {
    const r = (await db.query<{ r: { ok: boolean; code?: string; reason?: string } & T }>(sql, args)).rows[0].r;
    return r.ok ? ({ ok: true, data: r } as const) : ({ ok: false, code: r.code ?? "ERR_FORBIDDEN", reason: r.reason } as const);
  };
  if (!fn) return once();
  return withAuthorityRecheck(db, { token: String(args[0]), ip: String(args[1]) }, fn, subject, once);
}

// May this vendor caller open <kind> in this tenant now? Any kind outside the grant —
// patient records, clinical notes, photos, consents, messages — is refused and audited.
export function onboardingAccess(db: pg.Pool, c: ConsoleCall, tenantId: string | null, kind: string) {
  return call<{ expires_at: string }>(db, `select vendor_console_onboarding_access($1, $2, $3, $4) as r`, [c.token, c.ip, tenantId, kind], { tenant: tenantId });
}

// The software company prepares no staff invitations: the clinic invites its own staff (owner question 35, 0241). Old drafts stay readable below.

// ── the clinic Owner (inside withTenantContext) ─────────────────────────────────────────
export type GrantStatus = {
  grant: { granted_at: string; expires_at: string; renewed: boolean; ended_at: string | null; end_reason: string | null; active: boolean } | null;
  drafts: { id: string; email: string; name: string; roles: string[]; branch_ids: string[]; drafted_by: string; drafted_at: string }[];
};

export async function grantStatus(db: pg.ClientBase): Promise<GrantStatus> {
  return orgCall(async () => (await db.query<{ r: GrantStatus }>(`select onboarding_grant_status() as r`)).rows[0].r);
}

export async function renewGrant(db: pg.ClientBase): Promise<Date> {
  return orgCall(async () => (await db.query<{ t: Date }>(`select onboarding_grant_renew() as t`)).rows[0].t);
}
