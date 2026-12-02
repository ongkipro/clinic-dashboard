// HYG-AUDIT-6 (PR-91, R3): the identity read policies (staff, staff_roles, staff_branches, memberships, org_actions,
// role_requests) and commission_rules_list (0151) scope the manager to the staff of their own branches, in the database
// rather than the Staf loader. Level 2 members stay readable (they hold every branch, IAM-9). DEC-145 (1) (0155, IAM-8):
// the facility head is scoped to its branch set the same way. Owner and Admin Pusat read the whole tenant; other roles
// read their own rows only; another tenant reads nothing. Synthetic data only.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { assignBranch, assignRole as seedRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { assignRole } from "../../src/modules/org/roles/roles";
import { listRules } from "../../src/modules/commission/commission";
import { LEVEL2_ROLES } from "../../src/modules/org/schema";
import { listStaff } from "../../src/modules/org/staff/staff";
import { createHarness, type Harness, testPool } from "../rls/harness";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Cabang Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("R1"), b2: await br("R2") };
}
async function member(t: T) {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`rls${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf RLS ${n}` });
  return { acc, staffId };
}
async function person(t: T, roles: Role[], ...branches: string[]): Promise<P> {
  const { acc, staffId } = await member(t);
  for (const role of roles) {
    const rid = await seedRole(h.admin, { tenantId: t.tenantId, staffId, role });
    if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  }
  return { acc, staffId, tenantId: t.tenantId, role: roles[0], branch: TENANT_WIDE.includes(roles[0]) ? undefined : (branches[0] ?? t.b1) };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const staffIds = (p: P) => as(p, async (db) => new Set((await db.query<{ id: string }>(`select id from staff`)).rows.map((r) => r.id)));
const idsOf = (p: P, sql: string) => as(p, async (db) => new Set((await db.query<{ id: string }>(sql)).rows.map((r) => r.id)));
// Each identity table as the set of staff ids its visible rows belong to; memberships are read alone (no join through
// staff, whose own policy would hide rows) and mapped to their staff by the superuser.
const identity = async (p: P) => {
  const owners = new Map((await h.admin.query<{ m: string; s: string }>(`select membership_id m, id s from staff`)).rows.map((r) => [r.m, r.s]));
  const members = await idsOf(p, `select id from memberships`);
  return Promise.all([
    idsOf(p, `select staff_id as id from staff_roles`),
    idsOf(p, `select staff_id as id from staff_branches`),
    new Set([...members].map((m) => owners.get(m) ?? m)),
    members,
    idsOf(p, `select staff_id as id from org_actions`),
  ]);
};
const membershipOf = async (p: P) => (await h.admin.query(`select membership_id from staff where id = $1`, [p.staffId])).rows[0].membership_id as string;
const requestSubjects = (p: P) => as(p, async (db) => new Set((await db.query<{ staff_id: string }>(`select staff_id from role_requests`)).rows.map((r) => r.staff_id)));

let A: T;
let B: T;
let OWN: P; let AP: P; let FIN: P; let MGR1: P; let MGR12: P; let FH1: P; let FO1: P; let FO2: P; let DOC12: P; let NOROLE: string;
let BOWN: P; let BMGR: P; let BFH: P; let FH2: P; let FH12: P; let L2: P[];
let ruleK1: string; let ruleK2: string; let ruleRole: string;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  OWN = await person(A, ["owner"]);
  AP = await person(A, ["admin_pusat"]);
  FIN = await person(A, ["finance"]);
  MGR1 = await person(A, ["manager"], A.b1);
  MGR12 = await person(A, ["manager"], A.b1, A.b2);
  FH1 = await person(A, ["facility_head"], A.b1);
  FH2 = await person(A, ["facility_head"], A.b2);
  FH12 = await person(A, ["facility_head"], A.b1, A.b2);
  FO1 = await person(A, ["fo_cashier"], A.b1);
  FO2 = await person(A, ["fo_cashier"], A.b2);
  DOC12 = await person(A, ["doctor"], A.b1, A.b2);
  NOROLE = (await member(A)).staffId;
  BOWN = await person(B, ["owner"]);
  BMGR = await person(B, ["manager"], B.b1);
  BFH = await person(B, ["facility_head"], B.b1);
  L2 = [];
  for (const role of LEVEL2_ROLES) L2.push(await person(A, [role]));
  // Context actions by a K1 and a K2-only member.
  for (const p of [FO1, FO2]) await as(p, (db) => db.query(`insert into org_actions (action, active_branch_id) values ('context_selected', $1)`, [p.branch]));
  // Commission rules: staff-scoped for a K1 and a K2-only member, and one role-scoped (tenant-wide).
  const rule = async (name: string, staffId: string | null, role: string | null) =>
    (await h.admin.query(`insert into commission_rules (tenant_id, contribution_type, role, staff_id, name, created_by, created_as, command_key)
       values ($1, 'performer', $2, $3, $4, $5, 'owner', $6) returning id`, [A.tenantId, role, staffId, name, OWN.staffId, `rule-key-${++n}`])).rows[0].id as string;
  ruleK1 = await rule("Aturan K1", DOC12.staffId, null);
  ruleK2 = await rule("Aturan K2", FO2.staffId, null);
  ruleRole = await rule("Aturan Peran", null, "doctor");
  // Admin Pusat's Level 2 asks wait for the owner: one for a K1 member, one for a K2-only member.
  for (const p of [FO1, FO2]) {
    const r = await as(AP, (db) => assignRole(db, p.staffId, "finance"));
    expect(r.state).toBe("pending");
  }
});

afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("HYG-AUDIT-6: staff_read scopes branch viewers to their branches", () => {
  it("a manager of K1 reads K1 staff and Level 2 members, never K2-only staff or a member without a role", async () => {
    const seen = await staffIds(MGR1);
    for (const p of [MGR1, FO1, DOC12, FH1, MGR12, OWN, AP, FIN]) expect(seen.has(p.staffId), p.role).toBe(true);
    expect(seen.has(FO2.staffId)).toBe(false);
    expect(seen.has(NOROLE)).toBe(false);
    // Through the module reader and a direct lookup too.
    expect((await as(MGR1, (db) => listStaff(db))).some((s) => s.staffId === FO2.staffId)).toBe(false);
    expect((await as(MGR1, (db) => db.query(`select display_name from staff where id = $1`, [FO2.staffId]))).rowCount).toBe(0);
  });

  it("a manager of K1 and K2 reads both branches' staff", async () => {
    const seen = await staffIds(MGR12);
    expect(seen.has(FO1.staffId) && seen.has(FO2.staffId)).toBe(true);
    expect(seen.has(NOROLE)).toBe(false);
  });

  it("every Level 2 role is readable to a manager (pins the 'not Level 3' rule against LEVEL2_ROLES)", async () => {
    const seen = await staffIds(MGR1);
    for (const p of L2) expect(seen.has(p.staffId), p.role).toBe(true);
  });

  it("owner and Admin Pusat still read every staff row of the tenant", async () => {
    const all = (await h.admin.query<{ id: string }>(`select id from staff where tenant_id = $1`, [A.tenantId])).rows.map((r) => r.id).sort();
    for (const p of [OWN, AP]) expect([...(await staffIds(p))].sort(), p.role).toEqual(all);
  });

  it("DEC-145 (1): a facility head of K1 reads K1 staff and Level 2 members, never K2-only staff; one of K2 the reverse", async () => {
    const seen = await staffIds(FH1);
    for (const p of [FH1, FO1, DOC12, MGR1, OWN, AP, FIN]) expect(seen.has(p.staffId), p.role).toBe(true);
    for (const p of L2) expect(seen.has(p.staffId), p.role).toBe(true);
    expect(seen.has(FO2.staffId)).toBe(false);
    expect(seen.has(NOROLE)).toBe(false);
    expect((await as(FH1, (db) => listStaff(db))).some((s) => s.staffId === FO2.staffId)).toBe(false);
    expect((await as(FH1, (db) => db.query(`select display_name from staff where id = $1`, [FO2.staffId]))).rowCount).toBe(0);
    const k2 = await staffIds(FH2);
    expect(k2.has(FO2.staffId)).toBe(true);
    expect(k2.has(FO1.staffId)).toBe(false);
  });

  it("DEC-145 (1): a facility head of K1 and K2 reads both branches' staff", async () => {
    const seen = await staffIds(FH12);
    expect(seen.has(FO1.staffId) && seen.has(FO2.staffId)).toBe(true);
    expect(seen.has(NOROLE)).toBe(false);
  });

  it("other roles read only their own staff row (unchanged)", async () => {
    expect([...(await staffIds(FO1))]).toEqual([FO1.staffId]);
    expect([...(await staffIds(FIN))]).toEqual([FIN.staffId]);
    expect([...(await staffIds(DOC12))]).toEqual([DOC12.staffId]);
  });

  it("cross-tenant: another tenant's owner and manager read none of this tenant's staff", async () => {
    for (const p of [BOWN, BMGR, BFH]) {
      const seen = await staffIds(p);
      for (const x of [OWN, MGR1, FO1, FO2]) expect(seen.has(x.staffId)).toBe(false);
      expect((await as(p, (db) => db.query(`select 1 from staff where id = $1`, [FO1.staffId]))).rowCount).toBe(0);
    }
  });
});

