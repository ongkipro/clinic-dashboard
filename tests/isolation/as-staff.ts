// Runs a case's call as a person of `tenantId` with `role`: the tenant is set live and the context is resolved the way
// the app does it (the owner without an active branch). `member` is the case file's own seeding of that person.
import { withTenantContext } from "../../src/db/rls/context";
import { resolveContext } from "../../src/modules/org/identity";
import type { IsolationEnv } from "./case";

export const asStaff = <R extends NonNullable<Parameters<typeof resolveContext>[2]["actingRole"]>>(
  member: (env: IsolationEnv, tenantId: string, branchId: string, role: R) => Promise<string>,
) => async <T>(env: IsolationEnv, tenantId: string, branchId: string, role: R, fn: (db: never) => Promise<T>): Promise<T> => {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const acc = await member(env, tenantId, branchId, role);
  const ctx = await resolveContext(env.app, acc, { tenantId, actingRole: role, activeBranchId: role === "owner" ? undefined : branchId });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
};
