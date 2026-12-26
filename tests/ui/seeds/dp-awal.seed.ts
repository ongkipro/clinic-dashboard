// HYG-AUDIT-114: seed for tests/ui/dp-awal.spec.ts (pnpm ui:run; not part of pnpm test). Synthetic only.
// A live clinic with one branch, an owner, a facility head (catalog approval) and the FO/cashier; "Dewi Lestari" with a booked appointment for
// Facial Hidrasi and an imported deposit (the row import_apply writes) not yet attached; "Ayu Pratiwi" with a deposit and no appointment.
import { writeFileSync } from "node:fs";
import type pg from "pg";
import { it } from "vitest";
import { createAuth } from "../../../src/auth/server";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { openAppPool } from "../../../src/db/rls/pool";
import { publish } from "../../../src/modules/catalog/catalog";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the imported deposit browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik DP Awal Sintetis', 'emkm')`, [t]);
  const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta', 'Jl. Kemang Raya 1') returning id`, [t])).rows[0].id as string;
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["fo", "fo_cashier", "Rina Kasir"], ["own", "owner", "Ibu Pemilik"], ["fh", "facility_head", "dr. Hana PJ"]] as const) {
    const email = `${key}.dp-awal@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "owner") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].role === "owner" ? undefined : b }), fn);
  const svc = await as("own", (db) => publish(db, { kind: "service", code: "UI-DP-FAC" }, {
    name: "Facial Hidrasi", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat persetujuan Facial Hidrasi.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan baru"));
  if (svc.approvalId) await as("fh", (db) => db.query(`select approval_decide($1, true, null)`, [svc.approvalId]));
  const patient = async (mrn: string, name: string, deposit: number) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    const pid = (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, $2, $3, '1991-02-03', 'female', 'nik', $6, $7, 'islam', 'Karyawan', 's1', 'kawin', $4, $5, 'fo_cashier') returning id`,
      [t, mrn, name, b, people.fo.staffId, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
    await h.admin.query(`insert into booking_deposits (tenant_id, branch_id, patient_id, is_opening, opening_batch_id, method, amount, tax_category, is_pkp_at_receipt,
        vat_base, vat_amount, vat_recognised_amount, cutoff_hours, state, command_key, received_by, received_as, received_at)
      values ($1, $2, $3, true, gen_random_uuid(), 'transfer', $4::bigint, 'non_object', false, $4::bigint, 0, 0, 24, 'held', $5, $6, 'owner', now())`,
      [t, b, pid, deposit, `opendp:${crypto.randomUUID()}`, people.own.staffId]);
    return pid;
  };
  // the guard admits an opening deposit only inside an applying import batch
  await h.admin.query(`alter table booking_deposits disable trigger booking_deposits_guard`);
  let dewi: string, ayu: string;
  try {
    dewi = await patient("RM-000001", "Dewi Lestari", 150_000);
    ayu = await patient("RM-000002", "Ayu Pratiwi", 200_000);
    await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value) select tenant_id, id, 'phone', '+6281234567890' from patients where id = $1`, [dewi]);
  } finally {
    await h.admin.query(`alter table booking_deposits enable always trigger booking_deposits_guard`);
  }
  await h.admin.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
    values ($1, $2, $3, $4, $5, date_trunc('hour', now()) + interval '2 days', date_trunc('hour', now()) + interval '2 days 30 minutes', 'booked', 'staff', $6, 'fo_cashier')`,
    [t, b, dewi, svc.versionId, people.own.staffId, people.fo.staffId]);
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, email: people.fo.email, dewi, ayu, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
