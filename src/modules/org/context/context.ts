// Active context (PR-84, IAM-3, TEN-1, 17 Navigation): which clinic (membership), acting
// role and active branch a session works in. The browser keeps only the selection
// (cookie, see store.ts); the server re-validates it on every request against the
// account's memberships (resolveContext), so a stale or forged selection never reaches a
// tenant context — it falls back to the default. Pure server code (no Next.js imports).
import type pg from "pg";
import { ROLES, type Role } from "../../../auth/policy";
import { withTenantContext } from "../../../db/rls/context";
import { accountMemberships, type ActingContext, IdentityError, isLevel2, type MembershipRole, recordContextSelected, resolveContext } from "../identity";

export type Selection = { tenantId?: string; role?: string; branchId?: string | null };

export type ClinicOption = { tenantId: string; name: string; legal?: string }; // name: as people know the clinic (clinic_names, 0593); legal: the PT
export type BranchOption = { id: string; name: string; timezone: string; closed?: boolean }; // a closed branch (0588) stands last and says so

export type ActiveContext = {
  context: ActingContext;
  clinic: ClinicOption;
  clinics: ClinicOption[]; // every clinic the account has an active membership in
  roles: Role[]; // roles held in the active clinic (07 order)
  branches: BranchOption[]; // branches the acting role may switch to
  staffName: string;
  tenantWide: boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Parses the stored selection: anything malformed is dropped field by field.
export function parseSelection(raw: string | undefined): Selection {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    return {
      tenantId: typeof v.t === "string" && UUID.test(v.t) ? v.t : undefined,
      role: typeof v.r === "string" && (ROLES as readonly string[]).includes(v.r) ? v.r : undefined,
      branchId: v.b === null ? null : typeof v.b === "string" && UUID.test(v.b) ? v.b : undefined,
    };
  } catch {
    return {};
  }
}

export function serializeSelection(s: { tenantId: string; role: string; branchId: string | null }): string {
  return JSON.stringify({ t: s.tenantId, r: s.role, b: s.branchId });
}

const roleOrder = (r: Role) => ROLES.indexOf(r);

