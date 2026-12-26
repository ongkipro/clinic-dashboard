// HYG-AUDIT-61: in-repo seed for tests/ui/pasien-360.spec.ts, struk-print.spec.ts and coarse-pointer.spec.ts (pnpm ui:run; not part of pnpm test).
// Wave 18 (HYG-AUDIT-28, lane W18-patients) copy of pasien-w17: adds "Nur Daring", an online_pending patient as public booking leaves
// one (created_as patient_online, no created_by, the fixed no_identity_reason), for the Lengkapi NIK flow; specEnv NIK_PENDING_ID
// and NIK_COMPLETE (synthetic 3171019700000031, added to NIK_ALL). The w17 header follows.
// Wave 17 (HYG-AUDIT-57/59, lane w17-nik) copy of the wave-6 q6 seed, extended: records officer and facility head accounts; three
// NIK patients registered through registerPatient under the server's KEK (KEK_FILE from env.sh; synthetic NIKs 317101970000000x):
// "Dewi Koreksi" (fresh, inside 2x24 h), "Sari Terdaftar" (holds the NIK the duplicate flow types) and "Lia Lama" (registration
// backdated 50 h through the harness admin, triggers off for that statement only); one late record correction approval as the code
// before 0169 left it (pending, with its correction row on Rina Profil's signed record) for Persetujuan.
// Wave 6 (HYG-AUDIT-34/35/36) browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic, one WIB
// branch: owner, FO/cashier, doctor. "Rina Profil" with a closed visit and a signed record (dr. Ayu), and a counter tagihan paid
// by manual QRIS (reference 412345678901) so its receipt exists. Writes $UI_OUT/seed.json (with specEnv PATIENT_ID / STRUK_PATH)
// and $UI_OUT/credentials.json in the demo-credentials shape (HYG-AUDIT-70: specEnv EXAM_PATH = the signed visit, for coarse-pointer) ({ accounts: [{ role, email, password }] }) for pasien-360 and
// struk-print. Pools through the harness's testPool (no raw pg.Pool).
import { writeFileSync } from "node:fs";
import type pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { publish } from "../../../src/modules/catalog/catalog";
import { openExam, saveExam } from "../../../src/modules/clinical/exam/exam";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../../src/modules/cashier/kasir/kasir";
import { saveItem } from "../../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { normaliseIdentity, registerPatient, sealIdentity } from "../../../src/modules/patients/patients";
import { stepUpForTests } from "../../support/step-up";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the wave-6 browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Profil Sintetis', 'emkm')`, [t]);
  const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta', 'Jl. Kemang Raya 1') returning id`, [t])).rows[0].id as string;
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["fo", "fo_cashier", "Rina Kasir"], ["doc", "doctor", "dr. Ayu"], ["ph", "pharmacist", "apt. Sari"], ["ro", "records_officer", "Rudi Rekam Medis"], ["fh", "facility_head", "dr. Hana PJ"], ["cs", "central_cs", "CS Pusat"]] as const) {
    const email = `${key}.w17@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "owner" && role !== "central_cs") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].role === "owner" ? undefined : b }), fn);
  const k = () => crypto.randomUUID();
  const patient = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-000001', 'Rina Profil', '1990-01-01', 'female', 'newborn_via_guardian', 'Data sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`,
    [t, b, people.fo.staffId])).rows[0].id as string;
  const visit = (await h.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now() - interval '3 days') returning id`,
    [t, b, patient, people.fo.staffId])).rows[0].id as string;
  const { examId } = await as("doc", (db) => openExam(db, k(), visit));
  await as("doc", (db) => saveExam(db, k(), examId, {
    subjective: "Jerawat di dagu", objective: "Papul di dagu", assessment: "Akne vulgaris ringan", plan_note: "Kontrol dua minggu", icd10_codes: ["L70.0"], vitals: {},
  } as never));
  // Signing needs an enrolled second factor; the account signs in to the browser without one, so it is on only for the signature.
  await h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [people.doc.acc]);
  await as("doc", (db) => signRecord(db, k(), examId, stepUpForTests()));
  await h.admin.query(`update auth_user set two_factor_enabled = false where id = $1`, [people.doc.acc]);
  await h.admin.query(`update visits set closed_at = checked_in_at + interval '1 hour', closed_by = checked_in_by where id = $1`, [visit]);
  // A counter tagihan (Serum Rp333.000) paid by manual QRIS: the receipt for struk-print.
  const serum = (await as("own", (db) => publish(db, { kind: "product", code: "KS-SRM" }, { name: "Serum Vitamin C", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 333_000 } as never, "Produk"))).itemId;
  await as("ph", (db) => saveItem(db, k(), null, { catalogItemId: serum, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  const { invoiceId } = await as("fo", (db) => openKasirInvoice(db, k(), { counter: true }));
  await as("fo", (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: serum, quantity: 1 }]));
  const paid = await as("fo", (db) => receivePayment(db, k(), invoiceId, [{ method: "qris_manual", amount: 333_000, details: { reference: "412345678901" } }]));
  // W17: NIK patients (synthetic NIKs), registered by FO through the real writer so the sealed value and the index use the server's keys.
  const NIK = { fresh: "3171019700000001", taken: "3171019700000002", late: "3171019700000003", fixed: "3171019700000011", lateRo: "3171019700000013", lateFh: "3171019700000023", complete: "3171019700000031" };
  const reg = (name: string, nik: string, phone: string) => as("fo", async (db) => {
    const sealed = await sealIdentity(db, t, "nik", normaliseIdentity("nik", nik)!);
    const r = await registerPatient(db, { full_name: name, birth_date: "1992-04-05", sex: "female", phone, identity_type: "nik", religion: "islam",
      occupation: "Karyawan", education: "s1", marital_status: "kawin" }, sealed, "new");
    if (!r.ok) throw new Error(`registration failed: ${r.code}`);
    return r.patientId;
  });
  // Rina Profil took RM-000001 by hand: the gap-free counter starts after it (else the first registration collides on the MRN).
  await h.admin.query(`insert into patient_mrn_counters (tenant_id, last_seq) values ($1, 1)`, [t]);
  const fresh = await reg("Dewi Koreksi", NIK.fresh, "081277700001");
  await reg("Sari Terdaftar", NIK.taken, "081277700002");
  const late = await reg("Lia Lama", NIK.late, "081277700003");
  // W18: an online-booking patient without a number (as 0137 public_booking_verify writes it).
  const pending = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-000090', 'Nur Daring', '1995-06-07', 'female', 'online_pending', 'Pendaftaran awal booking online, lengkapi identitas di Front Office', 'islam', 'Karyawan', 's1', 'kawin', $2, null, 'patient_online') returning id`,
    [t, b])).rows[0].id as string;
  await h.admin.query(`alter table patients disable trigger patients_guard`);
  try {
    await h.admin.query(`update patients set created_at = created_at - interval '50 hours' where id = $1`, [late]);
  } finally {
    await h.admin.query(`alter table patients enable always trigger patients_guard`);
  }
  // A late record correction requested before 0169 (record_correct no longer opens one): the approval and its pending row.
  const corrId = crypto.randomUUID();
  const lateApproval = (await h.admin.query(
    `insert into approvals (tenant_id, branch_id, type, subject_kind, subject_id, state, requested_by, requested_as, request_reason)
     values ($1, $2, 'record_late_correction', 'record_correction', $3, 'pending', $4, 'doctor', 'Kode diagnosis keliru') returning id`,
    [t, b, corrId, people.doc.staffId])).rows[0].id as string;
  await h.admin.query(
    `insert into record_corrections (id, tenant_id, branch_id, examination_id, delta, reason, approval_id, requested_by, requested_as)
     values ($1, $2, $3, $4, $5::jsonb, 'Kode diagnosis keliru', $6, $7, 'doctor')`,
    [corrId, t, b, examId, JSON.stringify({ icd10_codes: ["L70.1"] }), lateApproval, people.doc.staffId]);
  await ownerPool.end();
  writeFileSync(`${out}/credentials.json`, JSON.stringify({ accounts: Object.values(people).map((p) => ({ role: p.role, email: p.email, password })) }));
  writeFileSync(`${out}/seed.json`, JSON.stringify({
    password, people, tenantId: t, branch: b, patient, visit, examId, invoiceId, receiptId: paid.receipt_id, authUrl, appUrl, db: h.dbName,
    specEnv: { NIK_PENDING_ID: pending, NIK_COMPLETE: NIK.complete, NIK_FRESH_ID: fresh, NIK_LATE_ID: late, NIK_TAKEN: NIK.taken, NIK_FIXED: NIK.fixed, NIK_LATE_RO: NIK.lateRo, NIK_LATE_FH: NIK.lateFh,
      NIK_ALL: Object.values(NIK).join(","), LATE_APPROVAL_ID: lateApproval, PATIENT_ID: patient, STRUK_PATH: `/kasir/struk/${paid.receipt_id}`, EXAM_PATH: `/pemeriksaan/${visit}`, DEMO_CREDENTIALS_FILE: `${out}/credentials.json` },
  }));
  await pool.end();
  await appPool.end();
});
