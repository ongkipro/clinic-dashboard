// CLINICAL-39 (0228): the copy of a record as a task. The privacy officer passes a verified access request to one branch; a doctor there checks the
// newest copy (after 48 hours the facility head may); only that copy is handed over. The officer reads no record, the branch no request.
// Also the letter of PR-92 (its print is audited, privacy officers only). Synthetic data (MIG-2).
import { createHash } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { officerText } from "../../src/app/(app)/salinan-rekam-medis/labels";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { approveCopyTask, copyTaskFor, copyTasks, dataOfficers, moveCopyTask, openTaskCopy, sendCopyTask, setCopyReady } from "../../src/modules/privacy/copy-tasks";
import { breachLetterPrinted, recordBreach } from "../../src/modules/privacy/privacy";
import { closeDsr, confirmCopyHandoff, logDsr, verifyDsrIdentity } from "../../src/modules/privacy/requests";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "auditor", "purchasing", "marketing", "central_cs"];

async function tenant(name: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = async (c: string, nm: string) =>
    (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Uji') returning id`, [tenantId, c, nm])).rows[0].id as string;
  return { tenantId, b1: await br("LD1", "Kemang"), b2: await br("LD2", "Bintaro") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`cpy${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Lead ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();
// the check as the page does it: the file is opened, then confirmed
const check = async (p: P, task: string, c: string, k = key()) => (await as(p, (db) => openTaskCopy(db, c)), as(p, (db) => approveCopyTask(db, k, task, c)));
const raw = (sql: string, args: unknown[] = []) => h.admin.query(sql, args).then(() => "ok", (e) => `raw:${e.code}`);
async function mkPatient(t: T, phone: string, by: P) {
  const id = (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation,
       education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Sintetis', '1990-01-01', 'female', 'nik', 'v1.1.aa.bb.cc', $2, 'islam', 'Karyawan', 's1',
       'kawin', $3, $4, 'fo_cashier') returning id`, [t.tenantId, createHash("sha256").update(phone).digest("base64url").slice(0, 43), t.b1, by.staffId])).rows[0].id as string;
  await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value, is_primary) values ($1, $2, 'phone', $3, true)`, [t.tenantId, id, phone]);
  return id;
}

let A: T; let B: T;
let OWN: P; let APD: P; let AP: P; let FO: P; let RO: P; let DOC: P; let DOC2: P; let FH: P; let BOWN: P; let BDOC: P;

async function visit(t: T, branch: string, patient: string, by: P) {
  await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4)`, [t.tenantId, branch, patient, by.staffId]);
}
const copy = async (t: T, branch: string, patient: string, by: P, records = 2) =>
  (await h.admin.query(`insert into record_copy_requests (tenant_id, branch_id, patient_id, record_count, reason, requested_by, requested_as)
     values ($1, $2, $3, $4, 'Salinan sintetis', $5, 'records_officer') returning id`, [t.tenantId, branch, patient, records, by.staffId])).rows[0].id as string;
async function request(patient: string, verified = true) {
  const { id } = await as(OWN, (db) => logDsr(db, key(), { patientId: patient, requester: "patient", right: "access", channel: "in_person", receivedAt: new Date(Date.now() - 3_600_000) }));
  if (verified) await as(OWN, (db) => verifyDsrIdentity(db, id, "ktp_in_person"));
  return id;
}
// a moment after the copy was made: the hand-over has milliseconds, the copy microseconds
// without a fingerprint: the app knows the file (0355)
const handOver = async (id: string, copyRequestId: string, sha: string | null = null) => (await h.admin.query(`select pg_sleep(0.02)`), as(OWN, (db) => confirmCopyHandoff(db, id, { copyRequestId, artifactSha256: sha, channel: "in_person", handedOffAt: new Date(), handoffRef: `SR-${++n}` })));

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT Klinik Salinan Sintetis"); B = await tenant("PT Klinik Lain Salinan Sintetis");
  OWN = await person(A, "owner"); APD = await person(A, "admin_pusat"); AP = await person(A, "admin_pusat"); FO = await person(A, "fo_cashier", A.b1);
  RO = await person(A, "records_officer", A.b1); DOC = await person(A, "doctor", A.b1); DOC2 = await person(A, "doctor", A.b2); FH = await person(A, "facility_head", A.b1);
  await h.admin.query(`insert into staff_duties (tenant_id, staff_id, duty, assigned_by) values ($1, $2, 'data_protection', $3)`, [A.tenantId, APD.staffId, OWN.staffId]);
  BOWN = await person(B, "owner"); BDOC = await person(B, "doctor", B.b1);
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

