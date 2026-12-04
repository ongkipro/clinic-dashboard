// HYG-AUDIT-61: in-repo seed for tests/ui/pendampingan.spec.ts (pnpm ui:run; not part of pnpm test).
// T-051 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic with one WIB
// branch: a BC, a second BC, a doctor; "Rina Kembali" with an earlier sent intake (allergy, skincare) on a
// closed visit and an open visit today; "Budi Baru" with an open visit and no intake; "Sari Draf" with an open
// visit whose draft intake belongs to the second BC. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { openIntake, saveIntake, sendIntake } from "../../../src/modules/clinical/intake/intake";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-051 browser check", { timeout: 300_000 }, async () => {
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
  ownerPool.on("error", () => {});
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Pendampingan Sintetis', 'emkm')`, [t]);
  const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta') returning id`, [t])).rows[0].id as string;
  const people: Record<string, { email: string; staffId: string; acc: string }> = {};
  for (const [key, role, name] of [["bc", "bc", "Nadia (BC)"], ["bc2", "bc", "Wulan (BC)"], ["doc", "doctor", "dr. Ayu"]] as const) {
    const email = `${key}.t051@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
    people[key] = { email, staffId, acc: u.id };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: "bc", activeBranchId: b }), fn);
  let n = 0;
  const patient = async (name: string) => (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, $2, $3, '1990-01-01', 'female', 'newborn_via_guardian', 'Data sintetis', 'islam', 'Karyawan', 's1', 'kawin', $4, $5, 'fo_cashier') returning id`,
    [t, `RM-${String(++n).padStart(6, "0")}`, name, b, people.bc.staffId])).rows[0].id as string;
  const visit = async (p: string) => (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, p, people.bc.staffId])).rows[0].id as string;
  const k = () => crypto.randomUUID();
  const rina = await patient("Rina Kembali");
  const old = await visit(rina);
  const { intakeId: oi } = await as("bc", (db) => openIntake(db, k(), old));
  await as("bc", (db) => saveIntake(db, k(), oi, { complaint: "Jerawat di dagu", facts: [{ kind: "allergy", value: "Amoksisilin" }, { kind: "skincare", value: "Sabun wajah X" }] }));
  await as("bc", (db) => sendIntake(db, k(), oi));
  await h.admin.query(`update visits set closed_at = now() - interval '1 day', closed_by = checked_in_by where id = $1`, [old]);
  const rinaToday = await visit(rina);
  const budi = await visit(await patient("Budi Baru"));
  const sari = await visit(await patient("Sari Draf"));
  const { intakeId: si } = await as("bc2", (db) => openIntake(db, k(), sari));
  await as("bc2", (db) => saveIntake(db, k(), si, { complaint: "Flek di pipi" }));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branch: b, visits: { rina: rinaToday, budi, sari }, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
