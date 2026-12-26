// Tenant provisioning from the vendor console (PR-1, PR-53, TEN-12, DEC-033). Console calls
// name the caller by its vendor session token (T-021); the database runs vendor_guard with a
// 10-minute TOTP step-up and logs every outcome. The first-owner invitation token is made
// here when a second platform owner approves it: only its SHA-256 is stored; the link is
// returned once to the approver's screen.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { hashToken } from "../../org/staff/staff";
import type { ClinicStage, HealthReason } from "./health";
import { type RefusalSubject, withAuthorityRecheck } from "../authority";

export type ConsoleCall = { token: string; ip: string };
// `blocker` (T-027): a refused go-live names its first blocker (PR-59).
export type Result<T> = { ok: true; data: T } | { ok: false; code: string; reason?: string; blocker?: string };

export async function call<T>(db: pg.Pool | pg.ClientBase, sql: string, args: unknown[], subject: RefusalSubject = { object: null }): Promise<Result<T>> {
  // HYG-008b: the entry point re-reads its caller's authority after its last wait; a refusal
  // there rolls the statement back and is logged in its own transaction, attributed to `subject`
  // (withAuthorityRecheck). Calls that are not console entry points never raise it.
  const fn = /select (vendor_console_[a-z_]+)\(/.exec(sql)?.[1];
  const once = async () => {
    const r = (await db.query<{ r: { ok: boolean; code?: string; reason?: string; blocker?: string } & T }>(sql, args)).rows[0].r;
    return r.ok ? ({ ok: true, data: r } as const) : ({ ok: false, code: r.code ?? "ERR_FORBIDDEN", reason: r.reason, ...(r.blocker ? { blocker: r.blocker } : {}) } as const);
  };
  if (!fn) return once();
  return withAuthorityRecheck(db, { token: String(args[0]), ip: String(args[1]) }, fn, subject, once);
}

export type NewTenant = {
  legalName: string; sak: "emkm" | "ep"; branchCode: string; branchName: string;
  timezone: "Asia/Jakarta" | "Asia/Makassar" | "Asia/Jayapura"; ownerName: string; ownerEmail: string;
};

// `demo`: the application it comes of; clinic and link are one step, and an application makes one clinic (0439).
export function createTenant(db: pg.Pool, c: ConsoleCall, t: NewTenant, demo: string | null = null) {
  return call<{ tenant_id: string; branch_id: string; invitation_id: string }>(db,
    demo ? `select vendor_console_demo_tenant_create($1, $2, $10, $3, $4, $5, $6, $7, $8, $9) as r` : `select vendor_console_tenant_create($1, $2, $3, $4, $5, $6, $7, $8, $9) as r`,
    [c.token, c.ip, t.legalName, t.sak, t.branchCode, t.branchName, t.timezone, t.ownerName, t.ownerEmail, ...(demo ? [demo] : [])], { tenant: null });
}

export function requestOwnerInvite(db: pg.Pool, c: ConsoleCall, tenantId: string | null, name: string, email: string) {
  return call<{ invitation_id: string }>(db, `select vendor_console_owner_invite($1, $2, $3, $4, $5) as r`, [c.token, c.ip, tenantId, name, email], { tenant: tenantId });
}

// The checker approves; returns the one-time token (to build the link) only on success.
export async function approveOwnerInvite(db: pg.Pool, c: ConsoleCall, invitationId: string | null): Promise<Result<{ token: string }>> {
  const token = randomBytes(32).toString("base64url");
  const r = await call<object>(db, `select vendor_console_owner_invite_approve($1, $2, $3, $4) as r`, [c.token, c.ip, invitationId, hashToken(token)], { ownerInvitation: invitationId });
  return r.ok ? { ok: true, data: { token } } : r;
}

export function cancelOwnerInvite(db: pg.Pool, c: ConsoleCall, invitationId: string | null) {
  return call<object>(db, `select vendor_console_owner_invite_cancel($1, $2, $3) as r`, [c.token, c.ip, invitationId], { ownerInvitation: invitationId });
}

// The database maps every refusal (guard, invalid target, lifecycle rules) to a logged result.
export function advanceTenant(db: pg.Pool, c: ConsoleCall, tenantId: string | null, to: string, reason: string) {
  return call<{ state: string }>(db, `select vendor_console_tenant_advance($1, $2, $3, $4, $5) as r`, [c.token, c.ip, tenantId, to, reason], { tenant: tenantId });
}

export type Invitation = {
  id: string; email: string; name: string; state: "pending" | "issued" | "accepted" | "cancelled" | "expired";
  requested_by: string; requested_by_id: string; requested_at: string; approved_by: string | null; expires_at: string | null;
};
export type TenantDetail = {
  id: string; state: string; name: string | null; sak: string | null;
  branches: { code: string; name: string; timezone: string }[];
  has_owner: boolean; processor_agreement: boolean; invitations: Invitation[];
  history: { from: string; to: string; reason: string; at: string }[];
  me: string; my_roles: string[];
  // 0402: what the first card of the record needs. bill, contact, notes and exit.open_bills are null for a role that may not read them.
  created_at: string; go_live_at: string | null; health: "ok" | "warning" | "alert"; health_reasons: HealthReason[]; used_days_7: number; stage: ClinicStage | null;
  exit: ExitFacts | null;
  last_support: { state: "pending_approval" | "active" | "expired" | "ended"; requested_at: string; ends_at: string | null; ended_at: string | null } | null;
  bill: { open: number; total: number; due_date: string | null } | null;
  demo: string | null; // 0458: the demo application it comes of; null for a role that may not open it
  contact: ClinicContact | null;
  notes: ClinicNote[] | null;
};
export type ExitFacts = {
  since: string; closed_at: string | null; days: number; export_running: boolean; open_bills: number | null;
  export: { completed_at: string; files: number | null; has_checksum: boolean; downloads: number; available: boolean } | null;
};
export type ClinicContact = { name: string; position: string; whatsapp: string | null; email: string | null; updated_at: string; updated_by: string | null };
export type ClinicNote = { id: string; at: string; by: string; body: string | null; withdrawn_at: string | null; mine: boolean };

export function tenantDetail(db: pg.Pool, c: ConsoleCall, tenantId: string) {
  return call<TenantDetail>(db, `select vendor_console_tenant_detail($1, $2, $3) as r`, [c.token, c.ip, tenantId], { tenant: tenantId });
}

// 0402: whom to call at the clinic, and what was agreed (never patient data; the auditor reads neither).
export function setClinicContact(db: pg.Pool, c: ConsoleCall, tenantId: string | null, i: { name: string; position: string; whatsapp: string; email: string }, seen: string | null) {
  // `seen`: updated_at of the contact the form showed; one saved by someone else since is refused as stale_contact (0436).
  return call<object>(db, `select vendor_console_clinic_contact_set($1, $2, $3, $4, $5, $6, $7, $8) as r`, [c.token, c.ip, tenantId, i.name, i.position, i.whatsapp, i.email, seen], { tenant: tenantId });
}
export function addClinicNote(db: pg.Pool, c: ConsoleCall, tenantId: string | null, key: string, body: string) {
  return call<{ id: string }>(db, `select vendor_console_clinic_note_add($1, $2, $3, $4, $5) as r`, [c.token, c.ip, tenantId, key, body], { tenant: tenantId });
}
export function withdrawClinicNote(db: pg.Pool, c: ConsoleCall, noteId: string | null) {
  return call<object>(db, `select vendor_console_clinic_note_withdraw($1, $2, $3) as r`, [c.token, c.ip, noteId], { object: noteId });
}
