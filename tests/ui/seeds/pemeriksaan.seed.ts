// HYG-AUDIT-61: in-repo seed for tests/ui/pemeriksaan.spec.ts (pnpm ui:run; not part of pnpm test).
// HYG-AUDIT-55 / W16 (0169, Permenkes 24/2022 Pasal 30(6)) copy of fixb.seed.test.ts plus "Laila Rekam Lama": a visit 3 days ago whose
// examination dr. Ayu (people.doc) signed through record_sign (test step-up seam; the second factor flag set only around the
// signing, so the spec still enrols TOTP at sign-in), then the signature moved to the day of its visit, three days ago, through the harness admin
// connection around examinations_guard, exactly as tests/clinical/records.test.ts age() does. visits.lama, patients.lama and
// specEnv LAMA_VISIT / LAMA_PATIENT name it.
// W4 fix lane B browser seed (synthetic; run by scripts/ui-run.sh): pemeriksaan-allergy.seed.test.ts plus
// - a pharmacist (people.ph) and an active stock item for Serum Cerah and Toner Lembut (the Resep flow, W4-resep "Needs another lane" 1);
// - an FO (people.fo, idle lock 120 s on /hari-ini) — the BC (people.bc) checks the 15-minute SET-35 default copy;
// - "Mira Dua Alergi": two earlier closed visits with different allergies and today's visit with an open BC draft
//   (visits.mira; the BC intake lists both prior allergies);
// - a clinic_executor login (executorUrl) for Impor Pasien stage (EXECUTOR_DATABASE_URL), owner = people.own.
// HYG-AUDIT-15 copy of the T-052 browser check seed (/data/tmp/clinic-dashboard/t052-ui/seed.test.ts) plus "Lia Banyak
// Alergi": three earlier closed visits, each with a different allergy, and today's sent intake answering Tidak ada
// alergi (all three stay cautions, 0149). Pools through the harness's testPool (no raw pg.Pool).
// T-052 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic with one WIB
// branch: a BC, two doctors, a nurse; two products. "Sari Berulang" with two earlier closed visits (the
// oldest examined by dr. Ayu with an assessment, ICD-10 and an active plan) and a sent intake today with an
// allergy and a medication; "Budi Menunggu" with an open visit and no intake; "Dewi Diperiksa" with a sent
// intake and an examination by the second doctor. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import type pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { publish } from "../../../src/modules/catalog/catalog";
import { addPlanItem, createPlan, openExam, saveExam } from "../../../src/modules/clinical/exam/exam";
import { openIntake, saveIntake, sendIntake } from "../../../src/modules/clinical/intake/intake";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { stepUpTestSeam } from "../../../src/auth/server";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { saveItem } from "../../../src/modules/inventory/stock";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-052 browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Pemeriksaan Sintetis', 'emkm')`, [t]);
  const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta') returning id`, [t])).rows[0].id as string;
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["fh", "facility_head", "dr. Kepala"], ["bc", "bc", "Nadia (BC)"], ["doc", "doctor", "dr. Ayu"], ["doc2", "doctor", "dr. Bima"], ["nur", "nurse", "Rani (Perawat)"], ["ph", "pharmacist", "apt. Sari"], ["fo", "fo_cashier", "Rina Kasir"]] as const) {
    const email = `${key}.t052@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "owner") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].role === "owner" ? undefined : b }), fn);
  // Rule 110 (0219): dr. Ayu holds a valid STR and SIP, so she may take over an examination of dr. Bima.
  for (const kind of ["str", "sip"]) {
    const id = (await h.admin.query(
      `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Penerbit Sintetis', 'dokter', $5, '2024-01-01', $6, $2) returning id`,
      [t, people.doc.staffId, kind, `${kind.toUpperCase()}-T052`, kind === "sip" ? b : null, kind === "sip" ? "2099-12-31" : null])).rows[0].id as string;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, people.own.staffId]);
  }
  const k = () => crypto.randomUUID();
  const prod = async (code: string, name: string, price: number) => {
    const v = await as("own", (db) => publish(db, { kind: "product", code }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: price }, "Produk"));
    await as("ph", (db) => saveItem(db, k(), null, { catalogItemId: v.itemId, unit: "btl", storage: "ruang", highValue: false, active: true }));
    return v.versionId;
  };
  const serum = await prod("SRM-1", "Serum Cerah", 250_000);
  const toner = await prod("TNR-1", "Toner Lembut", 100_000);
  // A treatment for the room: products of a plan are the pharmacy's and hold no room back (0473).
  const facial = await as("own", (db) => publish(db, { kind: "service", code: "FAC-1" }, {
    name: "Facial Hidrasi", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 250_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Kulit kering", consent_template: "Templat persetujuan Facial Hidrasi.", delegation: "Dokter", aftercare_text: "Hindari matahari", eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan baru"));
  if (facial.approvalId) await as("fh", (db) => db.query(`select approval_decide($1, true, null)`, [facial.approvalId]));
  let n = 0;
  const patient = async (name: string) => (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, $2, $3, '1990-01-01', 'female', 'newborn_via_guardian', 'Data sintetis', 'islam', 'Karyawan', 's1', 'kawin', $4, $5, 'fo_cashier') returning id`,
    [t, `RM-${String(++n).padStart(6, "0")}`, name, b, people.bc.staffId])).rows[0].id as string;
  const visit = async (p: string, ago = 0) => (await h.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now() - make_interval(days => $5)) returning id`,
    [t, b, p, people.bc.staffId, ago])).rows[0].id as string;
  const intake = async (v: string, complaint: string, facts: { kind: string; value: string }[]) => {
    const { intakeId } = await as("bc", (db) => openIntake(db, k(), v));
    await as("bc", (db) => saveIntake(db, k(), intakeId, { complaint, facts: facts as never }));
    await as("bc", (db) => sendIntake(db, k(), intakeId));
  };
  const close = (v: string) => h.admin.query(`update visits set closed_at = checked_in_at + interval '1 hour', closed_by = checked_in_by where id = $1`, [v]);
  const sari = await patient("Sari Berulang");
  const v1 = await visit(sari, 30);
  await intake(v1, "Jerawat di dagu", [{ kind: "skincare", value: "Sabun wajah X" }]);
  const { examId: x1 } = await as("doc", (db) => openExam(db, k(), v1));
  await as("doc", (db) => saveExam(db, k(), x1, { assessment: "Akne vulgaris ringan", icd10_codes: ["L70.0"] }));
  const { planId } = await as("doc", (db) => createPlan(db, k(), x1, "Program Jerawat", "Akne vulgaris"));
  await as("doc", (db) => addPlanItem(db, k(), x1, planId, { stage: 1, catalog_version_id: serum, qty: 2 }));
  await as("doc", (db) => addPlanItem(db, k(), x1, planId, { stage: 2, catalog_version_id: toner, qty: 1 }));
  await as("doc", (db) => addPlanItem(db, k(), x1, planId, { stage: 2, catalog_version_id: facial.versionId, qty: 1 }));
  await close(v1);
  const v2 = await visit(sari, 14);
  await intake(v2, "Kontrol jerawat", [{ kind: "medication", value: "Doksisiklin" }]);
  await close(v2);
  const sariToday = await visit(sari);
  await intake(sariToday, "Muncul jerawat baru di pipi", [{ kind: "allergy", value: "Amoksisilin" }, { kind: "medication", value: "Tidak ada" }]);
  const budi = await visit(await patient("Budi Menunggu"));
  const dewi = await visit(await patient("Dewi Diperiksa"));
  await intake(dewi, "Flek di pipi", [{ kind: "note", value: "Sering terpapar matahari" }]);
  await as("doc2", (db) => openExam(db, k(), dewi));
  const lia = await patient("Lia Banyak Alergi");
  for (const [ago, allergy] of [[60, "Penisilin dan turunan beta-laktam (ruam gatal seluruh tubuh)"], [40, "Lateks sarung tangan medis"], [20, "Asam salisilat konsentrasi tinggi pada peeling kimia"]] as const) {
    const lv = await visit(lia, ago);
    await intake(lv, "Kontrol rutin", [{ kind: "allergy", value: allergy }]);
    await close(lv);
  }
  const liaToday = await visit(lia);
  await intake(liaToday, "Konsultasi bekas jerawat", [{ kind: "allergy", value: "Tidak ada alergi" }]);
  const mira = await patient("Mira Dua Alergi");
  for (const [ago, allergy] of [[50, "Sulfonamida (kotrimoksazol), sesak napas"], [25, "Lateks sarung tangan medis"]] as const) {
    const mv = await visit(mira, ago);
    await intake(mv, "Kontrol rutin", [{ kind: "allergy", value: allergy }]);
    await close(mv);
  }
  const miraToday = await visit(mira);
  await as("bc", (db) => openIntake(db, k(), miraToday));
  // HYG-AUDIT-55: a record signed more than 2x24 h ago by people.doc, on the day of its visit (rule 112, 0219: one signed later has no
  // correction window at all): the visit of three days ago, signed ten minutes after it began.
  const laila = await patient("Laila Rekam Lama");
  const lama = await visit(laila, 3);
  await intake(lama, "Kontrol bekas jerawat", [{ kind: "note", value: "Tidak ada keluhan baru" }]);
  const { examId: xl } = await as("doc", (db) => openExam(db, k(), lama));
  await as("doc", (db) => saveExam(db, k(), xl, { assessment: "Bekas jerawat atrofik ringan", icd10_codes: ["L70.0"], plan_note: "Kontrol satu bulan" }));
  await h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [people.doc.acc]);
  try {
    await as("doc", (db) => signRecord(db, k(), xl, stepUpTestSeam()));
  } finally {
    await h.admin.query(`update auth_user set two_factor_enabled = false where id = $1`, [people.doc.acc]);
  }
  await close(lama);
  await h.admin.query(`alter table examinations disable trigger examinations_guard`);
  try {
    await h.admin.query(`update examinations e set signed_at = v.checked_in_at + interval '10 minutes', signed_late = false from visits v where e.id = $1 and v.id = $2`, [xl, lama]);
  } finally {
    await h.admin.query(`alter table examinations enable always trigger examinations_guard`);
  }
  const executorUrl = h.urlAs(await h.createLoginRole("", ["clinic_executor"]));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branch: b, visits: { sari: sariToday, budi, dewi, lia: liaToday, mira: miraToday, lama }, patients: { lama: laila },
    specEnv: { LAMA_VISIT: lama, LAMA_PATIENT: laila }, authUrl, appUrl, executorUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
