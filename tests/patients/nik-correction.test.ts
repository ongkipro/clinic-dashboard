// HYG-AUDIT-57 Koreksi NIK (PR-5; DEC-159, Permenkes 24/2022 Pasal 30(6)-(7); migration 0170): a wrongly entered NIK is corrected
// within 2x24 h of its input by the registering roles, and only by the records officer or the facility head afterwards. The
// stored number is re-sealed and re-indexed, the old sealed value kept in a revision, the audit row content-free, the SATUSEHAT
// identity matched again (current decision superseded, identity holds requeued with ids only). Refusals: format, another
// patient's NIK, the same NIK, a non-NIK patient, a merged duplicate, a role not allowed, another tenant; the row guard refuses
// any rewrite of the identity without this transaction's revision. The plaintext NIK appears in no stored row.
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import type { KekRing } from "../../src/lib/keys/envelope";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { CommandError } from "../../src/lib/command";
import { openExam, saveExam } from "../../src/modules/clinical/exam/exam";
import { signRecord } from "../../src/modules/clinical/records/records";
import { mergePatients } from "../../src/modules/patients/merge/merge";
import { correctIdentity, findMatches, identityIndexForSearch, normaliseIdentity, registerPatient, sealIdentity, verifySealed } from "../../src/modules/patients/patients";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { bindResidencyContext } from "../../src/modules/platform/residency";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
const RING: KekRing = { current: 1, keys: new Map([[1, randomBytes(32)]]) };
type T = { tenantId: string; b1: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT NIK Sintetis', 'emkm')`, [tenantId]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'N1', 'N1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`nik${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf NIK ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const b = TENANT_WIDE.includes(role) ? undefined : t.b1;
  if (b) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: b };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}${(e as { reason?: string }).reason ? `:${(e as { reason?: string }).reason}` : ""}` : `raw:${e.code ?? e.message}`));

let seq = 3171019800000000;
const nextNik = () => String(++seq);
async function register(p: P, nik = nextNik(), name = "Rina Salah Ketik") {
  return as(p, async (db) => {
    const sealed = await sealIdentity(db, p.tenantId, "nik", normaliseIdentity("nik", nik)!);
    const r = await registerPatient(db, {
      full_name: name, birth_date: "1991-02-03", sex: "female", phone: `08123${String(++n).padStart(7, "0")}`, identity_type: "nik",
      religion: "islam", occupation: "Karyawan", education: "s1", marital_status: "kawin",
    }, sealed, "new");
    if (!r.ok) throw new Error("registration failed in test");
    return r.patientId;
  });
}
const fix = (p: P, id: string, nik: string, k = randomUUID(), reason = "Salah ketik NIK saat daftar") =>
  as(p, (db) => correctIdentity(db, k, p.tenantId, id, nik, reason));
const stored = async (id: string) => (await h.admin.query(`select identity_enc, identity_bidx from patients where id = $1`, [id])).rows[0] as { identity_enc: string; identity_bidx: string };
// Moves a registration and its revisions into the past (the database owner stands in for time passing).
async function age(id: string, hours: number) {
  await h.admin.query(`alter table patients disable trigger patients_guard`);
  await h.admin.query(`alter table patient_revisions disable trigger patient_revisions_guard`);
  try {
    await h.admin.query(`update patients set created_at = created_at - make_interval(hours => $2) where id = $1`, [id, hours]);
    await h.admin.query(`update patient_revisions set created_at = created_at - make_interval(hours => $2) where patient_id = $1`, [id, hours]);
  } finally {
    await h.admin.query(`alter table patients enable always trigger patients_guard`);
    await h.admin.query(`alter table patient_revisions enable always trigger patient_revisions_guard`);
  }
}

let A: T;
let B: T;
let FO: P; let CS: P; let RO: P; let FH: P; let DOC: P; let MGR: P; let BFO: P;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  setKekRingForTests(RING);
  A = await tenant();
  B = await tenant();
  FO = await person(A, "fo_cashier"); CS = await person(A, "central_cs"); RO = await person(A, "records_officer");
  FH = await person(A, "facility_head"); DOC = await person(A, "doctor"); MGR = await person(A, "manager");
  BFO = await person(B, "fo_cashier");
}, 300_000);

afterAll(async () => {
  setKekRingForTests(undefined);
  await owner?.end();
  await app?.end();
  await h?.close();
});

