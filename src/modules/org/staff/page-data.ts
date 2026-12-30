// Server data for Staf & Undangan and Pengguna & Akses (UX-3, PR-91). Server only.
import "server-only";
import type { PoolClient } from "pg";
import { cache } from "react";
import { CommandError } from "../../../lib/command";
import type { Role } from "../../../auth/policy";
import { withTenantContext } from "../../../db/rls/context";
import { type AccessChange, accessLog, type Duty, duties, openSessionCounts, type StaffSession } from "../access/access";
import { type LeftPlans, leftPlans } from "../../clinical/doctors/doctors";
import { unsignedExams } from "../../clinical/exam/unsigned";
import { type RenderedContext, renderedContext } from "../context/context";
import { staffPhotos } from "../photos/photos";
import { appPool, requestContext } from "../context/store";
import { type CredentialProof, credentialProofs } from "../licences/alone";
import { type Credential, type Decidable, decidable, listCredentials } from "../licences/licences";
import { type PendingRoleRequest, pendingRoleRequests, waitingOwnerGrants } from "../roles/roles";
import { type LeavingCount, leavingCounts, leftNow, type LeftWork, leftWork, staffOptions } from "./leaving";
import { adminMayTouch, CLINICAL_ROLES, consentableDoctor, type EarlierTime, earlierTimes, type InvitationRow, invitationsToShow, listInvitations, listStaff, manageableSessions, type NameChange, openReturn, type StaffContact, staffContact, staffNameHistory, type StaffRow } from "./staff";
import { credentialFiles } from "../licences/files";

// T-050 (plan r1 P2-1): clinical roles, and the staff a branch-scoped viewer (manager, facility head) may
// see on the Kredensial segment and the detail: those holding a role at one of the viewer's branches.
export { CLINICAL_ROLES };
const BRANCH_VIEWERS: readonly Role[] = ["manager", "facility_head"];
// A clinical role at one of the viewer's branches (review r1 P2-2: the database scopes credentials by
// clinical branches, so a non-clinical role elsewhere must not bring the person into view).
const inScope = (s: StaffRow, role: Role, branches: readonly string[]) =>
  !BRANCH_VIEWERS.includes(role) || s.roles.some((r) => CLINICAL_ROLES.includes(r.role) && r.branchIds.some((b) => branches.includes(b)));
// E2-05 (19 §2.10 "manager (view own branch)", 17 UX-3): a branch-scoped viewer sees a staff member only when one
// of their roles is assigned to one of the viewer's branches (any role, not only clinical ones). Level 2 roles hold
// no branch and stay out of a branch viewer's list. Owner and Admin Pusat see everyone.
// HYG-AUDIT-6 / DEC-145 (1): for the manager (0151) and the facility head (0155, IAM-8), the identity read policies
// enforce the branch rule but still admit Level 2 members (they hold every branch, IAM-9, so other screens can name
// approvers); this filter keeps them out of the Staf list and detail.
export const visibleTo = (s: StaffRow, role: Role, branches: readonly string[]) =>
  !BRANCH_VIEWERS.includes(role) || s.roles.some((r) => r.branchIds.some((b) => branches.includes(b)));
// The branch-local date for status badges (YYYY-MM-DD) in the active branch's zone (else the first branch's).
async function localToday(db: Parameters<typeof listStaff>[0], branchId: string | undefined): Promise<string> {
  const { rows } = await db.query<{ d: string }>(
    `select to_char(now() at time zone coalesce((select timezone from branches where id = $1), (select timezone from branches order by created_at, id limit 1), 'Asia/Jakarta'), 'YYYY-MM-DD') as d`,
    [branchId ?? null],
  );
  return rows[0].d;
}

/** Where this person needs a permit: the branches of their clinical roles, as far as the viewer looks after them. */
export const permitBranches = (s: StaffRow, viewer: readonly string[]) =>
  [...new Set(s.roles.filter((r) => CLINICAL_ROLES.includes(r.role)).flatMap((r) => r.branchIds))].filter((b) => viewer.includes(b));
