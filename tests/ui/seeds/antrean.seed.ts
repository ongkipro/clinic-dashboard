// HYG-AUDIT-61: in-repo seed for tests/ui/antrean.spec.ts (pnpm ui:run; not part of pnpm test).
// Wave 16 (HYG-AUDIT-56, w16-release) browser check seed for tests/ui/antrean.spec.ts (synthetic; copied into coverage/ui only
// for the run). A live clinic, one WIB branch "Cabang Kemang" with one consultation room: owner (pairs and revokes the TV display;
// not a registrar) and FO/cashier (a registrar: sees Pendaftaran Pasien). One patient "Rina Antrean" with today's walk-in number
// opened by the FO through visit_walk_in, so the board and the TV feed are not empty. Writes $UI_OUT/seed.json.
// Pools through the harness's testPool (no raw pg.Pool). No signing here, so no stepUpForTests().
import { writeFileSync } from "node:fs";
import type pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { walkIn } from "../../../src/modules/visits/queue/queue";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the antrean browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Antrean Sintetis', 'emkm')`, [t]);
  const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta', 'Jl. Kemang Raya 1') returning id`, [t])).rows[0].id as string;
  await h.admin.query(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Ruang Periksa 1', 'consultation')`, [t, b]);
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["fo", "fo_cashier", "Rina Kasir"]] as const) {
    const email = `${key}.antrean@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "owner") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].role === "owner" ? undefined : b }), fn);
  const patient = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-000001', 'Rina Antrean', '1990-01-01', 'female', 'newborn_via_guardian', 'Data sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`,
    [t, b, people.fo.staffId])).rows[0].id as string;
  const ticket = await as("fo", (db) => walkIn(db, crypto.randomUUID(), patient, null));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({
    password, people, tenantId: t, branch: b, patient, patientName: "Rina Antrean", number: ticket.number, authUrl, appUrl, db: h.dbName,
  }));
  await pool.end();
  await appPool.end();
});
