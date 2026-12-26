// HYG-AUDIT-61: in-repo seed for tests/ui/privasi-permintaan.spec.ts (pnpm ui:run; not part of pnpm test).
// HYG-AUDIT-49 wave 11 browser seed (synthetic) for tests/ui/privasi-permintaan.spec.ts (T-121); the original T-121 seed no longer
// exists (only its seed.json shape survives in /data/tmp/clinic-dashboard/t121-ui/out-*/). Fixture shapes follow
// tests/privacy/requests.test.ts (setupTenant, seedPatient, seedSignedExamAndCorrection): one live tenant, one branch; an Owner and an
// Admin Pusat without the data_protection duty and one with it sign in with a password (2FA enrolled by the spec); an FO, a records officer and a doctor
// (no login) own the rows; one patient with a signed examination carrying the clinical sentinel and a requested (unconfirmed) record
// copy. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { assignBranch, assignRole, createMembership, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-121 Permintaan browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Privasi Sintetis', 'emkm')`, [tenantId]);
  const branchId = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  let n = 0;
  const add = async (role: string, login: boolean, bind: boolean) => {
    n += 1;
    const email = `${role}-${n}.t121@klinik-sintetis.test`;
    const acc = login ? (await auth.createStaffAccount({ email, name: `${role} sintetis`, password })).id
      : (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ($1, $2, true) returning id`, [`${role} sintetis`, email])).rows[0].id as string;
    const { staffId } = await createMembership(ownerPool, { tenantId, accountId: acc, displayName: `Staf ${role} ${n}` });
    const rid = await assignRole(h.admin, { tenantId, staffId, role: role as never });
    if (bind) await assignBranch(h.admin, { tenantId, staffRoleId: rid, branchId });
    return { email, staffId };
  };
  const owner = await add("owner", true, false);
  const apPlain = await add("admin_pusat", true, false);
  const officer = await add("admin_pusat", true, false);
  await h.admin.query(`insert into staff_duties (tenant_id, staff_id, duty, assigned_by) values ($1, $2, 'data_protection', $3)`, [tenantId, officer.staffId, owner.staffId]);
  const fo = await add("fo_cashier", false, true);
  const ro = await add("records_officer", false, true);
  const doc = await add("doctor", false, true);
  const name = "Siti Rahasia Sintetis";
  const patient = (await h.admin.query<{ id: string; mrn: string }>(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-000001', $2, '1991-05-12', 'female', 'newborn_via_guardian', 'Sintetis', 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id, mrn`,
    [tenantId, name, branchId, fo.staffId])).rows[0];
  const visitId = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [tenantId, branchId, patient.id, fo.staffId])).rows[0].id;
  const examId = (await h.admin.query(`insert into examinations (tenant_id, branch_id, visit_id, patient_id, author_id, state, subjective)
     values ($1, $2, $3, $4, $5, 'draft', 'SENTINEL_KLINIS_UI') returning id`, [tenantId, branchId, visitId, patient.id, doc.staffId])).rows[0].id;
  await h.admin.query(`update examinations set state = 'signed', signed_at = clock_timestamp(), signed_by = $2, signed_as = 'doctor', content_hash = repeat('a', 64) where id = $1`, [examId, doc.staffId]);
  await h.admin.query(`insert into record_versions (tenant_id, branch_id, examination_id, version, kind, content, content_hash, created_by, created_as)
     values ($1, $2, $3, 1, 'original', '{"s":"SENTINEL_KLINIS_UI"}'::jsonb, repeat('a', 64), $4, 'doctor')`, [tenantId, branchId, examId, doc.staffId]);
  const unconfirmedCopyId = (await h.admin.query(`insert into record_copy_requests (tenant_id, branch_id, patient_id, record_count, reason, requested_by, requested_as, requested_at, needs_check)
     values ($1, $2, $3, 1, 'Salinan rekam medis untuk pasien', $4, 'records_officer', clock_timestamp() - interval '1 hour', false) returning id`,
    [tenantId, branchId, patient.id, ro.staffId])).rows[0].id as string;
  // First received two hours ago, in WIB, as the datetime-local field takes it.
  const receivedWib = new Date(Date.now() + 7 * 3600_000 - 2 * 3600_000).toISOString().slice(0, 16);
  await ownerPool.end();
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({
    password, people: { owner: { email: owner.email }, apPlain: { email: apPlain.email }, officer: { email: officer.email } }, patient: { id: patient.id, mrn: patient.mrn, name },
    unconfirmedCopyId, receivedWib, tenantId, authUrl, appUrl, db: h.dbName,
  }));
  await pool.end();
  await appPool.end();
});