describe("HYG-AUDIT-6: role_requests_read scopes branch viewers to requests about staff they may read", () => {
  it("a manager of K1 reads the request about a K1 member, not the one about a K2-only member", async () => {
    const seen = await requestSubjects(MGR1);
    expect(seen.has(FO1.staffId)).toBe(true);
    expect(seen.has(FO2.staffId)).toBe(false);
    expect([...(await requestSubjects(MGR12))].sort()).toEqual([FO1.staffId, FO2.staffId].sort());
  });

  it("DEC-145 (1): a facility head reads only requests about staff of its branches", async () => {
    const k1 = await requestSubjects(FH1);
    expect(k1.has(FO1.staffId)).toBe(true);
    expect(k1.has(FO2.staffId)).toBe(false);
    expect([...(await requestSubjects(FH2))]).toEqual([FO2.staffId]);
    expect([...(await requestSubjects(FH12))].sort()).toEqual([FO1.staffId, FO2.staffId].sort());
  });

  it("owner and Admin Pusat read both requests; the subject reads only their own", async () => {
    for (const p of [OWN, AP]) expect([...(await requestSubjects(p))].sort()).toEqual([FO1.staffId, FO2.staffId].sort());
    expect([...(await requestSubjects(FO2))]).toEqual([FO2.staffId]);
    expect([...(await requestSubjects(FIN))]).toEqual([]);
  });

  it("cross-tenant: another tenant's owner, manager and facility head read no request", async () => {
    expect([...(await requestSubjects(BOWN))]).toEqual([]);
    expect([...(await requestSubjects(BMGR))]).toEqual([]);
    expect([...(await requestSubjects(BFH))]).toEqual([]);
  });
});

