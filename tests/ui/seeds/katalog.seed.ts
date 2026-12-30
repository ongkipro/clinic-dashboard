// HYG-AUDIT-61: in-repo seed for tests/ui/katalog.spec.ts (pnpm ui:run; not part of pnpm test).
// T-033 browser check seed (synthetic; run by scripts/ui-run.sh). A clinic with an
// Owner, a Manager, a Facility head and an FO/cashier (TOTP enrolled in the browser where the role
// needs it), and two catalog items published by the Manager: a product (active at once) and a
// service whose clinical fields were reviewed by the facility head (active). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { publish } from "../../../src/modules/catalog/catalog";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-033 browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Katalog Sintetis', 'emkm')`, [t]);
  const branch = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta') returning id`, [t])).rows[0].id as string;
  const people: Record<string, { email: string; staffId: string; acc: string }> = {};
  for (const [key, role, name] of [["owner", "owner", "Owner Sintetis"], ["mgr", "manager", "Manajer Sintetis"], ["fh", "facility_head", "PJ Klinik Sintetis"], ["fo", "fo_cashier", "Kasir Sintetis"]] as const) {
    const email = `${key}.t033@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "owner") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: branch });
    people[key] = { email, staffId, acc: u.id };
  }
  const as = async <R>(key: string, role: "manager" | "facility_head", fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: role, activeBranchId: branch }), fn);
  const product = await as("mgr", "manager", (db) => publish(db, { kind: "product", code: "SRM-01" }, { name: "Serum Vitamin C", tax_category: "taxable_goods", tax_basis: "Barang kena pajak", normal_price: 250_000 }, "Produk baru"));
  const facial = await as("mgr", "manager", (db) => publish(db, { kind: "service", code: "FAC-01" },
    { name: "Facial Brightening", tax_category: "exempt_medical", tax_basis: "Jasa pelayanan kesehatan medis", normal_price: 500_000, control_count: 1, control_validity_days: 14,
      commission_scope: ["performer", "closing_bc"], category: "facial", prep_min: 10, treatment_min: 45, buffer_min: 10, indications: "Kulit kusam", contraindications: "Kulit luka terbuka", consent_template: "Saya menyetujui tindakan facial.", delegation: "Perawat terlatih" },
    "Layanan baru"));
  await as("fh", "facility_head", (db) => decideApproval(db, facial.approvalId!, true));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, product: product.itemId, facial: facial.itemId, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
