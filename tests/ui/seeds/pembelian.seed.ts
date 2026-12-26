// HYG-AUDIT-61: in-repo seed for tests/ui/pembelian.spec.ts (pnpm ui:run; not part of pnpm test).
// T-067 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic, two branches: purchasing,
// finance, a pharmacist (branch 1), an owner. Two suppliers, two stock items. A sent PO for 10 + 5 units; an
// uninvoiced receipt without PO (Rp5,000,000); an expected credit from a return. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { publish } from "../../../src/modules/catalog/catalog";
import { sendToBranch } from "../../../src/modules/inventory/depots/depots";
import { saveItem } from "../../../src/modules/inventory/stock";
import { receiveChecked } from "../../../src/modules/inventory/transfers/transfers";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { receiveGoods, savePurchaseOrder, sendPurchaseOrder } from "../../../src/modules/purchasing/payables/payables";
import { returnToSupplier, saveSupplier } from "../../../src/modules/purchasing/suppliers/suppliers";
import { createHarness, testPool } from "../../rls/harness";
import { EVIDENCE } from "../../support/evidence";

it("seeds the T-067 browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Pembelian Sintetis', 'emkm')`, [t]);
  const br = async (c: string, n: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, 'Asia/Jakarta') returning id`, [t, c, n])).rows[0].id as string;
  const b1 = await br("KMG", "Cabang Kemang");
  const b2 = await br("BSD", "Cabang BSD");
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["pur", "purchasing", "Rina Pembelian"], ["fin", "finance", "Doni Keuangan"],
    ["ph", "pharmacist", "Sari Apoteker"]] as const) {
    const email = `${key}.t067@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role === "pharmacist") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b1 });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].role === "pharmacist" ? b1 : undefined }), fn);
  const k = () => crypto.randomUUID();
  const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  const mat = async (c: string, name: string, unit: string) => {
    const cat = (await as("own", (db) => publish(db, { kind: "material", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
    return (await as("ph", (db) => saveItem(db, k(), null, { catalogItemId: cat, unit, storage: "ruang", highValue: false, active: true }))).itemId;
  };
  const serum = await mat("UI-SRM", "Serum Hialuronat", "btl");
  const kasa = await mat("UI-KSA", "Kasa Steril", "lembar");
  const sup = (await as("pur", (db) => saveSupplier(db, k(), null, { name: "PT Farma Nusantara", paymentTermsDays: 30, contactName: "Bu Wati", phone: "0215550101" }))).supplierId;
  await as("pur", (db) => saveSupplier(db, k(), null, { name: "CV Medika Jaya", paymentTermsDays: 14 }));
  const { poId } = await as("pur", (db) => savePurchaseOrder(db, k(), null, { supplierId: sup, branchId: b1, expectedDate: day(3),
    lines: [{ itemId: serum, quantity: "10", unitPrice: 250_000 }, { itemId: kasa, quantity: "5", unitPrice: 2_000 }] }));
  await as("pur", (db) => sendPurchaseOrder(db, k(), poId));
  const g = await as("pur", (db) => receiveGoods(db, k(), b1, { supplierId: sup, deliveryNote: "SJ-1001", lines: [{ itemId: serum, batchNo: "SRM-24A", expiry: day(300), quantity: "20", unitCost: 250_000 }] }));
  const batch = (await h.admin.query(`select batch_id from supplier_receipts where source_id = $1`, [g.receiptId])).rows[0].batch_id as string;
  await as("pur", (db) => returnToSupplier(db, k(), b1, { supplierId: sup, batchId: batch, quantity: "1", reason: "damaged", note: "Botol retak" }));
  // 0247: one transfer on its way to the second branch, one that arrived short and damaged
  const gudang = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [b1])).rows[0].id as string;
  const sent = async (quantity: string) => (await as("pur", (db) => sendToBranch(db, k(), { fromDepotId: gudang, toBranchId: b2, lines: [{ batchId: batch, quantity }] }))).transferId;
  const transfers = { way: await sent("2"), short: await sent("5") };
  const line = (await h.admin.query(`select id from depot_transfer_lines where transfer_id = $1`, [transfers.short])).rows[0].id as string;
  await as("pur", (db) => receiveChecked(db, k(), transfers.short, { depotId: null, checked: true, reason: "Kardus basah", photo: EVIDENCE, lines: [{ lineId: line, good: "3", damaged: "1" }] }));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1, b2 }, po: poId, transfers, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