describe("HYG-AUDIT-6: staff_roles, staff_branches, memberships and org_actions follow the manager's branch scope", () => {
  it("a manager of K1 reads the K1 member's rows and none of the K2-only member's", async () => {
    const [roles, branches, members, membershipIds, actions] = await identity(MGR1);
    for (const set of [roles, branches, members, actions]) {
      expect(set.has(FO1.staffId)).toBe(true);
      expect(set.has(FO2.staffId)).toBe(false);
      expect(set.has(NOROLE)).toBe(false);
    }
    expect(roles.has(OWN.staffId) && members.has(OWN.staffId)).toBe(true);
    expect(membershipIds.has(await membershipOf(FO2))).toBe(false);
  });

  it("a manager of K1 and K2 reads both members' rows", async () => {
    const [roles, branches, members, , actions] = await identity(MGR12);
    for (const set of [roles, branches, members, actions]) expect(set.has(FO1.staffId) && set.has(FO2.staffId)).toBe(true);
  });

  it("DEC-145 (1): a facility head of K1 reads the K1 member's rows and none of the K2-only member's; of K1+K2 both", async () => {
    const [roles, branches, members, membershipIds, actions] = await identity(FH1);
    for (const set of [roles, branches, members, actions]) {
      expect(set.has(FO1.staffId)).toBe(true);
      expect(set.has(FO2.staffId)).toBe(false);
      expect(set.has(NOROLE)).toBe(false);
    }
    expect(membershipIds.has(await membershipOf(FO2))).toBe(false);
    const [r12, b12, m12, , a12] = await identity(FH12);
    for (const set of [r12, b12, m12, a12]) expect(set.has(FO1.staffId) && set.has(FO2.staffId)).toBe(true);
  });

  it("owner and Admin Pusat read every member's rows (unchanged)", async () => {
    for (const p of [OWN, AP]) {
      const [roles, branches, members, , actions] = await identity(p);
      for (const set of [roles, branches, members, actions]) expect(set.has(FO2.staffId), p.role).toBe(true);
      expect(members.has(NOROLE), p.role).toBe(true);
    }
  });

  it("other roles read only their own rows (unchanged)", async () => {
    const [roles, branches, members, , actions] = await identity(FO1);
    for (const set of [roles, branches, members, actions]) expect([...set]).toEqual([FO1.staffId]);
  });

  it("cross-tenant: another tenant's owner, manager and facility head read none of these rows", async () => {
    for (const p of [BOWN, BMGR, BFH]) {
      const [roles, branches, members, , actions] = await identity(p);
      for (const set of [roles, branches, members, actions]) for (const x of [OWN, FO1, FO2]) expect(set.has(x.staffId)).toBe(false);
    }
  });

  it("the helper answers false for every role but the manager and the facility head, and for another tenant's staff", async () => {
    const probe = (p: P, id: string) => as(p, async (db) => (await db.query(`select staff_manager_visible($1) as v`, [id])).rows[0].v as boolean);
    for (const p of [MGR1, FH1]) {
      expect(await probe(p, FO1.staffId), p.role).toBe(true);
      expect(await probe(p, FO2.staffId), p.role).toBe(false);
    }
    for (const p of [OWN, AP, FO1]) expect(await probe(p, FO1.staffId), p.role).toBe(false);
    for (const p of [BMGR, BFH]) expect(await probe(p, FO1.staffId), p.role).toBe(false);
  });
});

describe("HYG-AUDIT-6: commission_rules_list hides other branches' staff-scoped rules from the manager", () => {
  it("a manager of K1 reads the K1 member's rule and the role rule, not the K2-only member's rule or name", async () => {
    const r = await as(MGR1, (db) => listRules(db));
    const ids = r.rules.map((x) => x.id);
    expect(ids).toContain(ruleK1);
    expect(ids).toContain(ruleRole);
    expect(ids).not.toContain(ruleK2);
    expect(JSON.stringify(r)).not.toContain(FO2.staffId);
    expect((await as(MGR12, (db) => listRules(db))).rules.map((x) => x.id)).toContain(ruleK2);
  });

  it("owner, finance and the auditor still read every rule; another tenant reads none", async () => {
    const fin = L2.find((p) => p.role === "finance")!;
    const au = L2.find((p) => p.role === "auditor")!;
    for (const p of [OWN, fin, au]) expect((await as(p, (db) => listRules(db))).rules.map((x) => x.id).sort(), p.role).toEqual([ruleK1, ruleK2, ruleRole].sort());
    expect((await as(BOWN, (db) => listRules(db))).rules).toEqual([]);
    expect((await as(BMGR, (db) => listRules(db))).rules).toEqual([]);
  });
});
