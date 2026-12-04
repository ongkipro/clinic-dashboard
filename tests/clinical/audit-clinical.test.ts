// HYG-AUDIT-2 lane r3-clinical: the readers and writers the new screens wire, end to end on a real database.
// - Structured "Tidak ada alergi" (NO_ALLERGY, 0144): not a caution on the sheet, the nurse's / pharmacist's reader
//   or the doctor's queue count; a doctor's correction that names an allergy makes it a caution again.
// - D-01 / D-03: the sheet reports the signed state with its version (the widened Sheet type); a correction within
//   48 h is version 2 with the prior version readable; after 48 h it waits for approval; another tenant's doctor
//   cannot sign or correct (not found).
// - C-01: the BC's confirmation of a plan item puts the visit in Kasir ▸ Siap ditagih; another tenant's BC cannot.
// Synthetic data on a local database (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { kasirQueue } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { addPlanItem, createPlan, examQueue, examSheet, openExam, planOptions, saveExam, verifyFact } from "../../src/modules/clinical/exam/exam";
import { NO_ALLERGY, openIntake, patientCautions, saveIntake, sendIntake } from "../../src/modules/clinical/intake/intake";
import { addRecordAddendum, correctRecord, getRecord, signRecord } from "../../src/modules/clinical/records/records";
import { createLetter, saveTemplate, signLetter } from "../../src/modules/documents/documents";
import { saveItem } from "../../src/modules/inventory/stock";
import { getTreatment } from "../../src/modules/treatment/treatment";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const STEP = stepUpForTests();

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Audit Klinis Sintetis', 'emkm')`, [tenantId]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'AK1', 'AK1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`akl${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Audit ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const wide = role === "owner";
  if (!wide) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, staffId, tenantId: t.tenantId, role, branch: wide ? undefined : t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();

async function patient(t: T, name: string): Promise<string> {
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $3,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`,
    [t.tenantId, name, t.b1],
  )).rows[0].id as string;
}
async function visit(t: T, patientId: string): Promise<string> {
  return (await h.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1)) returning id`,
    [t.tenantId, t.b1, patientId],
  )).rows[0].id as string;
}
// A visit whose BC intake states the allergy answer `allergy`, sent to the doctor, and the doctor's open examination.
async function examined(allergy: string, name: string) {
  const p = await patient(A, name);
  const v = await visit(A, p);
  const { intakeId } = await as(BC, (db) => openIntake(db, key(), v));
  await as(BC, (db) => saveIntake(db, key(), intakeId, { complaint: "Jerawat di dagu", facts: [{ kind: "allergy", value: allergy }] }));
  await as(BC, (db) => sendIntake(db, key(), intakeId));
  const { examId } = await as(DOC, (db) => openExam(db, key(), v));
  return { p, v, examId };
}

let A: T;
let B: T;
let OWN: P; let DOC: P; let BC: P; let NUR: P; let FO: P; let PH: P; let FH: P; let BDOC: P; let BBC: P;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); DOC = await person(A, "doctor"); BC = await person(A, "bc"); NUR = await person(A, "nurse");
  FO = await person(A, "fo_cashier"); PH = await person(A, "pharmacist"); FH = await person(A, "facility_head");
  BDOC = await person(B, "doctor"); BBC = await person(B, "bc");
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("structured Tidak ada alergi (0144)", () => {
  it("is not a caution on the sheet, for the nurse or in the queue count; a real allergy is", async () => {
    const none = await examined(NO_ALLERGY, "Pasien Tanpa Alergi");
    const real = await examined("Amoksisilin", "Pasien Alergi Obat");
    const sheet = await as(DOC, (db) => examSheet(db, none.v));
    expect(sheet.cautions).toEqual([]);
    // The fact itself stays on the intake for the doctor to verify.
    expect(sheet.intake?.facts.map((f) => [f.kind, f.value])).toEqual([["allergy", NO_ALLERGY]]);
    expect(await as(NUR, (db) => patientCautions(db, none.p))).toEqual([]);
    expect((await as(NUR, (db) => patientCautions(db, real.p))).map((c) => c.value)).toEqual(["Amoksisilin"]);
    const q = await as(DOC, (db) => examQueue(db, A.b1));
    expect(q.visits.find((x) => x.id === none.v)?.cautions).toBe(0);
    expect(q.visits.find((x) => x.id === real.v)?.cautions).toBe(1);
  });

  it("a doctor's correction that names an allergy makes it a caution again (clinician_verified)", async () => {
    const x = await examined(NO_ALLERGY, "Pasien Koreksi Alergi");
    const fact = (await as(DOC, (db) => examSheet(db, x.v))).intake!.facts[0];
    await as(DOC, (db) => verifyFact(db, key(), x.examId, fact.id, "corrected", "Penisilin"));
    const c = await as(NUR, (db) => patientCautions(db, x.p));
    expect(c.map((y) => [y.value, y.provenance])).toEqual([["Penisilin", "clinician_verified"]]);
    expect((await as(DOC, (db) => examQueue(db, A.b1))).visits.find((y) => y.id === x.v)?.cautions).toBe(1);
  });
});

describe("review F1: a later Tidak ada alergi never hides a recorded allergy", () => {
  it("a doctor-verified allergy stays the caution after a BC records no allergy (sheet, nurse, pharmacist, queue)", async () => {
    const p = await patient(A, "Pasien Alergi Tercatat");
    const send = async (fact: { kind: "allergy"; value: string } | { kind: "allergy"; same_as: string }) => {
      const v = await visit(A, p);
      const { intakeId } = await as(BC, (db) => openIntake(db, key(), v));
      await as(BC, (db) => saveIntake(db, key(), intakeId, { complaint: "Kontrol jerawat", facts: [fact] }));
      await as(BC, (db) => sendIntake(db, key(), intakeId));
      const { examId } = await as(DOC, (db) => openExam(db, key(), v));
      return { v, examId };
    };
    const first = await send({ kind: "allergy", value: "Penisilin" });
    const f1 = (await as(DOC, (db) => examSheet(db, first.v))).intake!.facts[0];
    await as(DOC, (db) => verifyFact(db, key(), first.examId, f1.id, "confirmed"));
    await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [first.v]);
    const second = await send({ kind: "allergy", value: NO_ALLERGY });
    const shown = (c: { value: string; provenance: string }[]) => c.map((x) => [x.value, x.provenance]);
    const want = [["Penisilin", "clinician_verified"]];
    expect(shown((await as(DOC, (db) => examSheet(db, second.v))).cautions)).toEqual(want);
    expect(shown(await as(NUR, (db) => patientCautions(db, p)))).toEqual(want);
    expect(shown(await as(PH, (db) => patientCautions(db, p)))).toEqual(want);
    expect((await as(DOC, (db) => examQueue(db, A.b1))).visits.find((x) => x.id === second.v)?.cautions).toBe(1);
  });

  it("the clinician path removes it: the doctor corrects the reviewed allergy fact to Tidak ada alergi", async () => {
    const p = await patient(A, "Pasien Alergi Dihapus Dokter");
    const v1 = await visit(A, p);
    const i1 = (await as(BC, (db) => openIntake(db, key(), v1))).intakeId;
    await as(BC, (db) => saveIntake(db, key(), i1, { complaint: "Kontrol jerawat", facts: [{ kind: "allergy", value: "Lateks" }] }));
    await as(BC, (db) => sendIntake(db, key(), i1));
    await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v1]);
    const fact = (await h.admin.query(`select id from intake_facts where intake_id = $1`, [i1])).rows[0].id as string;
    const v2 = await visit(A, p);
    const i2 = (await as(BC, (db) => openIntake(db, key(), v2))).intakeId;
    await as(BC, (db) => saveIntake(db, key(), i2, { complaint: "Kontrol jerawat", facts: [{ kind: "allergy", same_as: fact }] }));
    await as(BC, (db) => sendIntake(db, key(), i2));
    const { examId } = await as(DOC, (db) => openExam(db, key(), v2));
    expect((await as(NUR, (db) => patientCautions(db, p))).map((c) => c.value)).toEqual(["Lateks"]);
    await as(DOC, (db) => verifyFact(db, key(), examId, fact, "corrected", NO_ALLERGY));
    expect(await as(NUR, (db) => patientCautions(db, p))).toEqual([]);
  });
});

describe("review: the doctor clears an allergy recorded at an earlier visit (intake_verify, 0144)", () => {
  // Visit 1: allergy sent and verified; visit 2: BC records Tidak ada alergi (not "same as before").
  async function twoVisits(name: string) {
    const p = await patient(A, name);
    const v1 = await visit(A, p);
    const i1 = (await as(BC, (db) => openIntake(db, key(), v1))).intakeId;
    await as(BC, (db) => saveIntake(db, key(), i1, { complaint: "Kontrol jerawat", facts: [{ kind: "allergy", value: "Penisilin" }] }));
    await as(BC, (db) => sendIntake(db, key(), i1));
    const e1 = (await as(DOC, (db) => openExam(db, key(), v1))).examId;
    const fact = (await h.admin.query(`select id from intake_facts where intake_id = $1`, [i1])).rows[0].id as string;
    await as(DOC, (db) => verifyFact(db, key(), e1, fact, "confirmed"));
    await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v1]);
    const v2 = await visit(A, p);
    const i2 = (await as(BC, (db) => openIntake(db, key(), v2))).intakeId;
    await as(BC, (db) => saveIntake(db, key(), i2, { complaint: "Kontrol jerawat", facts: [{ kind: "allergy", value: NO_ALLERGY }] }));
    await as(BC, (db) => sendIntake(db, key(), i2));
    const e2 = (await as(DOC, (db) => openExam(db, key(), v2))).examId;
    return { p, v2, e2, fact };
  }

  it("verified allergy → Tidak ada alergi at visit 2 → still the caution → the doctor clears it → no caution", async () => {
    const x = await twoVisits("Pasien Alergi Lama");
    expect((await as(DOC, (db) => examSheet(db, x.v2))).cautions.map((c) => [c.fact_id, c.value])).toEqual([[x.fact, "Penisilin"]]);
    // Not part of visit 2's intake (nor reviewed), yet the doctor may decide on the fact the caution shows.
    await as(DOC, (db) => verifyFact(db, key(), x.e2, x.fact, "corrected", NO_ALLERGY));
    expect((await as(DOC, (db) => examSheet(db, x.v2))).cautions).toEqual([]);
    expect(await as(PH, (db) => patientCautions(db, x.p))).toEqual([]);
    expect((await as(DOC, (db) => examQueue(db, A.b1))).visits.find((v) => v.id === x.v2)?.cautions).toBe(0);
  });

  it("a non-doctor, another tenant and a fact the caution does not show are refused", async () => {
    const x = await twoVisits("Pasien Alergi Ditolak");
    expect(await code(as(NUR, (db) => verifyFact(db, key(), x.e2, x.fact, "corrected", NO_ALLERGY)))).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)$/);
    expect(await code(as(BC, (db) => verifyFact(db, key(), x.e2, x.fact, "corrected", NO_ALLERGY)))).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)$/);
    expect(await code(as(BDOC, (db) => verifyFact(db, key(), x.e2, x.fact, "corrected", NO_ALLERGY)))).toBe("ERR_NOT_FOUND");
    // Another patient's allergy fact is not this patient's caution.
    const other = await twoVisits("Pasien Lain");
    expect(await code(as(DOC, (db) => verifyFact(db, key(), x.e2, other.fact, "corrected", NO_ALLERGY)))).toBe("ERR_NOT_FOUND");
    expect((await as(NUR, (db) => patientCautions(db, x.p))).map((c) => c.value)).toEqual(["Penisilin"]);
  });
});

describe("D-01 / D-03: signing and the versioned correction the sheet shows", () => {
  it("the sheet reports draft, then signed with version 1, then version 2 after a direct correction; version 1 stays readable", async () => {
    const x = await examined("Amoksisilin", "Pasien Tanda Tangan");
    await as(DOC, (db) => saveExam(db, key(), x.examId, { subjective: "Jerawat di dagu", assessment: "Akne ringan" }));
    const draft = (await as(DOC, (db) => examSheet(db, x.v))).examination!;
    expect(draft).toMatchObject({ state: "draft", signed_at: null, version: null });
    // Another tenant's doctor cannot sign or read it.
    expect(await code(as(BDOC, (db) => signRecord(db, key(), x.examId, STEP)))).toBe("ERR_NOT_FOUND");
    await as(DOC, (db) => signRecord(db, key(), x.examId, STEP));
    const signed = (await as(DOC, (db) => examSheet(db, x.v))).examination!;
    expect(signed.state).toBe("signed");
    if (signed.state !== "signed") return;
    expect(signed.version).toBe(1);
    expect(typeof signed.signed_at).toBe("string");
    expect((await h.admin.query(`select doctor from visits where id = $1`, [x.v])).rows[0].doctor).toBe("done");

    expect(await code(as(BDOC, (db) => correctRecord(db, key(), x.examId, { assessment: "x" }, "Lintas tenant")))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BDOC, (db) => getRecord(db, x.examId)))).toBe("ERR_NOT_FOUND");
    // The sheet's Koreksi form posts every field (as saveAction's payload does); only the changed one becomes the delta.
    const form = { subjective: "Jerawat di dagu", objective: null, assessment: "Akne sedang", plan_note: null, template_key: null, template_values: {}, vitals: {}, icd10_codes: [] };
    const out = await as(DOC, (db) => correctRecord(db, key(), x.examId, form, "Salah tulis derajat"));
    expect(out.kind).toBe("version");
    const after = (await as(DOC, (db) => examSheet(db, x.v))).examination!;
    expect(after).toMatchObject({ state: "signed", version: 2, assessment: "Akne sedang" });
    const r = await as(DOC, (db) => getRecord(db, x.examId));
    expect(r.versions.map((v) => [v.version, v.kind, v.content.assessment, v.reason ?? null])).toEqual([
      [1, "original", "Akne ringan", null], [2, "correction", "Akne sedang", "Salah tulis derajat"],
    ]);
    expect(r.versions[1].delta).toEqual({ assessment: "Akne sedang" }); // the net delta only (CLIN-023)
  });

  it("after 48 h the correction is refused (HYG-AUDIT-55, 0169); a signed addendum is added and the record is unchanged", async () => {
    const x = await examined("Amoksisilin", "Pasien Koreksi Lambat");
    await as(DOC, (db) => saveExam(db, key(), x.examId, { assessment: "Akne ringan" }));
    await as(DOC, (db) => signRecord(db, key(), x.examId, STEP));
    await h.admin.query(`alter table examinations disable trigger examinations_guard`);
    try {
      await h.admin.query(`update examinations set signed_at = signed_at - interval '50 hours' where id = $1`, [x.examId]);
    } finally {
      await h.admin.query(`alter table examinations enable always trigger examinations_guard`);
    }
    const refused = await as(DOC, (db) => correctRecord(db, key(), x.examId, { assessment: "Akne sedang" }, "Koreksi lambat")).then(() => "ok", (e) => `${e.code}:${e.reason}`);
    expect(refused).toBe("ERR_VERSION_CONFLICT:correction_window_closed");
    await as(DOC, (db) => addRecordAddendum(db, key(), x.examId, "Derajat akne sedang pada kontrol berikut.", "Koreksi lambat", STEP));
    const r = await as(DOC, (db) => getRecord(db, x.examId));
    expect(r.versions).toHaveLength(1);
    expect(r.corrections).toEqual([]);
    expect(r.addenda.map((a) => [a.seq, a.reason])).toEqual([[1, "Koreksi lambat"]]);
    expect((await as(DOC, (db) => examSheet(db, x.v))).examination).toMatchObject({ version: 1, assessment: "Akne ringan" });
  });
});

describe("C-01: the BC's confirmation sends the visit to Kasir ▸ Siap ditagih", () => {
  it("a confirmed plan item marks the selection done and lists the visit as ready; another tenant's BC is refused", async () => {
    const pub = await as(OWN, (db) => publish(db, { kind: "product", code: "AK-SRM" }, { name: "Serum Audit", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 200_000 }, "Produk"));
    await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: pub.itemId, unit: "pcs", storage: "ruang", highValue: false, active: true }));
    const x = await examined("Amoksisilin", "Pasien Pilihan");
    const { planId } = await as(DOC, (db) => createPlan(db, key(), x.examId, "Program Cerah", "Kulit kusam"));
    const { itemId } = await as(DOC, (db) => addPlanItem(db, key(), x.examId, planId, { stage: 1, catalog_version_id: pub.versionId, qty: 2 }));
    // The room's start gate (Mulai) waits for the signed examination; signing lifts examination_unsigned (D-01).
    const blockers = async () => (await as(NUR, (db) => getTreatment(db, x.v))).items.find((i) => i.plan_item_id === itemId)?.blockers ?? [];
    expect(await blockers()).toContain("examination_unsigned");
    await as(DOC, (db) => signRecord(db, key(), x.examId, STEP));
    expect(await blockers()).not.toContain("examination_unsigned");
    // What the Pendampingan panel lists (plan_options as BC).
    const opts = await as(BC, (db) => planOptions(db, x.v));
    expect(opts.plans.flatMap((p) => p.items.map((i) => [i.id, i.kind, i.qty]))).toEqual([[itemId, "product", 2]]);
    expect(await code(as(BBC, (db) => confirmSelection(db, key(), x.v, { items: [{ planItemId: itemId }] })))).toBe("ERR_NOT_FOUND");
    const k = key();
    await as(BC, (db) => confirmSelection(db, k, x.v, { items: [{ planItemId: itemId, quantity: "1" }] }));
    expect(await as(BC, (db) => confirmSelection(db, k, x.v, { items: [{ planItemId: itemId, quantity: "1" }] }))).toMatchObject({ replayed: true });
    const row = (await h.admin.query(`select selection from visits where id = $1`, [x.v])).rows[0];
    expect(row.selection).toBe("done");
    const sel = (await h.admin.query(`select guiding_bc_staff_id, closing_bc_staff_id, confirmed_as from selections where visit_id = $1`, [x.v])).rows[0];
    expect(sel).toEqual({ guiding_bc_staff_id: BC.staffId, closing_bc_staff_id: BC.staffId, confirmed_as: "bc" });
    const q = await as(FO, (db) => kasirQueue(db, A.b1));
    expect(q.ready.map((r) => r.visit_id)).toContain(x.v);
  });
});

describe("review F2: tenant B cannot act on tenant A's rows through the new actions' commands", () => {
  it("sign, correct, read the record, sign a letter and confirm a selection are not found for B", async () => {
    const x = await examined("Amoksisilin", "Pasien Lintas Tenant");
    await as(DOC, (db) => saveExam(db, key(), x.examId, { subjective: "Kemerahan", assessment: "Dermatitis ringan" }));
    expect(await code(as(BDOC, (db) => signRecord(db, key(), x.examId, STEP)))).toBe("ERR_NOT_FOUND");
    await as(DOC, (db) => signRecord(db, key(), x.examId, STEP));
    expect(await code(as(BDOC, (db) => correctRecord(db, key(), x.examId, { assessment: "Lintas" }, "Uji lintas tenant")))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BDOC, (db) => getRecord(db, x.examId)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BBC, (db) => planOptions(db, x.v)))).toBe("ERR_NOT_FOUND");
    // A letter of A's visit (the examining doctor needs a verified SIP for the template's placeholders).
    for (const [kind, exp] of [["str", null], ["sip", "2099-12-31"]] as const) {
      const id = (await h.admin.query(
        `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
         values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`,
        [A.tenantId, DOC.staffId, kind, `${kind.toUpperCase()}-AK-1`, kind === "sip" ? A.b1 : null, exp, OWN.staffId])).rows[0].id as string;
      await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, FH.staffId]);
    }
    const body = "{{klinik.nama}}\nSURAT KETERANGAN\nTanggal {{tanggal}}\nYang bertanda tangan menerangkan bahwa {{pasien.nama}} ({{pasien.no_rm}}) telah diperiksa.\nKeluhan: {{pemeriksaan.keluhan}}\n{{dokter.nama}} — SIP {{dokter.sip}}";
    const t = await as(FH, (db) => saveTemplate(db, key(), null, { kind: "letter", letterType: "surat_keterangan", name: "Surat Lintas Tenant", body, paper: "a4" }));
    const { letterId } = await as(DOC, (db) => createLetter(db, key(), x.v, t.versionId));
    expect(await code(as(BDOC, (db) => signLetter(db, key(), letterId, STEP)))).toBe("ERR_NOT_FOUND");
    expect((await h.admin.query(`select state from medical_letters where id = $1`, [letterId])).rows[0].state).toBe("draft");
    // Nothing of A changed: the record has one version, no correction.
    expect((await h.admin.query(`select count(*)::int as n from record_versions where examination_id = $1`, [x.examId])).rows[0].n).toBe(1);
    expect((await h.admin.query(`select count(*)::int as n from record_corrections where examination_id = $1`, [x.examId])).rows[0].n).toBe(0);
    expect((await h.admin.query(`select count(*)::int as n from selections where visit_id = $1`, [x.v])).rows[0].n).toBe(0);
  });
});
