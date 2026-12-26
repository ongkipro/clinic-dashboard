// Role administration (IAM-11, PR-63) over the SECURITY DEFINER functions in
// src/db/rls/readers.sql. Runs inside withTenantContext; the actor and acting role come
// from the bound context, never from the caller.
import type pg from "pg";
import type { Role } from "../../../auth/policy";

// pending: waits for an Owner (Admin Pusat asked); awaiting_confirmation: an Owner grant
// the assigned person must confirm (DEC-031 D7).
export type AssignResult =
  | { state: "active"; staffRoleId: string }
  | { state: "pending" | "awaiting_confirmation"; requestId: string };

export async function assignRole(db: pg.ClientBase, staffId: string, role: Role): Promise<AssignResult> {
  const { rows } = await db.query<{ r: { state: string; staff_role_id?: string; request_id?: string } }>(
    `select role_assign($1, $2) as r`,
    [staffId, role],
  );
  const r = rows[0].r;
  return r.state === "pending" || r.state === "awaiting_confirmation"
    ? { state: r.state, requestId: r.request_id! }
    : { state: "active", staffRoleId: r.staff_role_id! };
}

export async function decideRoleRequest(
  db: pg.ClientBase,
  requestId: string,
  approve: boolean,
): Promise<"approved" | "rejected" | "awaiting_confirmation"> {
  const { rows } = await db.query<{ r: { state: "approved" | "rejected" | "awaiting_confirmation" } }>(
    `select role_request_decide($1, $2) as r`,
    [requestId, approve],
  );
  return rows[0].r.state;
}

// The assigned person confirms or declines an Owner grant from their own session. A grant
// past 14 days or whose granter is no longer an Owner answers "lapsed" (closed, audited).
export async function answerOwnerGrant(db: pg.ClientBase, requestId: string, accept: boolean): Promise<"approved" | "rejected" | "lapsed"> {
  const { rows } = await db.query<{ r: { state: "approved" | "rejected" | "lapsed" } }>(`select role_owner_confirm($1, $2) as r`, [requestId, accept]);
  return rows[0].r.state;
}

// An Owner withdraws an Owner grant that is still waiting.
export async function withdrawOwnerGrant(db: pg.ClientBase, requestId: string): Promise<void> {
  await db.query(`select role_owner_grant_withdraw($1)`, [requestId]);
}

// Owner grants that still wait for the person's answer, oldest first (Pengguna & Akses, Owner; RLS scopes role_requests to the tenant). An
// unanswered grant lapses after 14 days (role_owner_confirm), so an older one is not listed.
export async function waitingOwnerGrants(db: pg.ClientBase): Promise<{ requestId: string; staffName: string; at: Date }[]> {
  const { rows } = await db.query(
    `select r.id, s.display_name, r.decided_at from role_requests r join staff s on s.tenant_id = r.tenant_id and s.id = r.staff_id
      where r.state = 'awaiting_confirmation' and r.role = 'owner' and r.decided_at > now() - interval '14 days' order by r.decided_at, r.id`,
  );
  return rows.map((r) => ({ requestId: r.id, staffName: r.display_name, at: r.decided_at }));
}

// Owner grants waiting for the acting staff member (newest first).
export async function myOwnerGrants(db: pg.ClientBase): Promise<{ requestId: string; grantedBy: string; at: Date }[]> {
  const { rows } = await db.query<{ request_id: string; granted_by: string; granted_at: Date }>(`select * from role_owner_grants_mine()`);
  return rows.map((r) => ({ requestId: r.request_id, grantedBy: r.granted_by, at: r.granted_at }));
}

// Owner's Permintaan Peran on /staf (audit E2-02): Admin Pusat requests waiting for an Owner decision, oldest first.
// RLS on role_requests scopes the read to the bound tenant; role_request_decide decides (owner only, not requester/subject).
export type PendingRoleRequest = { id: string; staffId: string; staffName: string; role: Role; requestedBy: string; requestedByName: string; at: Date };
export async function pendingRoleRequests(db: pg.ClientBase): Promise<PendingRoleRequest[]> {
  const { rows } = await db.query(
    `select r.id, r.staff_id, s.display_name, r.role, r.requested_by, q.display_name as requested_by_name, r.created_at
       from role_requests r
       join staff s on s.tenant_id = r.tenant_id and s.id = r.staff_id
       join staff q on q.tenant_id = r.tenant_id and q.id = r.requested_by
      where r.state = 'pending' and r.change = 'grant'
      order by r.created_at, r.id`,
  );
  return rows.map((r) => ({ id: r.id, staffId: r.staff_id, staffName: r.display_name, role: r.role, requestedBy: r.requested_by, requestedByName: r.requested_by_name, at: r.created_at }));
}
