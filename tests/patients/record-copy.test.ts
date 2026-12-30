// HYG-AUDIT-22 review F3/F4/F5: the patient record copy (PR-49) carries the PMK 24/2022 Pasal 26(6) minimum content —
// identity, examination results, diagnosis, treatment/procedures and prescriptions, plan, and the health worker's name
// and signature attestation (role, SIP, signed time, version, content hash; Pasal 31: no image) — in the branch's time
// zone; the copy roles follow 07 (doctor, records officer, facility head; front office refused); every render is audited.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { publish } from "../../src/modules/catalog/catalog";
import { addPlanItem, createPlan, openExam, saveExam } from "../../src/modules/clinical/exam/exam";
import { addRecordAddendum, copyLines, requestRecordCopy, signRecord } from "../../src/modules/clinical/records/records";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { setStaffName } from "../../src/modules/org/staff/staff";
import { signNote } from "../../src/modules/treatment/record";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const key = () => crypto.randomUUID();
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Salinan Sintetis', 'emkm')`, [tenantId]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'S1', 'Cabang Makassar', 'Asia/Makassar') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`sln${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `dr. Salinan ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, staffId, tenantId: t.tenantId, role, branch: t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);

let A: T;
let DOC: P; let RO: P; let FH: P; let FO: P; let NUR: P;
let patientId: string;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  DOC = await person(A, "doctor"); RO = await person(A, "records_officer"); FH = await person(A, "facility_head"); FO = await person(A, "fo_cashier"); NUR = await person(A, "nurse");
  patientId = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-000001', 'Rina Salinan', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`,
    [A.tenantId, A.b1, FO.staffId],
  )).rows[0].id as string;
  // A verified SIP for the doctor at this branch (the credential workflow is tested in tests/org/credentials).
  await h.admin.query(`alter table staff_credentials disable trigger user`);
  try {
    await h.admin.query(
      `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, state, recorded_by, decided_by, decided_at)
       values ($1, $2, 'sip', '503/SIP-DU/0042/2026', 'DPMPTSP Kota Makassar', 'dokter', $3, '2020-01-01', '2099-12-31', 'verified', $4, $5, now())`,
      [A.tenantId, DOC.staffId, A.b1, RO.staffId, FH.staffId],
    );
  } finally {
    await h.admin.query(`alter table staff_credentials enable trigger user`);
  }
  const visit = (await h.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now() - interval '1 day') returning id`,
    [A.tenantId, A.b1, patientId, FO.staffId],
  )).rows[0].id as string;
  const { examId } = await as(DOC, (db) => openExam(db, key(), visit));
  await as(DOC, (db) => saveExam(db, key(), examId, {
    subjective: "Jerawat di dagu", objective: "Papul eritem di dagu", assessment: "Akne vulgaris ringan", plan_note: "Kontrol dua minggu", icd10_codes: ["L70.0"], vitals: { nadi: 80 },
  }));
  await as(DOC, (db) => signRecord(db, key(), examId, stepUpForTests()));
}, 300_000);
afterAll(async () => {
  await owner?.end();
  await app?.end();
  await h?.close();
});

describe("Salinan Rekam Medis content (PMK 24/2022 Pasal 26(6))", () => {
  it("the database copy carries every required part, the signature attestation and the branch time zone; each render is audited", async () => {
    const out = await as(RO, async (db) => {
      const r = await requestRecordCopy(db, key(), patientId, "Permintaan pasien");
      const data = (await db.query(`select record_copy_data($1) as r`, [r.requestId])).rows[0].r;
      return { r, data };
    });
    const rec = out.data.records[0];
    expect(rec).toMatchObject({ timezone: "Asia/Makassar", signed_as: "doctor", signer_sip: "503/SIP-DU/0042/2026", version: 1, treatments: [], prescriptions: [] });
    expect(rec.signer_name).toMatch(/^dr\. Salinan/);
    expect(rec.version_hash).toMatch(/^[0-9a-f]{64}$/);
    const pdf = out.r.pdf.toString("latin1");
    for (const part of ["Rina Salinan", "RM-000001", "Hasil pemeriksaan \\(objektif\\): Papul eritem", "Asesmen: Akne vulgaris ringan", "Diagnosis \\(ICD-10\\): L70.0",
      "Tindakan: -", "Pengobatan \\(resep\\): -", "Rencana: Kontrol dua minggu", "Ditandatangani secara elektronik oleh dr. Salinan", "SIP 503/SIP-DU/0042/2026", "WITA", "versi 1", "sidik isi "]) {
      expect(pdf, part).toContain(part);
    }
    // F5: the request and each render (the module renders once, the test once more) are audited, content-free.
    const audit = (await h.admin.query(`select reason_code, reason from audit_events where object_id = $1 order by seq`, [out.r.requestId])).rows;
    expect(audit).toEqual([{ reason_code: "record_copy_produced", reason: null }, { reason_code: "record_copy_rendered", reason: null }, { reason_code: "record_copy_rendered", reason: null }]);
  });

  it("the renderer prints treatments and prescriptions when present (every section, one line each)", () => {
    const lines = copyLines({
      request_id: "00000000-0000-0000-0000-000000000001", requested_at: "2026-12-01T03:00:00Z", clinic: "PT Klinik", timezone: "Asia/Jayapura",
      patient: { name: "Ani", mrn: "RM-000009", birth_date: "1990-01-01" },
      records: [{
        checked_in_at: "2026-11-30T23:30:00Z", branch_name: "Jayapura", timezone: "Asia/Jayapura", author_name: "dr. A", signed_at: "2026-12-01T01:00:00Z", signed_as: "doctor",
        signer_name: "dr. A", signer_sip: null, version: 2, version_at: "2026-12-02T01:00:00Z", version_hash: "ab".repeat(32),
        content: { subjective: "S", objective: "O", assessment: "A", plan_note: "P", template_key: null, template_values: {}, vitals: {}, icd10_codes: ["L70.0"] },
        treatments: [{ name: "Chemical peeling", outcome: "completed", finished_at: "2026-12-01T02:00:00Z", performer: "Perawat B" }],
        prescriptions: [{ name: "Krim Tretinoin 0,025%", quantity: "1", signa: "Oles tipis malam hari", external_use: true }],
      }],
    }).map((l) => l.text);
    const text = lines.join("\n");
    expect(text).toContain("Kunjungan 1 Desember 2026"); // 23:30 UTC is 1 December in Jayapura (WIT)
    expect(text).toContain("Tindakan: Chemical peeling (selesai, 1 Desember 2026, oleh Perawat B)");
    expect(text).toContain("Pengobatan (resep): Krim Tretinoin 0,025% 1, Oles tipis malam hari (obat luar)");
    expect(text).toMatch(/Ditandatangani secara elektronik oleh dr\. A, Dokter, pada 1 Desember 2026.* WIT - versi 2 \(koreksi .* WIT\), sidik isi abababababababab/);
    expect(text).not.toContain("SIP");
  });

  it("copy roles follow 07: doctor, records officer and facility head; front office and nurse are refused", async () => {
    for (const p of [DOC, RO, FH]) expect(await code(as(p, (db) => requestRecordCopy(db, key(), patientId, "Permintaan pasien"))), p.role).toBe("ok");
    for (const p of [FO, NUR]) expect(await code(as(p, (db) => requestRecordCopy(db, key(), patientId, "Permintaan pasien"))), p.role).toBe("ERR_FORBIDDEN");
  });

  it("0665: signed record copy keeps author, signer, performer, treatment note and addendum names of that day; new signature uses new name", async () => {
    // Owner without a branch assignment (Level 2).
    const ownAcc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('O', $1, true) returning id`, [`own${++n}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId: ownId } = await createMembership(owner, { tenantId: A.tenantId, accountId: ownAcc, displayName: "Owner Salinan" });
    await assignRole(h.admin, { tenantId: A.tenantId, staffId: ownId, role: "owner" });
    const OWN: P = { acc: ownAcc, staffId: ownId, tenantId: A.tenantId, role: "owner" };

    const docOld = await person(A, "doctor");
    const nurOld = await person(A, "nurse");
    const docBefore = (await h.admin.query(`select display_name from staff where id = $1`, [docOld.staffId])).rows[0].display_name as string;
    const nurBefore = (await h.admin.query(`select display_name from staff where id = $1`, [nurOld.staffId])).rows[0].display_name as string;

    const svc = await as(OWN, (db) => publish(db, { kind: "service", code: `SLN-${++n}` }, {
      name: "Facial Salinan", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 200_000, category: "facial",
      prep_min: 5, treatment_min: 20, buffer_min: 5, indications: "Indikasi", consent_template: "Persetujuan.", delegation: "Perawat", aftercare_text: "Perawatan",
      eligibility: [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "performs" }],
    } as never, "Layanan uji salinan"));
    if (svc.approvalId) await as(FH, (db) => db.query(`select approval_decide($1, true, null)`, [svc.approvalId]));

    const pid = (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-000099', 'Sari Nama Tetap', '1991-02-02', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`,
      [A.tenantId, A.b1, FO.staffId],
    )).rows[0].id as string;
    const v1 = (await h.admin.query(
      `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now() - interval '2 hours') returning id`,
      [A.tenantId, A.b1, pid, FO.staffId],
    )).rows[0].id as string;
    const { examId } = await as(docOld, (db) => openExam(db, key(), v1));
    const { planId } = await as(docOld, (db) => createPlan(db, key(), examId, "Program Uji", "Kondisi uji"));
    const { itemId } = await as(docOld, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: svc.versionId, qty: 1 }));
    await as(docOld, (db) => saveExam(db, key(), examId, { subjective: "Keluhan awal", objective: "Objektif awal", assessment: "Asesmen awal", plan_note: "Rencana awal", icd10_codes: ["L70.0"] }));
    await as(docOld, (db) => signRecord(db, key(), examId, stepUpForTests()));
    await as(docOld, (db) => addRecordAddendum(db, key(), examId, "Tambahan catatan dokter", "Melengkapi catatan", stepUpForTests()));
    const execId = (await h.admin.query(
      `insert into treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id, identity_confirmed, state, started_by, started_as, start_command_key)
       values ($1, $2, $3, $4, $5, true, 'started', $5, 'nurse', $6) returning id`,
      [A.tenantId, A.b1, v1, itemId, nurOld.staffId, key()],
    )).rows[0].id as string;
    await h.admin.query(
      `update treatment_executions set state = 'finished', finished_at = clock_timestamp(), finished_by = $2, finished_as = 'nurse', finish_command_key = $3, outcome = 'completed' where id = $1`,
      [execId, nurOld.staffId, key()],
    );
    await as(nurOld, (db) => signNote(db, key(), execId, "Tindakan selesai tanpa keluhan", stepUpForTests()));

    const beforeCopy = await as(RO, async (db) => {
      const r = await requestRecordCopy(db, key(), pid, "Permintaan pasien sebelum koreksi");
      const data = (await db.query(`select record_copy_data($1) as r`, [r.requestId])).rows[0].r;
      return { requestId: r.requestId, data, lines: copyLines(data).map((l) => l.text) };
    });

    await as(OWN, (db) => setStaffName(db, docOld.staffId, { seen: docBefore, name: "dr. Nama Baru Salinan", reason: "Perbaikan nama dokter" }));
    await as(OWN, (db) => setStaffName(db, nurOld.staffId, { seen: nurBefore, name: "Ns. Nama Baru Perawat", reason: "Perbaikan nama perawat" }));

    const afterData = await as(RO, async (db) => (await db.query(`select record_copy_data($1) as r`, [beforeCopy.requestId])).rows[0].r);
    const rec = afterData.records[0];
    expect(rec.author_name).toBe(docBefore);
    expect(rec.signer_name).toBe(docBefore);
    expect(rec.treatments[0].performer).toBe(nurBefore);
    expect(rec.treatments[0].notes[0].signed_by).toBe(nurBefore);
    expect(rec.addenda[0].author_name).toBe(docBefore);
    expect(copyLines(afterData).map((l) => l.text)).toEqual(beforeCopy.lines);

    // A second record signed after the correction carries the new name.
    await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v1]);
    const v2 = (await h.admin.query(
      `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now()) returning id`,
      [A.tenantId, A.b1, pid, FO.staffId],
    )).rows[0].id as string;
    const { examId: exam2 } = await as(docOld, (db) => openExam(db, key(), v2));
    await as(docOld, (db) => saveExam(db, key(), exam2, { subjective: "Kunjungan dua", objective: "Membaik", assessment: "Stabil", plan_note: "Lanjut", icd10_codes: ["L70.0"] }));
    await as(docOld, (db) => signRecord(db, key(), exam2, stepUpForTests()));
    const latest = await as(RO, async (db) => {
      const r = await requestRecordCopy(db, key(), pid, "Permintaan pasien setelah koreksi");
      return (await db.query(`select record_copy_data($1) as r`, [r.requestId])).rows[0].r;
    });
    expect(latest.records[0].signer_name).toBe(docBefore);
    expect(latest.records[1].author_name).toBe("dr. Nama Baru Salinan");
    expect(latest.records[1].signer_name).toBe("dr. Nama Baru Salinan");
  });
});
