// HYG-AUDIT-61: in-repo seed for tests/ui/ruang.spec.ts (pnpm ui:run; not part of pnpm test).
// Wave 10 copy of /data/tmp/clinic-dashboard/t064-ui/seed.test.ts: signing now verifies a real step-up, so the seed uses stepUpForTests().
import { stepUpForTests } from "../../support/step-up";
// T-064 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic, one branch: a nurse, a
// doctor (credentialed; TOTP), a second doctor (credentialed), a facility head (verifier), a pharmacist, an owner and
// FO. A facial service (doctor/nurse perform), a filler (nurse only assists) and a gel material in a treatment room
// with its ruang depot. Visits today: (a) ready (signed exam, consent, paid) with an issued gel request; (b) ready for the
// stops, its facial with an issued gel request too (HYG-AUDIT-96: the patient stop is sent through a material deviation refusal);
// (c) unsigned exam (blocked). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../../src/modules/cashier/kasir/kasir";
import { publish } from "../../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam, type SafetyAnswers, saveAnswers } from "../../../src/modules/clinical/exam/exam";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { createDepot } from "../../../src/modules/inventory/depots/depots";
import { issueMaterials, requestMaterials } from "../../../src/modules/inventory/materials/materials";
import { receiveStock, saveItem } from "../../../src/modules/inventory/stock";
import { confirmSelection } from "../../../src/modules/pharmacy/pharmacy";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { recordDeviceLines } from "../../../src/modules/safety/delegation";
import { finishTreatment, startTreatment } from "../../../src/modules/treatment/treatment";
import { addSpot, recordSpot } from "../../../src/modules/treatment/test-spots";
import { createHarness, testPool } from "../../rls/harness";
import { png } from "../../support/png";

