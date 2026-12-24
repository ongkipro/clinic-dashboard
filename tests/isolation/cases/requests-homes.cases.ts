// Rank 13 (0200): Permintaan Saya and one request of it, through the page's own reader. B's manager has a waiting request with a secret reason;
// A's manager reads its own list and asks for B's request by id: neither shows anything of B. As B (positive control) both return it. Synthetic.
import { withTenantContext } from "../../../src/db/rls/context";
import { requestApproval } from "../../../src/modules/approvals/approvals";
import { ownRequests } from "../../../src/modules/approvals/own-requests";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";
const accOf = new Map<string, string>();
async function asManager<T>(env: IsolationEnv, tenantId: string, branchId: string, fn: (db: never) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  let acc = accOf.get(tenantId);
  if (!acc) {
    acc = (await env.owner.query(`insert into auth_user (name, email) values ('Staf', $1) returning id`, [`manager.ownreq.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf Permintaan ${tenantId}` });
    const c = await env.owner.connect();
    try {
      await assignBranch(c, { tenantId, staffRoleId: await assignRole(c, { tenantId, staffId, role: "manager" }), branchId });
    } finally {
      c.release();
    }
    accOf.set(tenantId, acc);
  }
  return withTenantContext(env.app, await resolveContext(env.app, acc, { tenantId, actingRole: "manager", activeBranchId: branchId }), (db) => fn(db as never));
}
const requests = new Map<string, string>();
async function victimRequest(env: IsolationEnv): Promise<string> {
  const t = env.victim.tenantId;
  const known = requests.get(t);
  if (known) return known;
  const reason = `Alasan permintaan rahasia ${t.slice(0, 8)}`;
  const id = await asManager(env, t, env.victim.branchId, (db) => requestApproval(db as never, { type: "attribution_correction", subjectKind: "attribution", subjectId: crypto.randomUUID(), reason }));
  for (const x of [id, reason]) env.victimSecret(x);
  requests.set(t, id);
  return id;
}
const ONE = "/saya/permintaan/[id]";
const read = (id: string) => ({
  kind: "route" as const, id, expect: "filtered" as const, marker: (env: IsolationEnv) => requests.get(env.victim.tenantId) ?? "",
  async run(env: IsolationEnv) {
    const target = await victimRequest(env);
    const r = await asManager(env, env.actor.tenantId, env.actor.branchId, (db) => ownRequests(db as never, id === ONE ? { ids: [target], limit: 1 } : {}));
    return { status: 200, body: JSON.parse(JSON.stringify(r)) };
  },
});
// The list is a slot of its own beside the open request (list-record.tsx): @daftar on the list's address, its default on a request's.
export default defineCases(...["/saya/permintaan", "/saya/permintaan/@daftar", "/saya/permintaan/@daftar#default", ONE].map(read));
