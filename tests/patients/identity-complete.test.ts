// HYG-AUDIT-28 Lengkapi NIK (PR-5; DEC-159; migration 0172): a patient registered without a number (online booking
// online_pending, opening import, newborn via guardian) gains its NIK through patient_identity_correct. It becomes a NIK patient
// (type 'nik', sealed number + blind index, no_identity_reason cleared) by front office, central CS, records officer or facility
// head at any time (a first input, not a Pasal 30(7) correction), with a revision changed = {identity_type, identity_number}
// (kind change, sealed values only), a content-free audit row (patient_identity_completed) and the SATUSEHAT re-match. Refusals:
// a NIK of another patient (duplicate_identity -> Gabung), passport / KITAS (not_nik), roles not allowed, a merged duplicate,
// another tenant; the row guard refuses the type change without this transaction's revision and never admits the reverse.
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
import { correctIdentity, findMatches, identityIndexForSearch, normaliseIdentity, registerPatient, sealIdentity } from "../../src/modules/patients/patients";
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Lengkapi Sintetis', 'emkm')`, [tenantId]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'L1', 'L1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`lengkapi${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Lengkapi ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const b = TENANT_WIDE.includes(role) ? undefined : t.b1;
  if (b) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: b };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}${(e as { reason?: string }).reason ? `:${(e as { reason?: string }).reason}` : ""}` : `raw:${e.code ?? e.message}`));

