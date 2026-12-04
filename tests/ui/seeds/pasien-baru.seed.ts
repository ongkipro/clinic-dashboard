// HYG-AUDIT-61: in-repo seed for tests/ui/pasien-baru.spec.ts (pnpm ui:run; not part of pnpm test).
// T-037 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic with two
// branches (Kemang WIB, Makassar WITA), an FO/cashier at Kemang, a central CS (tenant-wide) and a doctor.
// No patient yet: the spec registers them. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { assignBranch, assignRole, createMembership, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-037 browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Pasien Sintetis', 'emkm')`, [t]);
  const br = async (code: string, name: string, tz: string) =>
    (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, $4) returning id`, [t, code, name, tz])).rows[0].id as string;
  const kemang = await br("KMG", "Cabang Kemang", "Asia/Jakarta");
  const makassar = await br("MKS", "Cabang Makassar", "Asia/Makassar");
  const people: Record<string, { email: string; staffId: string; acc: string }> = {};
  for (const [key, role, name] of [["fo", "fo_cashier", "Kasir Sintetis"], ["cs", "central_cs", "CS Pusat Sintetis"], ["doc", "doctor", "dr. Sintetis"]] as const) {
    const email = `${key}.t037@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "central_cs") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: kemang });
    people[key] = { email, staffId, acc: u.id };
  }
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, kemang, makassar, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
