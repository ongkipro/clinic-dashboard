// Rule 171 (ACCESS-02, 0248): the copy of a record holds other branches only with the patient's consent (its day and who recorded it are stored and
// logged); the current medicines are shown at every branch where the patient has an open visit, without asking.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { publish } from "../../src/modules/catalog/catalog";
import { openExam, saveAnswers, saveExam } from "../../src/modules/clinical/exam/exam";
import { openIntake, saveIntake, sendIntake } from "../../src/modules/clinical/intake/intake";
import { patientMedicines } from "../../src/modules/clinical/intake/medicines";
import { requestRecordCopy, signRecord } from "../../src/modules/clinical/records/records";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { copyTasks, sendCopyTask } from "../../src/modules/privacy/copy-tasks";
import { logDsr, verifyDsrIdentity } from "../../src/modules/privacy/requests";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];
const STEP = stepUpForTests();

async function tenant(state = "live"): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Cakupan Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("C1"), b2: await br("C2") };
}
async function person(t: T, roles: Role | Role[], ...branches: string[]): Promise<P> {
  const rs = Array.isArray(roles) ? roles : [roles];
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`rcs${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Persetujuan ${n}` });
  for (const role of rs) {
    const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
    if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  }
  return { acc, staffId, tenantId: t.tenantId, role: rs[0], branch: TENANT_WIDE.includes(rs[0]) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>, role?: Role) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: role ?? p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const reason = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e as { reason?: string }).reason ?? (e as Error).message);
const key = () => crypto.randomUUID();

// A synthetic patient: an adult with a (synthetic, sealed-format) NIK by default; a newborn with no number.
async function patient(t: T, name = "Pasien Persetujuan", birth = "1990-01-01", newborn = false): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, no_identity_reason, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), $2, $4::date, 'female', $5, $6, $7, $8, 'islam', 'Karyawan', 's1', 'kawin', $3,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`,
    [t.tenantId, name, t.b1, birth, newborn ? "newborn_via_guardian" : "nik",
     newborn ? null : `v1.1.${id}.${id}.${id}`, newborn ? null : (id + id).slice(0, 43), newborn ? "Bayi sintetis" : null],
  )).rows[0].id as string;
}
async function visit(t: T, patientId: string, branch = t.b1): Promise<string> {
  return (await h.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1)) returning id`,
    [t.tenantId, branch, patientId],
  )).rows[0].id as string;
}
let A: T; let B: T;
let OWN: P; let DOC: P; let DOC2: P; let RO: P; let RO2: P; let FH: P; let BC: P; let FO: P; let NUR2: P; let PH2: P; let TH2: P; let BC2: P; let FO2: P; let BRO: P; let BDOC: P;
let both: string; // signed at both branches
const today = async () => (await h.admin.query(`select (now() at time zone 'Asia/Jakarta')::date::text as d, ((now() at time zone 'Asia/Jakarta')::date + 1)::text as t`)).rows[0] as { d: string; t: string };

async function signed(doc: P, p: string, text: string, branch: string): Promise<string> {
  const v = await visit(A, p, branch);
  const { examId } = await as(doc, (db) => openExam(db, key(), v));
  await as(doc, (db) => saveExam(db, key(), examId, { subjective: "Keluhan", objective: "Temuan", assessment: text, plan_note: "Kontrol", icd10_codes: ["L70.0"] }));
  await as(doc, (db) => signRecord(db, key(), examId, STEP));
  await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v]);
  return v;
}

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head", A.b1);
  DOC = await person(A, "doctor", A.b1); DOC2 = await person(A, "doctor", A.b2); RO = await person(A, "records_officer", A.b1); RO2 = await person(A, "records_officer", A.b2);
  BC = await person(A, "bc", A.b1); FO = await person(A, "fo_cashier", A.b1);
  NUR2 = await person(A, "nurse", A.b2); PH2 = await person(A, "pharmacist", A.b2); TH2 = await person(A, "therapist", A.b2); BC2 = await person(A, "bc", A.b2); FO2 = await person(A, "fo_cashier", A.b2);
  BRO = await person(B, "records_officer", B.b1); BDOC = await person(B, "doctor", B.b1);
  both = await patient(A, "Pasien Dua Cabang");
  await signed(DOC, both, "Akne cabang satu", A.b1);
  await signed(DOC2, both, "Melasma cabang dua", A.b2);
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

const copy = (who: P, p: string, on: string | null = null, k = key()) => as(who, (db) => requestRecordCopy(db, k, p, "Permintaan pasien", on));
const audits = async (id: string) => (await h.admin.query(`select reason_code, staff_id from audit_events where object_id = $1 order by seq`, [id])).rows;

