// HYG-AUDIT-22 Ubah Data (UX-29 17:235, PRIV-2; migration 0158): patient_update records a revision (who, role, when,
// reason, before/after, changed fields) before it rewrites the demographic columns; a phone change keeps the old
// number as non-primary history; the audit row is content-free. Refusals: another tenant, a role not allowed, a stale
// form, no change, a minor without a guardian. The row guard still refuses any rewrite without this transaction's revision.
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import type { KekRing } from "../../src/lib/keys/envelope";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { CommandError } from "../../src/lib/command";
import { editSnapshot, getPatient, normaliseIdentity, type PatientEdit, type PatientEditKind, registerPatient, sealIdentity, updatePatient } from "../../src/modules/patients/patients";
import { mergePatients } from "../../src/modules/patients/merge/merge";
import { bindResidencyContext } from "../../src/modules/platform/residency";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";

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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Ubah Sintetis', 'emkm')`, [tenantId]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'U1', 'U1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`ubah${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Ubah ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const b = TENANT_WIDE.includes(role) ? undefined : t.b1;
  if (b) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: b };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}${(e as { reason?: string }).reason ? `:${(e as { reason?: string }).reason}` : ""}` : `raw:${e.code ?? e.message}`));

let nik = 3171019900000000;
async function register(p: P, f: { full_name: string; phone: string; birth_date?: string }) {
  return as(p, async (db) => {
    const sealed = await sealIdentity(db, p.tenantId, "nik", normaliseIdentity("nik", String(++nik))!);
    const r = await registerPatient(db, {
      full_name: f.full_name, birth_date: f.birth_date ?? "1990-05-17", sex: "female", phone: f.phone, identity_type: "nik",
      religion: "islam", occupation: "Karyawan", education: "s1", marital_status: "kawin",
    }, sealed, "new");
    if (!r.ok) throw new Error("registration failed in test");
    return r.patientId;
  });
}
const snapshot = async (p: P, id: string): Promise<PatientEdit> => editSnapshot((await as(p, (db) => getPatient(db, id)))!);
const edit = (p: P, id: string, before: PatientEdit, after: Partial<PatientEdit>, reason = "Salah ketik saat daftar", key = randomUUID(), kind: PatientEditKind = "error_fix") =>
  as(p, (db) => updatePatient(db, key, id, before, { ...before, ...after }, reason, kind));
// Moves a registration (and its earlier revisions) into the past; the database owner stands in for time passing.
async function ageRegistration(id: string, hours: number) {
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
let FO: P;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  setKekRingForTests(RING);
  A = await tenant();
  B = await tenant();
  FO = await person(A, "fo_cashier");
});

afterAll(async () => {
  setKekRingForTests(undefined);
  await owner?.end();
  await app?.end();
  await h?.close();
});

