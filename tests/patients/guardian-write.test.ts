// Wave 37 (0666): Guardian ("Wali") add, correct, end on the patient profile.
// Real PostgreSQL tests covering:
// - under-18 without guardian refused by updatePatient -> writeGuardian -> updatePatient passes;
// - completePatient with guardian + data in one transaction, and wrong NIK rolls back guardian too;
// - correct ends old row and inserts new one, patient_get returns only active guardians with id;
// - last guardian of under-18 cannot be ended, second-last can, adult's can;
// - every refusal reason word;
// - idempotency replay (same key twice = one row);
// - parallel corrections (one wins, one gets guardian_changed);
// - role enforcement (bc, nurse, central_cs -> ERR_FORBIDDEN);
// - cross-tenant isolation (another clinic's FO on patient, this clinic with another clinic's guardian id -> ERR_NOT_FOUND);
// - merged duplicate guardian corrected from survivor preserves patient_id & guardian_patient_id;
// - direct UPDATE guardians (ended_at or guardian_name) as table owner without revision refused;
// - patient_search "Punya wali" excludes ended guardians;
// - the forms of the patient page (Ubah Data, Lengkapi Data, Kartu Wali) through their server actions.
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import type { KekRing } from "../../src/lib/keys/envelope";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { missingData } from "../../src/modules/patients/empty";
import { mergePatients } from "../../src/modules/patients/merge/merge";
import {
  call, completePatient, editSnapshot, getPatient, type GuardianInput, updatePatient, writeGuardian,
} from "../../src/modules/patients/patients";
import { bindResidencyContext } from "../../src/modules/platform/residency";
import { searchPatients } from "../../src/modules/patients/search/search";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { completeAction, type EditState, guardianAction, updateAction } from "../../src/app/(app)/pasien/[id]/actions";

// Only the request layer is replaced; the actions, commands and the database run for real.
const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)
const RING: KekRing = { current: 1, keys: new Map([[1, randomBytes(32)]]) };
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
let A: T;
let B: T;
let FO: P; let DOC: P; let RO: P; let OWN: P;
let BC: P; let NURSE: P; let CS: P;
let BFO: P;

async function tenant(label: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, `PT Wali ${label}`]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'W1', 'Cabang Wali', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  const b2 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'W2', 'Cabang Wali Dua', 'Asia/Makassar') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1, b2 };
}
async function person(t: T, role: Role, at: string = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`wali${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Wali ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const branch = TENANT_WIDE.includes(role) ? undefined : at;
  if (branch) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) =>
  x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${(e as { code?: string; message?: string }).code ?? (e as Error).message}`));

function minorBirth(): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() - 12);
  return d.toISOString().slice(0, 10);
}

