// Daftar Reservasi, Besok (0385): a call before the appointment that nobody answered. Counted once from two screens or a repeated press, only on a booked
// appointment that is still to come, by who may confirm, in their own branch and clinic; the row is never changed; the number stays masked for Central CS.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { publish } from "../../src/modules/catalog/catalog";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { confirmAttendance, missedCalls, noteUnanswered } from "../../src/modules/scheduling/appointments/appointments";
import { createHarness, type Harness, testPool } from "../rls/harness";

vi.mock("server-only", () => ({}));
process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
let h: Harness, app: pg.Pool, owner: pg.Pool, n = 0;
let A: T, B: T, FO: P, FO2: P, CS: P, DOC: P, BC: P, OTHER: P, version: string;
const key = () => crypto.randomUUID();
const WIDE = ["owner", "central_cs"];

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Telepon Janji Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("T1"), b2: await br("T2") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`call${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Telepon ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const reason = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason}` : `raw:${e.message}`));

let slot = 0;
// A booked appointment `hours` from now, made directly (the booking engine has its own tests).
async function appointment(hours = 24): Promise<{ id: string; patient: string; day: string }> {
  const patient = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), 'Pasien Telepon', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier' from patients where tenant_id = $1 returning id`,
    [A.tenantId, A.b1, FO.staffId])).rows[0].id as string;
  const s = new Date(Date.now() + hours * 3_600_000 + ++slot * 60_000);
  await h.admin.query(`alter table appointments disable trigger appointments_guard`);
  try {
    const id = (await h.admin.query(
      `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
       values ($1, $2, $3, $4, $5, $6, $7, 'booked', 'phone', $8, 'fo_cashier') returning id`,
      [A.tenantId, A.b1, patient, version, DOC.staffId, s, new Date(s.getTime() + 30 * 60_000), FO.staffId])).rows[0].id as string;
    return { id, patient, day: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(s) };
  } finally {
    await h.admin.query(`alter table appointments enable always trigger appointments_guard`);
  }
}

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  FO = await person(A, "fo_cashier"); FO2 = await person(A, "fo_cashier", A.b2); CS = await person(A, "central_cs"); DOC = await person(A, "doctor"); BC = await person(A, "bc");
  OTHER = await person(B, "fo_cashier");
  const own = await person(A, "owner"), head = await person(A, "facility_head");
  const v = await as(own, (db) => publish(db, { kind: "service", code: "TELP" }, {
    name: "Layanan Telepon", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 300_000, category: "consultation", prep_min: 0, treatment_min: 30, buffer_min: 0,
    indications: "I", contraindications: "K", consent_template: "T", delegation: "D", aftercare_text: "A", eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan baru"));
  if (v.approvalId) await as(head, (db) => decideApproval(db, v.approvalId!, true));
  version = v.versionId;
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

describe("Tidak Diangkat", () => {
  it("counts the calls with who tried last; a repeated press and a second screen count once", async () => {
    const a = await appointment();
    const k = key();
    expect((await as(FO, (db) => noteUnanswered(db, k, a.id, 0))).result).toBe(1);
    expect(await as(FO, (db) => noteUnanswered(db, k, a.id, 0))).toEqual({ result: 1, replayed: true });
    expect(await reason(as(CS, (db) => noteUnanswered(db, key(), a.id, 0)))).toBe("ERR_VERSION_CONFLICT:call_noted");
    expect((await as(CS, (db) => noteUnanswered(db, key(), a.id, 1))).result).toBe(2);
    const calls = await as(FO, (db) => missedCalls(db, A.b1, a.day));
    expect(calls[a.id]).toMatchObject({ n: 2, lastBy: `Staf Telepon ${n - 5}` });
    expect(Date.now() - calls[a.id].lastAt.getTime()).toBeLessThan(60_000);
  });
  it("two people at the same moment: one row", async () => {
    const a = await appointment();
    const out = await Promise.all([FO, CS].map((p) => reason(as(p, (db) => noteUnanswered(db, key(), a.id, 0)))));
    expect(out.sort()).toEqual(["ERR_VERSION_CONFLICT:call_noted", "ok"]);
    expect((await h.admin.query(`select 1 from appointment_call_attempts where appointment_id = $1`, [a.id])).rowCount).toBe(1);
  });
  it("not on a confirmed appointment, not after its time, not with a wrong count", async () => {
    const a = await appointment();
    expect(await reason(as(FO, (db) => noteUnanswered(db, key(), a.id, -1)))).toBe("ERR_INVALID_INPUT:seen");
    await as(FO, (db) => confirmAttendance(db, key(), a.id));
    expect(await reason(as(FO, (db) => noteUnanswered(db, key(), a.id, 0)))).toBe("ERR_VERSION_CONFLICT:not_booked");
    expect(await reason(as(FO, async (db) => noteUnanswered(db, key(), (await appointment(-1)).id, 0)))).toBe("ERR_VERSION_CONFLICT:call_too_late");
  });
  it("roles, branch and clinic: refused, and nothing is written", async () => {
    const a = await appointment();
    for (const p of [DOC, BC]) {
      expect((await reason(as(p, (db) => noteUnanswered(db, key(), a.id, 0)))).split(":")[0], p.role).toBe("ERR_FORBIDDEN");
      expect((await reason(as(p, (db) => missedCalls(db, A.b1, a.day)))).split(":")[0], p.role).toBe("ERR_FORBIDDEN");
    }
    for (const p of [FO2, OTHER]) {
      expect((await reason(as(p, (db) => noteUnanswered(db, key(), a.id, 0)))).split(":")[0]).toBe("ERR_NOT_FOUND");
      expect((await reason(as(p, (db) => missedCalls(db, A.b1, a.day)))).split(":")[0]).toBe("ERR_NOT_FOUND");
    }
    expect((await h.admin.query(`select 1 from appointment_call_attempts where appointment_id = $1`, [a.id])).rowCount).toBe(0);
  });
  it("a written call is never changed or deleted, and the app role cannot read the table itself", async () => {
    const a = await appointment();
    await as(FO, (db) => noteUnanswered(db, key(), a.id, 0));
    await expect(h.admin.query(`delete from appointment_call_attempts where appointment_id = $1`, [a.id])).rejects.toThrow(/never changed or deleted/);
    await expect(as(FO, (db) => db.query(`select * from appointment_call_attempts`))).rejects.toThrow(/permission denied/);
  });
});

describe("the number", () => {
  it("front office gets it, Central CS does not", async () => {
    const { contacts } = await import("../../src/app/(app)/jadwal/janji");
    const a = await appointment();
    await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value, is_primary) values ($1, $2, 'phone', '+6281200001111', true)`, [A.tenantId, a.patient]);
    expect((await as(FO, (db) => contacts(db, "fo_cashier", [a.patient])))[a.patient]).toMatchObject({ phone: "+6281200001111", masked: false });
    expect((await as(CS, (db) => contacts(db, "central_cs", [a.patient])))[a.patient]).toMatchObject({ phone: null, masked: true });
  });
});