// The context for this request: the stored selection where it is still valid, else the
// defaults (first clinic in membership order; its first role in 07 order; a branch role's
// only branch, or its first branch; tenant-wide roles on "Semua Cabang").
// With a session id, memberships revoked for that session (IAM-16, PR-91) are left out:
// the request continues in another clinic, or has no context at all.
export async function activeContext(
  app: pg.Pool,
  accountId: string,
  sel: Selection,
  sessionId?: string,
  opts?: { noClinicFallback?: boolean },
): Promise<ActiveContext | null> {
  const c = await app.connect();
  let memberships: MembershipRole[];
  try {
    memberships = await accountMemberships(c, accountId);
    if (sessionId) {
      const ids = [...new Set(memberships.map((m) => m.membershipId))];
      const revoked = new Set(
        (await c.query<{ id: string }>(`select id from unnest($1::uuid[]) id where staff_session_revoked(id, $2)`, [ids, sessionId])).rows.map((r) => r.id),
      );
      memberships = memberships.filter((m) => !revoked.has(m.membershipId));
    }
  } finally {
    c.release();
  }
  if (memberships.length === 0) return null;

  // DEC-117 Row 2b P2: choose the clinic only from memberships with at least one usable role,
  // so a clinic whose roles have no assigned branch never blocks access to another usable clinic.
  const usableMemberships = memberships.filter((m) => isLevel2(m.role) || (m.branchIds?.length ?? 0) > 0);
  if (usableMemberships.length === 0) return null;

  const tenantIds = [...new Set(usableMemberships.map((m) => m.tenantId))];
  let tenantId: string;
  if (sel.tenantId && tenantIds.includes(sel.tenantId)) {
    tenantId = sel.tenantId;
  } else if (opts?.noClinicFallback && sel.tenantId) {
    return null;
  } else {
    tenantId = tenantIds[0];
  }
  const held = usableMemberships.filter((m) => m.tenantId === tenantId);
  const usable = [...new Set(held.map((m) => m.role))].sort((a, b) => roleOrder(a) - roleOrder(b));
  const role = sel.role && usable.includes(sel.role as Role) ? (sel.role as Role) : usable[0];
  if (!role) return null;
  const roleBranches = held.find((m) => m.role === role)?.branchIds ?? null; // null = Level 2
  let branchId: string | undefined;
  if (roleBranches === null) branchId = sel.branchId ?? undefined; // Level 2: a branch or Semua Cabang
  else branchId = sel.branchId && roleBranches.includes(sel.branchId) ? sel.branchId : roleBranches[0];

  let context: ActingContext;
  try {
    context = await resolveContext(app, accountId, { tenantId, actingRole: role, activeBranchId: branchId });
  } catch (e) {
    if (!(e instanceof IdentityError)) throw e;
    // The selected branch is gone (deleted or out of scope): fall back to the default;
    // if that fails too (membership ended meanwhile), there is no active context.
    try {
      context = await resolveContext(app, accountId, { tenantId, actingRole: role, activeBranchId: roleBranches?.[0] });
    } catch (e2) {
      if (e2 instanceof IdentityError) return null;
      throw e2;
    }
  }

  // DEC-117 Row 2b P2: re-check session revocation against the FINAL resolved membership
  // after resolveContext(), closing the race window between initial list and context resolution.
  const resolvedMembershipId = held.find((m) => m.role === role)?.membershipId;
  if (sessionId && resolvedMembershipId) {
    const revCheck = await app.query<{ revoked: boolean }>(
      `select public.staff_session_revoked($1::uuid, $2::uuid) as revoked`,
      [resolvedMembershipId, sessionId],
    );
    if (revCheck.rows[0]?.revoked) return null;
  }

  // A clinic is offered when any of its roles can act there (07 order); its name is read
  // in that role's context.
  const clinics: ClinicOption[] = [];
  for (const t of tenantIds) {
    const candidates = t === tenantId ? [role] : [...new Set(usableMemberships.filter((x) => x.tenantId === t).map((x) => x.role))].sort((a, b) => roleOrder(a) - roleOrder(b));
    for (const r of candidates) {
      try {
        const ctx = await resolveContext(app, accountId, { tenantId: t, actingRole: r });
        const n = await withTenantContext(app, ctx, async (db) => (await db.query<{ brand: string; legal: string }>(`select brand, legal from clinic_names()`)).rows[0]);
        clinics.push({ tenantId: t, name: n?.brand ?? "", legal: n?.legal ?? "" });
        break;
      } catch (e) {
        if (!(e instanceof IdentityError)) throw e; // this role cannot act yet: try the next
      }
    }
  }

  return withTenantContext(app, context, async (db) => {
    const b = await db.query<BranchOption>(`select id, name || case when closed_at is null then '' else ' (tutup)' end as name, timezone, closed_at is not null as closed from branches order by closed_at is not null, name`);
    const s = await db.query<{ display_name: string; membership_id: string }>(
      `select display_name, membership_id from staff where id = $1`,
      [context.staffId],
    );
    if (sessionId && s.rows[0]?.membership_id) {
      const rev = await db.query<{ revoked: boolean }>(
        `select public.staff_session_revoked($1::uuid, $2::uuid) as revoked`,
        [s.rows[0].membership_id, sessionId],
      );
      if (rev.rows[0]?.revoked) return null;
    }
    const allowed = context.allowedBranchIds;
    // Nobody chose a branch and the first one has closed: start at one that is open. A chosen closed branch stays (its history, one's own payslip).
    if (!sel.branchId && context.activeBranchId && b.rows.find((x) => x.id === context.activeBranchId)?.closed) {
      const open = b.rows.find((x) => !x.closed && (allowed === "*" || allowed.includes(x.id)));
      if (open) context = { ...context, activeBranchId: open.id };
    }
    return {
      context,
      clinic: clinics.find((x) => x.tenantId === tenantId) ?? { tenantId, name: "" },
      clinics,
      roles: usable,
      branches: allowed === "*" ? b.rows : b.rows.filter((x) => allowed.includes(x.id)),
      staffName: s.rows[0]?.display_name ?? "",
      tenantWide: allowed === "*",
    };
  });
}

