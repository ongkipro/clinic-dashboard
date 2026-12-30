// Staf & Undangan (UX-3, IAM-11). Server code over the staff functions (migration 0026)
// and the T-029 role administration; runs on the caller's client inside withTenantContext.
import { createHash, randomBytes } from "node:crypto";
import type pg from "pg";
import type { Role } from "../../../auth/policy";
import { CommandError } from "../../../lib/command";
import { logFailure } from "../../../lib/log";
import { call, type StaffSession, staffSessions } from "../access/access";
import { call as callWithReason } from "../licences/licences";

/** Roles that work with a permit (STR/SIP). */
export const CLINICAL_ROLES: readonly Role[] = ["doctor", "nurse", "therapist", "pharmacist", "facility_head"];
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

// Delivery channel (DEC-031 D1): the inviter copies the one-time link and sends it to the
// person personally (e.g. their own WhatsApp). Only the token's hash is stored; the link
// works once, for the invited email, until it expires (7 days by default) or is cancelled.
export type InviteInput = { email: string; name: string; roles: Role[]; branchIds: string[]; phone?: string | null; days?: number };

// Returns the token once (shown to the inviter as a link); only its hash is stored.
export async function invite(db: pg.ClientBase, i: InviteInput): Promise<{ invitationId: string; token: string }> {
  const token = randomBytes(32).toString("base64url");
  const id = await call(async () =>
    (await db.query<{ id: string }>(`select staff_invite_person($1, $2, $3, $4, $5, $6, $7, null, null) as id`, [
      i.email, i.name, i.roles, i.branchIds, hashToken(token), i.days ?? 7, i.phone ?? null,
    ])).rows[0].id,
  );
  return { invitationId: id, token };
}

// Terima Kembali (0575): the same invitation for somebody who left. The database takes e-mail and name from the record, keeps the staff row with its
// permits and history, and ends every sign-in from before. The link works from the first day (YYYY-MM-DD, WIB) on.
export type ReturnInput = { staffId: string; roles: Role[]; branchIds: string[]; startOn: string; phone?: string | null };
export async function inviteBack(db: pg.ClientBase, i: ReturnInput): Promise<{ invitationId: string; token: string; name: string; email: string }> {
  const token = randomBytes(32).toString("base64url");
  return call(async () => {
    const { id } = (await db.query<{ id: string }>(`select staff_invite_person(null, null, $1, $2, $3, 7, $4, $5, $6::date) as id`, [i.roles, i.branchIds, hashToken(token), i.phone ?? null, i.staffId, i.startOn])).rows[0];
    const r = (await db.query(`select display_name, email from staff_invitations where id = $1`, [id])).rows[0];
    return { invitationId: id, token, name: r.display_name, email: r.email };
  });
}
/** The open return invitation of somebody who left, for their record. Owner and Admin Pusat (RLS). */
export async function openReturn(db: pg.ClientBase, staffId: string): Promise<{ id: string; startOn: string; roles: Role[] } | null> {
  const { rows } = await db.query(`select id, to_char(start_on, 'YYYY-MM-DD') as d, roles from staff_invitations where return_staff_id = $1 and state = 'pending' and expires_at > now()`, [staffId]);
  return rows[0] ? { id: rows[0].id, startOn: rows[0].d, roles: rows[0].roles } : null;
}
export type EarlierTime = { from: Date; to: Date; roles: Role[] };
/** The times this person worked here before, newest first; kept when they came back. */
export async function earlierTimes(db: pg.ClientBase, staffId: string): Promise<EarlierTime[]> {
  return (await db.query(`select previous_from, previous_to, previous_roles from staff_invitations where return_staff_id = $1 and state = 'accepted' order by closed_at desc`, [staffId])).rows
    .map((r) => ({ from: r.previous_from, to: r.previous_to, roles: r.previous_roles }));
}

/** Phone of a colleague; the e-mail comes back for Owner and Admin Pusat only. Null: this role does not look after this person. */
export type StaffContact = { phone: string | null; email: string | null };
export async function staffContact(db: pg.ClientBase, staffId: string): Promise<StaffContact> {
  return call(async () => (await db.query<StaffContact>(`select phone, email from staff_contact_get($1)`, [staffId])).rows[0]);
}
export async function setStaffPhone(db: pg.ClientBase, staffId: string, phone: string | null): Promise<void> {
  await call(() => db.query(`select staff_phone_set($1, $2)`, [staffId, phone]));
}