describe("Ubah Data", () => {
  it("records the edit with who, role, when, reason and before/after; the old phone stays as history; audit is content-free", async () => {
    const id = await register(FO, { full_name: "Sinta Salah", phone: "081233330001" });
    const before = await snapshot(FO, id);
    const t0 = Date.now();
    const out = await edit(FO, id, before, { full_name: "Sinta Benar", phone: "0812-3333-0002", address: "  Jl. Melati 1  " });
    expect(out).toEqual({ revision: 1, changed: ["address", "full_name", "phone"], replayed: false });

    const now = await snapshot(FO, id);
    expect(now).toMatchObject({ full_name: "Sinta Benar", phone: "+6281233330002", address: "Jl. Melati 1", birth_date: before.birth_date });
    const rev = (await h.admin.query(`select * from patient_revisions where patient_id = $1`, [id])).rows;
    expect(rev).toHaveLength(1);
    expect(rev[0]).toMatchObject({
      tenant_id: A.tenantId, revision: 1, created_by: FO.staffId, created_as: "fo_cashier", reason: "Salah ketik saat daftar",
      changed: ["address", "full_name", "phone"], before: { ...before }, after: { ...now },
    });
    expect(new Date(rev[0].created_at).getTime()).toBeGreaterThanOrEqual(t0 - 5000);
    const phones = (await h.admin.query(`select value, is_primary from contact_points where patient_id = $1 order by created_at, id`, [id])).rows;
    expect(phones).toEqual([{ value: "+6281233330001", is_primary: false }, { value: "+6281233330002", is_primary: true }]);
    const audit = (await h.admin.query(`select reason_code, reason, staff_id from audit_events where object_kind = 'patient' and object_id = $1 order by seq`, [id])).rows;
    expect(audit.map((a) => a.reason_code)).toEqual(["patient_registered", "patient_updated"]);
    expect(audit[1]).toMatchObject({ reason: null, staff_id: FO.staffId });
    expect(JSON.stringify(audit)).not.toContain("Benar");
  });

  it("HYG-AUDIT-55 (Pasal 30(7), review M2): after 2x24 h identity fields change only by the records officer or facility head, whatever the kind", async () => {
    const id = await register(FO, { full_name: "Siti Salahketik", phone: "081233330061" });
    await ageRegistration(id, 49);
    let cur = await snapshot(FO, id);
    const IDENTITY = "ERR_FORBIDDEN:late_identity_needs_records_officer";
    const LATE_FIX = "ERR_FORBIDDEN:late_admin_fix_needs_records_officer";
    // Identity fields input 49 h ago: refused for front office, doctor, owner and manager, as an error fix AND as a "real change"
    // (a married name; the approval is the control).
    for (const kind of ["error_fix", "change"] as PatientEditKind[]) {
      expect(await code(edit(FO, id, cur, { full_name: "Siti Menikah" }, "Ganti nama setelah menikah", randomUUID(), kind)), kind).toBe(IDENTITY);
      expect(await code(edit(FO, id, cur, { birth_date: "1990-05-18" }, "Tanggal lahir", randomUUID(), kind)), kind).toBe(IDENTITY);
      expect(await code(edit(FO, id, cur, { sex: "male" }, "Jenis kelamin", randomUUID(), kind)), kind).toBe(IDENTITY);
    }
    for (const role of ["doctor", "owner", "manager"] as Role[]) {
      expect(await code(edit(await person(A, role), id, cur, { full_name: "Siti Salah Ketik" }, "Salah ketik", randomUUID(), "change")), role).toBe(IDENTITY);
    }
    // Other demographic fields input 49 h ago: an error fix needs RO/FH; a real change is direct.
    expect(await code(edit(FO, id, cur, { occupation: "Wiraswasta" }))).toBe(LATE_FIX);
    expect((await h.admin.query(`select count(*)::int c from patient_revisions where patient_id = $1`, [id])).rows[0].c).toBe(0);
    expect(await code(edit(FO, id, cur, { occupation: "Wiraswasta" }, "Ganti pekerjaan", randomUUID(), "change"))).toBe("ok");
    cur = await snapshot(FO, id);
    // Contact fields stay direct as a change; the phone input just now is fixable within 2x24 h by front office.
    expect(await code(edit(FO, id, cur, { phone: "081233330062", address: "Jl. Mawar 2" }, "Nomor HP dan alamat baru", randomUUID(), "change"))).toBe("ok");
    cur = await snapshot(FO, id);
    expect(await code(edit(FO, id, cur, { phone: "081233330063" }, "Salah ketik nomor baru"))).toBe("ok");
    cur = await snapshot(FO, id);
    // A mixed edit with one late identity field is refused as a whole.
    expect(await code(edit(FO, id, cur, { full_name: "Siti Salah Ketik", phone: "081233330064" }, "Campuran", randomUUID(), "change"))).toBe(IDENTITY);
    // The records officer, then the facility head, change identity fields (the 30(7) approval by the one performing it).
    const RO = await person(A, "records_officer");
    const FH = await person(A, "facility_head");
    expect(await code(edit(RO, id, cur, { full_name: "Siti Salah Ketik" }))).toBe("ok");
    cur = await snapshot(FO, id);
    expect(await code(edit(FH, id, cur, { full_name: "Siti Menikah" }, "Ganti nama setelah menikah", randomUUID(), "change"))).toBe("ok");
    cur = await snapshot(FO, id);
    // A fresh identity revision is within 2x24 h again for front office; aged, it is locked again.
    expect(await code(edit(FO, id, cur, { full_name: "Siti Menikah Ok" }))).toBe("ok");
    await ageRegistration(id, 49);
    cur = await snapshot(FO, id);
    expect(await code(edit(FO, id, cur, { full_name: "Siti Lagi" }, "Ganti", randomUUID(), "change"))).toBe(IDENTITY);
    expect((await h.admin.query(`select created_as, kind, changed from patient_revisions where patient_id = $1 order by revision`, [id])).rows).toEqual([
      { created_as: "fo_cashier", kind: "change", changed: ["occupation"] },
      { created_as: "fo_cashier", kind: "change", changed: ["address", "phone"] },
      { created_as: "fo_cashier", kind: "error_fix", changed: ["phone"] },
      { created_as: "records_officer", kind: "error_fix", changed: ["full_name"] },
      { created_as: "facility_head", kind: "change", changed: ["full_name"] },
      { created_as: "fo_cashier", kind: "error_fix", changed: ["full_name"] },
    ]);
    // SQL bypass (the action and module skipped, the same transaction bindings): the database refuses alike.
    const raw = (kind: string | null, after: Partial<PatientEdit>) => as(FO, async (db) => {
      await bindResidencyContext(db);
      return db.query(`select patient_update($1, $2::jsonb, $3::jsonb, 'Lewat SQL langsung', $4)`, [id, JSON.stringify(cur), JSON.stringify({ ...cur, ...after }), kind]);
    }).then(() => "ok", (e: Error) => e.message);
    expect(await raw("change", { birth_date: "1991-01-01" })).toBe("ERR_FORBIDDEN: late_identity_needs_records_officer");
    expect(await raw("error_fix", { occupation: "Guru" })).toBe("ERR_FORBIDDEN: late_admin_fix_needs_records_officer");
    expect(await raw(null, { occupation: "Guru" })).toBe("ERR_INVALID_INPUT: kind");
    expect(await raw("lain", { occupation: "Guru" })).toBe("ERR_INVALID_INPUT: kind");
    expect((await snapshot(FO, id)).birth_date).toBe(cur.birth_date);
    // Another tenant's records officer: not found.
    expect(await code(edit(await person(B, "records_officer"), id, cur, { full_name: "Dibajak" }))).toBe("ERR_NOT_FOUND:patient not found");
  });

  it("a retry with the same key replays (one revision); a stale form, no change and bad fields are refused", async () => {
    const id = await register(FO, { full_name: "Rina Ulang", phone: "081233330011" });
    const before = await snapshot(FO, id);
    const key = randomUUID();
    await edit(FO, id, before, { occupation: "Guru" }, "Koreksi pekerjaan", key);
    expect((await edit(FO, id, before, { occupation: "Guru" }, "Koreksi pekerjaan", key)).replayed).toBe(true);
    expect((await h.admin.query(`select count(*)::int c from patient_revisions where patient_id = $1`, [id])).rows[0].c).toBe(1);
    // The old snapshot is stale now: someone else's edit is never overwritten.
    expect(await code(edit(FO, id, before, { occupation: "Dosen" }))).toBe("ERR_VERSION_CONFLICT:patient_changed");
    const cur = await snapshot(FO, id);
    expect(await code(edit(FO, id, cur, {}))).toBe("ERR_INVALID_INPUT:no_change");
    expect(await code(edit(FO, id, cur, { phone: "123" }))).toBe("ERR_INVALID_INPUT:phone");
    expect(await code(edit(FO, id, cur, { sex: "x" }))).toBe("ERR_INVALID_INPUT:required_fields");
    expect(await code(edit(FO, id, cur, { birth_date: "2999-01-01" }))).toBe("ERR_INVALID_INPUT:birth date");
    expect(await code(edit(FO, id, cur, { occupation: "Dosen" }, "ab"))).toBe("ERR_INVALID_INPUT:reason");
    // Becoming a minor needs a recorded guardian.
    expect(await code(edit(FO, id, cur, { birth_date: "2015-01-01" }))).toBe("ERR_INVALID_INPUT:guardian_required");
    expect((await h.admin.query(`select count(*)::int c from patient_revisions where patient_id = $1`, [id])).rows[0].c).toBe(1);
  });

  it("only the ● Patient identity roles of 07 (owner, manager, facility head, records officer, front office, doctor) may edit", async () => {
    const id = await register(FO, { full_name: "Dewi Peran", phone: "081233330021" });
    for (const role of ["owner", "manager", "facility_head", "records_officer", "doctor"] as Role[]) {
      const p = await person(A, role);
      const before = await snapshot(p, id);
      expect(await code(edit(p, id, before, { occupation: `Pekerjaan ${role}` })), role).toBe("ok");
    }
    const before = await snapshot(FO, id);
    for (const role of ["central_cs", "bc", "nurse", "therapist", "finance", "admin_pusat", "pharmacist", "marketing", "auditor"] as Role[]) {
      const p = await person(A, role);
      expect(await code(edit(p, id, before, { occupation: "Ditolak" })), role).toBe("ERR_FORBIDDEN:role may not edit patient data");
    }
    expect((await h.admin.query(`select array_agg(created_as order by revision) r from patient_revisions where patient_id = $1`, [id])).rows[0].r)
      .toEqual(["owner", "manager", "facility_head", "records_officer", "doctor"]);
  });

  it("another tenant's staff cannot edit the patient (not found, nothing written)", async () => {
    const id = await register(FO, { full_name: "Rahasia Ubah", phone: "081233330031" });
    const before = await snapshot(FO, id);
    const bFo = await person(B, "fo_cashier");
    const bOwner = await person(B, "owner");
    for (const p of [bFo, bOwner]) expect(await code(edit(p, id, before, { full_name: "Dibajak" }))).toBe("ERR_NOT_FOUND:patient not found");
    expect((await h.admin.query(`select count(*)::int c from patient_revisions where patient_id = $1`, [id])).rows[0].c).toBe(0);
    expect((await snapshot(FO, id)).full_name).toBe("Rahasia Ubah");
  });

  it("the guard still refuses any rewrite without this transaction's revision; revisions are immutable; app cannot read them", async () => {
    const id = await register(FO, { full_name: "Tetap Terjaga", phone: "081233330041" });
    await expect(h.admin.query(`update patients set full_name = 'Diam Diam' where id = $1`, [id])).rejects.toThrow(/never deleted or rewritten/);
    await expect(h.admin.query(`update contact_points set is_primary = false where patient_id = $1`, [id])).rejects.toThrow(/never deleted or rewritten/);
    const before = await snapshot(FO, id);
    await edit(FO, id, before, { occupation: "Perawat" });
    // A later transaction cannot reuse the revision to rewrite again.
    await expect(h.admin.query(`update patients set occupation = 'Lain' where id = $1`, [id])).rejects.toThrow(/never deleted or rewritten/);
    await expect(h.admin.query(`update patient_revisions set reason = 'ubah' where patient_id = $1`, [id])).rejects.toThrow(/never deleted or rewritten/);
    await expect(h.admin.query(`delete from patient_revisions where patient_id = $1`, [id])).rejects.toThrow(/never deleted or rewritten/);
    await expect(as(FO, (db) => db.query(`select * from patient_revisions`))).rejects.toMatchObject({ code: "42501" });
    expect((await h.admin.query(`select support_class from support_object_kinds where table_name = 'public.patient_revisions'`)).rows).toEqual([{ support_class: "never" }]);
  });

  it("review F8: merged and rolled-back patients, a suspended tenant, a reused key with another body, and contact guard reuse are refused", async () => {
    // A merged duplicate is edited through its survivor.
    const survivor = await register(FO, { full_name: "Gabung Utama", phone: "081233330051" });
    const dup = await register(FO, { full_name: "Gabung Duplikat", phone: "081233330052" });
    const RO = await person(A, "records_officer");
    await as(RO, (db) => mergePatients(db, randomUUID(), survivor, dup, "Orang yang sama, terdaftar dua kali"));
    const dupBefore = { full_name: "Gabung Duplikat", birth_date: "1990-05-17", sex: "female", religion: "islam", occupation: "Karyawan", education: "s1",
      marital_status: "kawin", address: null, phone: "+6281233330052" };
    expect(await code(edit(FO, dup, dupBefore, { occupation: "Lain" }))).toBe("ERR_VERSION_CONFLICT:patient_merged");
    // A rolled-back opening patient is not found (stand-in: the flag set by the database owner around the guard).
    const gone = await register(FO, { full_name: "Impor Batal", phone: "081233330053" });
    const goneBefore = await snapshot(FO, gone);
    await h.admin.query(`alter table patients disable trigger patients_guard`);
    try {
      await h.admin.query(`update patients set opening_reversed = true where id = $1`, [gone]);
    } finally {
      await h.admin.query(`alter table patients enable always trigger patients_guard`);
    }
    expect(await code(edit(FO, gone, goneBefore, { occupation: "Lain" }))).toBe("ERR_NOT_FOUND:patient not found");
    // Same key, different body.
    const id = await register(FO, { full_name: "Kunci Sama", phone: "081233330054" });
    const before = await snapshot(FO, id);
    const key = randomUUID();
    await edit(FO, id, before, { occupation: "Guru" }, "Koreksi pekerjaan", key);
    expect(await code(edit(FO, id, before, { occupation: "Dosen" }, "Koreksi pekerjaan", key))).toMatch(/^ERR_IDEMPOTENCY_CONFLICT/);
    // The contact-point guard does not accept an earlier transaction's phone revision.
    const cur = await snapshot(FO, id);
    await edit(FO, id, cur, { phone: "081233330055" });
    await expect(h.admin.query(`update contact_points set is_primary = false where patient_id = $1 and is_primary`, [id])).rejects.toThrow(/never deleted or rewritten/);
    // A suspended tenant keeps the rectification right (data_request); an onboarding tenant has none.
    const C = await tenant();
    const cFo = await person(C, "fo_cashier");
    const cId = await register(cFo, { full_name: "Klinik Ditangguhkan", phone: "081233330056" });
    const cBefore = await snapshot(cFo, cId);
    await h.admin.query(`update tenants_registry set lifecycle_state = 'suspended' where id = $1`, [C.tenantId]);
    expect(await code(edit(cFo, cId, cBefore, { occupation: "Guru" }))).toBe("ok");
    await h.admin.query(`update tenants_registry set lifecycle_state = 'onboarding' where id = $1`, [C.tenantId]);
    expect(await code(edit(cFo, cId, await snapshot(cFo, cId), { occupation: "Dosen" }))).toMatch(/^ERR_TENANT_SUSPENDED/);
  });
});