describe("the copy of a record across branches", () => {
  it("without consent: only the asking branch, and the copy says so", async () => {
    const out = await copy(RO, both);
    const pdf = out.pdf.toString("latin1");
    expect(out.recordCount).toBe(1);
    expect(pdf).toContain("Akne cabang satu");
    expect(pdf).not.toContain("Melasma");
    expect(pdf).toContain("Isi: rekam medis di cabang C1 saja");
    expect((await copy(RO2, both)).pdf.toString("latin1")).not.toContain("Akne cabang satu");
    expect((await h.admin.query(`select all_branches, consented_on from record_copy_requests where id = $1`, [out.requestId])).rows[0]).toEqual({ all_branches: false, consented_on: null });
    expect((await audits(out.requestId))[0].reason_code).toBe("record_copy_produced");
  });

  it("with consent: every branch, with the day and who recorded it on the request, and a log entry of its own", async () => {
    const { d } = await today();
    const k = key();
    const out = await copy(RO, both, d, k);
    const pdf = out.pdf.toString("latin1");
    expect(out.recordCount).toBe(2);
    for (const t of ["Akne cabang satu", "Melasma cabang dua", "Isi: rekam medis di semua cabang, dengan persetujuan pasien tanggal"]) expect(pdf, t).toContain(t);
    expect((await h.admin.query(`select all_branches, consented_on::text, requested_by from record_copy_requests where id = $1`, [out.requestId])).rows[0]).toEqual({ all_branches: true, consented_on: d, requested_by: RO.staffId });
    expect((await audits(out.requestId))[0]).toEqual({ reason_code: "record_copy_produced_all_branches", staff_id: RO.staffId });
    // A double click is one request; the same key without the consent is another request and is refused.
    expect(await copy(RO, both, d, k)).toMatchObject({ requestId: out.requestId, replayed: true, recordCount: 2 });
    expect(await code(copy(RO, both, null, k))).toBe("ERR_IDEMPOTENCY_CONFLICT");
  });

  it("refuses a day that has not come, the wrong role, a branch the patient never visited and another clinic", async () => {
    const { d, t } = await today();
    expect(await reason(copy(RO, both, t))).toBe("consented_on");
    // Nor a day before the patient first came: a year typed as 0026 or 1926.
    for (const old of ["0026-12-24", "1926-12-24"]) expect(await reason(copy(RO, both, old)), old).toBe("consented_on");
    for (const who of [FO, BC]) expect(await code(copy(who, both, d)), who.role).toBe("ERR_FORBIDDEN");
    const only2 = await patient(A, "Hanya Cabang Dua");
    await signed(DOC2, only2, "Rosasea", A.b2);
    expect(await code(copy(RO, only2, d))).toBe("ERR_NOT_FOUND"); // consent does not open a patient the branch never saw
    for (const who of [BRO, BDOC]) expect(await code(copy(who, both, d)), who.role).toBe("ERR_NOT_FOUND");
  });

  it("a request from before keeps the content it had; the call without the question gives the asking branch only", async () => {
    const old = (await h.admin.query(`insert into record_copy_requests (tenant_id, branch_id, patient_id, record_count, reason, requested_by, requested_as) values ($1, $2, $3, 2, 'Permintaan lama', $4, 'records_officer') returning id`,
      [A.tenantId, A.b1, both, RO.staffId])).rows[0].id as string;
    const data = (id: string) => as(RO, async (db) => (await db.query(`select record_copy_data($1) as r`, [id])).rows[0].r);
    expect((await data(old)).records).toHaveLength(2);
    const two = await as(RO, async (db) => (await db.query(`select record_copy_request($1, 'Permintaan pasien') as r`, [both])).rows[0].r as { request_id: string; record_count: number });
    expect(two.record_count).toBe(1);
    expect((await data(two.request_id)).scope).toMatchObject({ all_branches: false, branch_name: "C1" });
  });

  it("whoever checks the copy sees its scope, and a later record of a branch left out does not make it outdated", async () => {
    const p = await patient(A, "Pasien Tugas Salinan");
    await signed(DOC, p, "Satu", A.b1);
    await signed(DOC2, p, "Dua", A.b2);
    const { id } = await as(OWN, (db) => logDsr(db, key(), { patientId: p, requester: "patient", right: "access", channel: "in_person", receivedAt: new Date(Date.now() - 3_600_000) }));
    await as(OWN, (db) => verifyDsrIdentity(db, id, "ktp_in_person"));
    await as(OWN, (db) => sendCopyTask(db, key(), id, A.b1));
    const task = async () => (await as(DOC, (db) => copyTasks(db))).find((t) => t.patient_id === p)!.copy;
    await copy(RO, p);
    expect(await task()).toMatchObject({ records: 1, all_branches: false, consented_on: null, left_out: true, outdated: false });
    await signed(DOC2, p, "Dua lagi", A.b2);
    expect((await task())!.outdated).toBe(false);
    const { d } = await today();
    await copy(RO, p, d);
    expect(await task()).toMatchObject({ records: 3, all_branches: true, consented_on: d, left_out: false, outdated: false });
    await signed(DOC2, p, "Dua terakhir", A.b2);
    expect((await task())!.outdated).toBe(true);
  });
});