export type NameChange = { from: string; to: string; reason: string; by: string; at: Date };
export async function setStaffName(db: pg.ClientBase, staffId: string, i: { seen: string; name: string; reason: string }): Promise<void> {
  await callWithReason(() => db.query(`select staff_name_set($1, $2, $3, $4)`, [staffId, i.seen, i.name, i.reason]));
}
export async function staffNameHistory(db: pg.ClientBase, staffId: string): Promise<NameChange[]> {
  return callWithReason(async () =>
    (await db.query<{ old_name: string; new_name: string; reason: string; changed_by_name: string; changed_at: Date }>(
      `select old_name, new_name, reason, changed_by_name, changed_at from staff_name_history($1)`, [staffId],
    )).rows.map((r) => ({ from: r.old_name, to: r.new_name, reason: r.reason, by: r.changed_by_name, at: r.changed_at })),
  );
}

export async function cancelInvite(db: pg.ClientBase, invitationId: string): Promise<void> {
  await call(() => db.query(`select staff_invite_cancel($1)`, [invitationId]));
}

// Kirim Ulang: a link is shown once, so a lost one is replaced. In the caller's transaction the open invitation ends and the same person gets a new
// link; both functions decide again who may. The invitation itself is the key: a second press finds it ended, or replaced by a newer one.
export async function renewInvite(db: pg.ClientBase, invitationId: string): Promise<{ token: string; name: string; email: string; roles: Role[]; phone: string | null; startOn: string | null }> {
  const { rows } = await db.query(`select email, display_name, roles, branch_ids, state, phone, return_staff_id,
      case when start_on is not null then to_char(greatest(start_on, (now() at time zone 'Asia/Jakarta')::date), 'YYYY-MM-DD') end as start_on from staff_invitations i where id = $1 and state in ('pending', 'expired')
     and not exists (select 1 from staff_invitations n where n.tenant_id = i.tenant_id and n.email = i.email and n.invited_at > i.invited_at)`, [invitationId]);
  if (!rows[0]) throw new CommandError("ERR_NOT_FOUND");
  const i = { email: rows[0].email as string, name: rows[0].display_name as string, roles: rows[0].roles as Role[] };
  if (rows[0].state === "pending") await cancelInvite(db, invitationId);
  const more = { branchIds: rows[0].branch_ids as string[], phone: rows[0].phone as string | null, startOn: rows[0].start_on as string | null };
  const back = rows[0].return_staff_id as string | null;
  return { ...i, phone: more.phone, startOn: more.startOn, token: (back ? await inviteBack(db, { ...i, ...more, staffId: back, startOn: more.startOn! }) : await invite(db, { ...i, ...more })).token };
}

export type InviteInfo = { email: string; displayName: string; clinic: string; roles: Role[] };

// Outside a tenant context (the invite link page).
export async function lookupInvite(app: pg.Pool, token: string): Promise<InviteInfo | null> {
  const { rows } = await app.query(`select * from staff_invite_lookup($1)`, [hashToken(token)]);
  return rows[0] ? { email: rows[0].email, displayName: rows[0].display_name, clinic: rows[0].clinic, roles: rows[0].roles } : null;
}

// Who invites, for which branches and until when, for the holder of an open link (0421). `invitedBy` is empty for the first Owner.
export async function invitationCard(app: pg.Pool, token: string): Promise<{ invitedBy: string; branches: string[]; expiresAt: Date } | null> {
  const { rows } = await app.query(`select * from invitation_card($1)`, [hashToken(token)]);
  return rows[0] ? { invitedBy: rows[0].invited_by ?? "", branches: rows[0].branches, expiresAt: rows[0].expires_at } : null;
}

/** For the holder of an open link: null for a new person; otherwise the first day, and whether this sign-in ended with the old membership (0575). */
export async function invitationReturn(app: pg.Pool, token: string, sessionId: string | null): Promise<{ startOn: string; started: boolean; oldSession: boolean } | null> {
  const { rows } = await app.query(`select to_char(start_on, 'YYYY-MM-DD') as d, started, old_session from invitation_return($1, $2)`, [hashToken(token), sessionId]);
  return rows[0] ? { startOn: rows[0].d, started: rows[0].started, oldSession: rows[0].old_session } : null;
}

