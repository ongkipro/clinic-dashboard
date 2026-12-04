// HYG-AUDIT-61: in-repo seed for tests/ui/stok.spec.ts (pnpm ui:run; not part of pnpm test).
// Wave 18 copy of /data/tmp/clinic-dashboard/t060-ui/seed.test.ts (unchanged data: still no supplier, so stok.spec.ts can show the HYG-AUDIT-20 supplier_required refusal).
// T-060 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic, two branches (WIB, WITA):
// a pharmacist at B1, purchasing, an owner (TOTP) and a manager. Catalog: a toxin product (vial), gauze (material)
// and a serum product not yet in Master Item. Stock at B1: toxin batch TOX-A (90 days) and TOX-B (20 days: near
// expiry), gauze KAS-1 (400 days, 50 pcs, min 60: low). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { publish } from "../../../src/modules/catalog/catalog";
import { receiveStock, saveItem, setLevel } from "../../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-060 browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Stok Sintetis', 'emkm')`, [t]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta') returning id`, [t])).rows[0].id as string;
  const b2 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'DPS', 'Cabang Denpasar', 'Asia/Makassar') returning id`, [t])).rows[0].id as string;
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["ph", "pharmacist", "Sari Apoteker"], ["pu", "purchasing", "Budi Pembelian"], ["mgr", "manager", "Rina Manajer"]] as const) {
    const email = `${key}.t060@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role === "pharmacist" || role === "manager") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b1 });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: ["pharmacist", "manager"].includes(people[key].role) ? b1 : undefined }), fn);
  const k = () => crypto.randomUUID();
  const pub = async (kind: "product" | "material", c: string, name: string) =>
    (await as("own", (db) => publish(db, { kind, code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
  const toxinCat = await pub("product", "TOX-100", "Toksin Botulinum 100U");
  const gauzeCat = await pub("material", "KAS-01", "Kasa Steril");
  await pub("product", "SRM-01", "Serum Vitamin C");
  const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  const toxin = (await as("ph", (db) => saveItem(db, k(), null, { catalogItemId: toxinCat, unit: "U", vialSize: "100", openedUseHours: 24, storage: "dingin", highValue: true, active: true }))).itemId;
  const gauze = (await as("pu", (db) => saveItem(db, k(), null, { catalogItemId: gauzeCat, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId;
  await as("ph", (db) => receiveStock(db, k(), null, { itemId: toxin, batchNo: "TOX-A", expiry: day(90), quantity: "300", reason: "stok_awal" }));
  await as("ph", (db) => receiveStock(db, k(), null, { itemId: toxin, batchNo: "TOX-B", expiry: day(20), quantity: "100", reason: "stok_awal" }));
  await as("ph", (db) => receiveStock(db, k(), null, { itemId: gauze, batchNo: "KAS-1", expiry: day(400), quantity: "50", reason: "stok_awal" }));
  await as("ph", (db) => setLevel(db, k(), null, gauze, "60", "200"));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1, b2 }, items: { toxin, gauze }, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