/** Where they work as a therapist and hold no other clinical role: a competence certificate is enough there (0447). */
export const certificateBranches = (s: StaffRow) => {
  const at = (role: (r: Role) => boolean) => s.roles.filter((r) => CLINICAL_ROLES.includes(r.role) && role(r.role)).flatMap((r) => r.branchIds);
  const other = at((r) => r !== "therapist");
  return at((r) => r === "therapist").filter((b) => !other.includes(b));
};

// The clinical staff a viewer may see with their credentials: the Kredensial segment, and the count on Ringkasan Klinis (N11).
export async function clinicalStaff(db: Parameters<typeof listStaff>[0], role: Role, branchIds: readonly string[], activeBranchId: string | undefined, listed?: readonly StaffRow[]) {
  const staff = listed ?? (await listStaff(db)).filter((s) => visibleTo(s, role, branchIds));
  const clinical = staff.filter((s) => s.active && s.roles.some((r) => CLINICAL_ROLES.includes(r.role)) && inScope(s, role, branchIds));
  return { clinical, credentials: clinical.length ? await listCredentials(db, clinical.map((c) => c.staffId)) : [], today: await localToday(db, activeBranchId) };
}

export type StaffPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden" }
  | {
      kind: "ok";
      role: Role;
      canManage: boolean; // owner, Admin Pusat
      isOwner: boolean;
      staff: StaffRow[];
      roleRequests: PendingRoleRequest[]; // owner only: Admin Pusat requests waiting for a decision (E2-02)
      invitations: InvitationRow[];
      credentials: Credential[]; // T-050: what the viewer may read (RLS)
      clinical: StaffRow[]; // active clinical staff the viewer may see (Kredensial segment)
      today: string;
      branches: { id: string; name: string; closed?: boolean }[];
      ctx: RenderedContext;
    };

export const STAFF_READERS: readonly Role[] = ["owner", "admin_pusat", "manager", "facility_head"];
export const INVITATION_READERS: readonly Role[] = ["owner", "admin_pusat"]; // canManage: only they see the Undangan segment

// One read per request: the list and the counts beside it (staf/layout.tsx) both ask.
export const loadStaffPage = cache(async (): Promise<StaffPage> => {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const role = rc.active.context.actingRole;
  if (!STAFF_READERS.includes(role)) return { kind: "forbidden" };
  const canManage = INVITATION_READERS.includes(role);
  return withTenantContext(await appPool(), rc.active.context, async (db) => {
    const branchIds = rc.active.branches.map((b) => b.id);
    const staff = (await listStaff(db)).filter((s) => visibleTo(s, role, branchIds));
    return {
      kind: "ok" as const,
      role,
      canManage,
      isOwner: role === "owner",
      staff,
      roleRequests: role === "owner" ? await pendingRoleRequests(db) : [],
      ...(await clinicalStaff(db, role, branchIds, rc.active.context.activeBranchId, staff)),
      invitations: canManage ? invitationsToShow(await listInvitations(db)) : [],
      branches: rc.active.branches,
      ctx: renderedContext(rc.active.context),
    };
  });
});

export const LEFT_WORK_READERS: readonly Role[] = ["owner", "admin_pusat", "manager"]; // staff_left_branch (0241)
export type LeftWorkPage<C> = { kind: "redirect"; to: string } | { kind: "forbidden" } | { kind: "not-found" }
  | { kind: "ok"; work: LeftWork; doctorPlans: LeftPlans; options: Record<string, { id: string; name: string }[]>; contact: Record<string, C>; role: Role; canOpenStaff: boolean; ctx: RenderedContext };
