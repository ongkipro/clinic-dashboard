// P20 (RULEBOOK rules 108-112 and 126; 0218, 0219): an allergy recorded and decided outside the intake, on any visit; the doctor's safety
// questions; an unsigned examination handed over, taken over or closed unfinished; the copy a closing visit leaves; the late signature.
// Each command: wrong role, wrong branch, another clinic, and a double click. Synthetic data on a local database (MIG-2).
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { addAllergy, closeUnfinished, decideAllergy, examSheet, handOverExam, handOverOptions, openExam, saveAnswers, saveExam, setMark, takeOverExam, createPlan, verifyFact } from "../../src/modules/clinical/exam/exam";
import { type FactInput, NO_ALLERGY, openIntake, patientCautions, saveIntake, sendIntake } from "../../src/modules/clinical/intake/intake";
import { addRecordAddendum, correctRecord, getRecord, signRecord } from "../../src/modules/clinical/records/records";
import { list as notices, openCount } from "../../src/modules/notifications/notifications";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { closingOpen } from "../../src/modules/visits/visits";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Serah Sintetis', 'emkm')`, [tenantId]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'HO1', 'HO1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  const b2 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'HO2', 'HO2', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1, b2 };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`hov${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Serah ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? [e.code, (e as { reason?: string }).reason].filter(Boolean).join(" ") : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();

async function patient(t: T, name: string): Promise<string> {
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $3,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`,
    [t.tenantId, name, t.b1],
  )).rows[0].id as string;
}
const STEP = stepUpForTests();
// A valid STR and SIP of a doctor at a branch.
async function licence(t: T, p: P, branch: string) {
  for (const [kind, number] of [["str", `STR-${++n}`], ["sip", `SIP-${++n}`]]) {
    const id = (await h.admin.query(
      `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Penerbit Sintetis', 'dokter', $5, '2024-01-01', $6, $2) returning id`,
      [t.tenantId, p.staffId, kind, number, kind === "sip" ? branch : null, kind === "sip" ? "2099-12-31" : null])).rows[0].id as string;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, (t === A ? FH : p).staffId]);
  }
}
async function visit(p: string, days = 0): Promise<string> {
  await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where patient_id = $1 and closed_at is null`, [p]);
  return (await h.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now() - make_interval(days => $5)) returning id`, [A.tenantId, A.b1, p, FO.staffId, days])).rows[0].id as string;
}
const close = (v: string) => h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v]);
async function draft(p: string, facts?: FactInput[], days = 0, doc = DOC) {
  const v = await visit(p, days);
  if (facts) {
    const { intakeId } = await as(BC, (db) => openIntake(db, key(), v));
    await as(BC, (db) => saveIntake(db, key(), intakeId, { complaint: "Kontrol jerawat", facts }));
    await as(BC, (db) => sendIntake(db, key(), intakeId));
  }
  const { examId } = await as(doc, (db) => openExam(db, key(), v));
  return { v, examId };
}
const soap = (examId: string, assessment = "Akne ringan", doc = DOC) =>
  as(doc, (db) => saveExam(db, key(), examId, { subjective: "Keluhan jerawat", objective: "Papul di pipi", assessment, plan_note: "Kontrol", icd10_codes: ["L70.0"] }));
const cautions = async (who: P, p: string) => (await as(who, (db) => patientCautions(db, p))).map((c) => c.value);
const sheet = (v: string, who = DOC) => as(who, (db) => examSheet(db, v));
const count = async (sql: string, args: unknown[] = []) => (await h.admin.query(`select count(*)::int as n ${sql}`, args)).rows[0].n as number;
const ZERO = "00000000-0000-7000-8000-000000000000";

let A: T; let B: T;
let DOC: P; let DOC2: P; let DOC3: P; let DOCB2: P; let FH: P; let BC: P; let NUR: P; let TH: P; let PH: P; let PHB2: P; let FO: P; let RO: P; let BDOC: P; let BNUR: P; let BFH: P; let FO2: P; let BFO: P;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  DOC = await person(A, "doctor"); DOC2 = await person(A, "doctor"); DOC3 = await person(A, "doctor"); DOCB2 = await person(A, "doctor", A.b2);
  FH = await person(A, "facility_head"); BC = await person(A, "bc"); NUR = await person(A, "nurse"); TH = await person(A, "therapist");
  PH = await person(A, "pharmacist"); PHB2 = await person(A, "pharmacist", A.b2); FO = await person(A, "fo_cashier"); RO = await person(A, "records_officer");
  BDOC = await person(B, "doctor"); BNUR = await person(B, "nurse"); BFH = await person(B, "facility_head");
  FO2 = await person(A, "fo_cashier", A.b2); BFO = await person(B, "fo_cashier");
  await licence(A, DOC, A.b1); await licence(A, DOC2, A.b1); await licence(A, DOCB2, A.b2);
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("rule 108: an allergy is recorded wherever it is heard", () => {
  it("nurse, therapist, pharmacist, BC and front office record it unverified on an open visit, without an intake; every reader is warned", async () => {
    const p = await patient(A, "Pasien Lima Pencatat");
    const v = await visit(p);
    for (const [who, value] of [[NUR, "Penisilin"], [TH, "Lidokain"], [PH, "Sulfa"], [BC, "Lateks"], [FO, "Udang"]] as const) {
      expect(await as(who, (db) => addAllergy(db, key(), v, value))).toMatchObject({ already: false });
    }
    expect((await cautions(PH, p)).sort()).toEqual(["Lateks", "Lidokain", "Penisilin", "Sulfa", "Udang"]);
    const s = await sheet(v);
    expect(s.cautions.map((c) => [c.value, c.provenance, c.reported_as]).sort()).toEqual([
      ["Lateks", "staff_reported", "bc"], ["Lidokain", "staff_reported", "therapist"], ["Penisilin", "staff_reported", "nurse"], ["Sulfa", "staff_reported", "pharmacist"], ["Udang", "staff_reported", "fo_cashier"]]);
    // The doctors are told, without a word of the allergy.
    const told = await h.admin.query(`select recipient_role, to_jsonb(x)::text as j from notifications x where type = 'allergy_reported' and subject_id = $1`, [v]);
    expect(told.rows.length).toBe(5);
    expect(new Set(told.rows.map((x) => x.recipient_role))).toEqual(new Set(["doctor"]));
    const ev = await h.admin.query(`select payload::text as j from domain_events where type = 'AllergyReported' and aggregate_id = $1`, [v]);
    const audit = await h.admin.query(`select to_jsonb(x)::text as j from audit_events x where object_id = $1`, [v]);
    const ledger = await h.admin.query(`select to_jsonb(x)::text as j from idempotency_records x where command = 'allergy_add'`);
    for (const x of [...told.rows, ...ev.rows, ...audit.rows, ...ledger.rows]) expect(x.j).not.toMatch(/Penisilin|Lidokain|Sulfa|Lateks|Udang/);
  });

  it("a double click records once; the same allergy again records nothing; front office is not told that it stood", async () => {
    const p = await patient(A, "Pasien Klik Ganda");
    const v = await visit(p);
    const k = key();
    await as(NUR, (db) => addAllergy(db, k, v, "Penisilin"));
    expect(await as(NUR, (db) => addAllergy(db, k, v, "Penisilin"))).toMatchObject({ replayed: true });
    expect(await as(PH, (db) => addAllergy(db, key(), v, " penisilin "))).toMatchObject({ already: true });
    expect(await as(FO, (db) => addAllergy(db, key(), v, "Penisilin"))).toMatchObject({ already: false });
    expect(await count(`from intake_facts where patient_id = $1`, [p])).toBe(1);
  });

  it("the pharmacist sees an allergy the doctor adds after signing; the signed record does not change", async () => {
    const p = await patient(A, "Pasien Alergi Setelah Tanda Tangan");
    const { v, examId } = await draft(p);
    await soap(examId);
    await as(DOC, (db) => signRecord(db, key(), examId, STEP));
    const before = (await as(DOC, (db) => getRecord(db, examId))).content_hash;
    await close(v);
    expect(await code(as(NUR, (db) => addAllergy(db, key(), v, "Penisilin")))).toBe("ERR_VERSION_CONFLICT visit_closed");
    const k = key();
    await as(DOC2, (db) => addAllergy(db, k, v, "Penisilin"));
    await as(DOC2, (db) => addAllergy(db, k, v, "Penisilin"));
    expect((await as(PH, (db) => patientCautions(db, p))).map((c) => [c.value, c.provenance])).toEqual([["Penisilin", "clinician_verified"]]);
    const now = await as(DOC, (db) => getRecord(db, examId));
    expect([now.content_hash, now.versions.length]).toEqual([before, 1]);
  });

  it("refuses other roles, another branch, another clinic, and a text that names no allergy", async () => {
    const p = await patient(A, "Pasien Ditolak");
    const v = await visit(p);
    expect(await code(as(RO, (db) => addAllergy(db, key(), v, "Penisilin")))).toMatch(/^ERR_FORBIDDEN/);
    expect(await code(as(FH, (db) => addAllergy(db, key(), v, "Penisilin")))).toMatch(/^ERR_FORBIDDEN/);
    expect(await code(as(PHB2, (db) => addAllergy(db, key(), v, "Penisilin")))).toMatch(/^ERR_NOT_FOUND/);
    expect(await code(as(BNUR, (db) => addAllergy(db, key(), v, "Penisilin")))).toMatch(/^ERR_NOT_FOUND/);
    for (const x of [NO_ALLERGY, "tidak tahu", "Tidak ada", " ", "x".repeat(201)]) expect(await code(as(NUR, (db) => addAllergy(db, key(), v, x)))).toBe("ERR_INVALID_INPUT allergy");
    expect(await count(`from intake_facts where patient_id = $1`, [p])).toBe(0);
  });
});

