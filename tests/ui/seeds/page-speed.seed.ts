// Extend the throwaway clinic with real slots from public-booking, like situs-desain extends situs.
import { readFileSync, writeFileSync } from "node:fs";
import { it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { withTenantContext } from "../../../src/db/rls/context";
import { openAppPool } from "../../../src/db/rls/pool";
import { makePageLink } from "../../../src/modules/crm/patient-page/links";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { publishPublicSite } from "../../../src/modules/public-site";
import { putSiteMedia } from "../../../src/modules/public-site/media";
import { testPool } from "../../rls/harness";
import "./public-booking.seed";

it("adds a responsive cover and a staff-issued patient page", async () => {
  const file = `${process.env.UI_OUT}/seed.json`;
  const seed = JSON.parse(readFileSync(file, "utf8")) as { db: string; appUrl: string; tenantId: string };
  const { tenantId } = seed;
  const url = new URL(process.env.TEST_DATABASE_URL!);
  url.pathname = `/${seed.db}`;
  const admin = testPool({ connectionString: url.toString(), max: 2 });
  const app = await openAppPool({ connectionString: seed.appUrl, max: 2 });
  try {
    const owner = (await admin.query("select staff_id from staff_roles where tenant_id = $1 and role = 'owner'", [tenantId])).rows[0].staff_id;
    await withTenantContext(app, { tenantId, staffId: owner, roles: ["owner"], allowedBranchIds: "*" }, async (db) => {
      // Two different, decodable, synthetic WebPs, already shipped with the buyer site.
      await putSiteMedia(db, "hero", readFileSync("src/app/klinikmu/gambar/situs-tenang.webp"), null);
      await putSiteMedia(db, "hero_small", readFileSync("src/app/klinikmu/gambar/situs-tenang-ponsel.webp"), null);
      const result = await publishPublicSite(db);
      if (!result.ok) throw new Error(`cover publication failed: ${result.reason}`);
    });

    const branchId = (await admin.query("select id from branches where tenant_id = $1", [tenantId])).rows[0].id;
    const accountId = (await admin.query(`insert into auth_user (name, email, two_factor_enabled)
      values ('Staf Sintetis', 'fo@speed.test', true) returning id`)).rows[0].id;
    const { staffId } = await createMembership(admin, { tenantId, accountId, displayName: "Staf Sintetis" });
    const client = await admin.connect();
    try {
      const staffRoleId = await assignRole(client, { tenantId, staffId, role: "fo_cashier" });
      await assignBranch(client, { tenantId, staffRoleId, branchId });
    } finally {
      client.release();
    }
    const patient = (await admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason,
      religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
      values ($1, 'RM-1234567890123', 'Pasien Sintetis', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis',
      'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`, [tenantId, branchId, staffId])).rows[0].id;
    await admin.query("insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', '+6285800000011')", [tenantId, patient]);
    const ctx = await resolveContext(app, accountId, { tenantId, actingRole: "fo_cashier", activeBranchId: branchId });
    const link = await withTenantContext(app, ctx, (db) => makePageLink(db, crypto.randomUUID(), patient));
    if (!link.shown) throw new Error("missing patient page");
    writeFileSync(file, JSON.stringify({ ...seed, patientPath: link.path, code: link.code }));
  } finally {
    await app.end();
    await admin.end();
  }
});
