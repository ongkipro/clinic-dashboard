// DEL-2 cross-tenant negative cases for own domains of clinics (/situs/alamat and job workers/site-domains; DOM-1 to DOM-7, drizzle/0426).
import type pg from "pg";
import { addDomain, checkDomainNow, domainView, dueDomains, observeDomain, removeDomain, setMainDomain } from "../../../src/modules/public-site/domains/db";
import { runSiteDomains, type SiteDomainsDeps } from "../../../src/workers/site-domains";
import { defineCases, expectLive, type IsolationEnv, type Json } from "../case";
import { asSitusOwner, ensurePublishedSiteSeed } from "./situs.cases";

const asJson = (v: unknown): Json => JSON.parse(JSON.stringify(v)) as Json;
const domain = (tenantId: string) => `iso-${tenantId.replace(/-/g, "").slice(-10)}.co.id`;
const marker = (env: IsolationEnv) => domain(env.victim.tenantId);
const viewAs = async (env: IsolationEnv) => asJson(await asSitusOwner(env, env.actor.tenantId, (db) => domainView(db)));

// Both clinics have an own domain; answers the victim's, asked for long enough ago that it may be checked again.
async function seed(env: IsolationEnv): Promise<string> {
  for (const t of [env.actor, env.victim]) {
    await ensurePublishedSiteSeed(env, t.tenantId, t.branchId);
    const has = await env.owner.query(`select 1 from site_hostnames where tenant_id = $1 and domain = $2 and state <> 'removed'`, [t.tenantId, domain(t.tenantId)]);
    if (!has.rowCount) await asSitusOwner(env, t.tenantId, (db) => addDomain(db, domain(t.tenantId), "www", true));
  }
  env.victimSecret(marker(env));
  const { id } = (await env.owner.query<{ id: string }>(
    `update site_hostnames set asked_at = clock_timestamp() - interval '1 hour', next_check_at = clock_timestamp() - interval '1 second' where tenant_id = $1 and domain = $2 and state <> 'removed' returning id`,
    [env.victim.tenantId, marker(env)])).rows[0];
  return id;
}
const attempt = (fn: () => Promise<unknown>) => fn().then(() => "done", (e: Error & { code?: string }) => /ERR_[A-Z_]+/.exec(e.message)?.[0] ?? e.code ?? "refused");

export default defineCases(
  {
    kind: "route", id: "/situs/alamat", expect: "filtered", marker,
    async run(env) {
      await seed(env);
      return { status: 200, body: await viewAs(env) };
    },
  },
  {
    kind: "action", id: "app/(app)/situs/alamat/actions", marker,
    async run(env) {
      const id = await seed(env);
      const own = (fn: (db: pg.PoolClient) => Promise<unknown>) => attempt(() => asSitusOwner(env, env.actor.tenantId, (db) => fn(db as pg.PoolClient)));
      const body = await viewAs(env);
      await expectLive(env, "the victim's domain", `exists (select 1 from site_hostnames where id = $1 and state <> 'removed')`, [id]);
      const attempts = { check: await own((db) => checkDomainNow(db, id)), main: await own((db) => setMainDomain(db, id)), remove: await own((db) => removeDomain(db, id)) };
      return { attempts, body };
    },
  },
  {
    // The worker looks at every clinic's names outside a clinic; from inside a clinic neither the list nor an observation is possible.
    kind: "job", id: "workers/site-domains", marker,
    async run(env) {
      const id = await seed(env);
      const nothing: SiteDomainsDeps = { adapter: null, target: "cname.test", secret: "x".repeat(32), control: async () => false, eyes: { proof: async () => "no", target: async () => "no", probe: async () => null } };
      const same = env.actor.tenantId === env.victim.tenantId;
      const look = await attempt(async () => {
        if (same) return runSiteDomains(env.app, nothing);
        return asSitusOwner(env, env.actor.tenantId, (db) => dueDomains(db as pg.PoolClient, 40));
      });
      const observe = await attempt(async () => (same ? observeDomain(env.app, id, { proof: "no" }) : asSitusOwner(env, env.actor.tenantId, (db) => observeDomain(db as pg.PoolClient, id, { proof: "yes" }))));
      return { attempts: { look, observe }, body: await viewAs(env) };
    },
  },
);
