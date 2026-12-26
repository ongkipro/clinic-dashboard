// HYG-AUDIT-15 (PR-13, 0149): every un-cleared allergy fact of the patient's merge cluster is a caution, on the exam
// sheet, the nurse's (Ruang) and pharmacist's reader (patient_cautions) and the doctor's queue count; NO_ALLERGY is
// never one. A doctor's intake_verify correction clears or replaces only the fact it names; a later "no allergy"
// answer hides nothing; "same as before" and a retyped value never repeat an allergy, and a doctor-verified fact wins
// over an unverified duplicate; a hidden, already-cleared or other patient's fact cannot be cleared; another tenant can
// neither read nor clear. "Benar" keeps the value the sheet shows (0206). Synthetic data on a local database (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideAllergy, examQueue, examSheet, openExam, verifyFact } from "../../src/modules/clinical/exam/exam";
import { type FactInput, NO_ALLERGY, openIntake, patientCautions, saveIntake, sendIntake, visitIntake } from "../../src/modules/clinical/intake/intake";
import { signRecord } from "../../src/modules/clinical/records/records";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { mergePatients } from "../../src/modules/patients/merge/merge";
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Alergi Sintetis', 'emkm')`, [tenantId]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'AL1', 'AL1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  const b2 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'AL2', 'AL2', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1, b2 };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`alg${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Alergi ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch };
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
// One visit of patient `p`: the BC's intake with the allergy answer, sent; the doctor's open examination. The visit
// before it is closed first, as at the clinic.
const open: string[] = [];
async function visitWith(p: string, fact: FactInput, at: { doc?: P; bc?: P; keepOpen?: boolean } = {}) {
  const { doc = DOC, bc = BC } = at;
  if (!at.keepOpen) for (const v of open.splice(0)) await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v]);
  const v = (await h.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1)) returning id`,
    [A.tenantId, doc.branch, p],
  )).rows[0].id as string;
  const { intakeId } = await as(bc, (db) => openIntake(db, key(), v));
  await as(bc, (db) => saveIntake(db, key(), intakeId, { complaint: "Kontrol jerawat", facts: [fact] }));
  await as(bc, (db) => sendIntake(db, key(), intakeId));
  const { examId } = await as(doc, (db) => openExam(db, key(), v));
  const factId = (await h.admin.query<{ id: string }>(`select id from intake_facts where intake_id = $1 and kind = 'allergy'`, [intakeId])).rows[0]?.id ?? null;
  open.push(v);
  return { v, examId, factId };
}
// What every reader shows for the patient seen at visit `v`: sheet values, nurse and pharmacist values, queue count.
async function readers(p: string, v: string) {
  const sheet = (await as(DOC, (db) => examSheet(db, v))).cautions.map((c) => c.value);
  const nurse = (await as(NUR, (db) => patientCautions(db, p))).map((c) => c.value);
  const pharmacist = (await as(PH, (db) => patientCautions(db, p))).map((c) => c.value);
  const queue = (await as(DOC, (db) => examQueue(db, A.b1))).visits.find((x) => x.id === v)?.cautions;
  return { sheet, nurse, pharmacist, queue };
}
const all = (values: string[]) => ({ sheet: values, nurse: values, pharmacist: values, queue: values.length });