const waiting = async (subject: string) => (await h.admin.query(`select count(*)::int as n from notifications where subject_id = $1 and acknowledged_at is null and settled_at is null`, [subject])).rows[0].n as number;
describe("the copy of a record as a task (CLINICAL-39)", () => {
  it("officer to branch, doctor checks the newest copy, only that copy is handed over", async () => {
    const pt = await mkPatient(A, "+6281400000001", FO);
    await visit(A, A.b1, pt, FO);
    const unverified = await request(pt, false);
    expect(await why(as(OWN, (db) => sendCopyTask(db, key(), unverified, A.b1)))).toBe("ERR_VERSION_CONFLICT:identity_unverified");
    await as(OWN, (db) => closeDsr(db, unverified, { outcome: "withdrawn", basisCode: "withdrawn_by_requester", withdrawalSource: "in_person", withdrawalAttestation: "Uji sintetis" }));
    const id = await request(pt);
    const old = await copy(A, A.b1, pt, RO);
    expect(await as(APD, (db) => copyTaskFor(db, id))).toMatchObject({ branches: [{ id: A.b1, name: expect.any(String) }], task: null, old_copies: [] });
    expect(await why(as(APD, (db) => sendCopyTask(db, key(), id, A.b2)))).toMatch(/^ERR_NOT_FOUND/); // never seen there
    const k = key();
    const task = await as(APD, (db) => sendCopyTask(db, k, id, A.b1));
    expect(await as(APD, (db) => sendCopyTask(db, k, id, A.b1))).toBe(task); // double click
    expect(await as(OWN, (db) => sendCopyTask(db, key(), id, A.b1))).toBe(task); // a second officer: the same task

    // A copy made before the task is not the answer to it.
    expect((await as(DOC, copyTasks)).find((x) => x.id === task)).toMatchObject({ patient_id: pt, approved_at: null, copy: null, may_approve: false });
    expect(await why(as(DOC, (db) => approveCopyTask(db, key(), task, old)))).toBe("ERR_VERSION_CONFLICT:copy_changed");
    const first = await copy(A, A.b1, pt, RO);
    expect(await why(handOver(id, first))).toBe("ERR_VERSION_CONFLICT:copy_not_approved");
    const second = await copy(A, A.b1, pt, RO, 3);
    expect((await as(DOC, copyTasks)).find((x) => x.id === task)).toMatchObject({ copy: { id: second, records: 3 }, may_approve: true });
    expect(await why(as(DOC, (db) => approveCopyTask(db, key(), task, first)))).toBe("ERR_VERSION_CONFLICT:copy_changed");
    expect((await as(RO, copyTasks)).find((x) => x.id === task)).toMatchObject({ may_approve: false });
    expect(await why(as(RO, (db) => approveCopyTask(db, key(), task, second)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(FH, (db) => approveCopyTask(db, key(), task, second)))).toBe("ERR_FORBIDDEN:doctor_first");
    const k2 = key();
    expect(await check(DOC, task, second, k2)).toBe(task);
    expect(await as(DOC, (db) => approveCopyTask(db, k2, task, second))).toBe(task);
    expect(await why(as(DOC, (db) => approveCopyTask(db, key(), task, second)))).toBe("ERR_VERSION_CONFLICT:already_approved");
    expect((await as(OWN, (db) => copyTaskFor(db, id))).task).toMatchObject({ copy_request_id: second, approved_by: expect.any(String), approved_at: expect.any(String) });
    expect(await why(handOver(id, first))).toBe("ERR_VERSION_CONFLICT:copy_not_approved");
    expect(await handOver(id, second)).toEqual(expect.any(String));
    expect((await h.admin.query(`select reason_code from audit_events where object_id = $1 order by seq`, [task])).rows.map((r) => r.reason_code)).toEqual(["record_copy_task_sent", "record_copy_task_approved"]);
    // The branch is told once by role, the officer who sent it by name; ids only.
    const told = async (kind: string, subject: string) => (await h.admin.query(`select type, recipient_role, branch_id, recipient_staff_id from notifications where subject_kind = $1 and subject_id = $2 order by recipient_role`, [kind, subject])).rows;
    expect((await told("record_copy_task", task)).map((x) => [x.recipient_role, x.branch_id])).toEqual(["doctor", "facility_head", "records_officer"].map((r) => [r, A.b1]));
    expect(await told("data_subject_request", id)).toMatchObject([{ type: "record_copy_checked", recipient_staff_id: APD.staffId }]);
    // 0312: checked, so nobody of the branch is asked any more; the officer's own notice waits for the hand-over and the answer.
    expect(await waiting(task)).toBe(0);
    expect(await waiting(id)).toBe(1);
  });

  it("the branch reads who hands the copy over, by name: the holder of the duty, else the owner (0590)", async () => {
    const name = async (p: P) => (await h.admin.query(`select display_name d from staff where id = $1`, [p.staffId])).rows[0].d as string;
    for (const p of [RO, DOC, FH, DOC2]) expect(await as(p, dataOfficers), p.role).toEqual([await name(APD)]); // never AP, who has no duty
    expect(await as(BDOC, dataOfficers)).toEqual([await name(BOWN)]); // another clinic: nobody holds the duty there
    for (const p of [FO, OWN, AP]) expect(await why(as(p, dataOfficers)), p.role).toMatch(/^ERR_FORBIDDEN/);
    const ended = await person(A, "admin_pusat"); // had the duty once: no longer named
    await h.admin.query(`insert into staff_duties (tenant_id, staff_id, duty, assigned_by, ended_by, ended_at) values ($1, $2, 'data_protection', $3, $3, clock_timestamp())`, [A.tenantId, ended.staffId, OWN.staffId]);
    expect(await as(RO, dataOfficers)).toEqual([await name(APD)]);
    expect(officerText(["Rani"])).toBe("petugas pelindungan data (Rani)");
    expect(officerText(["Rani", "Budi"])).toBe("petugas pelindungan data (Rani atau Budi)");
    expect(officerText([])).toBe("petugas pelindungan data");
  });

  it("the officer sets the day and the branch where the copy waits (0343): the last one counts, once per press; refused for others", async () => {
    const pt = await mkPatient(A, "+6281400000098", FO);
    await visit(A, A.b1, pt, FO); await visit(A, A.b2, pt, FO);
    const wib = (days: number) => new Date(Date.now() + 7 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
    const unverified = await request(pt, false);
    expect(await why(as(OWN, (db) => setCopyReady(db, key(), unverified, A.b1, wib(2))))).toBe("ERR_VERSION_CONFLICT:identity_unverified");
    await as(OWN, (db) => closeDsr(db, unverified, { outcome: "withdrawn", basisCode: "withdrawn_by_requester", withdrawalSource: "in_person", withdrawalAttestation: "Uji sintetis" }));
    const id = await request(pt);
    expect((await as(OWN, (db) => copyTaskFor(db, id))).ready ?? null).toBeNull();
    for (const day of [-1, 61]) expect(await why(as(OWN, (db) => setCopyReady(db, key(), id, A.b1, wib(day))))).toBe("ERR_INVALID_INPUT:ready_on");
    const k = key();
    const first = await as(APD, (db) => setCopyReady(db, k, id, A.b1, wib(2)));
    expect(await as(APD, (db) => setCopyReady(db, k, id, A.b1, wib(2)))).toBe(first); // double click
    await as(OWN, (db) => setCopyReady(db, key(), id, A.b2, wib(3)));
    expect((await as(OWN, (db) => copyTaskFor(db, id))).ready).toMatchObject({ ready_on: wib(3) });
    for (const p of [AP, FO, RO, DOC, FH]) expect(await why(as(p, (db) => setCopyReady(db, key(), id, A.b1, wib(2)))), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(BOWN, (db) => setCopyReady(db, key(), id, B.b1, wib(2))))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(OWN, (db) => setCopyReady(db, key(), id, B.b1, wib(2))))).toMatch(/^ERR_NOT_FOUND/); // a branch of another clinic
  });
  it("today and the sixtieth day are those of the branch where the copy waits, not of Jakarta (0420)", async () => {
    const pt = await mkPatient(A, "+6281400000097", FO);
    await visit(A, A.b1, pt, FO);
    const id = await request(pt);
    // A zone far enough away has another date than Jakarta at every hour; the branches of a clinic are WIB, WITA or WIT, where that is one or two hours a night.
    const zone = new Date(Date.now() + 7 * 3_600_000).getUTCHours() < 17 ? "Pacific/Pago_Pago" : "Pacific/Kiritimati";
    const day = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(Date.now() + n * 86_400_000));
    await h.admin.query(`alter table branches drop constraint branches_timezone_check`);
    try {
      await h.admin.query(`update branches set timezone = $2 where id = $1`, [A.b1, zone]);
      for (const n of [-1, 61]) expect(await why(as(OWN, (db) => setCopyReady(db, key(), id, A.b1, day(n))))).toBe("ERR_INVALID_INPUT:ready_on");
      for (const n of [0, 60]) expect(await why(as(OWN, (db) => setCopyReady(db, key(), id, A.b1, day(n))))).toBe("ok");
    } finally {
      await h.admin.query(`update branches set timezone = 'Asia/Jakarta' where id = $1`, [A.b1]);
      await h.admin.query(`alter table branches add constraint branches_timezone_check check (timezone in ('Asia/Jakarta','Asia/Makassar','Asia/Jayapura'))`);
    }
  });

  it("after 48 hours without a doctor the facility head may check it", async () => {
    const pt = await mkPatient(A, "+6281400000002", FO);
    await visit(A, A.b1, pt, FO);
    const id = await request(pt);
    const task = await as(OWN, (db) => sendCopyTask(db, key(), id, A.b1));
    const c = await copy(A, A.b1, pt, RO);
    await h.admin.query(`alter table record_copy_tasks disable trigger record_copy_tasks_guard`);
    await h.admin.query(`update record_copy_tasks set sent_at = sent_at - interval '49 hours' where id = $1`, [task]);
    await h.admin.query(`alter table record_copy_tasks enable always trigger record_copy_tasks_guard`);
    expect((await as(FH, copyTasks)).find((x) => x.id === task)).toMatchObject({ may_approve: true });
    expect(await check(FH, task, c)).toBe(task);
  });

  it("refuses the wrong role, branch and clinic, and direct writes", async () => {
    const pt = await mkPatient(A, "+6281400000003", FO);
    await visit(A, A.b1, pt, FO);
    const id = await request(pt);
    for (const p of [AP, FO, DOC, RO, FH]) {
      expect(await why(as(p, (db) => copyTaskFor(db, id))), p.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(as(p, (db) => sendCopyTask(db, key(), id, A.b1))), p.role).toMatch(/^ERR_FORBIDDEN/);
    }
    expect(await why(as(BOWN, (db) => copyTaskFor(db, id)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(BOWN, (db) => sendCopyTask(db, key(), id, A.b1)))).toMatch(/^ERR_NOT_FOUND/);
    const task = await as(OWN, (db) => sendCopyTask(db, key(), id, A.b1));
    const c = await copy(A, A.b1, pt, RO);
    for (const p of [OWN, FO, AP]) expect(await why(as(p, copyTasks)), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect((await as(DOC2, copyTasks)).map((x) => x.id)).not.toContain(task);
    expect(await why(as(DOC2, (db) => approveCopyTask(db, key(), task, c)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await as(BDOC, copyTasks)).toEqual([]);
    expect(await why(as(BDOC, (db) => approveCopyTask(db, key(), task, c)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(OWN, (db) => db.query(`select * from record_copy_tasks`)))).toBe("raw:42501");
    expect(await raw(`update record_copy_tasks set due_at = now() where id = $1`, [task])).toBe("raw:42501");
    expect(await raw(`delete from record_copy_tasks where id = $1`, [task])).toBe("raw:42501");
  });
});

// A signed record of the patient at b1: what a copy holds.
async function signed(patient: string) {
  const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [A.tenantId, A.b1, patient, FO.staffId])).rows[0].id;
  const e = (await h.admin.query(`insert into examinations (tenant_id, branch_id, visit_id, patient_id, author_id, state, subjective) values ($1, $2, $3, $4, $5, 'draft', 'ISI_KLINIS_SINTETIS') returning id`,
    [A.tenantId, A.b1, v, patient, DOC.staffId])).rows[0].id as string;
  await h.admin.query(`update examinations set state = 'signed', signed_at = clock_timestamp(), signed_by = $2, signed_as = 'doctor', content_hash = repeat('a', 64) where id = $1`, [e, DOC.staffId]);
  await version(e, 1);
  return e;
}
const version = (exam: string, v: number) => h.admin.query(`insert into record_versions (tenant_id, branch_id, examination_id, version, kind, content, content_hash, delta, reason, created_by, created_as)
   values ($1, $2, $3, $4, $5, '{"subjective":"ISI_KLINIS_SINTETIS"}'::jsonb, repeat('a', 64), $6::jsonb, $7, $8, 'doctor')`,
  [A.tenantId, A.b1, exam, v, v === 1 ? "original" : "correction", v === 1 ? null : '{"subjective":"x"}', v === 1 ? null : "Koreksi sintetis", DOC.staffId]);
const found = async (p: P, task: string) => (await as(p, copyTasks)).find((x) => x.id === task);

describe("the check is a real check (0239)", () => {
  it("the doctor opens the copy somebody else made, without making a newer one; others do not", async () => {
    const pt = await mkPatient(A, "+6281400000011", FO);
    await signed(pt);
    const id = await request(pt);
    const before = await copy(A, A.b1, pt, RO, 1);
    const task = await as(OWN, (db) => sendCopyTask(db, key(), id, A.b1));
    expect(await why(as(DOC, (db) => openTaskCopy(db, before)))).toMatch(/^ERR_NOT_FOUND/); // not the copy of the task
    const c = await copy(A, A.b1, pt, RO, 1);
    const pdf = await as(DOC, (db) => openTaskCopy(db, c));
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect((await found(DOC, task))?.copy).toMatchObject({ id: c, outdated: false });
    expect((await h.admin.query(`select staff_id, reason_code from audit_events where object_id = $1 order by seq`, [c])).rows).toEqual([{ staff_id: DOC.staffId, reason_code: "record_copy_rendered" }]);
    for (const p of [OWN, FO, AP]) expect(await why(as(p, (db) => openTaskCopy(db, c))), p.role).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [DOC2, BDOC]) expect(await why(as(p, (db) => openTaskCopy(db, c))), p.role).toMatch(/^ERR_NOT_FOUND/);
    await as(DOC, (db) => approveCopyTask(db, key(), task, c));
    await as(FH, (db) => openTaskCopy(db, c)); // the checked copy stays open to the branch
  });

  it("a copy made before a later signature or correction is not complete: a new one is needed", async () => {
    const pt = await mkPatient(A, "+6281400000012", FO);
    const exam = await signed(pt);
    const id = await request(pt);
    const task = await as(OWN, (db) => sendCopyTask(db, key(), id, A.b1));
    const c = await copy(A, A.b1, pt, RO, 1);
    await version(exam, 2);
    expect(await found(DOC, task)).toMatchObject({ copy: { id: c, outdated: true }, may_approve: false });
    expect(await why(as(DOC, (db) => approveCopyTask(db, key(), task, c)))).toBe("ERR_VERSION_CONFLICT:copy_outdated");
    expect(await why(as(DOC, (db) => openTaskCopy(db, c)))).toBe("ERR_VERSION_CONFLICT:copy_outdated"); // it would show another content than the file
    const c2 = await copy(A, A.b1, pt, RO, 1);
    expect(await found(DOC, task)).toMatchObject({ copy: { id: c2, outdated: false }, may_approve: true });
    expect(await check(DOC, task, c2)).toBe(task);
  });

  it("no copy goes out unchecked: without a task the hand-over is refused; a copy from before 0239 still passes", async () => {
    const pt = await mkPatient(A, "+6281400000013", FO);
    await visit(A, A.b1, pt, FO);
    const id = await request(pt);
    const c = await copy(A, A.b1, pt, RO);
    expect(await why(handOver(id, c))).toBe("ERR_VERSION_CONFLICT:copy_not_approved");
    const old = (await h.admin.query(`insert into record_copy_requests (tenant_id, branch_id, patient_id, record_count, reason, requested_by, requested_as, needs_check)
      values ($1, $2, $3, 1, 'Salinan lama', $4, 'records_officer', false) returning id`, [A.tenantId, A.b1, pt, RO.staffId])).rows[0].id as string;
    expect((await as(OWN, (db) => copyTaskFor(db, id))).old_copies).toEqual([old]);
    expect(await why(handOver(id, old))).toBe("ERR_INVALID_INPUT:file_required"); // nobody opened it since the app notes the file
    expect(await handOver(id, old, "e".repeat(64))).toEqual(expect.any(String));
  });

  it("0355: the hand-over names the file the app made; the file of another copy is refused, and only who opened a copy of the own branch notes one", async () => {
    const pt = await mkPatient(A, "+6281400000091", FO);
    await visit(A, A.b1, pt, FO);
    const id = await request(pt);
    const task = await as(OWN, (db) => sendCopyTask(db, key(), id, A.b1));
    const c = await copy(A, A.b1, pt, RO);
    const known = async () => (await as(OWN, (db) => copyTaskFor(db, id))).task?.file_known;
    const note = (p: P, sha = "a".repeat(64)) => why(as(p, (db) => db.query(`select record_copy_file_note($1, $2)`, [c, sha])).catch((e) => Promise.reject(Object.assign(e, { message: "raw" }))));
    expect(await known()).toBe(false);
    for (const p of [RO, DOC2, BDOC]) expect(await note(p)).toBe("raw:P0002"); // not opened, other branch, other clinic
    expect(await note(OWN)).toBe("raw:42501");
    const sum = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
    const file = sum(await as(DOC, (db) => openTaskCopy(db, c)));
    expect(sum(await as(DOC, (db) => openTaskCopy(db, c)))).toBe(file); // the same file again
    expect(await raw(`update record_copy_files set sha256 = repeat('b', 64) where copy_request_id = '${c}'`)).toMatch(/^raw:/);
    await as(DOC, (db) => approveCopyTask(db, key(), task, c));
    expect(await known()).toBe(true);
    expect(await why(handOver(id, c, "e".repeat(64)))).toBe("ERR_INVALID_INPUT:file_not_this_copy");
    const at = new Date(Date.now() + 5); await h.admin.query(`select pg_sleep(0.05)`);
    const give = () => as(OWN, (db) => confirmCopyHandoff(db, id, { copyRequestId: c, artifactSha256: null, channel: "in_person", handedOffAt: at, handoffRef: "SR-0355" }));
    const [x, y] = await Promise.all([give(), give()]); // a double press
    expect(x).toBe(y);
    expect((await h.admin.query(`select f.sha256, h.artifact_sha256 from record_copy_files f join record_copy_handoffs h using (tenant_id, copy_request_id) where copy_request_id = $1`, [c])).rows).toEqual([{ sha256: file, artifact_sha256: file }]);
  });

  it("another branch is said, not swallowed; an unchecked task can be moved once per press, a checked one not", async () => {
    const pt = await mkPatient(A, "+6281400000014", FO);
    await visit(A, A.b1, pt, FO);
    await visit(A, A.b2, pt, FO);
    const id = await request(pt);
    const task = await as(OWN, (db) => sendCopyTask(db, key(), id, A.b1));
    expect(await why(as(OWN, (db) => sendCopyTask(db, key(), id, A.b2)))).toBe("ERR_VERSION_CONFLICT:copy_task_exists");
    for (const p of [AP, DOC, FO]) expect(await why(as(p, (db) => moveCopyTask(db, key(), id, A.b2))), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(BOWN, (db) => moveCopyTask(db, key(), id, A.b2)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(OWN, (db) => moveCopyTask(db, key(), id, B.b1)))).toMatch(/^ERR_NOT_FOUND/);
    const k = key();
    const twice = await Promise.all([as(APD, (db) => moveCopyTask(db, k, id, A.b2)), as(APD, (db) => moveCopyTask(db, k, id, A.b2))]);
    expect(twice).toEqual([task, task]);
    expect([await found(DOC, task), (await found(DOC2, task))?.id]).toEqual([undefined, task]);
    expect((await h.admin.query(`select count(*)::int as n from notifications where subject_id = $1 and branch_id = $2`, [task, A.b2])).rows[0].n).toBe(3);
    expect(await waiting(task)).toBe(3); // 0312: the notices of the first branch are settled
    expect((await h.admin.query(`select reason_code from audit_events where object_id = $1 order by seq`, [task])).rows.map((r) => r.reason_code)).toEqual(["record_copy_task_sent", "record_copy_task_moved"]);
    const c = await copy(A, A.b2, pt, RO);
    await check(DOC2, task, c);
    expect(await why(as(OWN, (db) => moveCopyTask(db, key(), id, A.b1)))).toBe("ERR_VERSION_CONFLICT:already_approved");
  });

  it("a closed request leaves the list of the branch and cannot be checked any more", async () => {
    const pt = await mkPatient(A, "+6281400000015", FO);
    await visit(A, A.b1, pt, FO);
    const id = await request(pt);
    const task = await as(OWN, (db) => sendCopyTask(db, key(), id, A.b1));
    const c = await copy(A, A.b1, pt, RO);
    expect(await found(DOC, task)).toBeDefined();
    await as(OWN, (db) => closeDsr(db, id, { outcome: "withdrawn", basisCode: "withdrawn_by_requester", withdrawalSource: "in_person", withdrawalAttestation: "Uji sintetis" }));
    expect(await waiting(task)).toBe(0); // 0312
    expect(await found(DOC, task)).toBeUndefined();
    expect(await why(as(DOC, (db) => approveCopyTask(db, key(), task, c)))).toBe("ERR_VERSION_CONFLICT:closed");
    expect(await why(as(DOC, (db) => openTaskCopy(db, c)))).toMatch(/^ERR_NOT_FOUND/);
  });
});

describe("the letter to the people of a breach (PR-92, ACCESS-16)", () => {
  it("its print is audited; privacy officers of the own clinic only", async () => {
    const { breachId } = await as(OWN, (db) => recordBreach(db, key(), { awareAt: new Date(Date.now() - 3_600_000), description: "Laptop staf hilang, data sintetis", affectedCount: 3, dataCategories: "Nama, nomor HP" }));
    const print = (p: P) => as(p, (db) => breachLetterPrinted(db, breachId));
    await print(APD);
    for (const p of [AP, FO, DOC]) expect(await why(print(p)), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(print(BOWN))).toMatch(/^ERR_NOT_FOUND/);
    expect((await h.admin.query(`select count(*)::int as n from audit_events where object_id = $1 and reason_code = 'breach_letter_printed'`, [breachId])).rows[0].n).toBe(1);
  });
});

describe("repairs after the outside review (r-access)", () => {
  const ready = async (phone: string) => {
    const pt = await mkPatient(A, phone, FO);
    const exam = await signed(pt);
    const id = await request(pt);
    return { pt, exam, id, task: await as(OWN, (db) => sendCopyTask(db, key(), id, A.b1)) };
  };
  it("a copy is not confirmed by somebody who did not open it", async () => {
    const { pt, task } = await ready("+6281400000021");
    const c = await copy(A, A.b1, pt, RO, 1);
    await as(RO, (db) => openTaskCopy(db, c)); // the maker opened it, the doctor did not
    expect(await why(as(DOC, (db) => approveCopyTask(db, key(), task, c)))).toBe("ERR_VERSION_CONFLICT:copy_not_opened");
    expect(await check(DOC, task, c)).toBe(task);
  });

  it("a checked copy that is not complete any more is checked again before it goes out; its maker does not get later content either", async () => {
    const { pt, exam, id, task } = await ready("+6281400000022");
    const c = await copy(A, A.b1, pt, RO, 1);
    await check(DOC, task, c);
    await as(RO, (db) => openTaskCopy(db, c));
    await version(exam, 2);
    for (const p of [RO, DOC]) expect(await why(as(p, (db) => openTaskCopy(db, c))), p.role).toBe("ERR_VERSION_CONFLICT:copy_outdated");
    expect(await found(DOC, task)).toMatchObject({ approved_at: null, approved_by: null, may_approve: false, copy: { id: c, outdated: true } });
    expect((await as(OWN, (db) => copyTaskFor(db, id))).task).toMatchObject({ copy_request_id: c, again: true }); // the officer is told, the hand-over of a paper already given stays open
    // the check is replaced by a newer one, never taken away
    expect(await raw(`update record_copy_tasks set copy_request_id = null, approved_by = null, approved_as = null, approved_at = null where id = $1`, [task])).toBe("raw:42501");
    expect(await why(as(DOC, (db) => approveCopyTask(db, key(), task, c)))).toBe("ERR_VERSION_CONFLICT:copy_outdated");
    const c2 = await copy(A, A.b1, pt, RO, 1);
    expect(await found(DOC, task)).toMatchObject({ approved_at: null, may_approve: true, copy: { id: c2, outdated: false } });
    expect(await check(DOC, task, c2)).toBe(task);
    expect(await why(as(DOC, (db) => approveCopyTask(db, key(), task, c2)))).toBe("ERR_VERSION_CONFLICT:already_approved");
    expect(await why(handOver(id, c))).toBe("ERR_VERSION_CONFLICT:copy_not_approved");
    expect(await handOver(id, c2)).toEqual(expect.any(String));
    // handed over: a later entry does not open the task again
    await version(exam, 3);
    expect(await found(DOC, task)).toMatchObject({ approved_at: expect.any(String), copy: { id: c2 } });
    expect(await raw(`update record_copy_tasks set copy_request_id = $2, approved_at = clock_timestamp() where id = $1`, [task, c])).toBe("raw:42501");
    expect((await h.admin.query(`select count(*)::int n from audit_events where object_id = $1 and reason_code = 'record_copy_task_approved'`, [task])).rows[0].n).toBe(2);
  });

  it("a request closed after the check does not open again with a later signature, and takes no other copy of the patient", async () => {
    const { pt, exam, id, task } = await ready("+6281400000025");
    const c = await copy(A, A.b1, pt, RO, 1);
    await check(DOC, task, c);
    await as(OWN, (db) => closeDsr(db, id, { outcome: "withdrawn", basisCode: "withdrawn_by_requester", withdrawalSource: "in_person", withdrawalAttestation: "Uji sintetis" }));
    await version(exam, 2);
    const other = await copy(A, A.b1, pt, RO, 1); // made for something else
    expect(await found(DOC, task)).toMatchObject({ approved_at: expect.any(String), may_approve: false, copy: { id: c } });
    expect(await why(as(DOC, (db) => openTaskCopy(db, other)))).toMatch(/^ERR_NOT_FOUND/);
  });

  it("a copy checked for one request does not answer another one, and is not handed over before the check", async () => {
    const { pt, id, task } = await ready("+6281400000023");
    const id2 = await request(pt);
    const task2 = await as(OWN, (db) => sendCopyTask(db, key(), id2, A.b1));
    const c = await copy(A, A.b1, pt, RO, 1);
    const before = new Date();
    await h.admin.query(`select pg_sleep(1.1)`);
    await check(DOC, task, c);
    expect(await found(DOC, task2)).toMatchObject({ copy: null, may_approve: false });
    expect(await why(as(DOC, (db) => approveCopyTask(db, key(), task2, c)))).toBe("ERR_VERSION_CONFLICT:copy_changed");
    expect(await why(as(OWN, (db) => confirmCopyHandoff(db, id, { copyRequestId: c, artifactSha256: "e".repeat(64), channel: "in_person", handedOffAt: before, handoffRef: "SR-AWAL" })))).toBe("ERR_INVALID_INPUT:chronology_invalid");
    expect(await handOver(id, c)).toEqual(expect.any(String));
  });

  it("the notice of the check goes to the Owner when the officer who sent it is no officer any more", async () => {
    const pt = await mkPatient(A, "+6281400000024", FO);
    await visit(A, A.b1, pt, FO);
    const id = await request(pt);
    const gone = await person(A, "admin_pusat");
    await h.admin.query(`insert into staff_duties (tenant_id, staff_id, duty, assigned_by) values ($1, $2, 'data_protection', $3)`, [A.tenantId, gone.staffId, OWN.staffId]);
    const task = await as(gone, (db) => sendCopyTask(db, key(), id, A.b1));
    await h.admin.query(`update memberships set effective_to = now() where id = (select membership_id from staff where id = $1)`, [gone.staffId]);
    await check(DOC, task, await copy(A, A.b1, pt, RO));
    expect((await h.admin.query(`select recipient_role, recipient_staff_id from notifications where type = 'record_copy_checked' and subject_id = $1`, [id])).rows).toEqual([{ recipient_role: "owner", recipient_staff_id: null }]);
  });
});
