// DEL-2 cross-tenant negative cases for the ways a clinic opens itself to its own site: Tautan Booking, Sambungan API and the public API (drizzle/0431).
import type pg from "pg";
import { getSiteAdminView } from "../../../src/modules/public-site";
import { handlePublicApi } from "../../../src/modules/public-api/handler";
import { accessView, makeKey, newSecret, withdrawKey } from "../../../src/modules/public-api/keys";
import { defineCases, expectLive, type IsolationEnv, type Json } from "../case";
import { asSitusOwner, ensurePublishedSiteSeed, ensureSitusOwner } from "./situs.cases";

const asJson = (v: unknown): Json => JSON.parse(JSON.stringify(v)) as Json;
const SITE = "https://www.klinik-iso.test";
const keyName = (tenantId: string) => `Situs ${tenantId.replace(/-/g, "").slice(-10)}`;
const brand = (env: IsolationEnv) => `SITUS-BRAND-${env.victim.tenantId.replace(/-/g, "").slice(-10).toUpperCase()}`;
const own = <T>(env: IsolationEnv, tenantId: string, fn: (db: pg.PoolClient) => Promise<T>) => asSitusOwner(env, tenantId, (db) => fn(db as pg.PoolClient));

async function key(env: IsolationEnv, t: { tenantId: string; branchId: string }) {
  await ensurePublishedSiteSeed(env, t.tenantId, t.branchId);
  const { accountId } = await ensureSitusOwner(env, t.tenantId);
  await env.owner.query(`insert into tenant_feature_flags (tenant_id, flag_key, enabled, decision_ref, approved_by) values ($1, 'public_api', true, 'DEC-900', $2) on conflict (tenant_id, flag_key) do update set enabled = true`, [t.tenantId, accountId]);
  const secret = newSecret("browser");
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  await env.owner.query(`update public_api_keys set withdrawn_at = clock_timestamp(), withdrawn_by = (select staff_id from staff_roles where tenant_id = $1 and role = 'owner' limit 1) where tenant_id = $1 and withdrawn_at is null`, [t.tenantId]);
  const id = await own(env, t.tenantId, (db) => makeKey(db, { kind: "browser", name: keyName(t.tenantId), scopes: ["site:read"], origins: [SITE], until }, secret));
  return { id, secret };
}

export default defineCases(
  {
    kind: "route", id: "/situs/tautan", expect: "filtered", marker: brand,
    async run(env) {
      for (const t of [env.actor, env.victim]) await ensurePublishedSiteSeed(env, t.tenantId, t.branchId);
      env.victimSecret(brand(env));
      return { status: 200, body: asJson(await own(env, env.actor.tenantId, (db) => getSiteAdminView(db))) };
    },
  },
  {
    kind: "route", id: "/situs/sambungan-api", expect: "filtered", marker: (env) => keyName(env.victim.tenantId),
    async run(env) {
      for (const t of [env.actor, env.victim]) await key(env, t);
      env.victimSecret(keyName(env.victim.tenantId));
      return { status: 200, body: asJson(await own(env, env.actor.tenantId, accessView)) };
    },
  },
  {
    kind: "action", id: "app/(app)/situs/sambungan-api/actions", marker: (env) => keyName(env.victim.tenantId),
    async run(env) {
      const { id } = await key(env, env.victim);
      env.victimSecret(keyName(env.victim.tenantId));
      const body = asJson(await own(env, env.actor.tenantId, accessView));
      await expectLive(env, "the victim's key", `exists (select 1 from public_api_keys where id = $1 and withdrawn_at is null)`, [id]);
      const withdraw = await own(env, env.actor.tenantId, (db) => withdrawKey(db, id)).then(() => "done", (e: Error) => /ERR_[A-Z_]+/.exec(e.message)?.[0] ?? "refused");
      return { attempts: { withdraw }, body };
    },
  },
  {
    // The clinic comes from the key alone: another clinic's treatment is unknown to it.
    kind: "route", id: "/api/v1/public/clinic/[[...path]]#route", expect: "not-found", marker: brand,
    async run(env) {
      const v = await ensurePublishedSiteSeed(env, env.victim.tenantId, env.victim.branchId);
      env.victimSecret(v.brandMarker);
      const { secret } = await key(env, env.actor);
      const r = await handlePublicApi(new Request(`https://booking.test/api/v1/public/clinic/treatments/${v.treatmentSlug}`, { headers: { "x-klinik-key": secret, origin: SITE, "x-real-ip": "198.51.100.7" } }),
        ["treatments", v.treatmentSlug], env.app, { env: { DEPLOY_ENV: "local", PUBLIC_BOOKING_HMAC_SECRET: "h".repeat(40) } });
      return { status: r.status, body: (await r.json()) as Json };
    },
  },
);