let A: T;
let B: T;
let DOC: P; let DOC2: P; let DOCB2: P; let BC: P; let BCB2: P; let RO: P; let NUR: P; let PH: P; let BDOC: P; let BNUR: P;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  DOC = await person(A, "doctor"); BC = await person(A, "bc"); NUR = await person(A, "nurse"); PH = await person(A, "pharmacist");
  DOC2 = await person(A, "doctor"); DOCB2 = await person(A, "doctor", A.b2); BCB2 = await person(A, "bc", A.b2); RO = await person(A, "records_officer");
  BDOC = await person(B, "doctor"); BNUR = await person(B, "nurse");
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("HYG-AUDIT-15: every un-cleared allergy is a caution (0149)", () => {
  it("two different allergies from two visits both show on the sheet, nurse, pharmacist and queue readers", async () => {
    const p = await patient(A, "Pasien Dua Alergi");
    await visitWith(p, { kind: "allergy", value: "Penisilin" });
    const v2 = await visitWith(p, { kind: "allergy", value: "Sulfa" });
    expect(await readers(p, v2.v)).toEqual(all(["Sulfa", "Penisilin"])); // most recent first
  });

  it("a doctor clears one: only that fact goes, the other remains; a replacement changes only its own fact", async () => {
    const p = await patient(A, "Pasien Hapus Satu");
    const v1 = await visitWith(p, { kind: "allergy", value: "Penisilin" });
    const v2 = await visitWith(p, { kind: "allergy", value: "Sulfa" });
    // Visit 1's fact is not part of visit 2's intake; the caution shows it, so the examining doctor may clear it.
    await as(DOC, (db) => verifyFact(db, key(), v2.examId, v1.factId!, "corrected", NO_ALLERGY));
    expect(await readers(p, v2.v)).toEqual(all(["Sulfa"]));
    // Replacing the remaining one names the corrected value, still one caution.
    await as(DOC, (db) => verifyFact(db, key(), v2.examId, v2.factId!, "corrected", "Sulfonamida"));
    expect(await readers(p, v2.v)).toEqual(all(["Sulfonamida"]));
    const verified = await as(NUR, (db) => patientCautions(db, p));
    expect(verified.map((c) => [c.factId, c.provenance])).toEqual([[v2.factId, "clinician_verified"]]);
  });

  it("a later Tidak ada alergi hides neither; clearing one afterwards leaves the other", async () => {
    const p = await patient(A, "Pasien Tidak Ada Alergi Kemudian");
    const v1 = await visitWith(p, { kind: "allergy", value: "Penisilin" });
    await visitWith(p, { kind: "allergy", value: "Lateks" });
    const v3 = await visitWith(p, { kind: "allergy", value: NO_ALLERGY });
    expect(await readers(p, v3.v)).toEqual(all(["Lateks", "Penisilin"]));
    await as(DOC, (db) => verifyFact(db, key(), v3.examId, v1.factId!, "corrected", NO_ALLERGY));
    expect(await readers(p, v3.v)).toEqual(all(["Lateks"]));
  });

  it("same as before adds no fact and repeats nothing; a retyped earlier allergy shows once", async () => {
    const p = await patient(A, "Pasien Sama Seperti Sebelumnya");
    const v1 = await visitWith(p, { kind: "allergy", value: "Penisilin" });
    const v2 = await visitWith(p, { kind: "allergy", value: "Sulfa" });
    const v3 = await visitWith(p, { kind: "allergy", same_as: v2.factId! });
    expect(v3.factId).toBeNull();
    expect(await readers(p, v3.v)).toEqual(all(["Sulfa", "Penisilin"]));
    // The BC types the earlier allergy again (a new fact, its history latest being Sulfa): one Penisilin caution.
    const v4 = await visitWith(p, { kind: "allergy", value: "penisilin" });
    expect(v4.factId).not.toBeNull();
    expect(await readers(p, v4.v)).toEqual(all(["penisilin", "Sulfa"]));
    // Review MINOR-2: the hidden duplicate (visit 1's Penisilin, shadowed by visit 4's) is not a shown fact, so the
    // doctor cannot verify it through this examination; nothing is written.
    const rows = async (f: string) => (await h.admin.query(`select count(*)::int as n from intake_verifications where fact_id = $1`, [f])).rows[0].n as number;
    expect(await code(as(DOC, (db) => verifyFact(db, key(), v4.examId, v1.factId!, "corrected", NO_ALLERGY)))).toBe("ERR_NOT_FOUND");
    expect(await rows(v1.factId!)).toBe(0);
    // Clearing the shown fact removes only it: visit 1's un-cleared Penisilin shows again, for the doctor to decide.
    await as(DOC, (db) => verifyFact(db, key(), v4.examId, v4.factId!, "corrected", NO_ALLERGY));
    expect(await readers(p, v4.v)).toEqual(all(["Sulfa", "Penisilin"]));
    await as(DOC, (db) => verifyFact(db, key(), v4.examId, v1.factId!, "corrected", NO_ALLERGY));
    expect(await readers(p, v4.v)).toEqual(all(["Sulfa"]));
    // Review MINOR-2: an already-cleared prior fact is no longer shown, so a second decision on it is refused; the same
    // clearing of the examination's own intake fact is an idempotent no-op (same version, no new row).
    const before = (await h.admin.query(`select id, version, decision, corrected_value from intake_verifications where fact_id = any($1) order by id`, [[v1.factId, v4.factId]])).rows;
    expect(await code(as(DOC, (db) => verifyFact(db, key(), v4.examId, v1.factId!, "corrected", "Penisilin")))).toBe("ERR_NOT_FOUND");
    expect(await code(as(DOC, (db) => verifyFact(db, key(), v4.examId, v1.factId!, "corrected", NO_ALLERGY)))).toBe("ERR_NOT_FOUND");
    await as(DOC, (db) => verifyFact(db, key(), v4.examId, v4.factId!, "corrected", NO_ALLERGY));
    expect((await h.admin.query(`select id, version, decision, corrected_value from intake_verifications where fact_id = any($1) order by id`, [[v1.factId, v4.factId]])).rows).toEqual(before);
    expect(await readers(p, v4.v)).toEqual(all(["Sulfa"]));
  });

  // Second look at outside review 028: allergy_decide refused such words, Koreksi on the sheet did not.
  it("Koreksi never writes an answer that names no allergy over one that warns; an answer that only says no is settled without a reason", async () => {
    const p = await patient(A, "Pasien Koreksi Nihil");
    const v1 = await visitWith(p, { kind: "allergy", value: "Penisilin" });
    const shown = async (v: string, fact: string) => (await as(DOC, (db) => examSheet(db, v))).cautions.find((c) => c.fact_id === fact)!.shown;
    for (const value of ["NKDA", "nihil", "Tidak  ada", "tidak ada alergi obat", "-"]) {
      const seen = await shown(v1.v, v1.factId!);
      expect(await code(as(DOC, (db) => verifyFact(db, key(), v1.examId, v1.factId!, "corrected", value, seen))), value).toBe("ERR_INVALID_INPUT");
    }
    expect(await readers(p, v1.v)).toEqual(all(["Penisilin"]));
    // the BC typed "no" in own words: the button "Tidak ada alergi" of the sheet settles it
    const q = await patient(A, "Pasien Jawaban Bebas");
    const v2 = await visitWith(q, { kind: "allergy", value: "Tidak ada riwayat alergi obat" });
    const at = await shown(v2.v, v2.factId!);
    await as(DOC, (db) => verifyFact(db, key(), v2.examId, v2.factId!, "corrected", NO_ALLERGY, at));
    expect(await readers(q, v2.v)).toEqual(all([]));
  });

  // HYG-AUDIT-116 (0190): "Tidak ada alergi" pressed by mistake on an earlier visit's allergy can be undone in the same draft.
  it("a clearing by mistake is undone in the same examination: listed on the sheet, put back for every reader, only while it is a draft", async () => {
    const p = await patient(A, "Pasien Salah Hapus");
    const v1 = await visitWith(p, { kind: "allergy", value: "Lidokain" });
    await as(DOC, (db) => verifyFact(db, key(), v1.examId, v1.factId!, "corrected", "Lidokain 2%"));
    const v2 = await visitWith(p, { kind: "medication", value: "Tidak ada" });
    const cleared = async () => (await as(DOC, (db) => examSheet(db, v2.v))).cleared_allergies.map(({ fact_id, value }) => ({ fact_id, value }));
    expect(await cleared()).toEqual([]);
    await as(DOC, (db) => verifyFact(db, key(), v2.examId, v1.factId!, "corrected", NO_ALLERGY));
    expect(await readers(p, v2.v)).toEqual(all([]));
    expect(await cleared()).toEqual([{ fact_id: v1.factId, value: "Lidokain 2%" }]);
    // Nobody else puts it back: another tenant's doctor finds neither the examination nor the fact.
    expect(await code(as(BDOC, (db) => verifyFact(db, key(), v2.examId, v1.factId!, "confirmed")))).toBe("ERR_NOT_FOUND");
    // The value shown before the mistake comes back, the earlier doctor's correction included; a repeat changes nothing.
    const k = key();
    const undo = await as(DOC, (db) => verifyFact(db, k, v2.examId, v1.factId!, "confirmed"));
    expect(await as(DOC, (db) => verifyFact(db, k, v2.examId, v1.factId!, "confirmed"))).toEqual({ ...undo, replayed: true });
    expect(await readers(p, v2.v)).toEqual(all(["Lidokain 2%"]));
    expect(await cleared()).toEqual([]);
    const row = (await h.admin.query(`select decision, corrected_value, version from intake_verifications where examination_id = $1 and fact_id = $2`, [v2.examId, v1.factId])).rows;
    expect(row).toEqual([{ decision: "confirmed", corrected_value: "Lidokain 2%", version: 2 }]); // 0206: this doctor confirms the earlier correction
    // Cleared again and signed: final, so no undo and no list.
    await as(DOC, (db) => verifyFact(db, key(), v2.examId, v1.factId!, "corrected", NO_ALLERGY));
    await as(DOC, (db) => signRecord(db, key(), v2.examId, stepUpForTests()));
    expect(await code(as(DOC, (db) => verifyFact(db, key(), v2.examId, v1.factId!, "confirmed")))).toBe("ERR_VERSION_CONFLICT");
    expect(await cleared()).toEqual([]);
  });

  it("the undo puts back exactly what this draft showed: its own correction, an uncorrected BC value, and a value confirmed as the BC wrote it", async () => {
    const p = await patient(A, "Pasien Salah Hapus Koreksi");
    const v1 = await visitWith(p, { kind: "allergy", value: "Obat bius" });
    const v2 = await visitWith(p, { kind: "medication", value: "Tidak ada" });
    const fact = v1.factId!;
    const verify = (examId: string, decision: "confirmed" | "corrected", value: string | null = null) => as(DOC, (db) => verifyFact(db, key(), examId, fact, decision, value));
    const cleared = async (v: string) => (await as(DOC, (db) => examSheet(db, v))).cleared_allergies.map(({ fact_id, value }) => ({ fact_id, value }));
    const row = async (examId: string) => (await h.admin.query(`select decision, corrected_value, cleared_value from intake_verifications where examination_id = $1 and fact_id = $2`, [examId, fact])).rows;
    // Never corrected: the BC's value, confirmed.
    await verify(v2.examId, "corrected", NO_ALLERGY);
    expect(await cleared(v2.v)).toEqual([{ fact_id: fact, value: "Obat bius" }]);
    await verify(v2.examId, "confirmed");
    expect(await readers(p, v2.v)).toEqual(all(["Obat bius"]));
    expect(await row(v2.examId)).toEqual([{ decision: "confirmed", corrected_value: null, cleared_value: null }]);
    // Corrected in this draft, then cleared by mistake: the correction comes back, not the older value.
    await verify(v2.examId, "corrected", "Lidokain, syok anafilaktik");
    await verify(v2.examId, "corrected", NO_ALLERGY);
    expect(await readers(p, v2.v)).toEqual(all([]));
    expect(await cleared(v2.v)).toEqual([{ fact_id: fact, value: "Lidokain, syok anafilaktik" }]);
    await verify(v2.examId, "confirmed");
    expect(await readers(p, v2.v)).toEqual(all(["Lidokain, syok anafilaktik"]));
    expect(await row(v2.examId)).toEqual([{ decision: "corrected", corrected_value: "Lidokain, syok anafilaktik", cleared_value: null }]);
    // A later doctor pressed Benar, which keeps the correction (0206): a clearing and its undo in the visit after return to that.
    const v3 = await visitWith(p, { kind: "medication", value: "Tidak ada" });
    await verify(v3.examId, "confirmed");
    const v4 = await visitWith(p, { kind: "medication", value: "Tidak ada" });
    const before = await readers(p, v4.v);
    await verify(v4.examId, "corrected", NO_ALLERGY);
    await verify(v4.examId, "confirmed");
    expect(await readers(p, v4.v)).toEqual(before);
  });

  it("the undo is the clearing examination's own: a later examination cannot reach a fact cleared before it", async () => {
    const p = await patient(A, "Pasien Hapus Kunjungan Lalu");
    const v1 = await visitWith(p, { kind: "allergy", value: "Lateks" });
    const v2 = await visitWith(p, { kind: "medication", value: "Tidak ada" });
    await as(DOC, (db) => verifyFact(db, key(), v2.examId, v1.factId!, "corrected", NO_ALLERGY));
    const v3 = await visitWith(p, { kind: "medication", value: "Tidak ada" });
    expect(await code(as(DOC, (db) => verifyFact(db, key(), v3.examId, v1.factId!, "confirmed")))).toBe("ERR_NOT_FOUND");
    expect((await as(DOC, (db) => examSheet(db, v3.v))).cleared_allergies).toEqual([]);
    expect(await readers(p, v3.v)).toEqual(all([]));
  });

  it("review MINOR-3: a doctor-verified fact is never shadowed by an unverified duplicate of the same value", async () => {
    const p = await patient(A, "Pasien Terverifikasi Dulu");
    const v1 = await visitWith(p, { kind: "allergy", value: "Penisilin" });
    await as(DOC, (db) => verifyFact(db, key(), v1.examId, v1.factId!, "confirmed"));
    await visitWith(p, { kind: "allergy", value: "Sulfa" });
    const v3 = await visitWith(p, { kind: "allergy", value: "penisilin" }); // newer, unverified, same value
    expect(await readers(p, v3.v)).toEqual(all(["Sulfa", "Penisilin"]));
    const c = await as(NUR, (db) => patientCautions(db, p));
    expect(c.find((x) => x.value === "Penisilin")).toMatchObject({ factId: v1.factId, provenance: "clinician_verified" });
    const sheet = (await as(DOC, (db) => examSheet(db, v3.v))).cautions;
    expect(sheet.find((x) => x.fact_id === v1.factId)).toMatchObject({ provenance: "clinician_verified", decision: "confirmed" });
    expect(sheet.some((x) => x.fact_id === v3.factId)).toBe(false);
  });

  it("review MINOR-1: a doctor cannot clear another patient's allergy of the same tenant", async () => {
    const q = await patient(A, "Pasien Q Alergi Sendiri");
    const qv = await visitWith(q, { kind: "allergy", value: "Lateks" });
    const p = await patient(A, "Pasien P Diperiksa");
    const pv = await visitWith(p, { kind: "allergy", value: "Nikel" });
    for (const value of [NO_ALLERGY, "Bukan lateks"]) {
      expect(await code(as(DOC, (db) => verifyFact(db, key(), pv.examId, qv.factId!, "corrected", value)))).toBe("ERR_NOT_FOUND");
    }
    expect(await code(as(DOC, (db) => verifyFact(db, key(), pv.examId, qv.factId!, "confirmed")))).toBe("ERR_NOT_FOUND");
    expect((await h.admin.query(`select count(*)::int as n from intake_verifications where fact_id = $1`, [qv.factId])).rows[0].n).toBe(0);
    expect((await as(NUR, (db) => patientCautions(db, q))).map((c) => c.value)).toEqual(["Lateks"]);
    expect(await readers(p, pv.v)).toEqual(all(["Nikel"]));
  });

  it("another tenant cannot read or clear any of the allergies", async () => {
    const p = await patient(A, "Pasien Lintas Tenant");
    const v1 = await visitWith(p, { kind: "allergy", value: "Penisilin" });
    const v2 = await visitWith(p, { kind: "allergy", value: "Sulfa" });
    expect(await code(as(BNUR, (db) => patientCautions(db, p)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BDOC, (db) => patientCautions(db, p)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BDOC, (db) => examSheet(db, v2.v)))).toBe("ERR_NOT_FOUND");
    for (const f of [v1.factId!, v2.factId!]) {
      expect(await code(as(BDOC, (db) => verifyFact(db, key(), v2.examId, f, "corrected", NO_ALLERGY)))).toBe("ERR_NOT_FOUND");
    }
    // Tenant B's own doctor, with an open examination of a B patient, cannot clear A's fact through it either.
    const bp = await patient(B, "Pasien Tenant B");
    const bv = (await h.admin.query(
      `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
      [B.tenantId, B.b1, bp, BDOC.staffId],
    )).rows[0].id as string;
    const bbc = await person(B, "bc");
    const bi = (await as(bbc, (db) => openIntake(db, key(), bv))).intakeId;
    await as(bbc, (db) => saveIntake(db, key(), bi, { complaint: "Kontrol jerawat", facts: [{ kind: "allergy", value: "Nikel" }] }));
    await as(bbc, (db) => sendIntake(db, key(), bi));
    const be = (await as(BDOC, (db) => openExam(db, key(), bv))).examId;
    for (const f of [v1.factId!, v2.factId!]) {
      expect(await code(as(BDOC, (db) => verifyFact(db, key(), be, f, "corrected", NO_ALLERGY)))).toBe("ERR_NOT_FOUND");
    }
    expect((await as(BDOC, (db) => examSheet(db, bv))).cautions.map((c) => c.value)).toEqual(["Nikel"]);
    expect(await readers(p, v2.v)).toEqual(all(["Sulfa", "Penisilin"]));
    expect((await h.admin.query(`select count(*)::int as n from intake_verifications where fact_id = any($1)`, [[v1.factId, v2.factId]])).rows[0].n).toBe(0);
  });
});

// Rules 108 and 109 (CLINICAL-01, -02; 0206): "Benar" keeps the value the sheet shows, whoever wrote it.
describe("core-allergy: Benar keeps exactly the value on the screen (0206)", () => {
  const verify = (d: P, examId: string, fact: string, decision: "confirmed" | "corrected", value: string | null = null, shown?: string) =>
    as(d, (db) => verifyFact(db, key(), examId, fact, decision, value, shown));
  // Rule 109: clearing a standing allergy goes through the red box, with a reason.
  const clear = (d: P, v: string, fact: string, shown: string) => as(d, (db) => decideAllergy(db, key(), v, fact, { decision: "cleared", reason: "Salah catat" }, shown));
  const sheet = (d: P, v: string) => as(d, (db) => examSheet(db, v));
  const shownFact = async (d: P, v: string, id: string) => (await sheet(d, v)).intake!.facts.find((f) => f.id === id)!;
  const nurse = async (p: string) => (await as(NUR, (db) => patientCautions(db, p))).map((c) => c.value);
  const row = async (examId: string, fact: string) => (await h.admin.query(
    `select decision, corrected_value, version from intake_verifications where examination_id = $1 and fact_id = $2`, [examId, fact])).rows[0];
  const none: FactInput = { kind: "medication", value: "Tidak ada" };

  it("never verified: the BC's text; corrected earlier by another doctor: the correction, for every reader", async () => {
    const p = await patient(A, "Pasien Benar Setelah Koreksi");
    const v1 = await visitWith(p, { kind: "allergy", value: "Obat bius" });
    const fact = v1.factId!;
    await verify(DOC, v1.examId, fact, "confirmed");
    expect(await readers(p, v1.v)).toEqual(all(["Obat bius"]));
    expect(await row(v1.examId, fact)).toEqual({ decision: "confirmed", corrected_value: null, version: 1 });
    // Own correction, then "Benar" in the same examination: the correction stays, nothing is written.
    await verify(DOC, v1.examId, fact, "corrected", "Lidokain, syok anafilaktik");
    expect(await verify(DOC, v1.examId, fact, "confirmed")).toMatchObject({ version: 2 });
    expect(await row(v1.examId, fact)).toEqual({ decision: "corrected", corrected_value: "Lidokain, syok anafilaktik", version: 2 });
    // The defect: another doctor, a later examination, "Benar" on the warning.
    const v2 = await visitWith(p, none, { doc: DOC2 });
    expect(await readers(p, v2.v)).toEqual(all(["Lidokain, syok anafilaktik"]));
    const k = key();
    const once = await as(DOC2, (db) => verifyFact(db, k, v2.examId, fact, "confirmed"));
    expect(await as(DOC2, (db) => verifyFact(db, k, v2.examId, fact, "confirmed"))).toEqual({ ...once, replayed: true });
    expect(await verify(DOC2, v2.examId, fact, "confirmed")).toMatchObject({ version: 1 });
    expect(await readers(p, v2.v)).toEqual(all(["Lidokain, syok anafilaktik"]));
    expect(await row(v2.examId, fact)).toEqual({ decision: "confirmed", corrected_value: "Lidokain, syok anafilaktik", version: 1 });
    // Two earlier corrections: the latest one.
    await verify(DOC2, v2.examId, fact, "corrected", "Lidokain dan artikain");
    const v3 = await visitWith(p, none);
    await verify(DOC, v3.examId, fact, "confirmed");
    expect(await readers(p, v3.v)).toEqual(all(["Lidokain dan artikain"]));
  });

  it("reviewed as 'same as before': the intake list shows the text in force, and Benar keeps it; a signed sheet keeps what it showed", async () => {
    const p = await patient(A, "Pasien Sama Setelah Koreksi");
    const v1 = await visitWith(p, { kind: "allergy", value: "Obat bius" });
    const fact = v1.factId!;
    await verify(DOC, v1.examId, fact, "corrected", "Lidokain");
    expect(await shownFact(DOC, v1.v, fact)).toMatchObject({ value: "Obat bius", verification: { decision: "corrected", corrected_value: "Lidokain" } });
    await as(DOC, (db) => signRecord(db, key(), v1.examId, stepUpForTests()));
    const v2 = await visitWith(p, { kind: "allergy", same_as: fact }, { doc: DOC2 });
    expect(await shownFact(DOC2, v2.v, fact)).toMatchObject({ value: "Lidokain", prior: true, verification: null });
    await verify(DOC2, v2.examId, fact, "confirmed");
    expect(await shownFact(DOC2, v2.v, fact)).toMatchObject({ value: "Lidokain", verification: { decision: "confirmed", corrected_value: "Lidokain" } });
    expect(await readers(p, v2.v)).toEqual(all(["Lidokain"]));
    await verify(DOC2, v2.examId, fact, "corrected", "Artikain");
    expect(await shownFact(DOC, v1.v, fact)).toMatchObject({ value: "Obat bius", verification: { decision: "corrected", corrected_value: "Lidokain" } });
  });

  it("cleared earlier: gone, unless the BC reviewed it again; then the sheet names the text before the clearing and Benar brings back that text", async () => {
    const p = await patient(A, "Pasien Dihapus Lalu Disebut Lagi");
    const v1 = await visitWith(p, { kind: "allergy", value: "Obat bius" });
    const fact = v1.factId!;
    await verify(DOC, v1.examId, fact, "corrected", "Lidokain");
    await verify(DOC, v1.examId, fact, "corrected", NO_ALLERGY);
    const v2 = await visitWith(p, { kind: "allergy", same_as: fact }, { doc: DOC2 });
    expect(await readers(p, v2.v)).toEqual(all([]));
    expect(await shownFact(DOC2, v2.v, fact)).toMatchObject({ value: "Lidokain", verification: null });
    await verify(DOC2, v2.examId, fact, "confirmed");
    expect(await readers(p, v2.v)).toEqual(all(["Lidokain"]));
    // Cleared in this examination, then put back.
    await verify(DOC2, v2.examId, fact, "corrected", NO_ALLERGY);
    expect(await readers(p, v2.v)).toEqual(all([]));
    await verify(DOC2, v2.examId, fact, "confirmed");
    expect(await readers(p, v2.v)).toEqual(all(["Lidokain"]));
  });

  it("the BC's own 'Tidak ada alergi': corrected and cleared again in this examination, Benar keeps no allergy", async () => {
    const p = await patient(A, "Pasien Memang Tidak Ada");
    const v1 = await visitWith(p, { kind: "allergy", value: NO_ALLERGY });
    await verify(DOC, v1.examId, v1.factId!, "corrected", "Lateks");
    await verify(DOC, v1.examId, v1.factId!, "corrected", NO_ALLERGY);
    await verify(DOC, v1.examId, v1.factId!, "confirmed");
    expect(await readers(p, v1.v)).toEqual(all([]));
  });

  it("a fact that is not an allergy follows the same rule, and has no clearing", async () => {
    const p = await patient(A, "Pasien Obat Rutin");
    const v1 = await visitWith(p, { kind: "medication", value: "Obat darah tinggi" });
    const fact = (await sheet(DOC, v1.v)).intake!.facts[0].id;
    await verify(DOC, v1.examId, fact, "corrected", "Amlodipin 5 mg");
    const v2 = await visitWith(p, { kind: "medication", same_as: fact }, { doc: DOC2 });
    expect(await shownFact(DOC2, v2.v, fact)).toMatchObject({ value: "Amlodipin 5 mg", verification: null });
    await verify(DOC2, v2.examId, fact, "confirmed");
    expect(await row(v2.examId, fact)).toEqual({ decision: "confirmed", corrected_value: "Amlodipin 5 mg", version: 1 });
    // The no-allergy words on another kind are only words: Benar keeps them.
    await verify(DOC2, v2.examId, fact, "corrected", NO_ALLERGY);
    await verify(DOC2, v2.examId, fact, "confirmed");
    expect(await row(v2.examId, fact)).toEqual({ decision: "corrected", corrected_value: NO_ALLERGY, version: 2 });
  });

  it("two branches at once: Benar keeps the newer decision of the other branch; an own older decision no longer counts as given", async () => {
    const p = await patient(A, "Pasien Dua Cabang");
    const v1 = await visitWith(p, { kind: "allergy", value: "Obat bius" });
    const fact = v1.factId!;
    const v2 = await visitWith(p, { kind: "allergy", same_as: fact }, { doc: DOCB2, bc: BCB2, keepOpen: true });
    await verify(DOC, v1.examId, fact, "corrected", "Lidokain");
    await verify(DOCB2, v2.examId, fact, "corrected", "Artikain");
    expect(await nurse(p)).toEqual(["Artikain"]);
    expect(await shownFact(DOC, v1.v, fact)).toMatchObject({ value: "Artikain", verification: null });
    await verify(DOC, v1.examId, fact, "confirmed");
    expect(await nurse(p)).toEqual(["Artikain"]);
    expect(await row(v1.examId, fact)).toEqual({ decision: "confirmed", corrected_value: "Artikain", version: 2 });
    // The same correction again after the other branch changed it is a new decision, not a repeat.
    await verify(DOCB2, v2.examId, fact, "corrected", "Prokain");
    await verify(DOC, v1.examId, fact, "corrected", "Artikain");
    expect(await nurse(p)).toEqual(["Artikain"]);
    // The same for a clearing, which is then no longer offered for undo once the other branch put the allergy back.
    await verify(DOC, v1.examId, fact, "corrected", NO_ALLERGY);
    await verify(DOCB2, v2.examId, fact, "confirmed");
    expect(await nurse(p)).toEqual(["Artikain"]);
    await verify(DOC, v1.examId, fact, "corrected", NO_ALLERGY);
    expect(await nurse(p)).toEqual([]);
  });

  it("two branches: a clearing the other branch undid is not listed for undo any more", async () => {
    const p = await patient(A, "Pasien Hapus Dua Cabang");
    const v0 = await visitWith(p, { kind: "allergy", value: "Lateks" });
    const fact = v0.factId!;
    const v1 = await visitWith(p, none);
    const v2 = await visitWith(p, { kind: "allergy", same_as: fact }, { doc: DOCB2, bc: BCB2, keepOpen: true });
    await verify(DOC, v1.examId, fact, "corrected", NO_ALLERGY);
    expect((await sheet(DOC, v1.v)).cleared_allergies).toMatchObject([{ fact_id: fact, value: "Lateks" }]);
    await verify(DOCB2, v2.examId, fact, "confirmed");
    const s = await sheet(DOC, v1.v);
    expect([s.cleared_allergies, s.cautions.map((c) => c.value)]).toEqual([[], ["Lateks"]]);
  });

  it("a merged patient: the correction made on the other file counts", async () => {
    const survivor = await patient(A, "Pasien Gabung");
    const merged = await patient(A, "Pasien Gabung Ganda");
    const v1 = await visitWith(merged, { kind: "allergy", value: "Obat bius" });
    const fact = v1.factId!;
    await verify(DOC, v1.examId, fact, "corrected", "Lidokain");
    const v2 = await visitWith(survivor, none, { doc: DOC2 });
    expect(await code(verify(DOC2, v2.examId, fact, "confirmed"))).toBe("ERR_NOT_FOUND"); // not this patient's yet
    await as(RO, (db) => db.query(`select patient_merge($1, $2, 'Berkas ganda sintetis')`, [survivor, merged]));
    await verify(DOC2, v2.examId, fact, "confirmed");
    expect(await readers(survivor, v2.v)).toEqual(all(["Lidokain"]));
  });

  it("the value shown: a decision changed since is refused with the version conflict, for Benar, Koreksi and Tidak ada alergi", async () => {
    const p = await patient(A, "Pasien Dua Dokter");
    const v1 = await visitWith(p, { kind: "allergy", value: "Obat bius" });
    const fact = v1.factId!;
    const v2 = await visitWith(p, none, { doc: DOCB2, bc: BCB2, keepOpen: true });
    const stale = (await shownFact(DOC, v1.v, fact)).shown!;
    const caution = async () => (await sheet(DOCB2, v2.v)).cautions.find((c) => c.fact_id === fact)?.shown;
    expect(await caution()).toBe(stale); // the warning and the intake list carry the same version
    await verify(DOCB2, v2.examId, fact, "corrected", "Lidokain", stale);
    for (const [decision, value] of [["confirmed", null], ["corrected", "Artikain"], ["corrected", NO_ALLERGY]] as const) {
      expect(await code(verify(DOC, v1.examId, fact, decision, value, stale))).toBe("ERR_VERSION_CONFLICT");
    }
    expect(await row(v1.examId, fact)).toBeUndefined();
    expect(await nurse(p)).toEqual(["Lidokain"]);
    const fresh = (await shownFact(DOC, v1.v, fact)).shown!;
    const k = key();
    const once = await as(DOC, (db) => verifyFact(db, k, v1.examId, fact, "confirmed", null, fresh));
    expect(await as(DOC, (db) => verifyFact(db, k, v1.examId, fact, "confirmed", null, fresh))).toEqual({ ...once, replayed: true }); // double submit
    expect(await nurse(p)).toEqual(["Lidokain"]);
    // Cleared at one branch while the other still shows it: the conflict, not a warning silently back.
    const before = (await caution())!;
    await clear(DOC, v1.v, fact, before);
    expect(await code(verify(DOCB2, v2.examId, fact, "confirmed", null, before))).toBe("ERR_VERSION_CONFLICT");
    expect(await nurse(p)).toEqual([]);
    // The undo carries the version of the clearing it lists.
    const v3 = await visitWith(p, { kind: "allergy", value: "Nikel" });
    const v4 = await visitWith(p, none);
    const nikel = (await sheet(DOC, v4.v)).cautions.find((c) => c.fact_id === v3.factId)!;
    await clear(DOC, v4.v, v3.factId!, nikel.shown);
    const listed = (await sheet(DOC, v4.v)).cleared_allergies[0];
    expect(listed).toMatchObject({ fact_id: v3.factId, value: "Nikel" });
    await verify(DOC, v4.examId, v3.factId!, "confirmed", null, listed.shown);
    expect(await nurse(p)).toEqual(["Nikel"]);
  });

  // Review of core-allergy.
  it("Benar pressed again on the BC's own text writes nothing: no new version, time or event", async () => {
    const p = await patient(A, "Pasien Benar Dua Kali");
    const v = await visitWith(p, { kind: "allergy", value: "Lateks" });
    const state = async () => [
      (await h.admin.query(`select version, verified_at::text from intake_verifications where fact_id = $1`, [v.factId])).rows,
      (await h.admin.query(`select count(*)::int as n from domain_events where type = 'IntakeVerified' and payload ->> 'fact_id' = $1`, [v.factId])).rows[0].n,
    ];
    await verify(DOC, v.examId, v.factId!, "confirmed");
    const once = await state();
    expect(once[1]).toBe(1);
    expect(await verify(DOC, v.examId, v.factId!, "confirmed")).toMatchObject({ version: 1 });
    expect(await state()).toEqual(once);
  });

  it("a signed sheet shows the text its own decision was made on, also when another branch decided before the signature", async () => {
    for (const [decision, value] of [["confirmed", null], ["corrected", "Lidokain"]] as const) {
      const p = await patient(A, `Pasien Tanda Tangan ${decision}`);
      const v1 = await visitWith(p, { kind: "allergy", value: "Obat bius" });
      const fact = v1.factId!;
      const v2 = await visitWith(p, { kind: "allergy", same_as: fact }, { doc: DOCB2, bc: BCB2, keepOpen: true });
      await verify(DOC, v1.examId, fact, decision, value);
      await verify(DOCB2, v2.examId, fact, "corrected", "Artikain");
      await as(DOC, (db) => signRecord(db, key(), v1.examId, stepUpForTests()));
      // Never "Artikain: Benar" or "Artikain, dikoreksi: Lidokain": this doctor did not decide on that text.
      expect(await shownFact(DOC, v1.v, fact)).toMatchObject({ value: "Obat bius", verification: { decision, corrected_value: value } });
      expect(await nurse(p)).toEqual(["Artikain"]);
    }
  });

  it("a bare Benar stored before 0206 over an earlier correction: the list and the warning show the same text, the BC's", async () => {
    const p = await patient(A, "Pasien Benar Lama");
    const v1 = await visitWith(p, { kind: "allergy", value: "Obat bius" });
    const fact = v1.factId!;
    await verify(DOC, v1.examId, fact, "corrected", "Lidokain");
    const v2 = await visitWith(p, { kind: "allergy", same_as: fact }, { doc: DOC2 });
    await verify(DOC2, v2.examId, fact, "confirmed");
    await h.admin.query(`update intake_verifications set corrected_value = null where examination_id = $1 and fact_id = $2`, [v2.examId, fact]); // as 0190 stored it
    const same = async () => [(await shownFact(DOC2, v2.v, fact)).value, ...(await sheet(DOC2, v2.v)).cautions.map((c) => c.value)];
    expect(await same()).toEqual(["Obat bius", "Obat bius"]);
    await as(DOC2, (db) => signRecord(db, key(), v2.examId, stepUpForTests()));
    expect(await same()).toEqual(["Obat bius", "Obat bius"]);
  });

  it("two doctors at the same moment on the same shown version: one decision counts, the other gets the conflict", async () => {
    for (let round = 0; round < 5; round++) {
      const p = await patient(A, `Pasien Serentak ${round}`);
      const v1 = await visitWith(p, { kind: "allergy", value: "Obat bius" });
      const v2 = await visitWith(p, none, { doc: DOCB2, bc: BCB2, keepOpen: true });
      const { shown } = await shownFact(DOC, v1.v, v1.factId!);
      const [cleared, corrected] = await Promise.all([
        code(clear(DOC, v1.v, v1.factId!, shown)),
        code(verify(DOCB2, v2.examId, v1.factId!, "corrected", "Lidokain", shown)),
      ]);
      expect([cleared, corrected].sort()).toEqual(["ERR_VERSION_CONFLICT", "ok"]);
      expect(await nurse(p)).toEqual(cleared === "ok" ? [] : ["Lidokain"]);
    }
  });

  it("with the shown version too: only the examining doctor, of this branch and this clinic, and only this patient's facts", async () => {
    const p = await patient(A, "Pasien Penolakan Versi");
    const v = await visitWith(p, { kind: "allergy", value: "Lateks" });
    const { shown } = await shownFact(DOC, v.v, v.factId!);
    for (const [who, want] of [[NUR, "ERR_FORBIDDEN"], [PH, "ERR_FORBIDDEN"], [BC, "ERR_FORBIDDEN"], [DOC2, "ERR_FORBIDDEN"], [DOCB2, "ERR_NOT_FOUND"], [BDOC, "ERR_NOT_FOUND"]] as const) {
      expect(await code(verify(who, v.examId, v.factId!, "confirmed", null, shown))).toBe(want);
    }
    const q = await patient(A, "Pasien Lain Versi");
    const other = await visitWith(q, { kind: "allergy", value: "Nikel" });
    // Another patient's fact is not found, whatever version is sent: the refusal tells nothing about it.
    const vp = await visitWith(p, none);
    for (const x of [shown, (await sheet(DOC, vp.v)).cautions[0].shown]) {
      expect(await code(verify(DOC, vp.examId, other.factId!, "confirmed", null, x))).toBe("ERR_NOT_FOUND");
    }
    expect((await h.admin.query(`select count(*)::int as n from intake_verifications where fact_id = any($1)`, [[v.factId, other.factId]])).rows[0].n).toBe(0);
  });
});

// fu-clinical (0209): the "Kunjungan lalu" line of the BC says what a doctor made of the fact, beside the BC's own words.
describe("Kunjungan lalu on the BC's page: the value in force and whether a doctor decided (0209)", () => {
  const verify = (d: P, examId: string, fact: string, decision: "confirmed" | "corrected", value: string | null = null) =>
    as(d, (db) => verifyFact(db, key(), examId, fact, decision, value));
  // The next visit of the patient, before its intake is written: what the BC reads there.
  async function lines(p: string, who = BC) {
    for (const v of open.splice(0)) await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v]);
    const v = (await h.admin.query(
      `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1)) returning id`,
      [A.tenantId, who.branch, p])).rows[0].id as string;
    open.push(v);
    const { history } = await as(who, (db) => visitIntake(db, v));
    return { v, history, line: history.map((f) => [f.kind, f.value, f.current, f.verifiedAt instanceof Date]) };
  }

  it("not decided, confirmed, corrected, cleared, put back: the BC's words stay beside the value in force", async () => {
    const p = await patient(A, "Pasien Baris Kunjungan Lalu");
    const v1 = await visitWith(p, { kind: "allergy", value: "Obat bius" });
    const fact = v1.factId!;
    expect((await lines(p)).line).toEqual([["allergy", "Obat bius", "Obat bius", false]]);
    const decided = async (decision: "confirmed" | "corrected", value: string | null = null, doc = DOC) => {
      const x = await visitWith(p, { kind: "medication", value: `Vitamin ${++n}` }, { doc });
      await verify(doc, x.examId, fact, decision, value);
      return (await lines(p)).line.find(([k]) => k === "allergy");
    };
    expect(await decided("confirmed")).toEqual(["allergy", "Obat bius", "Obat bius", true]);
    expect(await decided("corrected", "Lidokain")).toEqual(["allergy", "Obat bius", "Lidokain", true]);
    expect(await decided("confirmed", null, DOC2)).toEqual(["allergy", "Obat bius", "Lidokain", true]); // Benar keeps the correction (0206)
    expect(await decided("corrected", NO_ALLERGY)).toEqual(["allergy", "Obat bius", NO_ALLERGY, true]);
    expect((await h.admin.query(`select value from intake_facts where id = $1`, [fact])).rows[0].value).toBe("Obat bius");
  });

  it("every kind of fact, on either file of a merged patient, and at another branch", async () => {
    const p = await patient(A, "Pasien Baris Gabung");
    const dup = await patient(A, "Pasien Baris Gabung (ganda)");
    const x = await visitWith(dup, { kind: "medication", value: "Obat jerawat" });
    const fact = (await h.admin.query(`select f.id from intake_facts f join intakes i on i.id = f.intake_id where i.visit_id = $1`, [x.v])).rows[0].id as string;
    await verify(DOC, x.examId, fact, "corrected", "Isotretinoin 10 mg");
    expect((await lines(p)).line).toEqual([]);
    for (const v of open.splice(0)) await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v]);
    await as(RO, (db) => mergePatients(db, key(), p, dup, "Data ganda pasien yang sama"));
    const want = [["medication", "Obat jerawat", "Isotretinoin 10 mg", true]];
    expect((await lines(p)).line).toEqual(want);
    expect((await lines(p, BCB2)).line).toEqual(want);
  });

  it("carries the value only: not who decided nor in which examination; other branches, roles and clinics find nothing", async () => {
    const p = await patient(A, "Pasien Baris Tertutup");
    const v1 = await visitWith(p, { kind: "allergy", value: "Nikel" });
    await verify(DOC, v1.examId, v1.factId!, "corrected", "Nikel, ruam");
    const { v, history } = await lines(p);
    const raw = (await as(BC, (db) => db.query(`select pendampingan_visit($1) as r`, [v]))).rows[0].r as { history: object[] };
    expect(Object.keys(raw.history[0]).sort()).toEqual(["current_value", "id", "kind", "provenance", "sent_at", "value", "verified_at"]);
    expect(JSON.stringify(raw)).not.toContain(v1.examId);
    expect(history).toHaveLength(1);
    const bbc = await person(B, "bc");
    for (const who of [BCB2, NUR, PH, DOCB2, BDOC, bbc]) expect(await code(as(who, (db) => visitIntake(db, v)))).toBe("ERR_NOT_FOUND");
  });
});