const LEFT_SHOWN = 25; // lazy: one reader call per appointment for its free colleagues; the next ones come as these are handed over
// Pekerjaan yang Ditinggalkan. A manager reads it also for someone who holds no role at the branch any more, whom /staf/[id] refuses them.
// `reach`: how this role may contact those patients (jadwal/janji.ts contacts), in the same request.
export async function loadLeftWork<C = never>(staffId: string, branch: string | undefined, reach?: (db: PoolClient, role: string, patientIds: string[]) => Promise<Record<string, C>>): Promise<LeftWorkPage<C>> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const role = rc.active.context.actingRole;
  if (!LEFT_WORK_READERS.includes(role)) return { kind: "forbidden" };
  const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  if (!uuid.test(staffId)) return { kind: "not-found" };
  const chosen = role === "manager" ? null : branch && uuid.test(branch) ? branch : rc.active.context.activeBranchId ?? null;
  try {
    return await withTenantContext(await appPool(), rc.active.context, async (db) => {
      const work = await leftWork(db, staffId, chosen);
      const shown = work.appointments.slice(0, LEFT_SHOWN);
      const options: Record<string, { id: string; name: string }[]> = {};
      for (const a of shown) options[a.id] = await staffOptions(db, a.id); // also while it waits for its DP (0325)
      const staff = (await listStaff(db)).find((s) => s.staffId === staffId);
      const doctorPlans = await leftPlans(db, staffId, work.branch.id);
      const contact = reach ? await reach(db, role, [...new Set([...shown, ...doctorPlans.tell].map((a) => a.patient_id))]) : {};
      return { kind: "ok" as const, work: { ...work, appointments: shown }, doctorPlans, options, contact, role, canOpenStaff: !!staff && visibleTo(staff, role, rc.active.branches.map((b) => b.id)), ctx: renderedContext(rc.active.context) };
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" };
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden" };
    throw e;
  }
}

export type RoleLeaving = { role: Role; branchId: string | null; counts: LeavingCount[] };
async function roleLeaving(db: Parameters<typeof listStaff>[0], staff: StaffRow): Promise<RoleLeaving[]> {
  const out: RoleLeaving[] = [];
  for (const r of staff.roles) for (const branchId of [null, ...(r.branchIds.length > 1 ? r.branchIds : [])]) out.push({ role: r.role, branchId, counts: await leavingCounts(db, staff.staffId, r.role, branchId) });
  return out;
}

export type StaffDetail =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden" }
  | { kind: "not-found" }
  | {
      kind: "ok"; canManage: boolean; canAudit: boolean; canLog: boolean; canSite: boolean; self: boolean; /** file name of the photo (0636) */ photo: string | null; isOwner: boolean; staff: StaffRow; sessions: StaffSession[]; branches: { id: string; name: string; closed?: boolean }[]; ctx: RenderedContext;
      // T-050: the holder's credentials the viewer may read; who may record or decide; the viewer's id.
      clinical: boolean; credentials: Credential[]; canRecord: boolean; canEnd: boolean; decidable: Record<string, Decidable>; proofs: CredentialProof[]; today: string;
      leaving: LeavingCount[]; // Owner, Admin Pusat: what would be left in this person's name (0241)
      roleLeaving: RoleLeaving[]; // the same when one role goes, everywhere (branchId null) or at one of its branches
      handsOver: boolean; // the manager of the branch, who shares out what is left
      unsigned: number | null; // the facility head: this person's examinations at the branch that nobody signed yet; null for the others
      behind: LeavingCount[]; // what is left already: after an end, an announced last day, or a role or branch taken away
      contact: StaffContact | null; // Owner and Admin Pusat: phone and e-mail; the manager of the branch: the phone; the facility head: null
      files: Record<string, string>; // permits with a file: its name
      back: { startOn: string } | null; // somebody who left, with an open invitation to come back
      earlier: EarlierTime[]; // Owner, Admin Pusat: when they worked here before
      names: NameChange[]; // Owner, Admin Pusat (for staff they may manage): name correction history (0665)
      clinicalBranchIds: string[]; // where the staff member holds a clinical role (a permit's branch choices)
    };

export async function loadStaffDetail(staffId: string): Promise<StaffDetail> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const role = rc.active.context.actingRole;
  if (!STAFF_READERS.includes(role)) return { kind: "forbidden" };
  if (!/^[0-9a-f-]{36}$/i.test(staffId)) return { kind: "not-found" };
  const admin = role === "owner" || role === "admin_pusat";
  return withTenantContext(await appPool(), rc.active.context, async (db) => {
    const staff = (await listStaff(db)).find((s) => s.staffId === staffId);
    if (!staff) return { kind: "not-found" as const };
    // E2-05: a member outside the branch viewer's branches is refused like a page they may not open.
    if (!visibleTo(staff, role, rc.active.branches.map((b) => b.id))) return { kind: "forbidden" as const };
    const clinical = staff.roles.some((r) => CLINICAL_ROLES.includes(r.role)) && inScope(staff, role, rc.active.branches.map((b) => b.id));
    // HYG-009 N1: Admin Pusat may not manage privileged members; the database decides.
    const sessions = admin ? await manageableSessions(db, staffId) : null;
    return {
      kind: "ok" as const,
      canManage: sessions !== null,
      canAudit: admin,
      canLog: role === "owner", // audit_events_read: the access changes behind "Lihat jejak audit"
      // PR-66: the link to /situs/dokter/[staffId] shows only where that page opens (Owner, Admin Pusat, the facility head of the doctor's branch).
      canSite: (role === "owner" || role === "admin_pusat" || role === "facility_head") && consentableDoctor(staff, role, rc.active.context.activeBranchId),
      isOwner: role === "owner",
      self: staffId === rc.active.context.staffId,
      photo: (await staffPhotos(db))[staffId] ?? null,
      staff,
      sessions: sessions ?? [],
      branches: rc.active.branches,
      ctx: renderedContext(rc.active.context),
      clinical,
      ...(await (async () => {
        const credentials = clinical ? await listCredentials(db, [staffId]) : [];
        const pending = credentials.filter((c) => c.state === "pending" && !c.replaced).map((c) => c.id);
        return { credentials, files: await credentialFiles(db, credentials.map((c) => c.id)), decidable: Object.fromEntries(await decidable(db, pending)), proofs: await credentialProofs(db, credentials.filter((c) => c.selfChecked).map((c) => c.id)) };
      })()),
      leaving: sessions !== null && staffId !== rc.active.context.staffId ? await leavingCounts(db, staffId) : [],
      roleLeaving: sessions !== null && staff.active && staffId !== rc.active.context.staffId ? await roleLeaving(db, staff) : [],
      handsOver: role === "manager",
      unsigned: role === "facility_head" && staff.to !== null && rc.active.context.activeBranchId ? (await unsignedExams(db, rc.active.context.activeBranchId)).exams.filter((x) => x.author_id === staffId).length : null,
      behind: sessions !== null ? (await leftNow(db, staffId)).counts : [],
      contact: role === "facility_head" ? null : await staffContact(db, staffId),
      back: sessions !== null && !staff.active ? await openReturn(db, staffId) : null,
      earlier: admin ? await earlierTimes(db, staffId) : [],
      names: sessions !== null ? await staffNameHistory(db, staffId) : [],
      canRecord: admin && staff.active,
      canEnd: role === "facility_head" || role === "owner",
      clinicalBranchIds: staff.roles.filter((r) => CLINICAL_ROLES.includes(r.role)).flatMap((r) => r.branchIds),
      today: await localToday(db, rc.active.context.activeBranchId),
    };
  });
}

export type AccessPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden" }
  | { kind: "ok"; isOwner: boolean; selfId: string; staff: StaffRow[]; duties: { staffId: string; duty: Duty; assignedAt: Date }[]; log: AccessChange[]; ownerGrants: { requestId: string; staffName: string; at: Date }[]; sessions: Map<string, number>; ctx: RenderedContext; branches: { id: string; name: string }[] };

export async function loadAccessPage(): Promise<AccessPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const role = rc.active.context.actingRole;
  if (role !== "owner" && role !== "admin_pusat") return { kind: "forbidden" };
  return withTenantContext(await appPool(), rc.active.context, async (db) => {
    const staff = await listStaff(db);
    return {
    kind: "ok" as const,
    isOwner: role === "owner",
    selfId: rc.active.context.staffId,
    staff,
    sessions: await openSessionCounts(db, staff.filter((s) => s.active && adminMayTouch(role, s)).map((s) => s.staffId)),
    duties: await duties(db),
    log: await accessLog(db, 50),
    ownerGrants: role === "owner" ? await waitingOwnerGrants(db) : [],
    branches: rc.active.branches,
    ctx: renderedContext(rc.active.context),
    };
  });
}