it("seeds the T-064 browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Ruang Sintetis', 'emkm')`, [t]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta') returning id`, [t])).rows[0].id as string;
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["fh", "facility_head", "Dr. Penanggung Jawab"], ["doc", "doctor", "dr. Maya"], ["doc2", "doctor", "dr. Bima"],
    ["nur", "nurse", "Ners Dita"], ["ph", "pharmacist", "Sari Apoteker"], ["fo", "fo_cashier", "Lina Front Office"]] as const) {
    const email = `${key}.t064@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "owner") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b1 });
    people[key] = { email, staffId, acc: u.id, role };
  }
  // The signing doctor needs an enrolled factor (record_sign); the browser run signs in as doc2, who enrols there.
  await h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [people.doc.acc]);
  for (const [key, profession] of [["doc", "dokter"], ["doc2", "dokter"], ["nur", "perawat"]] as const) {
    for (const [kind, br] of [["str", null], [profession === "dokter" ? "sip" : "sipp", b1]] as const) {
      const id = (await h.admin.query(
        `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
         values ($1, $2, $3, $4, 'Konsil Kesehatan', $5, $6, '2024-01-01', $7, $8) returning id`,
        [t, people[key].staffId, kind, `UI-${key}-${kind}`, profession, br, br ? "2099-12-31" : null, people.own.staffId])).rows[0].id as string;
      await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, people.fh.staffId]);
    }
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].role === "owner" ? undefined : b1 }), fn);
  const k = () => crypto.randomUUID();
  const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  const svc = async (c: string, name: string, category: string, eligibility: unknown[]) => {
    const v = await as("own", (db) => publish(db, { kind: "service", code: c }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category, prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: `Templat persetujuan ${name}.`, delegation: "Dokter", aftercare_text: "Perawatan", eligibility,
    } as never, "Layanan baru"));
    if (v.approvalId) await as("fh", (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    return v.versionId;
  };
  const facial = await svc("UI-FAC", "Facial Hidrasi", "facial", [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "performs" }]);
  const filler = await svc("UI-FIL", "Filler Bibir", "filler", [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "assists" }]);
  // ENG-03, ENG-05: a laser the nurse may do, with last month's session on the same machine.
  const laser = await svc("UI-LAS", "Laser Rambut", "laser_non_ablative", [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "supervised" }]);
  const diode = (await h.admin.query(`insert into branch_devices (tenant_id, branch_id, device_type, label) values ($1, $2, 'laser', 'Diode 1') returning id`, [t, b1])).rows[0].id as string;
  const gelCat = (await as("own", (db) => publish(db, { kind: "material", code: "UI-GEL" }, { name: "Gel Pendingin", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
  const gel = (await as("ph", (db) => saveItem(db, k(), null, { catalogItemId: gelCat, unit: "ml", storage: "ruang", highValue: false, active: true }))).itemId;
  const room = (await h.admin.query(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Ruang Tindakan 1', 'treatment') returning id`, [t, b1])).rows[0].id as string;
  const depot = (await as("ph", (db) => createDepot(db, k(), { branchId: null, name: "Depot Ruang 1", kind: "ruang", roomId: room }))).depotId;
  const gudang = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [b1])).rows[0].id as string;
  await as("ph", (db) => receiveStock(db, k(), null, { itemId: gel, batchNo: "GEL-1", expiry: day(200), quantity: "500", reason: "stok_awal" }));
  const visit = async (name: string, items: string[], sign: boolean, o: { pid?: string; told?: SafetyAnswers } = {}) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    const pid = o.pid ?? (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1992-03-14', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $3, $6, 'fo_cashier') returning id`,
      [t, name, b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), people.fo.staffId])).rows[0].id as string;
    const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b1, pid, people.fo.staffId])).rows[0].id as string;
    const { examId } = await as("doc", (db) => openExam(db, k(), v));
    if (o.told) await as("doc", (db) => saveAnswers(db, k(), examId, o.told!));
    const { planId } = await as("doc", (db) => createPlan(db, k(), examId, "Program Kulit", "Kondisi uji"));
    const ids: string[] = [];
    for (const ver of items) ids.push((await as("doc", (db) => addPlanItem(db, k(), examId, planId, { stage: 1, catalog_version_id: ver, qty: 1 }))).itemId);
    if (sign) {
      await as("doc", (db) => signRecord(db, k(), examId, stepUpForTests()));
      const tx = await as("doc", (db) => consentText(db, v, planId));
      await as("doc", (db) => captureConsent(db, k(), { visitId: v, planId, signer: "patient", expectedHash: tx.content_hash, signature: png() }));
      // A treatment starts once the patient's choice is billed and paid (ruang/record-text.ts withChoice).
      await as("fo", (db) => confirmSelection(db, k(), v, { items: ids.map((planItemId) => ({ planItemId })) }));
      const { invoiceId } = await as("fo", (db) => openKasirInvoice(db, k(), { patientId: pid, visitId: v }));
      const lines = (await h.admin.query(`select item_id from catalog_versions where id = any($1)`, [items])).rows as { item_id: string }[];
      await as("fo", (db) => issueKasirInvoice(db, k(), invoiceId, lines.map((l) => ({ itemId: l.item_id, quantity: 1 }))));
      const amount = 500_000 * items.length;
      await as("fo", (db) => receivePayment(db, k(), invoiceId, [{ method: "cash", amount, cashTendered: amount }]));
    }
    return { v, items: ids, pid };
  };
  const a = await visit("Ayu Lestari", [facial], true);
  const req = (await as("nur", (db) => requestMaterials(db, k(), { visitId: a.v, roomDepotId: depot, planItemId: a.items[0], lines: [{ itemId: gel, quantity: "10" }] }))).requestId;
  await as("ph", (db) => issueMaterials(db, k(), req, { fromDepotId: gudang }));
  const b = await visit("Bunga Citra", [facial, filler], true);
  // HYG-AUDIT-96: 5 ml of gel issued for b's facial, so its Selesai Tindakan has a material line (Ada penyimpangan bahan).
  const reqB = (await as("nur", (db) => requestMaterials(db, k(), { visitId: b.v, roomDepotId: depot, planItemId: b.items[0], lines: [{ itemId: gel, quantity: "5" }] }))).requestId;
  await as("ph", (db) => issueMaterials(db, k(), reqB, { fromDepotId: gudang }));
  const c = await visit("Citra Dewi", [facial], false);
  const before = await visit("Dina Permata", [laser], true);
  const { executionId } = await as("nur", (db) => startTreatment(db, k(), before.v, { planItemId: before.items[0], performerId: people.nur.staffId, supervisorId: people.doc.staffId, identityConfirmed: true }));
  await as("nur", (db) => recordDeviceLines(db, k(), executionId, diode, [{ area: "Ketiak kanan", fields: { panjang_gelombang: "810", energi: "14", spot: "12", tembakan: "180" } }, { area: "Ketiak kiri", fields: { panjang_gelombang: "810", energi: "14", spot: "12", tembakan: "175" } }]));
  await as("nur", (db) => finishTreatment(db, k(), executionId, { outcome: "completed" } as never));
  await h.admin.query(`update visits set closed_at = clock_timestamp(), closed_by = $2 where id = $1`, [before.v, people.fo.staffId]);
  const e = await visit("Dina Permata", [laser], true, { pid: before.pid, told: { sunburn: { a: "yes", note: "Kamis, di pantai" }, thick_scar: { a: "no" }, cold_sore: { a: "unknown" }, blood_thinner: { a: "yes", note: "aspirin" } } });
  const { spotId } = await as("nur", (db) => addSpot(db, k(), e.v, { versionId: laser, deviceId: diode, area: "Lengan", fields: { panjang_gelombang: "810", energi: "12" }, lookOn: day(3) }));
  await as("nur", (db) => recordSpot(db, k(), spotId, { result: "safe" }));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1 }, visits: { a: a.v, b: b.v, c: c.v, e: e.v, before: before.v }, request: req, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