describe("current medicines at every branch with an open visit", () => {
  const meds = (who: P, p: string) => as(who, (db) => patientMedicines(db, p));
  it("told at one branch, shown at the other while a visit is open there; not without an open visit, not to other roles, not to another clinic", async () => {
    const p = await patient(A, "Pasien Obat");
    const v1 = await visit(A, p, A.b1);
    const { intakeId } = await as(BC, (db) => openIntake(db, key(), v1));
    await as(BC, (db) => saveIntake(db, key(), intakeId, { complaint: "Kontrol jerawat", facts: [{ kind: "allergy", value: "Penisilin" }, { kind: "medication", value: "Isotretinoin 10 mg" }] }));
    await as(BC, (db) => sendIntake(db, key(), intakeId));
    for (const who of [DOC2, NUR2, TH2, PH2]) expect(await code(meds(who, p)), who.role).toBe("ERR_NOT_FOUND"); // never seen at branch 2
    const v2 = await visit(A, p, A.b2);
    for (const who of [DOC2, NUR2, TH2, PH2, DOC, FH]) expect((await meds(who, p)).told?.value, who.role).toBe("Isotretinoin 10 mg");
    for (const who of [BC2, FO2, RO2]) expect(await code(meds(who, p)), who.role).toBe("ERR_FORBIDDEN");
    expect(await code(meds(BDOC, p))).toBe("ERR_NOT_FOUND");
    // What the patient tells the doctor stands beside it.
    const { examId } = await as(DOC2, (db) => openExam(db, key(), v2));
    await as(DOC2, (db) => saveAnswers(db, key(), examId, { medication: { a: "yes", note: "Warfarin" } }));
    expect((await meds(NUR2, p)).told_doctor).toMatchObject({ answer: "yes", note: "Warfarin" });
    await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v2]);
    expect(await code(meds(NUR2, p))).toBe("ERR_NOT_FOUND"); // the visit is over
    expect(await code(meds(DOC, p))).toBe("ok");
  });

  it("holds what the clinic prescribed in the last 90 days, at any branch; not a draft, not an old one", async () => {
    const p = await patient(A, "Pasien Resep");
    const v = await visit(A, p, A.b1);
    await visit(A, p, A.b2);
    const ver = (await as(OWN, (db) => publish(db, { kind: "product", code: "RCS-1" }, { name: "Krim Tretinoin", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 50_000 }, "Produk"))).versionId;
    const c = h.admin;
    try {
      await c.query("begin");
      await c.query("set local session_replication_role = replica"); // fixture rows only
      await c.query("alter table prescriptions disable trigger prescriptions_guard");
      await c.query("alter table prescription_items disable trigger prescription_items_guard");
      const rx = async (state: string, ago: string, signa: string) => {
        const id = (await c.query(`insert into prescriptions (tenant_id, branch_id, visit_id, patient_id, prescriber_staff_id, state, command_key, signed_at, valid_until, set48_snapshot)
           values ($1, $2, $3, $4, $5, $6, $7, case when $6 = 'signed' then now() - $8::interval end, case when $6 = 'signed' then now() + interval '30 days' end, case when $6 = 'signed' then '{}'::jsonb end) returning id`,
          [A.tenantId, A.b1, v, p, DOC.staffId, state, `fixture-${key()}`, ago])).rows[0].id as string;
        await c.query(`insert into prescription_items (tenant_id, branch_id, visit_id, prescription_id, catalog_version_id, stock_item_id, signa, quantity) values ($1, $2, $3, $4, $5, gen_random_uuid(), $6, 1)`, [A.tenantId, A.b1, v, id, ver, signa]);
      };
      await rx("signed", "10 days", "Oles malam hari");
      await rx("signed", "120 days", "Resep lama");
      await rx("draft", "0 days", "Masih draf");
      await c.query("alter table prescriptions enable always trigger prescriptions_guard");
      await c.query("alter table prescription_items enable always trigger prescription_items_guard");
      await c.query("commit");
    } catch (e) {
      await c.query("rollback");
      throw e;
    }
    const m = await meds(NUR2, p);
    expect(m.prescribed.map((x) => [x.name, x.signa])).toEqual([["Krim Tretinoin", "Oles malam hari"]]);
    expect(m.told).toBeNull();
  });
});