let seq = 3171019900000000;
const nextNik = () => String(++seq);
type Pending = "online_pending" | "opening_import" | "newborn_via_guardian";
// The three registrations without a number, as the public booking (0137), the opening import (0141) and newborn registration store them.
async function pending(t: T, by: P, type: Pending, name = "Rani Belum Lengkap", batch: string = randomUUID()) {
  const row = {
    online_pending: ["Pendaftaran awal booking online, lengkapi identitas di Front Office", null, "patient_online", null],
    opening_import: ["Impor data awal klinik, lengkapi identitas saat kunjungan", by.staffId, "owner", batch],
    newborn_via_guardian: ["Bayi baru lahir, akta belum terbit", by.staffId, "fo_cashier", null],
  }[type];
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status,
                           registered_branch_id, created_by, created_as, opening_batch_id)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1992-03-04', 'female', $3, $4, 'islam', 'Karyawan', 's1', 'kawin',
             $5, $6, $7, $8) returning id`,
    [t.tenantId, name, type, row[0], t.b1, row[1], row[2], row[3]],
  )).rows[0].id as string;
}
const fill = (p: P, id: string, nik: string, k = randomUUID(), reason = "KTP ditunjukkan saat kunjungan") =>
  as(p, (db) => correctIdentity(db, k, p.tenantId, id, nik, reason, "complete"));
const fix = (p: P, id: string, nik: string) => as(p, (db) => correctIdentity(db, randomUUID(), p.tenantId, id, nik, "Salah ketik NIK", "correct"));
const row = async (id: string) =>
  (await h.admin.query(`select identity_type, identity_enc, identity_bidx, no_identity_reason, full_name, created_as from patients where id = $1`, [id])).rows[0];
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
let FO: P; let CS: P; let RO: P; let FH: P; let DOC: P; let MGR: P; let OWN: P; let BFO: P;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  setKekRingForTests(RING);
  A = await tenant();
  B = await tenant();
  FO = await person(A, "fo_cashier"); CS = await person(A, "central_cs"); RO = await person(A, "records_officer");
  FH = await person(A, "facility_head"); DOC = await person(A, "doctor"); MGR = await person(A, "manager"); OWN = await person(A, "owner");
  BFO = await person(B, "fo_cashier");
}, 300_000);

afterAll(async () => {
  setKekRingForTests(undefined);
  await owner?.end();
  await app?.end();
  await h?.close();
});

describe("Lengkapi NIK", () => {
  it("an online booking patient becomes a NIK patient, even days later: revision, content-free audit, findable by NIK, replay-safe", async () => {
    const id = await pending(A, FO, "online_pending");
    await age(id, 24 * 5); // a first input has no 2x24 h limit
    const nik = nextNik();
    const k = randomUUID();
    expect(await fill(FO, id, nik, k)).toEqual({ revision: 1, rematch: false, completed: true, masked: `${"•".repeat(12)}${nik.slice(-4)}`, replayed: false });
    const now = await row(id);
    expect(now).toMatchObject({ identity_type: "nik", no_identity_reason: null, full_name: "Rani Belum Lengkap", created_as: "patient_online" });
    expect(now.identity_bidx).toBe(await as(FO, (db) => identityIndexForSearch(db, A.tenantId, "nik", nik)));
    expect((await as(FO, async (db) => findMatches(db, { identityBidx: now.identity_bidx }))).map((m) => m.id)).toEqual([id]);

    const rev = (await h.admin.query(`select * from patient_revisions where patient_id = $1`, [id])).rows;
    expect(rev).toHaveLength(1);
    expect(rev[0]).toMatchObject({
      revision: 1, changed: ["identity_type", "identity_number"], kind: "change", created_by: FO.staffId, created_as: "fo_cashier",
      before: { identity_type: "online_pending", identity_enc: null, no_identity_reason: "Pendaftaran awal booking online, lengkapi identitas di Front Office" }, after: { identity_type: "nik", identity_enc: now.identity_enc },
    });
    expect((await h.admin.query(`select reason_code from audit_events where object_id = $1 order by seq`, [id])).rows.map((a) => a.reason_code))
      .toEqual(["patient_identity_completed"]);

    expect(await fill(FO, id, nik, k)).toMatchObject({ revision: 1, completed: true, replayed: true });
    expect(await code(fill(FO, id, nextNik(), k))).toBe("ERR_IDEMPOTENCY_CONFLICT");
    const dump = JSON.stringify([
      rev, (await h.admin.query(`select * from audit_events where object_id = $1`, [id])).rows,
      (await h.admin.query(`select * from idempotency_records where command = 'patient_identity_correct' and key = $1`, [k])).rows,
      (await h.admin.query(`select * from domain_events where aggregate_id = $1`, [id])).rows,
    ]);
    expect(dump).not.toContain(nik);

    // The completion is the NIK's input: a typo in it is corrected by front office within 2x24 h, after that by RO / FH only.
    expect(await fix(FO, id, nextNik())).toMatchObject({ revision: 2, completed: false });
    await age(id, 49);
    expect(await code(fix(FO, id, nextNik()))).toBe("ERR_FORBIDDEN:late_identity_needs_records_officer");
    expect(await code(fix(RO, id, nextNik()))).toBe("ok");
  });

  it("opening import and newborn patients: central CS, records officer and facility head complete; owner, manager and doctor are refused", async () => {
    const imp = await pending(A, OWN, "opening_import");
    expect(await code(fill(DOC, imp, nextNik()))).toMatch(/^ERR_FORBIDDEN:role may not/);
    expect(await code(fill(MGR, imp, nextNik()))).toMatch(/^ERR_FORBIDDEN:role may not/);
    expect(await code(fill(OWN, imp, nextNik()))).toMatch(/^ERR_FORBIDDEN:role may not/);
    expect((await row(imp)).identity_type).toBe("opening_import");
    expect(await fill(CS, imp, nextNik())).toMatchObject({ completed: true });
    expect(await row(imp)).toMatchObject({ identity_type: "nik", no_identity_reason: null });
    const baby = await pending(A, FO, "newborn_via_guardian");
    expect(await fill(RO, baby, nextNik(), randomUUID(), "KK orang tua sudah mencantumkan bayi")).toMatchObject({ completed: true });
    // The newborn's free-text reason is not lost: the revision keeps it.
    expect((await h.admin.query(`select before from patient_revisions where patient_id = $1`, [baby])).rows[0].before)
      .toMatchObject({ identity_type: "newborn_via_guardian", identity_enc: null, no_identity_reason: "Bayi baru lahir, akta belum terbit" });
    const baby2 = await pending(A, FO, "newborn_via_guardian");
    expect(await fill(FH, baby2, nextNik())).toMatchObject({ completed: true });
    expect((await h.admin.query(`select reason_code from audit_events where object_id = any($1) order by seq`, [[imp, baby, baby2]])).rows.map((a) => a.reason_code))
      .toEqual(["patient_identity_completed", "patient_identity_completed", "patient_identity_completed"]);
  });

  it("refusals: another patient's NIK (Gabung), a passport patient, a merged duplicate, a malformed number, a short reason", async () => {
    const taken = nextNik();
    const other = await as(FO, async (db) => {
      const sealed = await sealIdentity(db, A.tenantId, "nik", normaliseIdentity("nik", taken)!);
      const r = await registerPatient(db, {
        full_name: "Rani Sudah Terdaftar", birth_date: "1992-03-04", sex: "female", phone: "081277770001", identity_type: "nik",
        religion: "islam", occupation: "Karyawan", education: "s1", marital_status: "kawin",
      }, sealed, "new");
      return r.ok ? r.patientId : "";
    });
    const id = await pending(A, FO, "online_pending");
    const was = await row(id);
    expect(await code(fill(FO, id, taken))).toBe("ERR_VERSION_CONFLICT:duplicate_identity");
    expect(await code(fill(FO, id, "3171"))).toBe("ERR_INVALID_INPUT:nik_format");
    expect(await code(fill(FO, id, nextNik(), randomUUID(), "x"))).toBe("ERR_INVALID_INPUT:reason");
    expect(await row(id)).toEqual(was);
    const pass = await as(FO, async (db) => {
      const sealed = await sealIdentity(db, A.tenantId, "passport", "B7654321");
      const r = await registerPatient(db, {
        full_name: "Turis Lengkapi", birth_date: "1985-01-01", sex: "male", phone: "081277770002", identity_type: "passport", no_identity_reason: "Warga negara asing",
        religion: "lainnya", occupation: "Wisatawan", education: "s1", marital_status: "kawin",
      }, sealed, "new");
      return r.ok ? r.patientId : "";
    });
    expect(await code(fill(FO, pass, nextNik()))).toBe("ERR_INVALID_INPUT:not_nik");
    // The same person registered twice: merged in Gabung Pasien, then the duplicate is not completed (the survivor holds the NIK).
    await as(RO, (db) => mergePatients(db, randomUUID(), other, id, "Orang yang sama, daftar online dan di klinik"));
    expect(await code(fill(RO, id, nextNik()))).toBe("ERR_VERSION_CONFLICT:patient_merged");
  });

  it("cross-tenant: another tenant's front office cannot complete, even with raw SQL", async () => {
    const id = await pending(A, FO, "online_pending");
    const was = await row(id);
    expect(await code(fill(BFO, id, nextNik()))).toMatch(/^ERR_NOT_FOUND/);
    expect(await code(as(BFO, async (db) => (await bindResidencyContext(db), db.query(`select patient_identity_correct($1, 'v1.1.AAAA.BBBB.CCCC', $2, 'Uji lintas tenant', 'complete')`, [id, "w".repeat(43)]))))).toBe("raw:P0002");
    expect(await row(id)).toEqual(was);
  });

  it("the row guard: no type change without this transaction's revision, never back to a pending type, no other column with it", async () => {
    const id = await pending(A, FO, "newborn_via_guardian");
    await expect(h.admin.query(`update patients set identity_type = 'nik', identity_enc = 'v1.1.AAAA.BBBB.CCCC', identity_bidx = $2, no_identity_reason = null where id = $1`, [id, "q".repeat(43)]))
      .rejects.toThrow(/never deleted or rewritten/);
    await fill(FO, id, nextNik());
    const now = await row(id);
    await expect(h.admin.query(`update patients set identity_type = 'newborn_via_guardian', identity_enc = null, identity_bidx = null, no_identity_reason = 'Uji' where id = $1`, [id]))
      .rejects.toThrow(/never deleted or rewritten/);
    expect(await row(id)).toEqual(now);
    // A completion inside one transaction that also renames the patient is refused by the guard (only the identity columns change).
    const other = await pending(A, FO, "online_pending");
    const c = h.admin;
    try {
      await c.query("begin");
      await c.query(`insert into patient_revisions (tenant_id, patient_id, revision, changed, before, after, reason, created_by, created_as, kind)
        values ($1, $2, 1, array['identity_type','identity_number'], '{"identity_type":"online_pending","identity_enc":null,"no_identity_reason":"Pendaftaran awal booking online, lengkapi identitas di Front Office"}', '{"identity_type":"nik","identity_enc":"v1.1.AAAA.BBBB.CCCC"}', 'Uji guard', $3, 'fo_cashier', 'change')`,
        [A.tenantId, other, FO.staffId]);
      await expect(c.query(`update patients set identity_type = 'nik', identity_enc = 'v1.1.AAAA.BBBB.CCCC', identity_bidx = $2, no_identity_reason = null, full_name = 'Nama Lain' where id = $1`, [other, "r".repeat(43)]))
        .rejects.toThrow(/never deleted or rewritten/);
    } finally {
      await c.query("rollback");
    }
  });

  it("SATUSEHAT: the 'review / no_nik' decision is superseded and items held for identity review are requeued (ids only)", async () => {
    const id = await pending(A, FO, "newborn_via_guardian");
    const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at)
       values ($1, $2, $3, 'walk_in', $4, now() - interval '2 hours') returning id`, [A.tenantId, A.b1, id, FO.staffId])).rows[0].id as string;
    const { examId } = await as(DOC, (db) => openExam(db, randomUUID(), v));
    await as(DOC, (db) => saveExam(db, randomUUID(), examId, { assessment: "Akne", icd10_codes: ["L70.0"], vitals: { nadi: 80 } }));
    await as(DOC, (db) => signRecord(db, randomUUID(), examId, stepUpForTests()));
    // satusehat_prepare found no NIK: decision "review / no_nik", the item held for identity review.
    await h.admin.query(`update satusehat_outbox set state = 'held', hold_reason = 'identity_review' where visit_id = $1`, [v]);
    await h.admin.query(`insert into satusehat_patient_identity (tenant_id, patient_id, state, reason) values ($1, $2, 'review', 'no_nik')`, [A.tenantId, id]);
    const nik = nextNik();
    expect(await fill(FO, id, nik)).toMatchObject({ completed: true, rematch: true });
    expect((await h.admin.query(`select state, reason, is_current from satusehat_patient_identity where patient_id = $1`, [id])).rows)
      .toEqual([{ state: "review", reason: "no_nik", is_current: false }]);
    const items = (await h.admin.query(`select * from satusehat_outbox where visit_id = $1 order by created_at, id`, [v])).rows;
    expect(items.map((o) => [o.state, o.kind])).toEqual([["superseded", "revision"], ["queued", "resend"]]); // requeued once
    expect(JSON.stringify(items)).not.toContain(nik);
    // A correction afterwards with nothing held and no current decision requeues nothing more.
    expect(await fix(FO, id, nextNik())).toMatchObject({ rematch: false });
    expect((await h.admin.query(`select count(*)::int c from satusehat_outbox where visit_id = $1`, [v])).rows[0].c).toBe(2);
  });

  it("a stale form never switches mode: Lengkapi NIK on a patient that has a NIK by now and Koreksi NIK on a pending patient are refused", async () => {
    const id = await pending(A, FO, "online_pending");
    expect(await code(fix(FO, id, nextNik()))).toBe("ERR_VERSION_CONFLICT:identity_changed");
    expect((await row(id)).identity_type).toBe("online_pending");
    await fill(FO, id, nextNik()); // the first staff member completes it
    const now = await row(id);
    expect(await code(fill(CS, id, nextNik()))).toBe("ERR_VERSION_CONFLICT:identity_changed"); // the second, from a stale form
    expect(await row(id)).toEqual(now);
    expect((await h.admin.query(`select count(*)::int c from patient_revisions where patient_id = $1`, [id])).rows[0].c).toBe(1);
    await expect(as(FO, async (db) => (await bindResidencyContext(db), db.query(`select patient_identity_correct($1, 'v1.1.AAAA.BBBB.CCCC', $2, 'Uji mode', 'lain')`, [id, "m".repeat(43)]))))
      .rejects.toThrow(/expect/);
  });

  it("opening import rollback: refused once a batch patient has a completed NIK (no retired row keeps the NIK); an untouched batch rolls back", async () => {
    const batch = async () => (await h.admin.query(
      `insert into import_batches (tenant_id, source_system, cutover_date, state, staged_by, approved_by, approved_at, approved_revision, approved_manifest_sha256, applied_by, applied_at, purge_after)
       values ($1, 'sintetis', current_date, 'applied', $2, $2, now(), 1, repeat('a', 64), $2, now(), now() + interval '30 days') returning id`, [A.tenantId, OWN.staffId])).rows[0].id as string;
    const rollback = (b: string) => as(OWN, (db) => db.query(`select import_rollback($1, 'owner_cancelled')`, [b])).then(() => "ok", (e) => `raw:${e.message}`);
    const b1 = await batch();
    const done = await pending(A, OWN, "opening_import", "Impor Sudah Lengkap", b1);
    const nik = nextNik();
    await fill(FO, done, nik);
    expect(await rollback(b1)).toMatch(/^raw:ERR_DOWNSTREAM_ACTIVITY/);
    expect((await h.admin.query(`select state from import_batches where id = $1`, [b1])).rows[0].state).toBe("applied");
    expect((await h.admin.query(`select opening_reversed from patients where id = $1`, [done])).rows[0].opening_reversed).toBe(false);
    const b2 = await batch();
    const untouched = await pending(A, OWN, "opening_import", "Impor Belum Disentuh", b2);
    expect(await rollback(b2)).toBe("ok");
    expect((await h.admin.query(`select opening_reversed from patients where id = $1`, [untouched])).rows[0].opening_reversed).toBe(true);
  });
});
