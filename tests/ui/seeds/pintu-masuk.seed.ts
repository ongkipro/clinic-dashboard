// Browser check seed for tests/ui/pintu-masuk.spec.ts (synthetic; run by scripts/ui-run.sh; not part of pnpm test). One live clinic with two
// branches; two front-desk people at Kemang, one who works in both, and one in finance (a TOTP role, no authenticator yet). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { assignBranch, assignRole, createMembership, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the browser check of the ways in", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Pintu Sintetis', 'emkm')`, [t]);
  const br = async (code: string, name: string) =>
    (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, 'Asia/Jakarta') returning id`, [t, code, name])).rows[0].id as string;
  const kemang = await br("KMG", "Cabang Kemang");
  const bintaro = await br("BTR", "Cabang Bintaro");
  const people: Record<string, { email: string; staffId: string; name: string }> = {};
  for (const [key, role, name, branches] of [
    ["fo", "fo_cashier", "Kasir Satu", [kemang]],
    ["fo2", "fo_cashier", "Kasir Dua", [kemang]],
    ["dua", "fo_cashier", "Kasir Keliling", [kemang, bintaro]],
    ["fin", "finance", "Keuangan Uji", [kemang, bintaro]],
  ] as const) {
    const email = `${key}.pintu@klinik-sintetis.test`; // synthetic
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "finance") for (const b of branches) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
    people[key] = { email, staffId, name };
  }
  // One clinic on hold and one that has closed, each with a front-desk person.
  for (const state of ["suspended", "closed"] as const) {
    const x = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Berhenti Sintetis', 'emkm')`, [x]);
    const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'BRH', 'Cabang Berhenti', 'Asia/Jakarta') returning id`, [x])).rows[0].id as string;
    const email = `${state}.pintu@klinik-sintetis.test`; // synthetic
    const u = await auth.createStaffAccount({ email, name: "Kasir Berhenti", password });
    const { staffId } = await createMembership(ownerPool, { tenantId: x, accountId: u.id, displayName: "Kasir Berhenti" });
    const rid = await assignRole(h.admin, { tenantId: x, staffId, role: "fo_cashier" });
    await assignBranch(h.admin, { tenantId: x, staffRoleId: rid, branchId: b });
    people[state] = { email, staffId, name: "Kasir Berhenti" };
  }
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, kemang, bintaro, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
