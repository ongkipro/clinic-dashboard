// HYG-AUDIT-61: in-repo seed for tests/ui/apotek.spec.ts (pnpm ui:run; not part of pnpm test).
// Wave 10 copy of /data/tmp/clinic-dashboard/t065-ui/seed.test.ts: signing now verifies a real step-up, so the seed uses stepUpForTests().
import { queuedBeforeGate } from "../../support/product-gate";
import { stepUpForTests } from "../../support/step-up";
import { openExam } from "../../../src/modules/clinical/exam/exam";
// T-065 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic, one branch: a
// pharmacist, a second pharmacist (materials reviewer), a doctor (TOTP enrolled, signs the prescription), a BC, a
// facility head, an owner and FO. A laser with a two-row recipe (row 0 mapped to gel, row 1 unmapped), a facial
// without a recipe, a serum and an external-use cream in the apotek depot, a ruang depot. Visits today: (a) Ayu —
// confirmed selection: the laser and a serum; (b) Bunga — a signed prescription for the cream (external use) and a
// draft one (unsigned); (c) Citra — a serum selection with payment in progress (blocked). Writes $UI_OUT/seed.json.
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
import { addPrescriptionItem, confirmSelection, createPrescription, mapRecipe, signPrescription } from "../../../src/modules/pharmacy/pharmacy";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-065 browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Apotek Sintetis', 'emkm')`, [t]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta') returning id`, [t])).rows[0].id as string;
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["fh", "facility_head", "Dr. Penanggung Jawab"], ["doc", "doctor", "dr. Maya"],
    ["ph", "pharmacist", "Sari Apoteker"], ["ph2", "pharmacist", "Rudi Apoteker"], ["bc", "bc", "Nina BC"], ["fo", "fo_cashier", "Lina Front Office"]] as const) {
    const email = `${key}.t065@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "owner") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b1 });
    people[key] = { email, staffId, acc: u.id, role };
  }
  await h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [people.doc.acc]); // prescription_sign
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].role === "owner" ? undefined : b1 }), fn);
  const k = () => crypto.randomUUID();
  const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  const svc = async (c: string, name: string, formula: unknown[]) => {
    const v = await as("own", (db) => publish(db, { kind: "service", code: c }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 900_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: `Templat ${name}.`, delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
      material_formula: formula,
    } as never, "Layanan baru"));
    if (v.approvalId) await as("fh", (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    if (v.materialsApprovalId) await as("ph2", (db) => db.query(`select approval_decide($1, true, null)`, [v.materialsApprovalId]));
    return v.versionId;
  };
  const laser = await svc("UI-LSR", "Laser Peremajaan", [{ material: "Gel pendingin", qty: 5, unit: "ml" }, { material: "Kasa steril", qty: 2, unit: "lembar" }]);
  const prod = async (c: string, name: string, unit: string) => {
    const v = await as("own", (db) => publish(db, { kind: "product", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 150_000 } as never, "Produk"));
    const item = (await as("ph", (db) => saveItem(db, k(), null, { catalogItemId: v.itemId, unit, storage: "ruang", highValue: false, active: true }))).itemId;
    return { version: v.versionId, item };
  };
  const serum = await prod("UI-SRM", "Serum Vitamin C", "btl");
  const cream = await prod("UI-CRM", "Krim Hidrokortison", "tube");
  const mat = async (c: string, name: string, unit: string) => {
    const cat = (await as("own", (db) => publish(db, { kind: "material", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
    return (await as("ph", (db) => saveItem(db, k(), null, { catalogItemId: cat, unit, storage: "ruang", highValue: false, active: true }))).itemId;
  };
  const gel = await mat("UI-GEL", "Gel Pendingin", "ml");
  const gauze = await mat("UI-KSA", "Kasa Steril", "lembar");
  const gudang = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [b1])).rows[0].id as string;
  const apotek = (await as("ph", (db) => createDepot(db, k(), { branchId: null, name: "Apotek Utama", kind: "apotek" }))).depotId;
  const room = (await h.admin.query(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Ruang Laser', 'treatment') returning id`, [t, b1])).rows[0].id as string;
  await as("ph", (db) => createDepot(db, k(), { branchId: null, name: "Depot Ruang Laser", kind: "ruang", roomId: room }));
  const recv = (item: string, no: string, exp: number, q: string) => as("ph", (db) => receiveStock(db, k(), null, { itemId: item, batchNo: no, expiry: day(exp), quantity: q, reason: "stok_awal" }));
  await recv(gel, "GEL-1", 300, "500");
  await recv(gauze, "KSA-1", 300, "200");
  const sA = (await recv(serum.item, "SRM-A", 45, "4")).batchId;
  const sB = (await recv(serum.item, "SRM-B", 200, "30")).batchId;
  const c1 = (await recv(cream.item, "CRM-1", 200, "10")).batchId;
  await as("ph", (db) => transferBetweenDepots(db, k(), { fromDepotId: gudang, toDepotId: apotek, lines: [{ batchId: sA, quantity: "4" }, { batchId: sB, quantity: "30" }, { batchId: c1, quantity: "10" }] }));
  await as("ph", (db) => mapRecipe(db, k(), laser, 0, { stockItemId: gel, quantity: "5" })); // row 1 stays unmapped (the browser maps it)
  const visit = async (name: string) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    const pid = (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1992-03-14', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $3, $6, 'fo_cashier') returning id`,
      [t, name, b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), people.fo.staffId])).rows[0].id as string;
    return (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b1, pid, people.fo.staffId])).rows[0].id as string;
  };
  const a = await visit("Ayu Lestari");
  await as("bc", (db) => confirmSelection(db, k(), a, { items: [{ catalogVersionId: laser, quantity: "1" }, { catalogVersionId: serum.version, quantity: "2" }] }));
  const b = await visit("Bunga Citra");
  await as("doc", (db) => openExam(db, k(), b)); // a prescription needs the doctor's open examination (Resep, wave 4)
  const rx = (await as("doc", (db) => createPrescription(db, k(), b))).prescriptionId;
  await as("doc", (db) => addPrescriptionItem(db, k(), rx, { catalogVersionId: cream.version, quantity: "1", signa: "Oleskan tipis 2x sehari pada area merah", externalUse: true, kfaCode: "93012345" }));
  await as("doc", (db) => signPrescription(db, k(), rx, stepUpForTests()));
  const draft = (await as("doc", (db) => createPrescription(db, k(), b))).prescriptionId;
  await as("doc", (db) => addPrescriptionItem(db, k(), draft, { catalogVersionId: serum.version, quantity: "1", externalUse: false, signa: "1x sehari pagi" }));
  const c = await visit("Citra Dewi");
  await as("fo", (db) => confirmSelection(db, k(), c, { items: [{ catalogVersionId: serum.version, quantity: "1" }] }));
  await h.admin.query(`update visits set payment = 'in_progress' where id = $1`, [c]);
  // No bill in this seed: the items are rows from before 0232 (a newer one waits for its paid bill; that way is produk-obat.spec.ts).
  await queuedBeforeGate(h.admin, (await h.admin.query(`select id from dispensings`)).rows.map((r) => r.id as string));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1 }, visits: { a, b, c }, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
