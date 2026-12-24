// Seed for tests/ui/gabung-batal.spec.ts (pnpm ui:run; not part of pnpm test). Synthetic: a live clinic with one WIB branch, FO, records officer and
// Owner; "Rani Uji" and "Sari Uji" wrongly merged, then Rp400.000 paid into the balance of the kept data. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import type pg from "pg";
import { it } from "vitest";
import type { Role } from "../../../src/auth/policy";
import { createAuth } from "../../../src/auth/server";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { openAppPool } from "../../../src/db/rls/pool";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { topUpBalance } from "../../../src/modules/packages/packages";
import { mergePatients } from "../../../src/modules/patients/merge/merge";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the merge undo browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  ownerPool.on("error", () => {});
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Gabung Sintetis', 'emkm')`, [t]);
  const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta') returning id`, [t])).rows[0].id as string;
  const people: Record<string, { email: string; staffId: string; acc: string }> = {};
  for (const [key, role, name] of [["fo", "fo_cashier", "FO Sintetis"], ["ro", "records_officer", "Perekam Medis Sintetis"]] as const) {
    const email = `${key}.p19@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    await assignBranch(h.admin, { tenantId: t, staffRoleId: await assignRole(h.admin, { tenantId: t, staffId, role }), branchId: b });
    people[key] = { email, staffId, acc: u.id };
  }
  const as = async <R>(key: string, role: Role, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: role, activeBranchId: b }), fn);
  const patient = async (name: string, mrn: string) => (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, $2, $3, '1990-01-01', 'female', 'newborn_via_guardian', 'Data sintetis', 'islam', 'Karyawan', 's1', 'kawin', $4, $5, 'fo_cashier') returning id`, [t, mrn, name, b, people.fo.staffId])).rows[0].id as string;
  const [rani, sari] = [await patient("Rani Uji", "KMG-000001"), await patient("Sari Uji", "KMG-000002")];
  const { mergeId } = await as("ro", "records_officer", (db) => mergePatients(db, crypto.randomUUID(), rani, sari, "Nomor HP sama, dikira ganda"));
  await as("fo", "fo_cashier", (db) => topUpBalance(db, crypto.randomUUID(), rani, b, { method: "cash", amount: 400_000, cashTendered: 400_000 } as never));
  await ownerPool.end();
  writeFileSync(`${process.env.UI_OUT!}/seed.json`, JSON.stringify({ password, people, rani, sari, mergeId, tenantId: t, branch: b, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
