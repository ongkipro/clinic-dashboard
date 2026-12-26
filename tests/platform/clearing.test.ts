// 0460 (src/workers/clearing.ts): the daily clearing removes what is due and nothing else.
import type pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createMembership } from "../../src/modules/org/identity";
import { clearShortLived } from "../../src/workers/clearing";
import { createHarness, type Harness, testPool } from "../rls/harness";

let h: Harness;
let executor: pg.Pool;
let owner: pg.Pool;
let tenant: string;

beforeAll(async () => {
  h = await createHarness();
  executor = testPool({ connectionString: h.urlAs(await h.createLoginRole("", ["clinic_executor"])), max: 1 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 1 });
  tenant = (await h.admin.query(`insert into tenants_registry default values returning id`)).rows[0].id;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Bersih', 'emkm')`, [tenant]);
}, 300_000);
afterAll(async () => {
  await executor?.end();
  await owner?.end();
  await h?.close();
});

const kinds = ["patient_search_log", "auth_session", "auth_verification", "auth_login_failure", "auth_rate_limit"];
const counts = async () => Object.fromEntries(await Promise.all(kinds.map(async (t) => [t, (await h.admin.query(`select count(*)::int n from ${t}`)).rows[0].n])));

it("removes old searches and ended sign-in rows, keeps the rest, and finds nothing the second time", async () => {
  const user = (await h.admin.query(`insert into auth_user (name, email) values ('S', 's@klinik-sintetis.test') returning id`)).rows[0].id;
  const { staffId } = await createMembership(owner, { tenantId: tenant, accountId: user, displayName: "S" });
  // [due, kept] of each kind
  for (const ago of ["31 days", "29 days"]) await h.admin.query(`insert into patient_search_log (tenant_id, staff_id, role, searched_at) values ($1, $2, 'owner', now() - $3::interval)`, [tenant, staffId, ago]);
  for (const ago of ["25 hours", "-1 hour"]) {
    await h.admin.query(`insert into auth_session (user_id, token, expires_at) values ($1, $2, now() - $3::interval)`, [user, `t${ago}`, ago]);
    await h.admin.query(`insert into auth_verification (identifier, value, expires_at) values ('i', $1, now() - $2::interval)`, [ago, ago]);
  }
  for (const ago of ["25 hours", "10 minutes"]) {
    await h.admin.query(`insert into auth_login_failure (email, failed_at) values ('s@klinik-sintetis.test', now() - $1::interval)`, [ago]);
    await h.admin.query(`insert into auth_rate_limit (key, count, last_request) values ($1, 1, (extract(epoch from now() - $2::interval) * 1000)::bigint)`, [ago, ago]);
  }
  const others = async () => (await h.admin.query(`select (select count(*) from audit_events)::int a, (select count(*) from idempotency_records)::int i, (select count(*) from domain_events)::int d, (select count(*) from auth_user)::int u`)).rows[0];
  const before = await others();
  expect(await clearShortLived(executor)).toBe(5);
  expect(await counts()).toEqual(Object.fromEntries(kinds.map((k) => [k, 1])));
  expect((await h.admin.query(`select searched_at > now() - interval '30 days' ok from patient_search_log`)).rows).toEqual([{ ok: true }]);
  expect((await h.admin.query(`select expires_at > now() ok from auth_session`)).rows).toEqual([{ ok: true }]);
  expect(await clearShortLived(executor)).toBe(0);
  expect(await others()).toEqual(before);
});

it("the search log stays append-only for the last 30 days, and nobody else may clear", async () => {
  await expect(h.admin.query(`delete from patient_search_log`)).rejects.toMatchObject({ code: "42501" });
  await expect(h.admin.query(`update patient_search_log set role = 'x'`)).rejects.toMatchObject({ code: "42501" });
  const app = testPool({ connectionString: h.urlAs(await h.createLoginRole("", ["clinic_app"])), max: 1 });
  await expect(app.query(`select short_lived_clear(1)`)).rejects.toMatchObject({ code: "42501" });
  await app.end();
});
