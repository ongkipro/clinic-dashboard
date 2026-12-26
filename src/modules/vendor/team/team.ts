// Konsol Vendor › Tim Vendor (HYG-003, DEC-036, UX-46). Console calls name the caller by
// its vendor session token; the database runs vendor_guard (platform owner; writes need the
// 10-minute TOTP step-up) and logs every outcome. The invitation token is made here; only
// its SHA-256 is stored, and the link is shown once to the inviter.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { AccountExistsError } from "../../../auth/server";
import { logFailure } from "../../../lib/log";
import { hashToken } from "../../org/staff/staff";
import { call, type ConsoleCall, type Result } from "../tenants/tenants";
import type { VendorRole } from "../staff/staff";

export type TeamMember = { id: string; name: string; email: string; state: "active" | "suspended" | "exited"; totp: boolean; roles: VendorRole[];
  // 0400: last use of the console, last confirmation of the access by another platform owner, and whether 90 days have passed since
  since: string; last_seen: string | null; reviewed_at: string | null; reviewed_by: string | null; review_due: boolean;
};
export type TeamInvitation = { id: string; name: string; email: string; roles: VendorRole[]; invited_by: string; expires_at: string };
export type Team = { me: string; staff: TeamMember[]; invitations: TeamInvitation[] };

export function listTeam(db: pg.Pool, c: ConsoleCall) {
  return call<Team>(db, `select vendor_console_staff_list($1, $2) as r`, [c.token, c.ip]);
}

export async function inviteMember(db: pg.Pool, c: ConsoleCall, email: string, name: string, roles: string[]): Promise<Result<{ token: string }>> {
  const token = randomBytes(32).toString("base64url");
  const r = await call<object>(db, `select vendor_console_staff_invite($1, $2, $3, $4, $5, $6) as r`, [c.token, c.ip, email, name, roles, hashToken(token)]);
  return r.ok ? { ok: true, data: { token } } : r;
}

export function cancelMemberInvite(db: pg.Pool, c: ConsoleCall, invitationId: string | null) {
  return call<object>(db, `select vendor_console_staff_invite_cancel($1, $2, $3) as r`, [c.token, c.ip, invitationId], { object: invitationId });
}

// Kirim Ulang: a link is shown once, so a lost one is replaced. The open invitation ends first (one per address), then the same person gets a new link.
export async function renewMemberInvite(db: pg.Pool, c: ConsoleCall, invitationId: string | null): Promise<Result<{ token: string; name: string; email: string }>> {
  const team = await listTeam(db, c);
  if (!team.ok) return team;
  const i = team.data.invitations.find((x) => x.id === invitationId);
  if (!i) return { ok: false, code: "ERR_NOT_FOUND" };
  const ended = await cancelMemberInvite(db, c, i.id);
  if (!ended.ok) return ended;
  const made = await inviteMember(db, c, i.email, i.name, i.roles);
  return made.ok ? { ok: true, data: { token: made.data.token, name: i.name, email: i.email } } : made;
}

export function setMemberState(db: pg.Pool, c: ConsoleCall, staffId: string | null, state: string) {
  return call<object>(db, `select vendor_console_staff_state($1, $2, $3, $4) as r`, [c.token, c.ip, staffId, state], { object: staffId });
}

// HYG-AUDIT-50 (0166): Ubah Peran, the member's full role list (platform owner; never self; one active platform owner remains).
// `expected` is the role list the editor showed: a member changed since is refused `stale_roles`; an equal list is a logged no-op.
export function setMemberRoles(db: pg.Pool, c: ConsoleCall, staffId: string | null, roles: string[], expected: string[]) {
  return call<{ unchanged?: boolean }>(db, `select vendor_console_staff_roles($1, $2, $3, $4, $5) as r`, [c.token, c.ip, staffId, roles, expected], { object: staffId });
}

// 0400 Periksa akses: another person still needs exactly these roles (never oneself; `expected` as in setMemberRoles).
export function confirmMemberAccess(db: pg.Pool, c: ConsoleCall, staffId: string | null, expected: string[]) {
  return call<object>(db, `select vendor_console_access_review($1, $2, $3, $4) as r`, [c.token, c.ip, staffId, expected], { object: staffId });
}

// ── accepting (no session) ──────────────────────────────────────────────────────────────
export type MemberInviteInfo = { email: string; name: string; roles: VendorRole[]; invitedBy?: string; expiresAt?: Date };

export async function lookupMemberInvite(db: pg.Pool, token: string): Promise<MemberInviteInfo | null> {
  // 0421: who invites and until when stand in a card of their own, for the holder of an open link.
  const { rows } = await db.query(`select l.*, c.invited_by, c.expires_at from vendor_staff_invite_lookup($1) l cross join vendor_staff_invitation_card($1) c`, [hashToken(token)]);
  return rows[0] ? { email: rows[0].email, name: rows[0].display_name, roles: rows[0].roles, invitedBy: rows[0].invited_by, expiresAt: rows[0].expires_at } : null;
}

export type AccountMaker = {
  createStaffAccount(input: { email: string; name: string; password: string }): Promise<{ id: string }>;
  discardNewAccount(userId: string): Promise<void>;
};

// The invite-link flow: a new account for the invited email (IAM-1 policy), then vendor
// staff. A refused accept removes the new account again, so the email is not blocked.
export async function acceptMemberWithNewAccount(db: pg.Pool, auth: AccountMaker, token: string, password: string): Promise<Result<{ staff_id: string }>> {
  const refused = (reason: "not_open" | "account_exists") => db.query(`select vendor_staff_invite_refused($1, $2)`, [hashToken(token), reason]);
  const info = await lookupMemberInvite(db, token);
  if (!info) {
    await refused("not_open");
    return { ok: false, code: "ERR_NOT_FOUND" };
  }
  let id: string;
  try {
    ({ id } = await auth.createStaffAccount({ email: info.email, name: info.name, password }));
  } catch (e) {
    if (e instanceof AccountExistsError) await refused("account_exists");
    throw e;
  }
  let r: Result<{ staff_id: string }>;
  try {
    r = await call<{ staff_id: string }>(db, `select vendor_staff_invite_accept($1, $2) as r`, [hashToken(token), id]);
  } catch (e) {
    await auth.discardNewAccount(id).catch((cleanup) => logFailure("vendor invitation: could not remove the new account", cleanup, { user: id }));
    throw e;
  }
  if (!r.ok) await auth.discardNewAccount(id).catch((cleanup) => logFailure("vendor invitation: could not remove the new account", cleanup, { user: id }));
  return r;
}