async function insertOnlinePatient(t: T, opts: { birthDate: string; name?: string; incomplete?: boolean; noPhone?: boolean }): Promise<string> {
  const num = ++n;
  const incomplete = opts.incomplete ?? false;
  const id = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-8' || lpad($2, 6, '0'), $3, $4, 'female', 'online_pending', 'Pendaftaran awal booking online, lengkapi identitas di Front Office', $5, $6, $7, $8, $9, null, 'patient_online')
     returning id`,
    [
      t.tenantId,
      String(num),
      opts.name ?? `Pasien Wali ${num}`,
      opts.birthDate,
      incomplete ? "belum_diisi" : "islam",
      incomplete ? "Belum diisi" : "Pelajar",
      incomplete ? "belum_diisi" : "smp",
      incomplete ? "belum_diisi" : "belum_kawin",
      t.b1,
    ],
  )).rows[0].id as string;
  if (!opts.noPhone) await h.admin.query(
    `insert into contact_points (tenant_id, patient_id, kind, value, is_primary) values ($1, $2, 'phone', $3, true)`,
    [t.tenantId, id, `+628127${String(1000000 + num)}`],
  );
  return id;
}

const ibu = (extra: Partial<GuardianInput> = {}): GuardianInput => ({
  name: `Ibu Wali ${++n}`,
  relation: "ibu",
  phone: `0812345${String(10000 + n)}`,
  document: "ktp",
  ...extra,
});

beforeAll(async () => {
  h = await createHarness();
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  setKekRingForTests(RING);
  A = await tenant("A");
  B = await tenant("B");
  FO = await person(A, "fo_cashier");
  DOC = await person(A, "doctor");
  RO = await person(A, "records_officer");
  OWN = await person(A, "owner");
  BC = await person(A, "bc");
  NURSE = await person(A, "nurse");
  CS = await person(A, "central_cs");
  BFO = await person(B, "fo_cashier");
}, 300_000);

afterAll(async () => {
  setKekRingForTests(undefined);
  await owner?.end();
  await app?.end();
  await h?.close();
});

describe("patient_guardian_write and completePatient", () => {
  it("under-18 without guardian is refused by updatePatient, then writeGuardian unblocks the same edit", async () => {
    const pid = await insertOnlinePatient(A, { birthDate: minorBirth(), incomplete: true });
    const before = editSnapshot((await as(FO, (db) => getPatient(db, pid)))!);
    expect(missingData({ ...(await as(FO, (db) => getPatient(db, pid)))!, needsGuardian: true })[0]).toBe("wali");
    const after = { ...before, religion: "islam" };
    expect(await code(as(FO, (db) => updatePatient(db, randomUUID(), pid, before, after, "Dilengkapi saat datang", "change"))))
      .toBe("ERR_INVALID_INPUT:guardian_required");

    const added = await as(FO, (db) => writeGuardian(db, randomUUID(), pid, { id: null, fields: ibu({ name: "Ibu Remaja" }) }));
    expect(added.guardianId).toMatch(/^[0-9a-f-]{36}$/);
    expect(added.replayed).toBe(false);

    const updated = await as(FO, (db) => updatePatient(db, randomUUID(), pid, before, after, "Dilengkapi saat datang", "change"));
    expect(updated.changed).toEqual(["religion"]);

    const audit = (await h.admin.query(`select reason_code from audit_events where object_id = $1 order by seq`, [pid])).rows.map((r) => r.reason_code);
    expect(audit).toContain("patient_guardian_added");
  });

  it("completePatient writes guardian + data in one transaction; a bad NIK rolls back the guardian too", async () => {
    const pid = await insertOnlinePatient(A, { birthDate: minorBirth(), incomplete: true });
    const before = editSnapshot((await as(FO, (db) => getPatient(db, pid)))!);

    const bad = await code(as(FO, (db) =>
      completePatient(db, { data: randomUUID(), nik: randomUUID(), guardian: randomUUID() }, A.tenantId, pid, before, { religion: "islam" }, "123", ibu({ name: "Ibu Gagal NIK" }))));
    expect(bad).toBe("ERR_INVALID_INPUT:nik_format");
    expect((await as(FO, (db) => getPatient(db, pid)))!.guardians).toEqual([]);

    const nik = `31710101${String(20000000 + ++n)}`;
    const ok = await as(FO, (db) =>
      completePatient(
        db,
        { data: randomUUID(), nik: randomUUID(), guardian: randomUUID() },
        A.tenantId,
        pid,
        before,
        { religion: "islam", occupation: "Pelajar", education: "smp", marital_status: "belum_kawin" },
        nik,
        ibu({ name: "Ibu Lengkap" }),
      ));
    expect(ok.guardianId).toMatch(/^[0-9a-f-]{36}$/);
    expect(ok.masked).toMatch(/•/);
    const view = (await as(FO, (db) => getPatient(db, pid)))!;
    expect(view.guardians).toHaveLength(1);
    expect(view.guardians[0].name).toBe("Ibu Lengkap");
    expect(missingData(view)).toEqual([]);
  });

  it("correct ends the old row and inserts a new one; patient_get shows only the active guardian", async () => {
    const pid = await insertOnlinePatient(A, { birthDate: minorBirth() });
    const first = await as(FO, (db) => writeGuardian(db, randomUUID(), pid, { id: null, fields: ibu({ name: "Siti Lama", phone: "081211112222", document: null }) }));
    const second = await as(DOC, (db) => writeGuardian(db, randomUUID(), pid, {
      id: first.guardianId!,
      fields: { name: "Siti Baru", relation: "ibu", phone: "081233334444", document: "kartu_keluarga" },
    }));
    expect(second.guardianId).not.toBe(first.guardianId);

    const view = (await as(FO, (db) => getPatient(db, pid)))!;
    expect(view.guardians).toEqual([{
      id: second.guardianId,
      name: "Siti Baru",
      relation: "ibu",
      phone: "+6281233334444",
      document: "kartu_keluarga",
    }]);

    const rawRows = (await h.admin.query(`select id, guardian_name, ended_at from guardians where patient_id = $1 order by created_at`, [pid])).rows;
    expect(rawRows).toHaveLength(2);
    expect(rawRows[0].id).toBe(first.guardianId);
    expect(rawRows[0].ended_at).not.toBeNull();
    expect(rawRows[1].id).toBe(second.guardianId);
    expect(rawRows[1].ended_at).toBeNull();

    const revs = (await h.admin.query(`select changed, kind, reason, before->>'id' as bid, after->>'id' as aid from patient_revisions where patient_id = $1 order by revision`, [pid])).rows;
    expect(revs).toEqual([
      { changed: ["guardian"], kind: "change", reason: "Wali ditambahkan", bid: null, aid: first.guardianId },
      { changed: ["guardian"], kind: "change", reason: "Data wali dibetulkan", bid: first.guardianId, aid: second.guardianId },
    ]);
    const audits = (await h.admin.query(`select reason_code from audit_events where object_id = $1 order by seq`, [pid])).rows.map((r) => r.reason_code);
    expect(audits).toEqual(["patient_guardian_added", "patient_guardian_corrected"]);
  });

  it("last guardian of an under-18 cannot be ended; second-last can; an adult's can", async () => {
    const minor = await insertOnlinePatient(A, { birthDate: minorBirth() });
    const g1 = (await as(FO, (db) => writeGuardian(db, randomUUID(), minor, { id: null, fields: ibu({ name: "Ibu Satu", relation: "ibu" }) }))).guardianId!;
    expect(await code(as(FO, (db) => writeGuardian(db, randomUUID(), minor, { id: g1, fields: null, reason: "Wali berganti" }))))
      .toBe("ERR_INVALID_INPUT:guardian_required");

    const g2 = (await as(FO, (db) => writeGuardian(db, randomUUID(), minor, { id: null, fields: ibu({ name: "Ayah Dua", relation: "ayah" }) }))).guardianId!;
    const ended = await as(FO, (db) => writeGuardian(db, randomUUID(), minor, { id: g1, fields: null, reason: "Wali utama pindah ke ayah" }));
    expect(ended.guardianId).toBeNull();
    expect((await as(FO, (db) => getPatient(db, minor)))!.guardians.map((x) => x.id)).toEqual([g2]);

    const adult = await insertOnlinePatient(A, { birthDate: "1990-05-06" });
    const ag = (await as(OWN, (db) => writeGuardian(db, randomUUID(), adult, { id: null, fields: ibu({ name: "Wali Dewasa" }) }))).guardianId!;
    await as(OWN, (db) => writeGuardian(db, randomUUID(), adult, { id: ag, fields: null, reason: "Tidak perlu wali lagi" }));
    expect((await as(OWN, (db) => getPatient(db, adult)))!.guardians).toEqual([]);
    const audits = (await h.admin.query(`select reason_code from audit_events where object_id = $1 order by seq`, [adult])).rows.map((r) => r.reason_code);
    expect(audits).toEqual(["patient_guardian_added", "patient_guardian_ended"]);
  });

  it("refuses every invalid input, conflict, unknown id and forbidden role", async () => {
    const pid = await insertOnlinePatient(A, { birthDate: "1992-01-01" });
    const g1 = (await as(FO, (db) => writeGuardian(db, randomUUID(), pid, {
      id: null,
      fields: { name: "Budi Santoso", relation: "ayah", phone: "081299998888", document: "ktp" },
    }))).guardianId!;

    // both null -> fields
    expect(await code(as(FO, (db) => writeGuardian(db, randomUUID(), pid, { id: null, fields: null })))).toBe("ERR_INVALID_INPUT:fields");
    // non-object fields via direct SQL
    expect(await code(as(FO, async (db) => {
      await bindResidencyContext(db);
      return call(() => db.query(`select patient_guardian_write($1, null, '123'::jsonb, null)`, [pid]));
    }))).toBe("ERR_INVALID_INPUT:fields");
    // bad name, relation, phone, document
    expect(await code(as(FO, (db) => writeGuardian(db, randomUUID(), pid, { id: null, fields: ibu({ name: "A" }) })))).toBe("ERR_INVALID_INPUT:guardian_name");
    expect(await code(as(FO, (db) => writeGuardian(db, randomUUID(), pid, { id: null, fields: ibu({ relation: "teman" }) })))).toBe("ERR_INVALID_INPUT:guardian_relation");
    expect(await code(as(FO, (db) => writeGuardian(db, randomUUID(), pid, { id: null, fields: ibu({ phone: "123" }) })))).toBe("ERR_INVALID_INPUT:guardian_phone");
    expect(await code(as(FO, (db) => writeGuardian(db, randomUUID(), pid, { id: null, fields: ibu({ document: "sim" }) })))).toBe("ERR_INVALID_INPUT:guardian_document");
    // no_change on correct
    expect(await code(as(FO, (db) => writeGuardian(db, randomUUID(), pid, {
      id: g1,
      fields: { name: "Budi Santoso", relation: "ayah", phone: "+6281299998888", document: "ktp" },
    })))).toBe("ERR_INVALID_INPUT:no_change");
    // guardian_exists (case-insensitive trimmed same name + relation)
    expect(await code(as(FO, (db) => writeGuardian(db, randomUUID(), pid, {
      id: null,
      fields: { name: "  budi santoso ", relation: "ayah", phone: null, document: null },
    })))).toBe("ERR_VERSION_CONFLICT:guardian_exists");
    // end without valid reason
    expect(await code(as(FO, (db) => writeGuardian(db, randomUUID(), pid, { id: g1, fields: null, reason: "ab" })))).toBe("ERR_INVALID_INPUT:reason");
    // end then correct -> guardian_changed
    await as(FO, (db) => writeGuardian(db, randomUUID(), pid, { id: g1, fields: null, reason: "Selesai jadi wali" }));
    expect(await code(as(FO, (db) => writeGuardian(db, randomUUID(), pid, { id: g1, fields: ibu({ name: "Budi Lain" }) })))).toBe("ERR_VERSION_CONFLICT:guardian_changed");
    // unknown patient / unknown guardian
    expect(await code(as(FO, (db) => writeGuardian(db, randomUUID(), randomUUID(), { id: null, fields: ibu() })))).toBe("ERR_NOT_FOUND:patient not found");
    expect(await code(as(FO, (db) => writeGuardian(db, randomUUID(), pid, { id: randomUUID(), fields: ibu() })))).toBe("ERR_NOT_FOUND:guardian not found");
    // roles bc, nurse, central_cs -> ERR_FORBIDDEN
    for (const p of [BC, NURSE, CS]) {
      expect(await code(as(p, (db) => writeGuardian(db, randomUUID(), pid, { id: null, fields: ibu() }))), p.role)
        .toBe("ERR_FORBIDDEN:role may not edit patient data");
    }
  });

  it("same key twice writes one row; two parallel corrections produce one conflict", async () => {
    const pid = await insertOnlinePatient(A, { birthDate: "1994-03-04" });
    const k = randomUUID();
    const g = ibu({ name: "Wali Idempoten" });
    const [r1, r2] = await Promise.all([
      as(FO, (db) => writeGuardian(db, k, pid, { id: null, fields: g })),
      as(FO, (db) => writeGuardian(db, k, pid, { id: null, fields: g })),
    ]);
    expect(r1.guardianId).toBe(r2.guardianId);
    expect([r1.replayed, r2.replayed].sort()).toEqual([false, true]);
    expect((await h.admin.query(`select count(*)::int c from guardians where patient_id = $1`, [pid])).rows[0].c).toBe(1);

    const gid = r1.guardianId!;
    const parallel = await Promise.all([
      code(as(FO, (db) => writeGuardian(db, randomUUID(), pid, { id: gid, fields: ibu({ name: "Koreksi Satu" }) }))),
      code(as(DOC, (db) => writeGuardian(db, randomUUID(), pid, { id: gid, fields: ibu({ name: "Koreksi Dua" }) }))),
    ]);
    expect(parallel.sort()).toEqual(["ERR_VERSION_CONFLICT:guardian_changed", "ok"]);
  });

  it("tenant isolation: another clinic's FO gets ERR_NOT_FOUND on patient and on guardian id", async () => {
    const pidA = await insertOnlinePatient(A, { birthDate: "1995-07-08" });
    const pidB = await insertOnlinePatient(B, { birthDate: "1995-07-08" });
    const gB = (await as(BFO, (db) => writeGuardian(db, randomUUID(), pidB, { id: null, fields: ibu({ name: "Wali Klinik B" }) }))).guardianId!;

    expect(await code(as(BFO, (db) => writeGuardian(db, randomUUID(), pidA, { id: null, fields: ibu({ name: "Intrusif" }) }))))
      .toBe("ERR_NOT_FOUND:patient not found");
    expect(await code(as(FO, (db) => writeGuardian(db, randomUUID(), pidA, { id: gB, fields: ibu({ name: "Silang" }) }))))
      .toBe("ERR_NOT_FOUND:guardian not found");
    expect(await code(as(FO, (db) => writeGuardian(db, randomUUID(), pidA, { id: gB, fields: null, reason: "Coba akhiri silang" }))))
      .toBe("ERR_NOT_FOUND:guardian not found");
  });

  it("a guardian on a merged duplicate can be corrected from the survivor, preserving patient_id and guardian_patient_id", async () => {
    const surv = await insertOnlinePatient(A, { birthDate: minorBirth(), name: "Anak Utama" });
    const dup = await insertOnlinePatient(A, { birthDate: minorBirth(), name: "Anak Duplikat" });
    const parent = await insertOnlinePatient(A, { birthDate: "1975-02-02", name: "Orang Tua Linked" });
    const dupG = (await h.admin.query(
      `insert into guardians (tenant_id, patient_id, guardian_name, relation, guardian_patient_id) values ($1, $2, 'Ibu Duplikat', 'ibu', $3) returning id`,
      [A.tenantId, dup, parent],
    )).rows[0].id as string;
    await as(RO, (db) => mergePatients(db, randomUUID(), surv, dup, "Duplikat untuk uji koreksi wali"));

    // Direct write on merged duplicate is refused.
    expect(await code(as(FO, (db) => writeGuardian(db, randomUUID(), dup, { id: dupG, fields: ibu({ name: "Gagal" }) }))))
      .toBe("ERR_VERSION_CONFLICT:patient_merged");

    // Correcting via survivor succeeds and keeps patient_id = dup and guardian_patient_id = parent.
    const corrected = await as(FO, (db) => writeGuardian(db, randomUUID(), surv, {
      id: dupG,
      fields: { name: "Ibu Duplikat Betul", relation: "ibu", phone: "081200001111", document: "akta_lahir" },
    }));
    const row = (await h.admin.query(`select patient_id, guardian_patient_id, guardian_name from guardians where id = $1`, [corrected.guardianId])).rows[0];
    expect(row).toEqual({ patient_id: dup, guardian_patient_id: parent, guardian_name: "Ibu Duplikat Betul" });
    expect((await as(FO, (db) => getPatient(db, surv)))!.guardians.map((x) => x.name)).toEqual(["Ibu Duplikat Betul"]);
  });

  it("direct UPDATE on guardians (ended_at or guardian_name) without a revision is refused even as table owner", async () => {
    const pid = await insertOnlinePatient(A, { birthDate: "1991-01-01" });
    const gid = (await as(FO, (db) => writeGuardian(db, randomUUID(), pid, { id: null, fields: ibu({ name: "Wali Terjaga" }) }))).guardianId!;
    await expect(h.admin.query(`update guardians set ended_at = clock_timestamp() where id = $1`, [gid])).rejects.toThrow(/never deleted or rewritten/);
    await expect(h.admin.query(`update guardians set guardian_name = 'Diubah Langsung' where id = $1`, [gid])).rejects.toThrow(/never deleted or rewritten/);
  });

  it("the 'Punya wali' search no longer finds a patient whose guardian ended", async () => {
    const pid = await insertOnlinePatient(A, { birthDate: "1990-09-09", name: "Pasien Cari Wali Unik" });
    const gid = (await as(FO, (db) => writeGuardian(db, randomUUID(), pid, { id: null, fields: ibu({ name: "Wali Cari Unik" }) }))).guardianId!;

    const before = await as(FO, (db) => searchPatients(db, "Wali Cari Unik", { has_guardian: true }));
    expect(before.ok && before.rows.map((r) => r.id)).toContain(pid);

    await as(FO, (db) => writeGuardian(db, randomUUID(), pid, { id: gid, fields: null, reason: "Sudah tidak relevan" }));
    const afterByGuardian = await as(FO, (db) => searchPatients(db, "Wali Cari Unik", { has_guardian: true }));
    expect(afterByGuardian.ok && afterByGuardian.rows.map((r) => r.id)).not.toContain(pid);
    const afterByPatient = await as(FO, (db) => searchPatients(db, "Pasien Cari Wali Unik", { has_guardian: true }));
    expect(afterByPatient.ok && afterByPatient.rows.map((r) => r.id)).not.toContain(pid);
  });
});

// Attacks on the write itself: another patient, another key, two people, another branch, an ended role, the bare table.
describe("patient_guardian_write under attack", () => {
  const add = (p: P, pid: string, fields = ibu(), key: string = randomUUID()) => as(p, (db) => writeGuardian(db, key, pid, { id: null, fields }));
  // The first writer keeps its transaction open while the second one arrives, so the second decides only after the first has committed.
  const together = async (first: P, one: (db: pg.PoolClient) => Promise<unknown>, second: P, two: (db: pg.PoolClient) => Promise<unknown>) => {
    let wrote = () => {};
    const written = new Promise<void>((done) => { wrote = done; });
    const a = code(as(first, async (db) => {
      try { await one(db); } finally { wrote(); }
      await new Promise((done) => setTimeout(done, 400));
    }));
    await written;
    return Promise.all([a, code(as(second, two))]);
  };
  const active = async (pid: string) => (await h.admin.query(`select guardian_name from guardians where patient_id = $1 and ended_at is null order by created_at`, [pid])).rows.map((r) => r.guardian_name as string);

  it("a guardian of another patient of the same clinic is neither corrected nor ended", async () => {
    const mine = await insertOnlinePatient(A, { birthDate: "1990-01-01" });
    const other = await insertOnlinePatient(A, { birthDate: "1990-01-01" });
    const id = (await add(FO, other, ibu({ name: "Wali Orang Lain" }))).guardianId!;
    expect(await code(as(FO, (db) => writeGuardian(db, randomUUID(), mine, { id, fields: ibu({ name: "Tukar Pasien" }) })))).toBe("ERR_NOT_FOUND:guardian not found");
    expect(await code(as(FO, (db) => writeGuardian(db, randomUUID(), mine, { id, fields: null, reason: "Akhiri lewat pasien lain" })))).toBe("ERR_NOT_FOUND:guardian not found");
    expect([await active(mine), await active(other)]).toEqual([[], ["Wali Orang Lain"]]);
  });

  it("the same key with other content, or from somebody else, is refused and writes nothing", async () => {
    const pid = await insertOnlinePatient(A, { birthDate: "1990-01-01" });
    const k = randomUUID();
    const g = ibu({ name: "Wali Kunci" });
    await add(FO, pid, g, k);
    expect(await code(add(FO, pid, { ...g, name: "Wali Kunci Lain" }, k))).toBe("ERR_IDEMPOTENCY_CONFLICT:");
    expect(await code(add(DOC, pid, g, k))).toBe("ERR_IDEMPOTENCY_CONFLICT:");
    expect(await active(pid)).toEqual(["Wali Kunci"]);
  });

  it("two people at once: the same guardian is added once, and the last two guardians of a minor are not both ended", async () => {
    const pid = await insertOnlinePatient(A, { birthDate: minorBirth() });
    const g = ibu({ name: "Ibu Bersamaan" });
    const put = (db: pg.PoolClient) => writeGuardian(db, randomUUID(), pid, { id: null, fields: g });
    expect(await together(FO, put, DOC, put)).toEqual(["ok", "ERR_VERSION_CONFLICT:guardian_exists"]);
    await add(FO, pid, ibu({ name: "Ayah Bersamaan", relation: "ayah" }));
    const ids = (await as(FO, (db) => getPatient(db, pid)))!.guardians.map((x) => x.id);
    expect(ids).toHaveLength(2);
    const end = (id: string) => (db: pg.PoolClient) => writeGuardian(db, randomUUID(), pid, { id, fields: null, reason: "Diakhiri bersamaan" });
    expect(await together(FO, end(ids[0]), DOC, end(ids[1]))).toEqual(["ok", "ERR_INVALID_INPUT:guardian_required"]);
    expect(await active(pid)).toHaveLength(1);
  });

  it("branch: patients belong to the clinic, so the desk of a sister branch may write; a branch one does not work at gives nothing", async () => {
    const pid = await insertOnlinePatient(A, { birthDate: "1990-01-01" });
    const sister = await person(A, "fo_cashier", A.b2);
    expect(await code(add(sister, pid, ibu({ name: "Wali Cabang Dua" })))).toBe("ok");
    const own = await resolveContext(app, FO.acc, { tenantId: A.tenantId, actingRole: "fo_cashier", activeBranchId: A.b1 });
    for (const activeBranchId of [A.b2, B.b1, undefined]) {
      expect(await code(withTenantContext(app, { ...own, activeBranchId }, (db) => writeGuardian(db, randomUUID(), pid, { id: null, fields: ibu() }))), String(activeBranchId)).not.toBe("ok");
    }
    expect(await active(pid)).toEqual(["Wali Cabang Dua"]);
  });

  it("a role that ended after the page was opened, and a clinic without this capability, write nothing", async () => {
    const pid = await insertOnlinePatient(A, { birthDate: "1990-01-01" });
    const gone = await person(A, "fo_cashier");
    const ctx = await resolveContext(app, gone.acc, { tenantId: A.tenantId, actingRole: "fo_cashier", activeBranchId: A.b1 });
    await h.admin.query(`update memberships set effective_to = clock_timestamp() where id = (select membership_id from staff where id = $1)`, [gone.staffId]);
    expect(await code(withTenantContext(app, ctx, (db) => writeGuardian(db, randomUUID(), pid, { id: null, fields: ibu() })))).not.toBe("ok");
    const c = await tenant("C");
    const cfo = await person(c, "fo_cashier");
    const cpid = await insertOnlinePatient(c, { birthDate: "1990-01-01" });
    const cctx = await resolveContext(app, cfo.acc, { tenantId: c.tenantId, actingRole: "fo_cashier", activeBranchId: c.b1 });
    await h.admin.query(`update tenants_registry set lifecycle_state = 'closed' where id = $1`, [c.tenantId]);
    expect(await code(withTenantContext(app, cctx, (db) => writeGuardian(db, randomUUID(), cpid, { id: null, fields: ibu() })))).toMatch(/^ERR_TENANT_SUSPENDED/);
    expect([await active(pid), await active(cpid)]).toEqual([[], []]);
  });

  it("the app's own role cannot write the table past the function, and reads no guardian of another clinic", async () => {
    const pid = await insertOnlinePatient(B, { birthDate: "1990-01-01" });
    await add(BFO, pid, ibu({ name: "Wali Klinik Lain" }));
    const raw = (sql: string, args: unknown[] = []) => code(as(FO, (db) => db.query(sql, args)));
    expect(await raw(`insert into guardians (tenant_id, patient_id, guardian_name, relation) values ($1, $2, 'Langsung', 'ibu')`, [A.tenantId, pid])).toBe("raw:42501");
    expect(await raw(`update guardians set ended_at = now()`)).toBe("raw:42501");
    expect(await raw(`select voucher_for_patient($1, $2, $2)`, [B.tenantId, pid])).toBe("raw:42501");
    expect((await as(FO, (db) => db.query(`select 1 from guardians where patient_id = $1`, [pid]))).rowCount).toBe(0);
  });

  it("an ended guardian no longer shares a voucher with the child", async () => {
    const child = await insertOnlinePatient(A, { birthDate: "1990-01-01" });
    const parent = await insertOnlinePatient(A, { birthDate: "1965-01-01" });
    const id = (await h.admin.query(`insert into guardians (tenant_id, patient_id, guardian_name, relation, guardian_patient_id) values ($1, $2, 'Ibu Voucher', 'ibu', $3) returning id`,
      [A.tenantId, child, parent])).rows[0].id as string;
    const shares = async () => (await h.admin.query(`select voucher_for_patient($1, $2, $3) as y`, [A.tenantId, parent, child])).rows[0].y as boolean;
    expect(await shares()).toBe(true);
    await as(FO, (db) => writeGuardian(db, randomUUID(), child, { id, fields: null, reason: "Bukan wali lagi" }));
    expect(await shares()).toBe(false);
  });
});

describe("the forms of the patient page", () => {
  type Action = (prev: EditState, f: FormData) => Promise<EditState>;
  // What the browser posts: the context of the page, the snapshot it showed, and the typed fields over it.
  async function post(p: P, action: Action, pid: string, typed: Record<string, string>): Promise<EditState> {
    const context = await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
    io.rc = { kind: "ok", active: { context } };
    io.pool = app;
    const before = editSnapshot((await as(FO, (db) => getPatient(db, pid)))!);
    const fields = Object.fromEntries(Object.entries(before).map(([k, v]) => [k, v ?? ""]));
    const f = new FormData();
    for (const [k, v] of Object.entries({
      ctx_t: p.tenantId, ctx_r: p.role, ctx_b: p.branch ?? "", patient: pid, before: JSON.stringify(before),
      key: randomUUID(), key_nik: randomUUID(), key_guardian: randomUUID(), ...(action === updateAction ? fields : {}), ...typed,
    })) f.set(k, v);
    return action({}, f);
  }
  const names = async (pid: string) => (await as(FO, (db) => getPatient(db, pid)))!.guardians.map((g) => g.name);
  const revisions = async (pid: string) => (await h.admin.query(`select changed from patient_revisions where patient_id = $1 order by revision`, [pid])).rows.map((r) => r.changed.join());

  it("Ubah Data: the guardian alone needs no reason and no other change, also for a patient without a phone number", async () => {
    for (const noPhone of [false, true]) {
      const pid = await insertOnlinePatient(A, { birthDate: minorBirth(), noPhone });
      expect(await post(FO, updateAction, pid, { g_name: "Ibu Formulir", g_relation: "ibu" }), `noPhone ${noPhone}`).toEqual({ ok: "Wali pasien ditambahkan.", n: 1 });
      expect(await revisions(pid)).toEqual(["guardian"]);
    }
  });

  it("Ubah Data: guardian and data are saved together or not at all, and what was typed comes back", async () => {
    const pid = await insertOnlinePatient(A, { birthDate: minorBirth() });
    const both = { g_name: "Ayah Formulir", g_relation: "ayah", religion: "kristen", kind: "change" };
    const none = await post(FO, updateAction, pid, { religion: "kristen", kind: "change", reason: "Diperbarui pasien" });
    expect(none.error).toBe("Pasien di bawah 18 tahun perlu wali. Isi nama wali di formulir ini.");
    const phoneOnly = await post(FO, updateAction, pid, { g_phone: "081234567890", religion: "kristen", kind: "change", reason: "Diperbarui pasien" });
    expect([phoneOnly.error, phoneOnly.keep, phoneOnly.values?.g_phone]).toEqual(["Isi nama wali.", true, "081234567890"]);
    const bad = await post(FO, updateAction, pid, { ...both, phone: "12", reason: "Diperbarui pasien" });
    expect([bad.error, bad.values?.g_name]).toEqual(["Nomor HP belum benar. Contoh: 081234567890.", "Ayah Formulir"]);
    expect((await post(FO, updateAction, pid, both)).error).toBe("Tulis alasan perubahan (minimal 3 huruf).");
    expect(await names(pid)).toEqual([]);
    expect((await post(FO, updateAction, pid, { ...both, reason: "Diperbarui pasien" })).ok).toBe("Data pasien diperbarui (1 isian berubah).");
    expect(await revisions(pid)).toEqual(["guardian", "religion"]);
  });

  it("Lengkapi Data takes the guardian as the only answer", async () => {
    const pid = await insertOnlinePatient(A, { birthDate: minorBirth(), incomplete: true });
    expect((await post(FO, completeAction, pid, {})).error).toBe("Isi dulu data yang sudah ditanyakan ke pasien.");
    expect((await post(FO, completeAction, pid, { g_name: "Ibu Lengkapi", g_relation: "ibu" })).ok).toBe("Data pasien tersimpan.");
    expect(await names(pid)).toEqual(["Ibu Lengkapi"]);
  });

  it("Kartu Wali: add, correct and end answer in words, and the last guardian of a minor says what to do first", async () => {
    const pid = await insertOnlinePatient(A, { birthDate: minorBirth() });
    const only = async () => (await as(FO, (db) => getPatient(db, pid)))!.guardians[0].id;
    expect((await post(FO, guardianAction, pid, { mode: "add", g_name: "Ibu Kartu", g_relation: "ibu" })).ok).toBe("Wali pasien ditambahkan.");
    expect((await post(FO, guardianAction, pid, { mode: "edit", guardian: await only(), g_name: "Ibu Kartu Betul", g_relation: "ibu" })).ok).toBe("Data wali diperbarui.");
    expect((await post(FO, guardianAction, pid, { mode: "end", guardian: await only(), reason: "Wali berganti" })).error)
      .toBe("Pasien di bawah 18 tahun harus punya wali. Tambah wali yang baru dulu, lalu akhiri yang ini.");
    const old = await only();
    await post(FO, guardianAction, pid, { mode: "add", g_name: "Ayah Kartu", g_relation: "ayah" });
    expect((await post(FO, guardianAction, pid, { mode: "end", guardian: old, reason: "Wali berganti" })).ok).toBe("Wali diakhiri.");
    expect(await names(pid)).toEqual(["Ayah Kartu"]);
    expect((await post(NURSE, guardianAction, pid, { mode: "add", g_name: "Bukan Hak", g_relation: "ibu" })).error).toContain("Anda tidak memiliki akses");
    expect((await post(FO, guardianAction, pid, { ctx_b: randomUUID(), mode: "add", g_name: "Cabang Lain", g_relation: "ibu" })).keep).toBe(true);
    // no relation chosen: asked for, never written as "ibu"
    expect((await post(FO, guardianAction, pid, { mode: "add", g_name: "Tanpa Hubungan" })).error).toBe("Pilih hubungan wali dengan pasien.");
    expect(await names(pid)).toEqual(["Ayah Kartu"]);
  });
});