export type SwitchRequest =
  | { kind: "clinic"; tenantId: string }
  | { kind: "role"; role: string }
  | { kind: "branch"; branchId: string | null }; // null = Semua Cabang (tenant-wide roles)

export class ContextSwitchError extends Error {}

// HYG-009 B2-1: the context a page was rendered in travels with its form (hidden fields
// ctx_t, ctx_r, ctx_b) and is compared with the freshly resolved context before any write.
// Tabs share one stored selection, so another tab may have switched clinic, role or branch
// since the form was shown. The fields are an expectation only: a write always runs in the
// freshly resolved context, and a missing or different field refuses it.
export type RenderedContext = { t: string; r: string; b: string };
export const STALE_CONTEXT = "Halaman ini sudah berganti klinik, peran atau cabang di tab lain. Muat ulang lalu coba lagi.";
// A form sent after the idle lock (IAM-7, SET-35) where typed text would be lost by going to /terkunci: it answers in place (HYG-AUDIT-120).
export const SESSION_LOCKED = "Sesi terkunci karena tidak ada aktivitas. Buka kunci di tab lain, lalu kirim lagi.";

export function renderedContext(c: ActingContext): RenderedContext {
  return { t: c.tenantId, r: c.actingRole, b: c.activeBranchId ?? "" };
}

export function staleContext(form: FormData, c: ActingContext): boolean {
  const now = renderedContext(c);
  const got = { t: form.get("ctx_t"), r: form.get("ctx_r"), b: form.get("ctx_b") };
  return got.t !== now.t || got.r !== now.r || got.b !== now.b;
}

// Applies one switch to the current selection, validates the result against the
// account's memberships and records it (org_actions context_selected, IAM-3): the new
// active clinic, branch and acting role are on that row. Returns the selection to store.
export async function switchContext(
  app: pg.Pool,
  accountId: string,
  current: Selection,
  req: SwitchRequest,
  sessionId?: string, // HYG-009 N3: memberships whose sessions were revoked are not offered
): Promise<{ tenantId: string; role: string; branchId: string | null }> {
  const now = await activeContext(app, accountId, current, sessionId);
  if (!now) throw new ContextSwitchError("no active membership");
  let next: Selection;
  if (req.kind === "clinic") {
    if (!now.clinics.some((c) => c.tenantId === req.tenantId)) throw new ContextSwitchError("clinic not available");
    next = { tenantId: req.tenantId }; // the new clinic's defaults
  } else if (req.kind === "role") {
    if (!now.roles.includes(req.role as Role)) throw new ContextSwitchError("role not held");
    // The new role opens on its own default branch (a branch role's scope differs).
    next = { tenantId: now.context.tenantId, role: req.role };
  } else {
    if (req.branchId === null ? !now.tenantWide : !now.branches.some((b) => b.id === req.branchId)) {
      throw new ContextSwitchError("branch outside the acting role's scope");
    }
    next = { tenantId: now.context.tenantId, role: now.context.actingRole, branchId: req.branchId };
  }
  const after = await activeContext(app, accountId, next, sessionId, { noClinicFallback: true });
  if (!after) throw new ContextSwitchError("no active membership");
  const unchanged =
    after.context.tenantId === now.context.tenantId &&
    after.context.actingRole === now.context.actingRole &&
    (after.context.activeBranchId ?? null) === (now.context.activeBranchId ?? null);
  // A request that the defaults silently replaced is refused, not half-applied (DEC-117 Row 2b P2).
  if (req.kind === "clinic" && after.context.tenantId !== req.tenantId) throw new ContextSwitchError("clinic not available");
  if (req.kind === "role" && (after.context.tenantId !== now.context.tenantId || after.context.actingRole !== req.role)) {
    throw new ContextSwitchError("role cannot act");
  }
  if (
    req.kind === "branch" &&
    (after.context.tenantId !== now.context.tenantId ||
      after.context.actingRole !== now.context.actingRole ||
      (after.context.activeBranchId ?? null) !== req.branchId)
  ) {
    throw new ContextSwitchError("branch not applied");
  }
  if (!unchanged) await recordContextSelected(app, after.context); // a repeat of the current context records nothing
  return { tenantId: after.context.tenantId, role: after.context.actingRole, branchId: after.context.activeBranchId ?? null };
}
