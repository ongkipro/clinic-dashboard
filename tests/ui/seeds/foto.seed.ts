// HYG-AUDIT-61: in-repo seed for tests/ui/foto.spec.ts (pnpm ui:run; not part of pnpm test).
// Wave 9 (HYG-AUDIT-43, lane w9-foto) browser check seed for tests/ui/foto.spec.ts (synthetic; run by scripts/ui-run.sh).
// A live clinic, one WIB branch: owner (publishes the clinical_photo consent text), doctor, BC and FO/cashier. "Sinta Foto" has the
// clinical_photo consent (recorded by the doctor) and an open visit checked in today; "Dewi Tanpa Izin" has an open visit and no consent.
// No photo is seeded: the spec uploads real (browser-decodable) JPEGs it builds itself. Writes $UI_OUT/seed.json (specEnv FOTO_VISIT,
// FOTO_VISIT_NO_CONSENT, FOTO_PATIENT) and $UI_OUT/credentials.json ({ accounts: [{ role, email, password }] }). Pools through the
// harness's testPool (no raw pg.Pool).
import { writeFileSync } from "node:fs";
import type pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { grantConsent, publishConsentText } from "../../../src/modules/patients/consents/consents";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the wave-9 photo browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Foto Sintetis', 'emkm')`, [t]);
  const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, 'SNY', 'Cabang Senayan', 'Asia/Jakarta', 'Jl. Senayan 1') returning id`, [t])).rows[0].id as string;
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["doc", "doctor", "dr. Laras"], ["bc", "bc", "BC Wulan"], ["fo", "fo_cashier", "Rina Kasir"]] as const) {
    const email = `${key}.foto@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "owner") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].role === "owner" ? undefined : b }), fn);
  const patient = async (mrn: string, name: string) => (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, $2, $3, '1992-05-01', 'female', 'newborn_via_guardian', 'Data sintetis', 'islam', 'Karyawan', 's1', 'kawin', $4, $5, 'fo_cashier') returning id`,
    [t, mrn, name, b, people.fo.staffId])).rows[0].id as string;
  const visit = async (p: string) => (await h.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now()) returning id`,
    [t, b, p, people.fo.staffId])).rows[0].id as string;
  const sinta = await patient("RM-000001", "Sinta Foto");
  const dewi = await patient("RM-000002", "Dewi Tanpa Izin");
  const vSinta = await visit(sinta);
  const vDewi = await visit(dewi);
  const text = await as("own", (db) => publishConsentText(db, { purpose: "clinical_photo", body: "Saya setuju foto klinis diambil untuk rekam medis (teks sintetis)." }));
  await as("doc", (db) => grantConsent(db, crypto.randomUUID(), { patientId: sinta, purpose: "clinical_photo", textId: text.id, channel: "in_person" }));
  await ownerPool.end();
  writeFileSync(`${out}/credentials.json`, JSON.stringify({ accounts: Object.values(people).map((p) => ({ role: p.role, email: p.email, password })) }));
  writeFileSync(`${out}/seed.json`, JSON.stringify({
    password, people, tenantId: t, branch: b, patients: { consent: sinta, none: dewi }, visits: { consent: vSinta, none: vDewi }, authUrl, appUrl, db: h.dbName,
    specEnv: { FOTO_VISIT: vSinta, FOTO_VISIT_NO_CONSENT: vDewi, FOTO_PATIENT: sinta, DEMO_CREDENTIALS_FILE: `${out}/credentials.json` },
  }));
  await pool.end();
  await appPool.end();
});
