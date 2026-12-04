// HYG-AUDIT-61: in-repo seed for tests/ui/shell.spec.ts (pnpm ui:run; not part of pnpm test).
// T-049 `pnpm test:ui -- m1` seed (synthetic; run by scripts/ui-run.sh): what the shell spec
// (tests/ui/shell.spec.ts) needs — an Owner and a pharmacist with a password in a live clinic with two
// branches. Writes $UI_OUT/seed.json with ownerEmail and pharmacistEmail.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { assignBranch, assignRole, createMembership, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-049 shell browser check", { timeout: 300_000 }, async () => {
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic (the shell spec's fixed password)
  const ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  ownerPool.on("error", () => {});
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Sintetis', 'emkm')`, [t]);
  const br = async (c: string, name: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, 'Asia/Jakarta') returning id`, [t, c, name])).rows[0].id as string;
  const b1 = await br("KMG", "Cabang Kemang");
  await br("SNP", "Cabang Senopati");
  const mk = async (email: string, name: string, role: "owner" | "pharmacist") => {
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role === "pharmacist") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b1 });
  };
  await mk("owner.t049@klinik-sintetis.test", "Ibu Owner", "owner");
  await mk("apoteker.t049@klinik-sintetis.test", "Apt. Sari", "pharmacist");
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ ownerEmail: "owner.t049@klinik-sintetis.test", pharmacistEmail: "apoteker.t049@klinik-sintetis.test", authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
