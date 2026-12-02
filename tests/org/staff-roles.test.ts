// HYG-AUDIT-2 (R3, lane settings): E2-02 Ubah Peran and the Owner's role-request decisions over role_assign /
// role_request_decide / staff_branch_set, and E2-05 the branch viewer's staff scope (visibleTo, used by the /staf
// list and detail loaders). Synthetic data only.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { setBranch } from "../../src/modules/org/access/access";
import { assignBranch, assignRole as seedRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { assignRole, decideRoleRequest, pendingRoleRequests } from "../../src/modules/org/roles/roles";
import { listStaff, type StaffRow } from "../../src/modules/org/staff/staff";
import { createHarness, type Harness, testPool } from "../rls/harness";

vi.mock("server-only", () => ({}));

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Peran Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("P1"), b2: await br("P2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`peran${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Peran ${n}` });
  const rid = await seedRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const bs = TENANT_WIDE.includes(role) ? [] : branches.length ? branches : [t.b1];
  for (const b of bs) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: bs[0] };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const rolesOf = async (p: P, staffId: string) => (await as(p, (db) => listStaff(db))).find((s) => s.staffId === staffId)!.roles;

let A: T;
let B: T;
let OWN: P; let AP: P; let MGR: P; let FO1: P; let FO2: P; let FIN: P; let NEW: P; let BOWN: P;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); AP = await person(A, "admin_pusat");
  MGR = await person(A, "manager", A.b1);
  FO1 = await person(A, "fo_cashier", A.b1); FO2 = await person(A, "fo_cashier", A.b2);
  FIN = await person(A, "finance");
  NEW = await person(A, "bc", A.b2);
  BOWN = await person(B, "owner");
});

afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("E2-05: a branch viewer sees only staff with a role at one of its branches", () => {
  it("manager of K1 sees K1 staff (any role), not K2-only staff or Level 2 roles; owner sees everyone", async () => {
    const { visibleTo } = await import("../../src/modules/org/staff/page-data");
    const all = await as(OWN, (db) => listStaff(db));
    const seen = (role: Role, branches: string[]) => new Set(all.filter((s: StaffRow) => visibleTo(s, role, branches)).map((s) => s.staffId));
    const mgr = seen("manager", [A.b1]);
    expect(mgr.has(FO1.staffId)).toBe(true);
    expect(mgr.has(MGR.staffId)).toBe(true);
    expect(mgr.has(FO2.staffId)).toBe(false);
    expect(mgr.has(FIN.staffId)).toBe(false);
    expect(mgr.has(OWN.staffId)).toBe(false);
    const own = seen("owner", []);
    for (const p of [FO1, FO2, FIN, OWN, MGR]) expect(own.has(p.staffId)).toBe(true);
  });
});

describe("E2-02: Ubah Peran and the Owner's role-request decisions", () => {
  it("nobody changes their own role set (owner and Admin Pusat)", async () => {
    expect(await code(as(OWN, (db) => assignRole(db, OWN.staffId, "finance")))).toBe("raw:42501");
    expect(await code(as(AP, (db) => assignRole(db, AP.staffId, "bc")))).toBe("raw:42501");
  });

  it("a role outside the staff admins is refused", async () => {
    expect(await code(as(MGR, (db) => assignRole(db, FO1.staffId, "bc")))).toBe("raw:42501");
  });

  it("owner adds a branch role with its branch in one transaction; a held role refuses a second grant", async () => {
    await as(OWN, async (db) => {
      expect((await assignRole(db, NEW.staffId, "nurse")).state).toBe("active");
      await setBranch(db, NEW.staffId, "nurse", A.b1, true);
    });
    expect((await rolesOf(OWN, NEW.staffId)).find((r) => r.role === "nurse")?.branchIds).toEqual([A.b1]);
    expect(await code(as(OWN, (db) => assignRole(db, NEW.staffId, "nurse")))).toBe("raw:23505");
    // A failing branch write rolls the role back with it (the action's single transaction).
    expect(await code(as(OWN, async (db) => {
      await assignRole(db, NEW.staffId, "therapist");
      await setBranch(db, NEW.staffId, "therapist", B.b1, true); // another tenant's branch
    }))).toBe("ERR_NOT_FOUND");
    expect((await rolesOf(OWN, NEW.staffId)).some((r) => r.role === "therapist")).toBe(false);
  });

  it("Admin Pusat's non-Level-3 ask waits; the Owner sees it, the requester cannot decide, the Owner approves", async () => {
    const r = await as(AP, (db) => assignRole(db, FO1.staffId, "facility_head"));
    expect(r.state).toBe("pending");
    const id = r.state === "pending" ? r.requestId : "";
    const pending = await as(OWN, (db) => pendingRoleRequests(db));
    expect(pending.map((q) => [q.id, q.staffId, q.role, q.requestedBy])).toContainEqual([id, FO1.staffId, "facility_head", AP.staffId]);
    expect(await code(as(AP, (db) => decideRoleRequest(db, id, true)))).toBe("raw:42501");
    expect(await as(OWN, (db) => decideRoleRequest(db, id, true))).toBe("approved");
    expect((await rolesOf(OWN, FO1.staffId)).some((r) => r.role === "facility_head")).toBe(true);
    expect((await as(OWN, (db) => pendingRoleRequests(db))).some((q) => q.id === id)).toBe(false);
    expect(await code(as(OWN, (db) => decideRoleRequest(db, id, false)))).toBe("raw:55000");
    // Ubah Peran on the approved branch role adds its branch.
    await as(OWN, (db) => setBranch(db, FO1.staffId, "facility_head", A.b1, true));
    expect((await rolesOf(OWN, FO1.staffId)).find((r) => r.role === "facility_head")?.branchIds).toEqual([A.b1]);
  });

  it("the Owner rejects a request; no role appears", async () => {
    const r = await as(AP, (db) => assignRole(db, FO2.staffId, "marketing"));
    const id = r.state === "pending" ? r.requestId : "";
    expect(await as(OWN, (db) => decideRoleRequest(db, id, false))).toBe("rejected");
    expect((await rolesOf(OWN, FO2.staffId)).some((x) => x.role === "marketing")).toBe(false);
  });

  it("cross-tenant: another tenant's owner neither sees nor decides the request, nor assigns a role to its staff", async () => {
    const r = await as(AP, (db) => assignRole(db, FO2.staffId, "auditor"));
    const id = r.state === "pending" ? r.requestId : "";
    expect((await as(BOWN, (db) => pendingRoleRequests(db))).some((q) => q.id === id)).toBe(false);
    expect(await code(as(BOWN, (db) => decideRoleRequest(db, id, true)))).toBe("raw:P0002");
    expect(await code(as(BOWN, (db) => assignRole(db, FO2.staffId, "bc")))).toBe("raw:P0002");
    expect((await as(OWN, (db) => pendingRoleRequests(db))).some((q) => q.id === id)).toBe(true);
  });
});
