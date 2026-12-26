// GAPS N03 (0226): a patient never carries an answer nobody gave.
// - The backfill: an online or imported patient whose social data was never touched becomes "belum_diisi"; one field changed by a person, or a
//   patient registered at the desk with the same words, is left as it is.
// - Ubah Data fills the empty fields one by one and never empties one again; Pendaftaran Pasien still refuses the empty value.
// - A caller (owner question 12): name, phone, birth date, sex; the same duplicate step; under 18 the full form; double click, wrong role,
//   wrong branch, another clinic.
import { randomBytes, randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { runMigrations } from "../../src/db/migrate";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import type { KekRing } from "../../src/lib/keys/envelope";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import {
  type CallerFields, completePatient, correctIdentity, editSnapshot, getPatient, type PatientEdit, registerCaller, registerPatient, registrationState, sealIdentity, updatePatient,
} from "../../src/modules/patients/patients";
import { missingData } from "../../src/modules/patients/empty";
import { setPlatformEnvironment } from "../../src/modules/platform/residency";
import { migrationsUpTo } from "../db/migrations-up-to";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)
const RING: KekRing = { current: 1, keys: new Map([[1, randomBytes(32)]]) };
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
const before: Record<string, string> = {};
let A: T; let B: T; let FO: P; let CS: P; let BC: P; let RO: P; let OWN: P; let BFO: P;

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Belum Diisi Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("D1"), b2: await br("D2") };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`diisi${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Diisi ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const b = TENANT_WIDE.includes(role) ? undefined : t.b1;
  if (b) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: b };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
const social = async (id: string) => (await h.admin.query(`select religion, education, marital_status, occupation from patients where id = $1`, [id])).rows[0];
const EMPTY = { religion: "belum_diisi", education: "belum_diisi", marital_status: "belum_diisi", occupation: "Belum diisi" };

beforeAll(async () => {
  let url = "";
  const dir = migrationsUpTo("0225_package_repairs");
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dir }); } });
  rmSync(dir, { recursive: true, force: true });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  // Patients as they were stored before 0226.
  const old = async (key: string, by: "online" | "desk", occupation: string) => {
    const s = by === "desk" ? ((await h.admin.query(`select id from staff where tenant_id = $1 limit 1`, [A.tenantId])).rows[0]?.id as string) : null;
    before[key] = (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-9' || lpad($2, 6, '0'), $3, '1991-02-03', 'female', $4, $5, 'lainnya', $6, 'lainnya', 'belum_kawin', $7, $8, $9) returning id`,
      [A.tenantId, String(++n), `Lama ${key}`, by === "online" ? "online_pending" : "newborn_via_guardian",
        by === "online" ? "Pendaftaran awal booking online, lengkapi identitas di Front Office" : "Belum punya akta", occupation, A.b1, s, by === "online" ? "patient_online" : "fo_cashier"])).rows[0].id;
  };
  await createMembership(owner, { tenantId: A.tenantId, accountId: (await h.admin.query(`insert into auth_user (name, email) values ('X', 'lama@klinik-sintetis.test') returning id`)).rows[0].id, displayName: "Staf Lama" });
  await old("online", "online", "Booking online (belum dilengkapi)");
  await old("edited", "online", "Booking online (belum dilengkapi)");
  await old("job", "online", "Karyawan");
  await old("desk", "desk", "Pelajar");
  // "edited": somebody looked and set the education (to Lainnya, on purpose): a revision names the field.
  const st = (await h.admin.query(`select id from staff where tenant_id = $1 limit 1`, [A.tenantId])).rows[0].id;
  await h.admin.query(`insert into patient_revisions (tenant_id, patient_id, revision, changed, before, after, reason, created_by, created_as, kind)
    values ($1, $2, 1, array['education'], '{}'::jsonb, '{}'::jsonb, 'Uji lama', $3, 'fo_cashier', 'change')`, [A.tenantId, before.edited, st]);
  await runMigrations(url);
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  setKekRingForTests(RING);
  FO = await person(A, "fo_cashier"); CS = await person(A, "central_cs"); BC = await person(A, "bc"); RO = await person(A, "records_officer"); OWN = await person(A, "owner");
  BFO = await person(B, "fo_cashier");
}, 300_000);
afterAll(async () => {
  setKekRingForTests(undefined);
  await owner?.end();
  await app?.end();
  await h?.close();
});

describe("0226 backfill", () => {
  it("only a patient whose four fields were never touched becomes 'belum diisi'", async () => {
    expect(await social(before.online)).toEqual(EMPTY);
    const untouched = { religion: "lainnya", education: "lainnya", marital_status: "belum_kawin" };
    expect(await social(before.edited)).toEqual({ ...untouched, occupation: "Booking online (belum dilengkapi)" });
    expect(await social(before.job)).toEqual({ ...untouched, occupation: "Karyawan" });
    expect(await social(before.desk)).toEqual({ ...untouched, occupation: "Pelajar" });
    expect((await h.admin.query(`select tgenabled from pg_trigger where tgname = 'patients_guard'`)).rows).toEqual([{ tgenabled: "A" }]);
  });
});