// Outside a tenant context: after the invitation flow created or signed in the account
// for that email (src/auth createStaffAccount), the membership is created.
export async function acceptInvite(app: pg.Pool, token: string, accountId: string): Promise<{ tenantId: string; staffId: string }> {
  return call(async () => {
    const { rows } = await app.query(`select * from staff_invite_accept($1, $2)`, [hashToken(token), accountId]);
    return { tenantId: rows[0].tenant_id, staffId: rows[0].staff_id };
  });
}

// The invite-link flow (IAM-1: staff accounts by invitation only): a new account for the
// invited email, then the membership. If accepting fails after the account was created
// (the invitation was cancelled or expired meanwhile, or the inviter lost authority), the
// new account is removed again, so the email is not left blocked. Another account for the
// email already existing is reported (that person signs in and accepts, T-024).
export type AccountMaker = {
  createStaffAccount(input: { email: string; name: string; password: string }): Promise<{ id: string }>;
  discardNewAccount(userId: string): Promise<void>;
};
export async function acceptWithNewAccount(
  app: pg.Pool, auth: AccountMaker, token: string, password: string,
): Promise<{ tenantId: string; staffId: string; accountId: string } | null> {
  const info = await lookupInvite(app, token);
  if (!info) return null;
  const { id } = await auth.createStaffAccount({ email: info.email, name: info.displayName, password });
  try {
    return { ...(await acceptInvite(app, token, id)), accountId: id };
  } catch (e) {
    try {
      await auth.discardNewAccount(id);
    } catch (cleanup) {
      logFailure("invitation: could not remove the new account after a failed accept", cleanup, { user: id });
    }
    // An invitation from before 0214 with the records officer and a desk role: the page says what to ask for, not "no longer valid".
    if (e instanceof CommandError && e.code !== "ERR_ROLE_CONFLICT") return null;
    throw e;
  }
}

// The first-owner invitation of a new tenant (DEC-033), issued from the vendor console.
export type OwnerInviteInfo = { email: string; displayName: string; clinic: string };
export async function lookupOwnerInvite(app: pg.Pool, token: string): Promise<OwnerInviteInfo | null> {
  const { rows } = await app.query(`select * from tenant_owner_invite_lookup($1)`, [hashToken(token)]);
  return rows[0] ? { email: rows[0].email, displayName: rows[0].display_name, clinic: rows[0].clinic } : null;
}
export async function acceptOwnerInvite(app: pg.Pool, token: string, accountId: string): Promise<{ tenantId: string; staffId: string }> {
  return call(async () => {
    const { rows } = await app.query(`select * from tenant_owner_invite_accept($1, $2)`, [hashToken(token), accountId]);
    return { tenantId: rows[0].tenant_id, staffId: rows[0].staff_id };
  });
}
// As acceptWithNewAccount, for the first-owner link.
export async function acceptOwnerWithNewAccount(
  app: pg.Pool, auth: AccountMaker, token: string, password: string,
): Promise<{ tenantId: string; staffId: string; accountId: string } | null> {
  const info = await lookupOwnerInvite(app, token);
  if (!info) return null;
  const { id } = await auth.createStaffAccount({ email: info.email, name: info.displayName, password });
  try {
    return { ...(await acceptOwnerInvite(app, token, id)), accountId: id };
  } catch (e) {
    try {
      await auth.discardNewAccount(id);
    } catch (cleanup) {
      logFailure("owner invitation: could not remove the new account after a failed accept", cleanup, { user: id });
    }
    if (e instanceof CommandError) return null;
    throw e;
  }
}

export type StaffRow = {
  staffId: string;
  name: string;
  roles: { role: Role; branchIds: string[] }[];
  active: boolean;
  from: Date;
  to: Date | null;
};

