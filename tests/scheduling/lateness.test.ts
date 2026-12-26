// T-046: the lateness minutes of a branch (PR-8, SET-15): off for a new branch, the branch's own value, never another branch's; role and branch checks apply
// whether the rule is on or off. That a late patient keeps slot, booking and DP until staff act is scenario PR-8 in tests/cashier/deposit-hold-terms.test.ts.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { changeSetting } from "../../src/modules/settings/settings";
import { lateness } from "../../src/modules/scheduling/lateness";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

async function tenant(state = "live"): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Terlambat Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("K1"), b2: await br("K2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`lat${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Terlambat ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const bs = TENANT_WIDE.includes(role) ? [] : branches.length ? branches : [t.b1];
  for (const b of bs) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: bs[0] };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>, branch?: string) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: branch ?? p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));

let A: T;
let MGR: P; let MGR2: P; let FO: P; let DOC: P; let FIN: P;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  MGR = await person(A, "manager", A.b1); MGR2 = await person(A, "manager", A.b2); FO = await person(A, "fo_cashier", A.b1);
  FIN = await person(A, "finance"); DOC = await person(A, "doctor", A.b1);
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("the lateness minutes of a branch", () => {
  it("off for a new branch; the value a manager sets counts for that branch only, for every role that reads the calendar", async () => {
    expect(await as(MGR, (db) => lateness(db, A.b1))).toBeNull();
    await as(MGR2, (db) => changeSetting(db, { key: "SET-15", branchId: A.b2, value: 15, reason: "Aturan keterlambatan" }));
    expect(await as(MGR2, (db) => lateness(db, A.b2))).toBe(15);
    expect(await as(MGR, (db) => lateness(db, A.b1))).toBeNull();
    await as(MGR, (db) => changeSetting(db, { key: "SET-15", branchId: A.b1, value: 45, reason: "Aturan keterlambatan" }));
    for (const p of [MGR, FO, DOC]) expect(await as(p, (db) => lateness(db, A.b1)), p.role).toBe(45);
  });

  it("another branch or an unknown one is not found, never a silent off; finance reads no calendar (review r1 P1-1)", async () => {
    expect(await code(as(FO, (db) => lateness(db, A.b2)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(FO, (db) => lateness(db, crypto.randomUUID())))).toBe("ERR_NOT_FOUND");
    expect(await code(as(FIN, (db) => lateness(db, A.b1)))).toBe("ERR_FORBIDDEN");
  });
});