describe("Koreksi NIK", () => {
  it("front office corrects within 2x24 h: re-sealed, re-indexed, old sealed value kept in a revision, audited content-free, replay-safe", async () => {
    const wrong = nextNik();
    const right = nextNik();
    const id = await register(FO, wrong);
    const before = await stored(id);
    const k = randomUUID();
    const out = await fix(FO, id, ` ${right.slice(0, 8)} ${right.slice(8)} `, k);
    expect(out).toEqual({ revision: 1, rematch: false, completed: false, masked: `${"•".repeat(12)}${right.slice(-4)}`, replayed: false });

    const now = await stored(id);
    expect(now.identity_bidx).not.toBe(before.identity_bidx);
    expect(now.identity_bidx).toBe(await as(FO, (db) => identityIndexForSearch(db, A.tenantId, "nik", right)));
    expect(await as(FO, (db) => verifySealed(db, A.tenantId, "nik", now.identity_enc, now.identity_bidx))).toBe(`${"•".repeat(12)}${right.slice(-4)}`);
    // Cari dulu by NIK (the index): the old number no longer finds the patient, the new one does.
    expect(await as(FO, async (db) => findMatches(db, { identityBidx: (await identityIndexForSearch(db, A.tenantId, "nik", wrong))! }))).toEqual([]);
    expect((await as(FO, async (db) => findMatches(db, { identityBidx: (await identityIndexForSearch(db, A.tenantId, "nik", right))! }))).map((m) => m.id)).toEqual([id]);

    const rev = (await h.admin.query(`select * from patient_revisions where patient_id = $1`, [id])).rows;
    expect(rev).toHaveLength(1);
    expect(rev[0]).toMatchObject({
      revision: 1, changed: ["identity_number"], kind: "error_fix", created_by: FO.staffId, created_as: "fo_cashier", reason: "Salah ketik NIK saat daftar",
      before: { identity_type: "nik", identity_enc: before.identity_enc }, after: { identity_type: "nik", identity_enc: now.identity_enc },
    });
    const audit = (await h.admin.query(`select reason_code from audit_events where object_id = $1 order by seq`, [id])).rows;
    expect(audit.map((a) => a.reason_code)).toEqual(["patient_registered", "patient_identity_corrected"]);

    // Same key, same number: the stored answer, nothing written twice; same key, another number: conflict.
    expect(await fix(FO, id, right, k)).toMatchObject({ revision: 1, replayed: true });
    expect(await code(fix(FO, id, nextNik(), k))).toBe("ERR_IDEMPOTENCY_CONFLICT");
    expect((await h.admin.query(`select count(*)::int c from patient_revisions where patient_id = $1`, [id])).rows[0].c).toBe(1);

    // The plaintext numbers are in no stored row this wrote.
    const dump = JSON.stringify([
      (await h.admin.query(`select * from patient_revisions where patient_id = $1`, [id])).rows,
      (await h.admin.query(`select * from audit_events where object_id = $1`, [id])).rows,
      (await h.admin.query(`select * from idempotency_records where command = 'patient_identity_correct' and key = $1`, [k])).rows,
      (await h.admin.query(`select * from domain_events where aggregate_id = $1`, [id])).rows,
    ]);
    expect(dump).not.toContain(wrong);
    expect(dump).not.toContain(right);
  });

  it("Pasal 30(7): after 2x24 h front office and central CS are refused; the records officer and the facility head correct; the window restarts at the last correction", async () => {
    const id = await register(FO);
    expect(await code(fix(CS, id, nextNik()))).toBe("ok"); // central CS registers patients: inside the window
    await age(id, 49);
    expect(await code(fix(FO, id, nextNik()))).toBe("ERR_FORBIDDEN:late_identity_needs_records_officer");
    expect(await code(fix(CS, id, nextNik()))).toBe("ERR_FORBIDDEN:late_identity_needs_records_officer");
    expect(await code(fix(RO, id, nextNik()))).toBe("ok");
    await age(id, 49);
    expect(await code(fix(FH, id, nextNik()))).toBe("ok");
    // The facility head's correction is the NIK's new input: front office may fix a typo in it within 2x24 h.
    expect(await code(fix(FO, id, nextNik()))).toBe("ok");
    const revs = (await h.admin.query(`select created_as from patient_revisions where patient_id = $1 order by revision`, [id])).rows.map((r) => r.created_as);
    expect(revs).toEqual(["central_cs", "records_officer", "facility_head", "fo_cashier"]);
  });

  it("refusals: format, another patient's NIK, the same NIK, a non-NIK patient, a merged duplicate, roles not allowed, a short reason", async () => {
    const taken = nextNik();
    const other = await register(FO, taken, "Pasien Lain");
    const cur = nextNik();
    const id = await register(FO, cur);
    const was = await stored(id);
    expect(await code(fix(FO, id, "31710198"))).toBe("ERR_INVALID_INPUT:nik_format");
    expect(await code(fix(FO, id, "3171a19800000001"))).toBe("ERR_INVALID_INPUT:nik_format");
    expect(await code(fix(FO, id, taken))).toBe("ERR_VERSION_CONFLICT:duplicate_identity");
    expect(await code(fix(FO, id, cur))).toBe("ERR_INVALID_INPUT:no_change");
    expect(await code(fix(FO, id, nextNik(), randomUUID(), "x"))).toBe("ERR_INVALID_INPUT:reason");
    expect(await code(fix(DOC, id, nextNik()))).toMatch(/^ERR_FORBIDDEN:role may not/);
    expect(await code(fix(MGR, id, nextNik()))).toMatch(/^ERR_FORBIDDEN:role may not/);
    expect(await stored(id)).toEqual(was);
    // A patient registered with a passport has no NIK to correct here.
    const pass = await as(FO, async (db) => {
      const sealed = await sealIdentity(db, A.tenantId, "passport", "A1234567");
      const r = await registerPatient(db, {
        full_name: "Turis Sintetis", birth_date: "1985-01-01", sex: "male", phone: "081299990001", identity_type: "passport", no_identity_reason: "Warga negara asing",
        religion: "lainnya", occupation: "Wisatawan", education: "s1", marital_status: "kawin",
      }, sealed, "new");
      return r.ok ? r.patientId : "";
    });
    expect(await code(fix(FO, pass, nextNik()))).toBe("ERR_INVALID_INPUT:not_nik");
    // A merged duplicate is corrected through its survivor.
    await as(RO, (db) => mergePatients(db, randomUUID(), other, id, "Orang yang sama, terdaftar dua kali"));
    expect(await code(fix(RO, id, nextNik()))).toBe("ERR_VERSION_CONFLICT:patient_merged");
  });

  it("cross-tenant: another tenant's front office cannot correct, and its index never matches", async () => {
    const id = await register(FO);
    const was = await stored(id);
    expect(await code(fix(BFO, id, nextNik()))).toMatch(/^ERR_NOT_FOUND/);
    // Raw SQL with A's sealed pair under B's context: still not found.
    expect(await code(as(BFO, async (db) => (await bindResidencyContext(db), db.query(`select patient_identity_correct($1, $2, $3, 'Uji lintas tenant', 'correct')`, [id, was.identity_enc, `${"x".repeat(43)}`]))))).toBe("raw:P0002");
    expect(await stored(id)).toEqual(was);
  });

  it("the row guard refuses a rewrite of the identity without this transaction's revision", async () => {
    const id = await register(FO);
    const other = await stored(await register(FO));
    await expect(h.admin.query(`update patients set identity_enc = $2, identity_bidx = $3 where id = $1`, [id, other.identity_enc, `${"y".repeat(43)}`])).rejects.toThrow(/never deleted or rewritten/);
    // A revision of another transaction does not admit it either.
    await fix(FO, id, nextNik());
    const now = await stored(id);
    await expect(h.admin.query(`update patients set identity_bidx = $2 where id = $1`, [id, `${"z".repeat(43)}`])).rejects.toThrow(/never deleted or rewritten/);
    // The type never changes through the correction branch.
    await expect(h.admin.query(`update patients set identity_type = 'passport', no_identity_reason = 'Uji' where id = $1`, [id])).rejects.toThrow(/never deleted or rewritten/);
    expect(await stored(id)).toEqual(now);
  });

  it("SATUSEHAT: the current identity decision is superseded and items held for identity review are requeued (ids only)", async () => {
    const id = await register(FO);
    const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at)
       values ($1, $2, $3, 'walk_in', $4, now() - interval '2 hours') returning id`, [A.tenantId, A.b1, id, FO.staffId])).rows[0].id as string;
    const { examId } = await as(DOC, (db) => openExam(db, randomUUID(), v));
    await as(DOC, (db) => saveExam(db, randomUUID(), examId, { assessment: "Akne", icd10_codes: ["L70.0"], vitals: { nadi: 80 } }));
    await as(DOC, (db) => signRecord(db, randomUUID(), examId, stepUpForTests()));
    // The worker found no SATUSEHAT patient for the wrong NIK: decision "review / not_found", the item held.
    await h.admin.query(`update satusehat_outbox set state = 'held', hold_reason = 'identity_review' where visit_id = $1`, [v]);
    await h.admin.query(`insert into satusehat_patient_identity (tenant_id, patient_id, state, reason) values ($1, $2, 'review', 'not_found')`, [A.tenantId, id]);

    const nik = nextNik();
    expect(await fix(FO, id, nik)).toMatchObject({ rematch: true });
    expect((await h.admin.query(`select state, reason, is_current from satusehat_patient_identity where patient_id = $1`, [id])).rows)
      .toEqual([{ state: "review", reason: "not_found", is_current: false }]); // history kept, none current: the next item looks the NIK up again
    const items = (await h.admin.query(`select * from satusehat_outbox where visit_id = $1 order by created_at, id`, [v])).rows;
    expect(items.map((o) => [o.state, o.kind])).toEqual([["superseded", "revision"], ["queued", "resend"]]);
    expect(JSON.stringify(items)).not.toContain(nik);
    // A second correction with nothing held and no current decision requeues nothing.
    expect(await fix(FO, id, nextNik())).toMatchObject({ rematch: false });
  });
});
