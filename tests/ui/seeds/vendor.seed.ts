// HYG-AUDIT-61: in-repo seed for tests/ui/vendor.spec.ts (pnpm ui:run; not part of pnpm test).
// W12 seed for tests/ui/vendor.spec.ts (T-021; synthetic; no original seed survived). A bootstrapped platform owner
// (allowlist 203.0.113.0/24, enforcement switched on as a fixture so the outside-IP refusal is real; no TOTP: the browser
// enrols), a live tenant whose legal name is hostile markup, and a clinic owner of it. Writes $UI_OUT/seed.json; specEnv
// gives the spec APP_URL (the runner passes BASE_URL only).
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { assignRole, createMembership, roleSource } from "../../../src/modules/org/identity";
import { bootstrapVendor } from "../../../src/modules/vendor/staff/staff";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-021 browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const vendorUrl = h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const op = await ownerPool.connect();
  const ownerEmail = "po.t021@vendor-sintetis.test";
  const po = (await auth.createStaffAccount({ email: ownerEmail, name: "Pemilik Platform", password })).id;
  await bootstrapVendor(op, po, "Pemilik Platform", "203.0.113.0/24", "Kantor vendor");
  await h.admin.query(`update vendor_console_settings set ip_enforced = true where id = 1`);
  const hostile = `<img src=x onerror=alert(1)>PT Klinik "Sintetis" & Co`;
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [t, hostile]);
  await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta')`, [t]);
  const clinicEmail = "owner.t021@klinik-sintetis.test";
  const u = await auth.createStaffAccount({ email: clinicEmail, name: "Owner Sintetis", password });
  const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: "Owner Sintetis" });
  await assignRole(h.admin, { tenantId: t, staffId, role: "owner" });
  op.release();
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ ownerEmail, clinicEmail, hostile, authUrl, appUrl, vendorUrl, db: h.dbName, specEnv: { APP_URL: process.env.UI_BASE } }));
  await pool.end();
  await appPool.end();
});
