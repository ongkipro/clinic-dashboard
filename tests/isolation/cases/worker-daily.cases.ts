// DEL-2 cross-tenant negative cases for the two daily jobs that read or clear rows of every clinic: job:workers/audit (0459) and job:workers/clearing
// (0460). Both run unbound on the clinic_executor login. A connection that carries tenant A is refused by the database (42501) and changes nothing of B.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import type { KekRing } from "../../../src/lib/keys/envelope";
import type { ObjectStore } from "../../../src/lib/object-store/client";
import { withTenantContext } from "../../../src/db/rls/context";
import { record } from "../../../src/modules/audit/audit";
import { assignRole, createMembership } from "../../../src/modules/org/identity";
import { auditCopyStore, runAuditCheck } from "../../../src/workers/audit";
import { clearShortLived } from "../../../src/workers/clearing";
import { testPool } from "../../rls/harness";
import { leavesAlone } from "../as-staff";
import { defineCases, type EffectResult, type IsolationEnv } from "../case";

const pools = new Map<string, pg.Pool>();
// As worker-runner.cases.ts: the seeding connection acts as clinic_executor through the startup role. `tenant`: it also carries that clinic.
function executor(env: IsolationEnv): pg.Pool {
  const tenant = env.actor.tenantId === env.victim.tenantId ? "" : env.actor.tenantId;
  const { connectionString } = (env.owner as unknown as { options: { connectionString: string } }).options;
  let pool = pools.get(tenant);
  if (!pool) pools.set(tenant, (pool = testPool({ connectionString, options: `-c role=clinic_executor${tenant && ` -c app.tenant_id=${tenant}`}`, max: 1, allowExitOnIdle: true, idleTimeoutMillis: 500 })));
  return pool;
}
const staff = new Map<string, string>();
async function staffOf(env: IsolationEnv): Promise<string> {
  const t = env.victim.tenantId;
  if (!staff.has(t)) {
    const acc = (await env.owner.query<{ id: string }>(`insert into auth_user (name, email) values ('Harian', $1) returning id`, [`harian-${t}@iso.test`])).rows[0].id;
    const { staffId } = await createMembership(env.owner, { tenantId: t, accountId: acc, displayName: "Staf Harian" });
    const c = await env.owner.connect();
    try { await assignRole(c, { tenantId: t, staffId, role: "owner" }); } finally { c.release(); }
    staff.set(t, staffId);
  }
  return staff.get(t)!;
}
const refusal = (e: unknown) => ((e as { code?: string }).code === "42501" ? "ERR_FORBIDDEN" : Promise.reject(e));
const ring: KekRing = { current: 1, keys: new Map([[1, randomBytes(32)]]) };
const marker = (env: IsolationEnv) => `HARIAN-${env.victim.tenantId}`;

export default defineCases(
  {
    kind: "job",
    id: "workers/audit",
    marker,
    async run(env): Promise<EffectResult> {
      const t = env.victim.tenantId;
      const staffId = await staffOf(env);
      await withTenantContext(env.app, { tenantId: t, staffId, roles: ["owner"], allowedBranchIds: "*" }, (db) => record(db, { action: "export", objectKind: "tenant" }));
      await env.owner.query(`delete from ops_audit_checks where tenant_id = $1`, [t]); // due today
      const keys: string[] = [];
      const os = { async put(k: string) { keys.push(k); }, async list() { return { objects: [], next: null }; } } as unknown as ObjectStore;
      const check = await runAuditCheck(executor(env), auditCopyStore({ os, ring })).then(() => "done", refusal);
      const copied = keys.some((k) => k.startsWith(`audit/${t}/`));
      const kept = (await env.owner.query(`select 1 from ops_audit_checks where tenant_id = $1 and broken_seq is null and copied_seq > 0`, [t])).rowCount === 1;
      if (copied !== (check === "done") || kept !== copied) throw new Error(`isolation case: audit copy ${copied}, kept ${kept}, run ${check}`);
      return { attempts: { check }, body: copied ? marker(env) : null };
    },
  },
  {
    kind: "job",
    id: "workers/clearing",
    marker,
    async run(env): Promise<EffectResult> {
      const t = env.victim.tenantId;
      await env.owner.query(`insert into patient_search_log (tenant_id, staff_id, role, searched_at) values ($1, $2, 'owner', now() - interval '31 days')`, [t, await staffOf(env)]);
      const old = `select count(*)::int as n from patient_search_log where tenant_id = $1 and searched_at < now() - interval '30 days'`;
      const clear = await leavesAlone(env, old, [t], () => clearShortLived(executor(env)).then(() => "done", refusal));
      const left = (await env.owner.query<{ n: number }>(old, [t])).rows[0].n;
      if ((left === 0) !== (clear === "done")) throw new Error(`isolation case: ${left} old rows after ${clear}`);
      return { attempts: { clear }, body: clear === "done" ? marker(env) : null };
    },
  },
);