// Data Staf: what the acting role may read (T-029 readers: owner, Admin Pusat, manager and
// facility head; branch roles see their branches' staff through staff_branches).
export async function listStaff(db: pg.ClientBase): Promise<StaffRow[]> {
  const { rows } = await db.query(
    `select s.id, s.display_name, m.effective_from, m.effective_to,
            coalesce(json_agg(json_build_object('role', r.role, 'branches',
              coalesce((select json_agg(b.branch_id) from staff_branches b where b.tenant_id = r.tenant_id and b.staff_role_id = r.id), '[]'::json)))
              filter (where r.id is not null), '[]') as roles
       from staff s join memberships m on m.tenant_id = s.tenant_id and m.id = s.membership_id
       left join staff_roles r on r.tenant_id = s.tenant_id and r.staff_id = s.id
      group by s.id, s.display_name, m.effective_from, m.effective_to
      order by (m.effective_to is not null and m.effective_to <= now()), s.display_name`,
  );
  return rows.map((r) => ({
    staffId: r.id,
    name: r.display_name,
    roles: (r.roles as { role: Role; branches: string[] }[]).map((x) => ({ role: x.role, branchIds: x.branches })),
    active: !r.effective_to || new Date(r.effective_to) > new Date(),
    from: r.effective_from,
    to: r.effective_to,
  }));
}

// PR-66: a doctor whose site consent the acting role may record (0138 doctor_listing_grant): active, and for the facility head holding the
// doctor role at their active branch. Persetujuan Dokter and the staff page's link to it share this rule.
export const consentableDoctor = (s: StaffRow, role: Role, branchId: string | undefined) =>
  s.active && s.roles.some((r) => r.role === "doctor" && (role !== "facility_head" || (!!branchId && r.branchIds.includes(branchId))));

export type InvitationRow = { id: string; email: string; name: string; roles: Role[]; branchIds: string[]; state: string; expiresAt: Date; returns: string | null /* first day of somebody who comes back */ };

/** The list a person works from: waiting first, then lapsed, then closed; one that a newer invitation to the same address replaced is left out. */
export function invitationsToShow<T extends Pick<InvitationRow, "email" | "state">>(newestFirst: readonly T[]): T[] {
  const seen = new Set<string>();
  const kept = newestFirst.filter((i) => {
    const replaced = seen.has(i.email) && i.state !== "pending" && i.state !== "accepted";
    seen.add(i.email);
    return !replaced;
  });
  const rank = (i: T) => (i.state === "pending" ? 0 : i.state === "expired" ? 1 : 2);
  return kept.sort((a, b) => rank(a) - rank(b));
}

export async function listInvitations(db: pg.ClientBase): Promise<InvitationRow[]> {
  return (await db.query(`select id, email, display_name, roles, branch_ids, state, expires_at, to_char(start_on, 'YYYY-MM-DD') as start_on from staff_invitations order by invited_at desc limit 200`)).rows.map((r) => ({
    id: r.id, email: r.email, name: r.display_name, roles: r.roles, branchIds: r.branch_ids ?? [], state: r.state === "pending" && r.expires_at <= new Date() ? "expired" : r.state, expiresAt: r.expires_at, returns: r.start_on,
  }));
}

// staff_admin_may_touch (0026), mirrored for the screen (HYG-AUDIT-49): Admin Pusat never acts on a holder of Owner, Admin Pusat,
// Finance, Facility head, Records officer or Auditor (IAM-11); the Owner on anyone. The database still decides each write.
const PRIVILEGED: readonly Role[] = ["owner", "admin_pusat", "finance", "facility_head", "records_officer", "auditor"];
export const adminMayTouch = (actingRole: Role, s: Pick<StaffRow, "roles">) => actingRole === "owner" || !s.roles.some((r) => PRIVILEGED.includes(r.role));

// Staff detail (HYG-009 N1): the member's sessions when the acting role may manage that member,
// else null. The rule is the database's own (staff_sessions applies staff_admin_may_touch and
// answers ERR_NOT_FOUND otherwise), tried under a savepoint so the page's transaction survives.
export async function manageableSessions(db: pg.ClientBase, staffId: string): Promise<StaffSession[] | null> {
  await db.query("savepoint staff_sessions_probe");
  try {
    const r = await staffSessions(db, staffId);
    await db.query("release savepoint staff_sessions_probe");
    return r;
  } catch (e) {
    await db.query("rollback to savepoint staff_sessions_probe");
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return null;
    throw e;
  }
}
