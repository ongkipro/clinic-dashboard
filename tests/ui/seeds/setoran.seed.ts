// HYG-AUDIT-37 browser check seed for tests/ui/setoran.spec.ts (synthetic; run by scripts/ui-run.sh, never by `pnpm test`): a clinic
// with one branch; owner, finance, auditor, a cashier and a pharmacist; one counter tagihan paid by manual QRIS (Rp300.000) and one by
// EDC (Rp500.000), so Kliring gateway holds Rp800.000. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../../src/modules/cashier/kasir/kasir";
import { publish } from "../../../src/modules/catalog/catalog";
import { saveItem } from "../../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the HYG-AUDIT-37 browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool: pg.Pool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Setoran Sintetis', 'emkm')`, [t]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta', 'Jl. Kemang Raya 1') returning id`, [t])).rows[0].id as string;
  const WIDE = ["owner", "auditor", "finance"];
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["fin", "finance", "Lina Keuangan"], ["au", "auditor", "Tari Auditor"],
    ["fo", "fo_cashier", "Rina Kasir"], ["ph", "pharmacist", "Dewi Apoteker"]] as const) {
    const email = `${key}.setoran@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b1 });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: WIDE.includes(people[key].role) ? undefined : b1 }), fn);
  const k = () => crypto.randomUUID();
  const item = (await as("own", (db) => publish(db, { kind: "product", code: "SRM-STL" }, { name: "Serum Setoran", tax_category: "non_object", tax_basis: "Barang", normal_price: 100_000 } as never, "Produk"))).itemId;
  await as("ph", (db) => saveItem(db, k(), null, { catalogItemId: item, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  for (const [qty, method, details] of [[3, "qris_manual", { reference: "412000000301" }], [5, "edc", { card_type: "debit", bank: "BCA", trace: "100501", approval_code: "AP501X" }]] as const) {
    const { invoiceId } = await as("fo", (db) => openKasirInvoice(db, k(), { counter: true }));
    await as("fo", (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: item, quantity: qty }]));
    await as("fo", (db) => receivePayment(db, k(), invoiceId, [{ method, amount: qty * 100_000, details: { ...details } }]));
  }
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1 }, today, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
