// HYG-AUDIT-15 (PR-13, 0149): every un-cleared allergy fact of the patient's merge cluster is a caution, on the exam
// sheet, the nurse's (Ruang) and pharmacist's reader (patient_cautions) and the doctor's queue count; NO_ALLERGY is
// never one. A doctor's intake_verify correction clears or replaces only the fact it names; a later "no allergy"
// answer hides nothing; "same as before" and a retyped value never repeat an allergy, and a doctor-verified fact wins
// over an unverified duplicate; a hidden, already-cleared or other patient's fact cannot be cleared; another tenant can
// neither read nor clear. Synthetic data on a local database (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { examQueue, examSheet, openExam, verifyFact } from "../../src/modules/clinical/exam/exam";
import { type FactInput, NO_ALLERGY, openIntake, patientCautions, saveIntake, sendIntake } from "../../src/modules/clinical/intake/intake";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Alergi Sintetis', 'emkm')`, [tenantId]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'AL1', 'AL1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`alg${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Alergi ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, staffId, tenantId: t.tenantId, role, branch: t.b1 };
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
async function visitWith(p: string, fact: FactInput) {
  for (const v of open.splice(0)) await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v]);
  const v = (await h.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1)) returning id`,
    [A.tenantId, A.b1, p],
  )).rows[0].id as string;
  const { intakeId } = await as(BC, (db) => openIntake(db, key(), v));
  await as(BC, (db) => saveIntake(db, key(), intakeId, { complaint: "Kontrol jerawat", facts: [fact] }));
  await as(BC, (db) => sendIntake(db, key(), intakeId));
  const { examId } = await as(DOC, (db) => openExam(db, key(), v));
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
let DOC: P; let BC: P; let NUR: P; let PH: P; let BDOC: P; let BNUR: P;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  DOC = await person(A, "doctor"); BC = await person(A, "bc"); NUR = await person(A, "nurse"); PH = await person(A, "pharmacist");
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
