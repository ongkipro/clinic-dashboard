// W20-recall (GAP-11) seed for tests/ui/recall-trace.spec.ts (pnpm ui:run; not part of pnpm test). Synthetic: a live clinic, one
// branch, a pharmacist and a nurse; a room material (standard) with batch VIAL-R1 at Cabang Kemang; patient Rina used 2 ml of it in
// the treatment room (issued + consumed), patient Dewi has 1 ml issued to the room, not yet used; the batch is then recalled.
// Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { publish } from "../../../src/modules/catalog/catalog";
import { createDepot } from "../../../src/modules/inventory/depots/depots";
import { consumeMaterials, issueMaterials, requestMaterials } from "../../../src/modules/inventory/materials/materials";
import { holdBatch, receiveStock, saveItem } from "../../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the recall trace browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Recall Sintetis', 'emkm')`, [t]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta') returning id`, [t])).rows[0].id as string;
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["ph", "pharmacist", "Sari Apoteker"], ["nur", "nurse", "Nina Perawat"]] as const) {
    const email = `${key}.recall@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "owner") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b1 });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].role === "owner" ? undefined : b1 }), fn);
  const k = () => crypto.randomUUID();
  const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  const cat = (await as("own", (db) => publish(db, { kind: "material", code: "VIAL-R" }, { name: "Vial Hialuronat", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan baru"))).itemId;
  const item = (await as("ph", (db) => saveItem(db, k(), null, { catalogItemId: cat, unit: "ml", storage: "ruang", highValue: false, active: true }))).itemId;
  await as("ph", (db) => receiveStock(db, k(), null, { itemId: item, batchNo: "VIAL-R1", expiry: day(200), quantity: "20", reason: "stok_awal" }));
  const batch = (await h.admin.query(`select id from stock_batches where item_id = $1 and batch_no = 'VIAL-R1'`, [item])).rows[0].id as string;
  const g1 = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [b1])).rows[0].id as string;
  const room = (await h.admin.query(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Ruang Tindakan 1', 'treatment') returning id`, [t, b1])).rows[0].id as string;
  const roomDepot = (await as("ph", (db) => createDepot(db, k(), { branchId: null, name: "Depot Ruang 1", kind: "ruang", roomId: room }))).depotId;
  const visitOf = async (name: string) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    const pid = (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                             marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $3, '1990-01-01', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $2, $6, 'fo_cashier') returning id`,
      [t, b1, name, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), people.ph.staffId])).rows[0].id as string;
    return (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b1, pid, people.ph.staffId])).rows[0].id as string;
  };
  const v1 = await visitOf("Rina Sintetis");
  const used = (await as("nur", (db) => requestMaterials(db, k(), { visitId: v1, roomDepotId: roomDepot, lines: [{ itemId: item, quantity: "2" }] }))).requestId;
  await as("ph", (db) => issueMaterials(db, k(), used, { fromDepotId: g1 }));
  await as("nur", (db) => consumeMaterials(db, k(), used));
  const v2 = await visitOf("Dewi Sintetis");
  const waiting = (await as("nur", (db) => requestMaterials(db, k(), { visitId: v2, roomDepotId: roomDepot, lines: [{ itemId: item, quantity: "1" }] }))).requestId;
  await as("ph", (db) => issueMaterials(db, k(), waiting, { fromDepotId: g1 }));
  await as("ph", (db) => holdBatch(db, k(), batch, "recalled", "Penarikan BPOM sintetis"));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1 }, item, batch, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
