// HYG-AUDIT-61: in-repo seed for tests/ui/auth-screens.mjs (pnpm ui:run; not part of pnpm test).
// HYG-AUDIT-60 round 3: browser check seed for tests/ui/auth-screens.mjs (synthetic; run by scripts/ui-run.sh).
// A live clinic, one WIB branch, one doctor account (a TOTP role, so /aktifkan-2fa enrols it) with no second factor yet:
// the spec signs in, enrols, signs in again with a code and unlocks the idle lock. Writes $UI_OUT/seed.json with the
// synthetic credentials and specEnv UI_EMAIL / UI_PASSWORD. Pools through the harness's testPool (no raw pg.Pool).
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { assignBranch, assignRole, createMembership, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the auth-screens browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const email = "dokter.ui@klinik-sintetis.test"; // synthetic
  const ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Masuk Sintetis', 'emkm')`, [t]);
  const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta', 'Jl. Kemang Raya 1') returning id`, [t])).rows[0].id as string;
  const u = await auth.createStaffAccount({ email, name: "dr. Uji Masuk", password });
  const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: "dr. Uji Masuk" });
  const rid = await assignRole(h.admin, { tenantId: t, staffId, role: "doctor" });
  await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({
    password, email, tenantId: t, branch: b, staffId, authUrl, appUrl, db: h.dbName,
    specEnv: { UI_EMAIL: email, UI_PASSWORD: password },
  }));
  await pool.end();
  await appPool.end();
});
