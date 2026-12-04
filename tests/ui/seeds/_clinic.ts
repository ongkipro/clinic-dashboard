// HYG-AUDIT-61 round 2: the shared start of the seeds written for specs whose original seed did not survive (synthetic data only).
// A harness database with the auth and app logins, live clinics, branches and staff with the specs' fixed synthetic password.
// No account has a second factor: each spec enrols TOTP in the browser. `as` runs a module call in a person's own tenant context.
import pg from "pg";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import type { Role } from "../../../src/auth/policy";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

export const PASSWORD = "kuda-laut berenang 2026"; // synthetic; the specs hard-code it
export type Person = { email: string; acc: string; staffId: string; tenantId: string; role: Role; branchId?: string };

export async function startSeed() {
  process.env.DEPLOY_ENV = "local";
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const authPool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const app = await openAppPool({ connectionString: appUrl, max: 3 });
  const auth = createAuth({ pool: authPool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(app) });
  const ownerPool: pg.Pool = testPool({ connectionString: h.ownerUrl(), max: 2 });

  const clinic = async (legalName: string) => {
    const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [t, legalName]);
    return t;
  };
  const branch = async (tenantId: string, code: string, name: string) =>
    (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Sintetis 1') returning id`,
      [tenantId, code, name])).rows[0].id as string;
  // An account (created once per email) with a membership in `tenantId` and each role (branch-scoped roles get `branchIds`).
  const accounts = new Map<string, string>();
  const members = new Map<string, string>();
  const person = async (tenantId: string, email: string, name: string, roles: Role[], branchIds: string[] = []): Promise<Person> => {
    let acc = accounts.get(email);
    if (!acc) accounts.set(email, (acc = (await auth.createStaffAccount({ email, name, password: PASSWORD })).id));
    let staffId = members.get(`${tenantId}:${acc}`);
    if (!staffId) members.set(`${tenantId}:${acc}`, (staffId = (await createMembership(ownerPool, { tenantId, accountId: acc, displayName: name })).staffId));
    for (const role of roles) {
      const rid = await assignRole(h.admin, { tenantId, staffId, role });
      for (const b of branchIds) await assignBranch(h.admin, { tenantId, staffRoleId: rid, branchId: b });
    }
    return { email, acc, staffId, tenantId, role: roles[0], branchId: branchIds[0] };
  };
  const as = async <R>(p: Person, fn: (db: pg.PoolClient) => Promise<R>, role: Role = p.role) =>
    withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: role, activeBranchId: p.branchId }), fn);
  // A step-up checks the account's second factor: set it only around the call, so the browser still enrols.
  const withSecondFactor = async <R>(p: Person, fn: () => Promise<R>) => {
    await h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [p.acc]);
    try { return await fn(); } finally { await h.admin.query(`update auth_user set two_factor_enabled = false where id = $1`, [p.acc]); }
  };
  const close = async () => { await ownerPool.end(); await app.end(); await authPool.end(); };
  return { h, auth, app, ownerPool, authUrl, appUrl, clinic, branch, person, as, withSecondFactor, close };
}
