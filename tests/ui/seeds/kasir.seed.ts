// HYG-AUDIT-61: in-repo seed for tests/ui/kasir.spec.ts (pnpm ui:run; not part of pnpm test).
// T-072 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic, two branches: an FO/cashier,
// a second FO (void requester), a manager, an owner, an auditor, a pharmacist (branch 1). Products with stock in the
// apotek depot; a patient with a visit whose selection is confirmed (serum); a named patient for Jual Cepat. Writes
// $UI_OUT/seed.json.
// HYG-AUDIT-17 (capture copy of /data/tmp/clinic-dashboard/t072-ui/seed.test.ts): a second BC (the attribution correction), a
// facility head (approves the service), a facial service and a 3-session package sold at the Kasir by the spec (E1-01/E1-17).
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { publish } from "../../../src/modules/catalog/catalog";
import { createDepot, transferBetweenDepots } from "../../../src/modules/inventory/depots/depots";
import { receiveStock, saveItem } from "../../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { confirmSelection } from "../../../src/modules/pharmacy/pharmacy";
import { setPackageContents } from "../../../src/modules/packages/packages";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-072 browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Kasir Sintetis', 'emkm')`, [t]);
  const br = async (c: string, n: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Kemang Raya 1') returning id`, [t, c, n])).rows[0].id as string;
  const b1 = await br("KMG", "Cabang Kemang");
  const b2 = await br("BSD", "Cabang BSD");
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["fo", "fo_cashier", "Rina Kasir"], ["fo2", "fo_cashier", "Doni Kasir"], ["mgr", "manager", "Budi Manajer"],
    ["au", "auditor", "Tari Auditor"], ["ph", "pharmacist", "apt. Sari"], ["bc", "bc", "Maya BC"], ["bc2", "bc", "Nina BC"], ["fh", "facility_head", "dr. Hana PJ"]] as const) {
    const email = `${key}.t072@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (!["owner", "auditor"].includes(role)) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b1 });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: ["owner", "auditor"].includes(people[key].role) ? undefined : b1 }), fn);
  const k = () => crypto.randomUUID();
  const prod = async (c: string, name: string, price: number, tax = "taxable_goods") => {
    const v = await as("own", (db) => publish(db, { kind: "product", code: c }, { name, tax_category: tax, tax_basis: "Barang", normal_price: price } as never, "Produk"));
    const s = (await as("ph", (db) => saveItem(db, k(), null, { catalogItemId: v.itemId, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId;
    return { item: v.itemId, version: v.versionId, stock: s };
  };
  const serum = await prod("KS-SRM", "Serum Vitamin C", 333_000);
  const sun = await prod("KS-SUN", "Tabir Surya SPF 50", 222_000);
  await prod("KS-OBT", "Krim Jerawat (resep)", 150_000, "exempt_medical");
  const facial = await as("own", (db) => publish(db, { kind: "service", code: "KS-FAC" }, {
    name: "Facial Brightening", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 600_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat persetujuan Facial Brightening.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan baru"));
  if (facial.approvalId) await as("fh", (db) => db.query(`select approval_decide($1, true, null)`, [facial.approvalId]));
  const pk = await as("own", (db) => publish(db, { kind: "package", code: "KS-PKT3" }, { name: "Paket 3x Facial", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 1_800_000 } as never, "Paket"));
  await as("own", (db) => setPackageContents(db, k(), pk.versionId, [{ serviceItemId: facial.itemId, count: 3 }]));
  const g1 = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [b1])).rows[0].id;
  const apt = (await as("ph", (db) => createDepot(db, k(), { branchId: null, name: "Apotek Kemang", kind: "apotek" }))).depotId;
  for (const [s, no] of [[serum.stock, "SRM-1"], [sun.stock, "SUN-1"]] as const) {
    const day = new Date(Date.now() + 200 * 86_400_000).toISOString().slice(0, 10);
    const batch = (await as("ph", (db) => receiveStock(db, k(), null, { itemId: s, batchNo: no, expiry: day, quantity: "40", reason: "stok_awal" }))).batchId;
    await as("ph", (db) => transferBetweenDepots(db, k(), { fromDepotId: g1, toDepotId: apt, lines: [{ batchId: batch, quantity: "40" }] }));
  }
  const pat = async (name: string, mrn: string) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    return (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                             marital_status, registered_branch_id, created_by, created_as)
       values ($1, $5, $6, '1992-04-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2, $7, 'fo_cashier') returning id`,
      [t, b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), mrn, name, people.fo.staffId])).rows[0].id as string;
  };
  const dewi = await pat("Dewi Lestari", "RM-0000000072001");
  const ayu = await pat("Ayu Pratiwi", "RM-0000000072002");
  const visit = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [t, b1, dewi, people.fo.staffId])).rows[0].id as string;
  await as("bc", (db) => confirmSelection(db, k(), visit, { items: [{ catalogVersionId: serum.version, quantity: "1" }] }));
  // Minta Produk Lagi (0654): Ayu asked for two tubes and for one product the counter does not sell
  await h.admin.query(`insert into patient_page_requests (tenant_id, branch_id, patient_id, kind, note, items, command_key) values ($1, $2, $3, 'produk', 'Diambil sepulang kerja', $4, $5)`,
    [t, b1, ayu, JSON.stringify([{ item_id: sun.item, code: "KS-SUN", name: "Tabir Surya SPF 50", quantity: 2 }, { item_id: k(), code: "KS-LAMA", name: "Masker Lama", quantity: 1 }]), k()]);
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1, b2 }, visit, dewi, ayu, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