const caller = (f: Partial<CallerFields> = {}): CallerFields => ({ full_name: `Penelepon ${++n}`, birth_date: "1993-04-05", sex: "female", phone: `08129${String(1000000 + n)}`, branch_id: A.b1, ...f });
const book = (p: P, f: CallerFields, decision: "new" | null = null, key = randomUUID()) => as(p, (db) => registerCaller(db, key, f, decision));

describe("a caller", () => {
  it("is stored with four facts, the rest reads as not filled in, and the record can be completed", async () => {
    const f = caller();
    const r = await book(FO, f);
    expect(r).toMatchObject({ ok: true, mrn: expect.stringMatching(/^RM-\d{6}$/) });
    const id = (r as { patientId: string }).patientId;
    expect(await social(id)).toEqual(EMPTY);
    const p = (await as(FO, (db) => getPatient(db, id)))!;
    expect(p).toMatchObject({ fullName: f.full_name, birthDate: "1993-04-05", sex: "female", identityType: "online_pending", registeredBranchId: A.b1 });
    expect(missingData(p)).toEqual(["nomor identitas", "agama", "pekerjaan", "pendidikan", "status perkawinan"]);
    expect((await h.admin.query(`select reason_code from audit_events where object_id = $1`, [id])).rows).toEqual([{ reason_code: "patient_registered_caller" }]);
    // Completed at the first visit: the number, then the four fields.
    await as(FO, (db) => correctIdentity(db, randomUUID(), A.tenantId, id, "3171010101019999", "KTP ditunjukkan", "complete"));
    const was = editSnapshot((await as(FO, (db) => getPatient(db, id)))!);
    const save = (b: PatientEdit, a: PatientEdit) => as(FO, (db) => updatePatient(db, randomUUID(), id, b, a, "Dilengkapi saat datang", "change"));
    const one = { ...was, religion: "islam" };
    await save(was, one); // one field at a time: the others may stay empty
    expect(await code(save(one, { ...one, religion: "belum_diisi" }))).toBe("ERR_INVALID_INPUT:required_fields");
    await save(one, { ...one, education: "s1", marital_status: "kawin", occupation: "Karyawan" });
    expect(missingData((await as(FO, (db) => getPatient(db, id)))!)).toEqual([]);
  });

  it("Lengkapi Data saves the answers and the number together: one part refused leaves nothing, a replay changes nothing, other roles and clinics are refused", async () => {
    const id = ((await book(FO, caller())) as { patientId: string }).patientId;
    const was = editSnapshot((await as(FO, (db) => getPatient(db, id)))!);
    const all = { religion: "islam", occupation: "Karyawan", education: "s1", marital_status: "kawin" };
    const nik = `31710101${String(10000000 + n)}`;
    const keys = { data: randomUUID(), nik: randomUUID() };
    const save = (p: P, k = keys, filled: Partial<PatientEdit> = all, number: string | null = nik) => as(p, (db) => completePatient(db, k, p.tenantId, id, was, filled, number));
    const fresh = () => ({ data: randomUUID(), nik: randomUUID() });
    expect(await code(save(FO, fresh(), all, "123"))).toMatch(/^ERR_INVALID_INPUT/);
    expect(await social(id)).toEqual(EMPTY); // the answers were not kept without the number
    for (const p of [BC, BFO]) expect(await code(save(p, fresh()))).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
    expect(await social(id)).toEqual(EMPTY);
    expect(await save(FO)).toMatchObject({ masked: expect.stringMatching(/•/) });
    await save(FO); // a double click
    expect(missingData((await as(FO, (db) => getPatient(db, id)))!)).toEqual([]);
    expect((await h.admin.query(`select count(*)::int c from patient_revisions where patient_id = $1 and changed @> array['religion']`, [id])).rows[0].c).toBe(1);
    // a part of the answers is a save of its own, without the number
    const other = ((await book(FO, caller())) as { patientId: string }).patientId;
    const o = editSnapshot((await as(FO, (db) => getPatient(db, other)))!);
    await as(FO, (db) => completePatient(db, fresh(), A.tenantId, other, o, { religion: "islam" }, null));
    expect(missingData((await as(FO, (db) => getPatient(db, other)))!)).toEqual(["nomor identitas", "pekerjaan", "pendidikan", "status perkawinan"]);
  });

  it("the full registration still refuses an empty answer", async () => {
    const full = { ...caller(), identity_type: "nik" as const, sex: "female" as const, religion: "belum_diisi", occupation: "Karyawan", education: "s1", marital_status: "kawin" };
    expect(await code(as(FO, async (db) => registerPatient(db, full, await sealIdentity(db, A.tenantId, "nik", "3171010101018888"), null)))).toBe("ERR_INVALID_INPUT:required_fields");
  });

  it("the same phone, or the same name and birth date, is asked about first; no name is kept in the idempotency record", async () => {
    const f = caller();
    await book(CS, f);
    const key = randomUUID();
    const again = await book(FO, { ...caller(), phone: f.phone }, null, key);
    expect(again).toMatchObject({ ok: false, code: "duplicate_decision_required" });
    expect((again as { matches: { fullName: string }[] }).matches.map((m) => m.fullName)).toEqual([f.full_name]);
    expect((await h.admin.query(`select 1 from idempotency_records where key = $1`, [key])).rowCount).toBe(0);
    expect(await book(FO, { ...caller(), full_name: f.full_name.toUpperCase() })).toMatchObject({ ok: false });
    expect(await book(FO, { ...caller(), phone: f.phone }, "new")).toMatchObject({ ok: true });
  });

  it("a double click registers once", async () => {
    const f = caller(); const key = randomUUID();
    const [x, y] = await Promise.all([book(FO, f, null, key), book(FO, f, null, key)]);
    expect(x).toEqual(y);
    expect((await h.admin.query(`select count(*)::int c from patients where full_name = $1`, [f.full_name])).rows[0].c).toBe(1);
  });

  it("two people who register the same caller at once: the second is asked first", async () => {
    const f = caller();
    const r = await Promise.all([book(FO, f), book(CS, f)]);
    expect(r.map((x) => x.ok).sort()).toEqual([false, true]);
  });

  it("refuses a child, bad fields, the wrong role, another branch and another clinic", async () => {
    const child = new Date(); child.setFullYear(child.getFullYear() - 10);
    expect(await code(book(FO, caller({ birth_date: child.toISOString().slice(0, 10) })))).toBe("ERR_INVALID_INPUT:minor_full_form");
    expect(await code(book(FO, caller({ birth_date: "2999-01-01" })))).toBe("ERR_INVALID_INPUT:birth date");
    expect(await code(book(FO, caller({ birth_date: "31-12-1990" })))).toMatch(/^ERR_INVALID_INPUT:birth date/);
    expect(await code(book(FO, caller({ phone: "12" })))).toBe("ERR_INVALID_INPUT:phone");
    expect(await code(book(FO, caller({ sex: "" })))).toBe("ERR_INVALID_INPUT:sex");
    expect(await code(book(FO, caller({ full_name: " " })))).toBe("ERR_INVALID_INPUT:name");
    for (const p of [BC, RO, OWN]) expect(await code(book(p, caller()))).toMatch(/^ERR_FORBIDDEN/);
    expect(await code(book(FO, caller({ branch_id: A.b2 })))).toMatch(/^ERR_FORBIDDEN/);
    expect(await book(CS, caller({ branch_id: A.b2 }))).toMatchObject({ ok: true });
    expect(await code(book(FO, caller({ branch_id: B.b1 })))).toMatch(/^ERR_NOT_FOUND/);
    // Another clinic never meets the patient of this one: the same phone is new there.
    const f = caller();
    const mine = await book(FO, f);
    expect(await book(BFO, { ...f, branch_id: B.b1 })).toMatchObject({ ok: true });
    expect(await as(BFO, (db) => getPatient(db, (mine as { patientId: string }).patientId))).toBeNull();
  });
});

describe("Pendaftaran Pasien before the clinic has started (N03.2)", () => {
  it("is open outside production, closed before go-live in production, and answers only the two registering roles", async () => {
    for (const p of [FO, CS]) expect(await as(p, registrationState)).toBe("open");
    for (const p of [BC, RO, OWN]) expect(await code(as(p, registrationState))).toMatch(/^ERR_FORBIDDEN/);
    process.env.DEPLOY_ENV = "production"; // the vendor part of the gate, in the app
    try {
      expect(await as(FO, registrationState)).toBe("not_live");
    } finally {
      process.env.DEPLOY_ENV = "local";
    }
    await h.admin.query(`update tenants_registry set lifecycle_state = 'suspended' where id = $1`, [B.tenantId]);
    expect(await as(BFO, registrationState)).toBe("suspended");
  });
  it("a database marked production closes it too, whatever the app says", async () => {
    await setPlatformEnvironment(h.admin, "production");
    expect(await as(FO, registrationState)).toBe("not_live");
    expect(await code(book(FO, caller()))).toMatch(/^ERR_FORBIDDEN:real_patient_gate/);
  });
});