describe("rules 108, 109: only a doctor decides, one allergy at a time, with a reason to clear", () => {
  it("outside review 028: an answer that names no allergy is refused as a correction, also with two spaces in it", async () => {
    const p = await patient(A, "Pasien Spasi");
    const v = await visit(p);
    await as(NUR, (db) => addAllergy(db, key(), v, "Penisilin"));
    const pen = (await sheet(v)).cautions.find((x) => x.value === "Penisilin")!;
    expect(await code(as(DOC, (db) => decideAllergy(db, key(), v, pen.fact_id, { decision: "corrected", value: "Tidak  ada  alergi" }, pen.shown)))).toBe("ERR_INVALID_INPUT allergy");
    // the second reading: line ends, marks and other words for "none" name no allergy either; a sentence that names one is kept
    for (const value of ["tidak ada\n", "\ttidak ada alergi", "Tidak ada.", "--", "nihil", "NKDA", "NA", "N/A", "belum ada", "tidak punya alergi", "tidak ada riwayat alergi"]) {
      expect(await code(as(DOC, (db) => decideAllergy(db, key(), v, pen.fact_id, { decision: "corrected", value }, pen.shown))), value).toBe("ERR_INVALID_INPUT allergy");
      expect(await code(as(NUR, (db) => addAllergy(db, key(), v, value))), value).toBe("ERR_INVALID_INPUT allergy");
    }
    expect(await cautions(PH, p)).toEqual(["Penisilin"]);
    await as(DOC, (db) => decideAllergy(db, key(), v, pen.fact_id, { decision: "corrected", value: "Tidak tahan ibuprofen" }, pen.shown));
    expect(await cautions(PH, p)).toEqual(["Tidak tahan ibuprofen"]);
  });

  it("a doctor corrects, confirms and clears on a closed visit; the versions stay; the readers follow", async () => {
    const p = await patient(A, "Pasien Keputusan");
    const v = await visit(p);
    await as(NUR, (db) => addAllergy(db, key(), v, "Penisilin"));
    await as(NUR, (db) => addAllergy(db, key(), v, "Sulfa"));
    await close(v);
    const c = (await sheet(v)).cautions;
    const pen = c.find((x) => x.value === "Penisilin")!;
    const k = key();
    await as(DOC2, (db) => decideAllergy(db, k, v, pen.fact_id, { decision: "corrected", value: "Amoksisilin" }, pen.shown));
    expect(await as(DOC2, (db) => decideAllergy(db, k, v, pen.fact_id, { decision: "corrected", value: "Amoksisilin" }, pen.shown))).toMatchObject({ replayed: true });
    expect((await cautions(PH, p)).sort()).toEqual(["Amoksisilin", "Sulfa"]);
    // The page before that decision is stale: two doctors at once.
    expect(await code(as(DOC, (db) => decideAllergy(db, key(), v, pen.fact_id, { decision: "cleared", reason: "Salah catat" }, pen.shown)))).toBe("ERR_VERSION_CONFLICT stale_version");
    const now = (await sheet(v)).cautions.find((x) => x.fact_id === pen.fact_id)!;
    expect(await code(as(DOC, (db) => decideAllergy(db, key(), v, pen.fact_id, { decision: "cleared", reason: " " }, now.shown)))).toBe("ERR_INVALID_INPUT reason");
    await as(DOC, (db) => decideAllergy(db, key(), v, pen.fact_id, { decision: "cleared", reason: "Sudah diuji, bukan alergi" }, now.shown));
    expect(await cautions(PH, p)).toEqual(["Sulfa"]);
    const rows = await h.admin.query(`select decision, corrected_value, cleared_value, clear_reason, verified_by from intake_verifications where fact_id = $1 order by verified_at`, [pen.fact_id]);
    expect(rows.rows).toEqual([
      { decision: "corrected", corrected_value: "Amoksisilin", cleared_value: null, clear_reason: null, verified_by: DOC2.staffId },
      { decision: "corrected", corrected_value: NO_ALLERGY, cleared_value: "Amoksisilin", clear_reason: "Sudah diuji, bukan alergi", verified_by: DOC.staffId }]);
    await expect(h.admin.query(`update intake_verifications set corrected_value = 'x' where fact_id = $1`, [pen.fact_id])).rejects.toThrow(/never changes/);
    await expect(h.admin.query(`delete from intake_facts where id = $1`, [pen.fact_id])).rejects.toThrow(/never changes/);
  });

  it("with the doctor's own draft the decision belongs to that examination, reason included, also without an intake", async () => {
    const p = await patient(A, "Pasien Tanpa Pendampingan");
    const { v, examId } = await draft(p);
    await as(NUR, (db) => addAllergy(db, key(), v, "Penisilin"));
    const c = (await sheet(v)).cautions[0];
    await as(DOC, (db) => decideAllergy(db, key(), v, c.fact_id, { decision: "cleared", reason: "Efek samping, bukan alergi" }, c.shown));
    expect((await h.admin.query(`select examination_id, clear_reason from intake_verifications where fact_id = $1`, [c.fact_id])).rows).toEqual([{ examination_id: examId, clear_reason: "Efek samping, bukan alergi" }]);
    const s = await sheet(v);
    expect([s.cautions, s.cleared_allergies.map((x) => x.value)]).toEqual([[], ["Penisilin"]]);
    await as(DOC, (db) => verifyFact(db, key(), examId, c.fact_id, "confirmed", null, s.cleared_allergies[0].shown));
    expect(await cautions(NUR, p)).toEqual(["Penisilin"]);
  });

  it("a nurse, pharmacist, BC or front office cannot clear, confirm or correct; another branch and another clinic cannot either", async () => {
    const p = await patient(A, "Pasien Bukan Dokter");
    const v = await visit(p);
    await as(NUR, (db) => addAllergy(db, key(), v, "Penisilin"));
    const c = (await sheet(v)).cautions[0];
    for (const who of [NUR, PH, BC, FO, TH, FH, RO]) {
      expect(await code(as(who, (db) => decideAllergy(db, key(), v, c.fact_id, { decision: "cleared", reason: "Salah catat" }, c.shown)))).toMatch(/^ERR_FORBIDDEN/);
    }
    for (const who of [DOCB2, BDOC]) expect(await code(as(who, (db) => decideAllergy(db, key(), v, c.fact_id, { decision: "confirmed" }, c.shown)))).toMatch(/^ERR_NOT_FOUND/);
    // A fact of another patient, and a correction that would clear without the reason.
    const other = await patient(A, "Pasien Lain");
    const v2 = await visit(other);
    expect(await code(as(DOC, (db) => decideAllergy(db, key(), v2, c.fact_id, { decision: "confirmed" }, c.shown)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await code(as(DOC, (db) => decideAllergy(db, key(), v, c.fact_id, { decision: "corrected", value: NO_ALLERGY }, c.shown)))).toBe("ERR_INVALID_INPUT allergy");
    expect(await cautions(PH, p)).toEqual(["Penisilin"]);
  });

  it("'Tidak tahu' is an open question, not an allergy; an allergy retyped after a doctor cleared it is a new answer", async () => {
    const p = await patient(A, "Pasien Tidak Tahu");
    const one = await draft(p, [{ kind: "allergy", value: "Tidak tahu" }, { kind: "pregnancy", value: "Tidak" }]);
    expect(await cautions(PH, p)).toEqual([]);
    expect((await sheet(one.v)).intake!.facts.map((f) => f.value).sort()).toEqual(["Tidak", "Tidak tahu"]);
    const two = await draft(p, [{ kind: "allergy", value: "Penisilin" }, { kind: "change", value: "Tidak ada perubahan" }]);
    const c = (await sheet(two.v)).cautions[0];
    await as(DOC, (db) => decideAllergy(db, key(), two.v, c.fact_id, { decision: "cleared", reason: "Salah catat" }, c.shown));
    expect(await cautions(PH, p)).toEqual([]);
    await draft(p, [{ kind: "allergy", value: "Penisilin" }]);
    expect(await cautions(PH, p)).toEqual(["Penisilin"]);
  });

  it("an allergy retyped in the BC's old words after a doctor corrected it warns again, beside the correction", async () => {
    const p = await patient(A, "Pasien Obat Bius");
    const one = await draft(p, [{ kind: "allergy", value: "Obat bius" }]);
    const c = (await sheet(one.v)).cautions[0];
    await as(DOC, (db) => decideAllergy(db, key(), one.v, c.fact_id, { decision: "corrected", value: "Lidokain" }, c.shown));
    expect(await cautions(PH, p)).toEqual(["Lidokain"]);
    const two = await draft(p, [{ kind: "allergy", value: "Obat bius" }]);
    for (const who of [PH, NUR]) expect((await cautions(who, p)).sort()).toEqual(["Lidokain", "Obat bius"]);
    expect((await sheet(two.v)).cautions.map((x) => x.value).sort()).toEqual(["Lidokain", "Obat bius"]);
  });
});

describe("rule 126: the doctor's safety questions", () => {
  it("keeps yes, no and not known; a yes to an allergy records it; the signed content holds the answers; nothing blocks", async () => {
    const p = await patient(A, "Pasien Pertanyaan");
    const { v, examId } = await draft(p);
    const k = key();
    await as(DOC, (db) => saveAnswers(db, k, examId, { allergy: { a: "yes", note: "Lateks" }, pregnancy: { a: "unknown" } }));
    expect(await as(DOC, (db) => saveAnswers(db, k, examId, { allergy: { a: "yes", note: "Lateks" }, pregnancy: { a: "unknown" } }))).toMatchObject({ replayed: true });
    await as(DOC, (db) => saveAnswers(db, key(), examId, { pregnancy: { a: "no" }, cold_sore: { a: "yes", note: "2 bulan lalu" } }));
    expect((await sheet(v)).examination!.safety_answers).toEqual({ allergy: { a: "yes", note: "Lateks" }, pregnancy: { a: "no" }, cold_sore: { a: "yes", note: "2 bulan lalu" } });
    expect(await cautions(PH, p)).toEqual(["Lateks"]);
    expect(await code(as(DOC, (db) => saveAnswers(db, key(), examId, { allergy: { a: "yes" } })))).toBe("ERR_INVALID_INPUT allergy");
    for (const bad of [{}, { other: { a: "yes" } }, { allergy: { a: "maybe" } }, { allergy: "yes" }, { infection: { a: "no", note: "" } }, { infection: { a: "no", x: 1 } }]) {
      expect(await code(as(DOC, (db) => saveAnswers(db, key(), examId, bad as never)))).toBe("ERR_INVALID_INPUT answers");
    }
    for (const who of [DOC2, NUR, FH]) expect(await code(as(who, (db) => saveAnswers(db, key(), examId, { infection: { a: "no" } })))).toMatch(/^ERR_FORBIDDEN/);
    for (const who of [DOCB2, BDOC]) expect(await code(as(who, (db) => saveAnswers(db, key(), examId, { infection: { a: "no" } })))).toMatch(/^ERR_NOT_FOUND/);
    await soap(examId);
    await as(DOC, (db) => signRecord(db, key(), examId, STEP));
    expect((await sheet(v)).examination!.safety_answers).toMatchObject({ cold_sore: { a: "yes", note: "2 bulan lalu" } });
    expect(await code(as(DOC, (db) => saveAnswers(db, key(), examId, { infection: { a: "no" } })))).toBe("ERR_VERSION_CONFLICT examination_signed");
  });

  it("0338: four more questions, and the day of the last isotretinoin only with a yes to it and never in the future", async () => {
    const { v, examId } = await draft(await patient(A, "Pasien Isotretinoin"));
    const good = { other_clinic: { a: "yes", note: "Peeling" }, sunburn: { a: "no" }, nerve_muscle: { a: "unknown" }, implant: { a: "no" }, isotretinoin: { a: "yes", last: "2026-11-01" } } as const;
    await as(DOC, (db) => saveAnswers(db, key(), examId, good));
    expect((await sheet(v)).examination!.safety_answers).toEqual(good);
    for (const bad of [{ isotretinoin: { a: "no", last: "2026-11-01" } }, { sunburn: { a: "yes", last: "2026-11-01" } }, { isotretinoin: { a: "yes", last: "kemarin" } }]) {
      expect(await code(as(DOC, (db) => saveAnswers(db, key(), examId, bad as never)))).toBe("ERR_INVALID_INPUT answers");
    }
    for (const last of ["2199-01-01", "2026-13-40", "1899-01-01"]) expect(await code(as(DOC, (db) => saveAnswers(db, key(), examId, { isotretinoin: { a: "yes", last } })))).toBe("ERR_INVALID_INPUT last");
  });
});

describe("0391: answers saved from two tabs", () => {
  it("an old answer never replaces a newer one unseen; other questions, the same answer and a reloaded page pass; roles, branch and clinic", async () => {
    const { v, examId } = await draft(await patient(A, "Pasien Dua Tab"));
    const old = { isotretinoin: { a: "no" }, pregnancy: { a: "no" } } as const;
    await as(DOC, (db) => saveAnswers(db, key(), examId, old, {}));
    const yes = { a: "yes", last: "2026-12-01" } as const;
    await as(DOC, (db) => saveAnswers(db, key(), examId, { ...old, isotretinoin: yes }, old)); // tab 2
    expect(await code(as(DOC, (db) => saveAnswers(db, key(), examId, { ...old, pregnancy: { a: "yes" } }, old)))).toBe("ERR_VERSION_CONFLICT answers_changed"); // tab 1 posts its old "no"
    const now = (await sheet(v)).examination!.safety_answers;
    expect(now).toEqual({ ...old, isotretinoin: yes });
    await as(DOC, (db) => saveAnswers(db, key(), examId, { sunburn: { a: "no" }, isotretinoin: yes }, old));
    await as(DOC, (db) => saveAnswers(db, key(), examId, { isotretinoin: { a: "no" } }, now));
    expect((await sheet(v)).examination!.safety_answers).toEqual({ ...old, sunburn: { a: "no" } });
    for (const bad of [null, [], "x"]) expect(await code(as(DOC, (db) => saveAnswers(db, key(), examId, old, bad as never)))).toBe("ERR_INVALID_INPUT answers");
    for (const who of [DOC2, NUR, FH]) expect(await code(as(who, (db) => saveAnswers(db, key(), examId, old, old)))).toMatch(/^ERR_FORBIDDEN/);
    for (const who of [DOCB2, BDOC]) expect(await code(as(who, (db) => saveAnswers(db, key(), examId, old, old)))).toMatch(/^ERR_NOT_FOUND/);
  });
});

describe("rule 110: an unsigned examination moves to another doctor", () => {
  it("the first doctor hands it over: the copy stays, the receiver starts empty, decides again and signs under their own name", async () => {
    const p = await patient(A, "Pasien Serah");
    const { v, examId } = await draft(p, [{ kind: "allergy", value: "Penisilin" }]);
    await soap(examId, "Dugaan dokter pertama");
    await as(DOC, (db) => setMark(db, key(), examId, { template: "body", layer: "keluhan", x: 1, y: 1, label: "Papul" }));
    const c = (await sheet(v)).cautions[0];
    await as(DOC, (db) => verifyFact(db, key(), examId, c.fact_id, "corrected", "Amoksisilin", c.shown));
    await as(DOC, (db) => createPlan(db, key(), examId, "Rencana A", "Akne"));
    expect((await as(DOC, (db) => handOverOptions(db, examId))).doctors.map((d) => d.id)).toEqual([DOC2.staffId]); // DOC3 has no licence, DOCB2 is elsewhere
    const k = key();
    await as(DOC, (db) => handOverExam(db, k, examId, DOC.staffId, DOC2.staffId, "Dipanggil operasi"));
    expect(await as(DOC, (db) => handOverExam(db, k, examId, DOC.staffId, DOC2.staffId, "Dipanggil operasi"))).toMatchObject({ replayed: true });
    const s = await sheet(v, DOC2);
    expect([s.examination!.author_id, s.examination!.assessment, s.examination!.marks, s.plans.length]).toEqual([DOC2.staffId, null, [], 1]);
    expect(s.examination!.copies.map((x) => [x.kind, x.content.assessment, x.content.marks.length, x.reason])).toEqual([["handed", "Dugaan dokter pertama", 1, "Dipanggil operasi"]]);
    // The first doctor's decision on the allergy stands as theirs until the second one decides.
    expect(await cautions(PH, p)).toEqual(["Amoksisilin"]);
    expect(await code(soap(examId, "x"))).toMatch(/^ERR_FORBIDDEN/);
    expect(await code(as(DOC, (db) => signRecord(db, key(), examId, STEP)))).toMatch(/^ERR_FORBIDDEN/);
    await as(DOC2, (db) => verifyFact(db, key(), examId, c.fact_id, "confirmed", null, s.cautions[0].shown));
    await soap(examId, "Rosasea", DOC2);
    await as(DOC2, (db) => signRecord(db, key(), examId, STEP));
    const r = await as(DOC2, (db) => getRecord(db, examId));
    expect([r.signed_by, r.current.assessment, r.current.verifications.length]).toEqual([DOC2.staffId, "Rosasea", 1]);
    expect(await count(`from notifications where type = 'exam_handed_over' and subject_id = $1 and recipient_staff_id = $2`, [v, DOC2.staffId])).toBe(1);
    await expect(h.admin.query(`update exam_draft_events set reason = 'x lain' where examination_id = $1`, [examId])).rejects.toThrow();
    await expect(h.admin.query(`delete from exam_draft_events where examination_id = $1`, [examId])).rejects.toThrow();
  });

  it("the facility head hands over; another doctor takes over with a note of the attempts and the first doctor is told", async () => {
    const p = await patient(A, "Pasien Ambil Alih");
    const { v, examId } = await draft(p);
    await as(FH, (db) => handOverExam(db, key(), examId, DOC.staffId, DOC2.staffId, "Dokter sakit"));
    expect(await code(as(DOC, (db) => takeOverExam(db, key(), examId, DOC2.staffId, "Dokter pulang", " ")))).toBe("ERR_INVALID_INPUT contact_note");
    expect(await as(DOC, (db) => handOverOptions(db, examId))).toMatchObject({ can_take: true });
    expect(await as(DOC3, (db) => handOverOptions(db, examId))).toMatchObject({ can_take: false });
    const k = key();
    await as(DOC, (db) => takeOverExam(db, k, examId, DOC2.staffId, "Dokter pulang", "Ditelepon 2 kali, tidak diangkat"));
    await as(DOC, (db) => takeOverExam(db, k, examId, DOC2.staffId, "Dokter pulang", "Ditelepon 2 kali, tidak diangkat"));
    const e = (await sheet(v)).examination!;
    expect([e.author_id, e.copies.map((x) => [x.kind, x.contact_note])]).toEqual([DOC.staffId, [["handed", null], ["taken", "Ditelepon 2 kali, tidak diangkat"]]]);
    expect(await count(`from notifications where type = 'exam_handed_over' and subject_id = $1 and recipient_role = 'facility_head'`, [v])).toBe(1);
    expect(await code(as(DOC, (db) => takeOverExam(db, key(), examId, DOC.staffId, "Lagi", "Lagi")))).toBe("ERR_VERSION_CONFLICT already_yours");
  });

  it("two doctors at once: one gets it, the other is told the page is old", async () => {
    const p = await patient(A, "Pasien Dua Dokter");
    const { examId } = await draft(p);
    await licence(A, DOC3, A.b1);
    try {
      const out = await Promise.all([DOC2, DOC3].map((d) => code(as(d, (db) => takeOverExam(db, key(), examId, DOC.staffId, "Dokter pulang", "Tidak terhubung")))));
      expect(out.sort()).toEqual(["ERR_VERSION_CONFLICT stale_version", "ok"]);
      expect(await count(`from exam_draft_events where examination_id = $1`, [examId])).toBe(1);
    } finally {
      await h.admin.query(`delete from staff_branches where staff_id = $1`, [DOC3.staffId]);
    }
  });

  it("refuses a signed record, a closed visit, no licence, another branch, another clinic, other roles and a doctor who is not the author", async () => {
    const p = await patient(A, "Pasien Serah Ditolak");
    const { v, examId } = await draft(p);
    const give = (who: P, to: P, from = DOC) => code(as(who, (db) => handOverExam(db, key(), examId, from.staffId, to.staffId, "Dipanggil operasi")));
    const take = (who: P) => code(as(who, (db) => takeOverExam(db, key(), examId, DOC.staffId, "Dokter pulang", "Tidak terhubung")));
    expect(await give(DOC, DOCB2)).toBe("ERR_INVALID_INPUT no_valid_licence");
    expect(await give(DOC, NUR)).toBe("ERR_INVALID_INPUT no_valid_licence");
    expect(await give(DOC, BDOC)).toBe("ERR_INVALID_INPUT no_valid_licence");
    expect(await give(DOC, DOC)).toBe("ERR_INVALID_INPUT doctor");
    expect(await give(DOC2, DOC2)).toMatch(/^ERR_FORBIDDEN/);
    for (const who of [NUR, BC, FO, RO, PH]) expect(await give(who, DOC2)).toMatch(/^ERR_FORBIDDEN/);
    expect(await give(BFH, DOC2)).toMatch(/^ERR_NOT_FOUND/);
    for (const who of [DOCB2, BDOC]) expect(await take(who)).toMatch(/^ERR_NOT_FOUND/);
    for (const who of [NUR, DOCB2, BDOC]) expect(await code(as(who, (db) => handOverOptions(db, examId)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await take(FH)).toMatch(/^ERR_FORBIDDEN/);
    // Nobody moves the author without the copy, the table's owner included.
    await expect(h.admin.query(`update examinations set author_id = $2 where id = $1`, [examId, DOC2.staffId])).rejects.toThrow(/keeps its visit/);
    await close(v);
    expect(await give(DOC, DOC2)).toBe("ERR_VERSION_CONFLICT visit_closed");
    const s = await draft(p);
    await soap(s.examId);
    await as(DOC, (db) => signRecord(db, key(), s.examId, STEP));
    expect(await code(as(DOC, (db) => handOverExam(db, key(), s.examId, DOC.staffId, DOC2.staffId, "Dipanggil operasi")))).toBe("ERR_VERSION_CONFLICT examination_signed");
  });
});

describe("rules 110, 111, 112: after the visit closed", () => {
  it("closing keeps the copy; the first doctor still writes and signs; what was added is named in the sealed content", async () => {
    const p = await patient(A, "Pasien Tutup Dulu");
    const { v, examId } = await draft(p);
    await soap(examId, "Akne");
    await close(v);
    await as(DOC, (db) => saveExam(db, key(), examId, { assessment: "Akne sedang" }));
    expect(await code(as(DOC, (db) => createPlan(db, key(), examId, "Rencana", "Akne")))).toBe("ERR_VERSION_CONFLICT visit_closed");
    const s = await sheet(v);
    expect([s.examination!.added_after_close, s.examination!.copies.map((x) => [x.kind, x.content.assessment]), s.visit.past_day]).toEqual([["assessment"], [["visit_closed", "Akne"]], false]);
    await as(DOC, (db) => signRecord(db, key(), examId, STEP));
    const r = await as(DOC, (db) => getRecord(db, examId));
    expect((r.current as unknown as { added_after_close: string[] }).added_after_close).toEqual(["assessment"]);
    // Same day: the correction window is there.
    expect((await sheet(v)).examination!.signed_late).toBe(false);
    await as(DOC, (db) => correctRecord(db, key(), examId, { assessment: "Akne sedang, papular" }, "Perbaikan ketik"));
  });

  it("a signature after the day of the visit gets no correction window, only an addendum; an older record keeps its 48 hours", async () => {
    const p = await patient(A, "Pasien Terlambat");
    const { v, examId } = await draft(p, undefined, 2);
    await soap(examId);
    await close(v);
    expect((await sheet(v)).visit.past_day).toBe(true);
    await as(DOC, (db) => signRecord(db, key(), examId, STEP));
    expect((await sheet(v)).examination!.signed_late).toBe(true);
    expect(await code(as(DOC, (db) => correctRecord(db, key(), examId, { assessment: "Lain" }, "Perbaikan ketik")))).toBe("ERR_VERSION_CONFLICT signed_late");
    await as(DOC, (db) => addRecordAddendum(db, key(), examId, "Catatan tambahan", "Pelengkap", STEP));
    const old = await draft(p);
    await soap(old.examId);
    await as(DOC, (db) => signRecord(db, key(), old.examId, STEP));
    await h.admin.query(`alter table examinations disable trigger examinations_guard`);
    await h.admin.query(`update examinations set signed_late = null, signed_at = now() - interval '47 hours' where id = $1`, [old.examId]);
    await h.admin.query(`alter table examinations enable always trigger examinations_guard`);
    await as(DOC, (db) => correctRecord(db, key(), old.examId, { assessment: "Lain" }, "Perbaikan ketik"));
  });

  it("the facility head closes a draft nobody can sign: a note, a step-up, no signature, no commission event; nobody signs it later", async () => {
    const p = await patient(A, "Pasien Tidak Selesai");
    const { v, examId } = await draft(p);
    await soap(examId, "Belum selesai");
    const end = (who: P, note = "Dokter berhenti bekerja") => code(as(who, (db) => closeUnfinished(db, key(), examId, DOC.staffId, note, STEP)));
    expect(await end(FH)).toBe("ERR_VERSION_CONFLICT visit_open");
    await close(v);
    expect(await code(as(DOC2, (db) => takeOverExam(db, key(), examId, DOC.staffId, "Dokter pulang", "Tidak terhubung")))).toBe("ERR_VERSION_CONFLICT visit_closed");
    for (const who of [DOC, DOC2, NUR, RO]) expect(await end(who)).toMatch(/^ERR_FORBIDDEN/);
    expect(await end(BFH)).toMatch(/^ERR_NOT_FOUND/);
    expect(await end(FH, " ")).toBe("ERR_INVALID_INPUT reason");
    expect(await code(as(FH, (db) => closeUnfinished(db, key(), examId, DOC.staffId, "Dokter berhenti", { } as never)))).toBe("ERR_FORBIDDEN step_up_required");
    const k = key();
    await as(FH, (db) => closeUnfinished(db, k, examId, DOC.staffId, "Dokter berhenti bekerja", STEP));
    expect(await as(FH, (db) => closeUnfinished(db, k, examId, DOC.staffId, "Dokter berhenti bekerja", STEP))).toMatchObject({ replayed: true });
    const e = (await sheet(v)).examination!;
    expect([e.state, e.assessment, e.copies.map((x) => x.kind)]).toEqual(["unfinished", "Belum selesai", ["visit_closed", "unfinished"]]);
    expect(await code(soap(examId))).toBe("ERR_VERSION_CONFLICT examination_unfinished");
    expect(await code(as(DOC, (db) => signRecord(db, key(), examId, STEP)))).toBe("ERR_VERSION_CONFLICT examination_unfinished");
    expect(await count(`from domain_events where aggregate_id = $1 and type = 'ExaminationSigned'`, [examId])).toBe(0);
  });

  it("closing a visit names the doctor who has not signed, to those who may close it, and nothing else", async () => {
    const { v, examId } = await draft(await patient(A, "Pasien Belum Tanda Tangan"));
    const name = (await h.admin.query(`select display_name from staff where id = $1`, [DOC.staffId])).rows[0].display_name as string;
    const ask = (who: P) => as(who, async (db) => (await closingOpen(db, v)).doctor);
    expect(await ask(FO)).toBe(name);
    for (const who of [NUR, BC, PH, DOC]) expect(await code(ask(who))).toMatch(/^ERR_FORBIDDEN/);
    expect(await code(ask(FO2))).toMatch(/^ERR_NOT_FOUND/); // the front office of the clinic's other branch
    expect(await code(ask(BFO))).toMatch(/^ERR_NOT_FOUND/); // another clinic
    await soap(examId);
    const s = await sheet(v);
    await as(DOC, (db) => signRecord(db, key(), examId, STEP, s.examination!.updated_at));
    expect(await ask(FO)).toBeNull();
    expect(await as(FO, async (db) => closingOpen(db, await visit(await patient(A, "Pasien Tanpa Pemeriksaan"))))).toEqual({ doctor: null, undone: [], requests: [] });
  });

  it("the copies are read by the clinical readers of the branch only", async () => {
    const seen = (who: P) => as(who, async (db) => (await db.query(`select count(*)::int as n from exam_draft_events`)).rows[0].n as number);
    expect(await seen(DOC)).toBeGreaterThan(0);
    for (const who of [NUR, BC, FO, PH, BDOC, DOCB2]) expect(await seen(who)).toBe(0);
    expect(await code(as(DOC, (db) => db.query(`insert into exam_draft_events (id) values ($1)`, [ZERO])))).toBe("raw:42501");
  });
});

// The attack pass on P20: each case failed on the first version of 0218 and 0219.
describe("review of P20", () => {
  it("an allergy recorded twice is one allergy to the doctor: one clearing or correction settles every record of it, one undo brings it back", async () => {
    for (const own of [true, false]) {
      const p = await patient(A, `Pasien Tercatat Dua Kali ${own}`);
      const first = await visit(p);
      await as(NUR, (db) => addAllergy(db, key(), first, "Penisilin"));
      const { v } = await draft(p, [{ kind: "allergy", value: "penisilin" }], 0, own ? DOC : DOC2);
      expect((await cautions(PH, p)).map((x) => x.toLowerCase())).toEqual(["penisilin"]);
      const c = (await sheet(v)).cautions[0];
      await as(DOC, (db) => decideAllergy(db, key(), v, c.fact_id, { decision: "cleared", reason: "Sudah diuji, bukan alergi" }, c.shown));
      expect(await cautions(PH, p)).toEqual([]);
      const rows = await h.admin.query(`select w.clear_reason, w.cleared_value from intake_verifications w join intake_facts f on f.id = w.fact_id where f.patient_id = $1`, [p]);
      const undo = (await sheet(v)).cleared_allergies; // one line, while this doctor's draft is open
      expect(undo.map((x) => x.value.toLowerCase())).toEqual(own ? ["penisilin"] : []);
      expect(rows.rows.map((x) => [x.clear_reason, x.cleared_value.toLowerCase()])).toEqual([["Sudah diuji, bukan alergi", "penisilin"], ["Sudah diuji, bukan alergi", "penisilin"]]);
    }
    const twice = await patient(A, "Pasien Kembalikan");
    const one = await visit(twice);
    await as(NUR, (db) => addAllergy(db, key(), one, "Penisilin"));
    await h.admin.query(`insert into intake_facts (tenant_id, branch_id, visit_id, patient_id, kind, value, provenance, author_id, author_role) values ($1, $2, $3, $4, 'allergy', 'penisilin', 'staff_reported', $5, 'nurse')`, [A.tenantId, A.b1, one, twice, NUR.staffId]);
    const { examId } = await as(DOC, (db) => openExam(db, key(), one));
    const x1 = (await sheet(one)).cautions[0];
    await as(DOC, (db) => decideAllergy(db, key(), one, x1.fact_id, { decision: "cleared", reason: "Salah catat" }, x1.shown));
    const back = (await sheet(one)).cleared_allergies;
    expect(back).toHaveLength(1);
    await as(DOC, (db) => verifyFact(db, key(), examId, back[0].fact_id, "confirmed", null, back[0].shown));
    const after = await sheet(one);
    expect([after.cautions.length, after.cleared_allergies]).toEqual([1, []]);
    const p = await patient(A, "Pasien Koreksi Dua Kali");
    await as(NUR, async (db) => addAllergy(db, key(), await visit(p), "Penisilin"));
    const { v } = await draft(p, [{ kind: "allergy", value: "penisilin" }]);
    const c = (await sheet(v)).cautions[0];
    // Only the spelling: nothing else to settle, and no endless repeat.
    await as(DOC, (db) => decideAllergy(db, key(), v, c.fact_id, { decision: "corrected", value: "PENISILIN" }, c.shown));
    expect(await cautions(PH, p)).toEqual(["PENISILIN"]);
    const c2 = (await sheet(v)).cautions[0];
    await as(DOC, (db) => decideAllergy(db, key(), v, c2.fact_id, { decision: "corrected", value: "Amoksisilin" }, c2.shown));
    expect(await cautions(PH, p)).toEqual(["Amoksisilin"]);
  });

  it("saving the other safety answers does not bring back an allergy the doctor cleared or corrected since", async () => {
    const p = await patient(A, "Pasien Jawab Lagi");
    const { v, examId } = await draft(p);
    const yes = { a: "yes" as const, note: "Lateks" };
    await as(DOC, (db) => saveAnswers(db, key(), examId, { allergy: yes }));
    const c = (await sheet(v)).cautions[0];
    await as(DOC, (db) => decideAllergy(db, key(), v, c.fact_id, { decision: "cleared", reason: "Iritasi, bukan alergi" }, c.shown));
    await as(DOC, (db) => saveAnswers(db, key(), examId, { allergy: yes, infection: { a: "no" } })); // the form posts every answer it shows
    expect(await cautions(PH, p)).toEqual([]);
    await as(DOC, (db) => saveAnswers(db, key(), examId, { allergy: { a: "yes", note: "Sulfa" } })); // another allergy is a new answer
    expect(await cautions(PH, p)).toEqual(["Sulfa"]);
  });

  it("a standing allergy cannot be cleared beside its line, without a reason", async () => {
    const p = await patient(A, "Pasien Tanpa Alasan");
    const { v, examId } = await draft(p, [{ kind: "allergy", value: "Penisilin" }]);
    const c = (await sheet(v)).cautions[0];
    expect(await code(as(DOC, (db) => verifyFact(db, key(), examId, c.fact_id, "corrected", NO_ALLERGY, c.shown)))).toBe("ERR_INVALID_INPUT reason");
    expect(await cautions(PH, p)).toEqual(["Penisilin"]);
    // "Tidak tahu" warned about nothing: it becomes "no allergy" at once.
    const q = await draft(await patient(A, "Pasien Tidak Tahu Lagi"), [{ kind: "allergy", value: "Tidak tahu" }]);
    const f = (await sheet(q.v)).intake!.facts[0];
    await as(DOC, (db) => verifyFact(db, key(), q.examId, f.id, "corrected", NO_ALLERGY, f.shown));
  });

  it("after a hand-over the signed sheet does not show the first doctor's decision as the signer's", async () => {
    const p = await patient(A, "Pasien Keputusan Dokter Pertama");
    const { v, examId } = await draft(p, [{ kind: "medication", value: "Obat jerawat" }]);
    const f = (await sheet(v)).intake!.facts[0];
    await as(DOC, (db) => verifyFact(db, key(), examId, f.id, "corrected", "Isotretinoin", f.shown));
    await as(DOC, (db) => handOverExam(db, key(), examId, DOC.staffId, DOC2.staffId, "Dipanggil operasi"));
    await soap(examId, "Akne", DOC2);
    await as(DOC2, (db) => signRecord(db, key(), examId, STEP));
    const s = await sheet(v, DOC2);
    expect((await as(DOC2, (db) => getRecord(db, examId))).current.verifications).toEqual([]);
    expect([s.intake!.facts[0].value, s.intake!.facts[0].verification]).toEqual(["Isotretinoin", null]);
  });

  it("a draft of a visit that closed before 0219 gets its copy at the migration, so what is written later is named", async () => {
    const p = await patient(A, "Pasien Sebelum Migrasi");
    const { v, examId } = await draft(p);
    await soap(examId, "Akne lama");
    await h.admin.query(`alter table visits disable trigger visits_draft_copy`);
    await close(v);
    await h.admin.query(`alter table visits enable always trigger visits_draft_copy`);
    const file = readFileSync("drizzle/0219_exam_hand_over.sql", "utf8");
    const backfill = file.slice(file.indexOf("-- backfill"), file.indexOf("--> statement-breakpoint", file.indexOf("-- backfill")));
    await h.admin.query(backfill);
    await h.admin.query(backfill); // nothing twice
    await as(DOC, (db) => saveExam(db, key(), examId, { assessment: "Ditulis ulang" }));
    const e = (await sheet(v)).examination!;
    expect([e.copies.map((x) => [x.kind, x.content.assessment]), e.added_after_close]).toEqual([[["visit_closed", "Akne lama"]], ["assessment"]]);
  });

  it("the day of the visit is the branch's calendar day: yesterday 23.59 WIB signs late, today 00.00 WIB does not", async () => {
    for (const [at, late] of [["- interval '1 minute'", true], ["", false]] as const) {
      const v = (await h.admin.query(
        `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at)
         values ($1, $2, $3, 'walk_in', $4, date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta' ${at}) returning id`, [A.tenantId, A.b1, await patient(A, `Pasien Tengah Malam ${late}`), FO.staffId])).rows[0].id as string;
      const { examId } = await as(DOC, (db) => openExam(db, key(), v));
      await soap(examId);
      expect((await sheet(v)).visit.past_day).toBe(late);
      await as(DOC, (db) => signRecord(db, key(), examId, STEP));
      expect((await sheet(v)).examination!.signed_late).toBe(late);
    }
  });

  it("the same allergy from two people at once is recorded once", async () => {
    const p = await patient(A, "Pasien Dua Pencatat");
    const v = await visit(p);
    await Promise.all([NUR, PH, FO].map((w) => as(w, (db) => addAllergy(db, key(), v, "Penisilin"))));
    expect(await count(`from intake_facts where patient_id = $1`, [p])).toBe(1);
  });

  it("an allergy of a merged file warns on the one that stays, and is decided there", async () => {
    const [keep, gone] = [await patient(A, "Pasien Gabung Satu"), await patient(A, "Pasien Gabung Dua")];
    await as(NUR, async (db) => addAllergy(db, key(), await visit(gone), "Penisilin"));
    await h.admin.query(`insert into patient_merges (tenant_id, survivor_id, merged_id, reason, merged_by, merged_as) values ($1, $2, $3, 'Berkas ganda sintetis', $4, 'records_officer')`, [A.tenantId, keep, gone, RO.staffId]);
    expect(await cautions(PH, keep)).toEqual(["Penisilin"]);
    const v = await visit(keep);
    const c = (await sheet(v)).cautions[0];
    await as(DOC, (db) => decideAllergy(db, key(), v, c.fact_id, { decision: "cleared", reason: "Salah catat" }, c.shown));
    expect(await cautions(PH, gone)).toEqual([]);
  });
});

describe("the bell counts only what still waits for this doctor (0288)", () => {
  const bell = async (who: P, v: string) => (await as(who, (db) => notices(db, { open: true, limit: 200 }))).filter((x) => x.subjectId === v).map((x) => x.type);
  const seen = async (who: P, v: string) => (await as(who, (db) => notices(db, { limit: 200 }))).filter((x) => x.subjectId === v);
  const intake = async (v: string) => {
    const { intakeId } = await as(BC, (db) => openIntake(db, key(), v));
    await as(BC, (db) => saveIntake(db, key(), intakeId, { complaint: "Kontrol jerawat", facts: [{ kind: "allergy", value: NO_ALLERGY }] }));
    await as(BC, (db) => sendIntake(db, key(), intakeId));
  };

  it("a ready intake leaves every doctor's bell when one of them starts, and stays readable without a name beside it", async () => {
    const v = await visit(await patient(A, "Pasien Lonceng Satu"));
    const before = await as(DOC2, openCount);
    await intake(v);
    expect(await bell(DOC2, v)).toEqual(["intake_ready"]);
    expect(await as(DOC2, openCount)).toBe(before + 1);
    expect([await seen(DOCB2, v), await seen(BDOC, v)]).toEqual([[], []]); // another branch, another clinic
    await as(DOC, (db) => openExam(db, key(), v));
    expect([await bell(DOC, v), await bell(DOC2, v)]).toEqual([[], []]);
    expect(await as(DOC2, openCount)).toBe(before);
    expect(await seen(DOC2, v)).toMatchObject([{ type: "intake_ready", acknowledged: null, settledAt: expect.any(Date) }]);
  });

  it("a visit that closes without an examination takes its notice along", async () => {
    const v = await visit(await patient(A, "Pasien Lonceng Dua"));
    await intake(v);
    await close(v);
    expect(await bell(DOC, v)).toEqual([]);
  });

  it("an allergy reported by the room waits until the doctor has decided every one of them", async () => {
    const { v } = await draft(await patient(A, "Pasien Lonceng Tiga"));
    await as(NUR, (db) => addAllergy(db, key(), v, "Lateks"));
    await as(TH, (db) => addAllergy(db, key(), v, "Lidokain"));
    const [first, second] = (await sheet(v)).cautions;
    await as(DOC, (db) => decideAllergy(db, key(), v, first.fact_id, { decision: "confirmed" }, first.shown));
    expect(await bell(DOC, v)).toEqual(["allergy_reported", "allergy_reported"]);
    await as(DOC, (db) => decideAllergy(db, key(), v, second.fact_id, { decision: "confirmed" }, second.shown));
    expect(await bell(DOC, v)).toEqual([]);
  });

  it("nobody of the app may settle a notice directly", async () => {
    expect(await as(DOC, (db) => db.query(`select notification_settle($1, $2, '{intake_ready}', true)`, [A.tenantId, ZERO]).then(() => "ok", (e) => e.code))).toBe("42501");
    expect(await as(DOC, (db) => db.query(`update notifications set settled_at = now()`).then(() => "ok", (e) => e.code))).toBe("42501");
  });
});

// Outside review of 24 Dec 2026 (r-clinical).
describe("found by the outside review", () => {
  it("'tidak ada alergi' in small letters warns nobody", async () => {
    const p = await patient(A, "Pasien Huruf Kecil");
    await draft(p, [{ kind: "allergy", value: "tidak ada alergi" }]);
    expect(await cautions(PH, p)).toEqual([]);
  });
  it("a standing allergy does not become 'Tidak tahu' beside its line: that would clear it without a reason", async () => {
    const p = await patient(A, "Pasien Jadi Tidak Tahu");
    const { v, examId } = await draft(p, [{ kind: "allergy", value: "Penisilin" }]);
    const c = (await sheet(v)).cautions[0];
    expect(await code(as(DOC, (db) => verifyFact(db, key(), examId, c.fact_id, "corrected", " tidak tahu ", c.shown)))).toBe("ERR_INVALID_INPUT reason");
    expect(await cautions(PH, p)).toEqual(["Penisilin"]);
  });
  it("a correction beside the line settles every record of the allergy, as in the allergy box", async () => {
    const p = await patient(A, "Pasien Koreksi Di Baris");
    await as(NUR, async (db) => addAllergy(db, key(), await visit(p), "Penisilin"));
    const { v, examId } = await draft(p, [{ kind: "allergy", value: "penisilin" }]);
    const c = (await sheet(v)).cautions[0];
    await as(DOC, (db) => verifyFact(db, key(), examId, c.fact_id, "corrected", "Amoksisilin", c.shown));
    expect(await cautions(PH, p)).toEqual(["Amoksisilin"]);
  });
  it("a hand-over keeps the first doctor's reason also when another branch has decided since", async () => {
    const p = await patient(A, "Pasien Alasan Tersimpan");
    const { v, examId } = await draft(p, [{ kind: "allergy", value: "Penisilin" }]);
    const c = (await sheet(v)).cautions[0];
    await as(DOC, (db) => decideAllergy(db, key(), v, c.fact_id, { decision: "cleared", reason: "Uji tempel negatif" }, c.shown));
    // another branch puts it back; its decision is the newer one
    await h.admin.query(`insert into intake_verifications (tenant_id, branch_id, fact_id, decision, corrected_value, verified_by) values ($1, $2, $3, 'corrected', 'Penisilin G', $4)`, [A.tenantId, A.b2, c.fact_id, DOCB2.staffId]);
    await as(DOC, (db) => handOverExam(db, key(), examId, DOC.staffId, DOC2.staffId, "Dipanggil operasi"));
    const now = (await sheet(v, DOC2)).cautions[0];
    await as(DOC2, (db) => verifyFact(db, key(), examId, c.fact_id, "confirmed", null, now.shown));
    expect(await cautions(PH, p)).toEqual(["Penisilin G"]);
    const kept = await h.admin.query(`select clear_reason, cleared_value from intake_verifications where fact_id = $1 and verified_by = $2`, [c.fact_id, DOC.staffId]);
    expect(kept.rows).toEqual([{ clear_reason: "Uji tempel negatif", cleared_value: "Penisilin" }]);
  });
});
