// Riwayat Akses on the patient page (AU-people-settings-11; patient_access_log, 0580) on the real database: what a nurse and a doctor open is seen by the owner and the
// facility head, with the day, the role and the branch; nobody else reads it, another branch and another clinic see nothing. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openedText } from "../../src/app/(app)/pasien/[id]/opened-text";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { patientAccessLog } from "../../src/modules/audit/access-check";
import { openExam } from "../../src/modules/clinical/exam/exam";
import { patientProgress } from "../../src/modules/clinical/progress/progress";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { lastSessions } from "../../src/modules/treatment/record";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";

let h: Harness; let app: pg.Pool; let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; name: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "admin_pusat", "marketing", "central_cs", "purchasing", "auditor"];
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? ""}:${e.message}`));

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Riwayat Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("RA1"), b2: await br("RA2") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`ra${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const name = `Staf Riwayat ${n}`;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: name });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, name, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
async function patient(t: T): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Riwayat', '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t.tenantId, t.b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
}
const visit = async (t: T, pid: string, branch = t.b1) => (await h.admin.query(
  `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1)) returning id`, [t.tenantId, branch, pid])).rows[0].id as string;
// An opening of an earlier day: written by the real writer, then its time set back (the row is otherwise immutable).
async function openedOn(p: P, id: string, daysAgo: number) {
  await as(p, (db) => db.query(`select audit_append('clinical_read', 'visit', $1, 'success', 'last_sessions_viewed')`, [id]));
  await h.admin.query(`alter table audit_events disable trigger user`);
  await h.admin.query(`update audit_events set at = at - make_interval(days => $2) where object_id = $1 and reason_code = 'last_sessions_viewed' and at > now() - interval '1 minute'`, [id, daysAgo]);
  await h.admin.query(`alter table audit_events enable trigger user`);
}

let A: T; let B: T;
let OWN: P; let FH: P; let FHB2: P; let DOC: P; let NUR: P; let NURB2: P; let BOWN: P; let BFH: P;
let pid: string; let other: string; let v1: string;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head"); FHB2 = await person(A, "facility_head", A.b2);
  DOC = await person(A, "doctor"); NUR = await person(A, "nurse"); NURB2 = await person(A, "nurse", A.b2);
  BOWN = await person(B, "owner"); BFH = await person(B, "facility_head");
  pid = await patient(A); other = await patient(A);
  v1 = await visit(A, pid);
  await visit(A, other);
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

describe("Riwayat Akses of one patient", () => {
  it("a patient nobody opened has an empty list", async () => {
    expect(await as(OWN, (db) => patientAccessLog(db, pid))).toEqual({ next: null, rows: [] });
  });
  it("what the nurse and the doctor open is seen by the owner and the facility head: one row per person and day, by kind, without the content", async () => {
    await as(NUR, (db) => lastSessions(db, v1));
    // the row media_list writes when it shows photos (0072); twice on one day stays one row
    for (let i = 0; i < 2; i++) await as(NUR, (db) => db.query(`select audit_append('clinical_read', 'patient', $1, 'success', 'media_listed')`, [pid]));
    await as(DOC, (db) => openExam(db, crypto.randomUUID(), v1));
    await as(DOC, (db) => patientProgress(db, other)); // another patient stays out
    for (const who of [OWN, FH]) {
      const { rows, next } = await as(who, (db) => patientAccessLog(db, pid));
      expect(next).toBeNull();
      const nurse = rows.filter((r) => r.staff === NUR.name);
      expect(nurse).toMatchObject([{ role: "nurse", branch: "RA1", present: true }]);
      expect([...nurse[0].what].sort()).toEqual(["foto", "tindakan"]);
      expect(nurse[0].first_at <= nurse[0].last_at).toBe(true);
      expect(rows.every((r) => [NUR.name, DOC.name].includes(r.staff ?? "") && !r.what.includes("perkembangan"))).toBe(true);
    }
  });
  it("only the owner and the facility head read it; the records officer and the auditor get no names either", async () => {
    for (const role of ["admin_pusat", "manager", "records_officer", "auditor", "doctor", "nurse", "therapist", "bc", "fo_cashier", "central_cs", "finance", "pharmacist"] as Role[]) {
      const p = await person(A, role);
      expect([role, await code(as(p, (db) => patientAccessLog(db, pid)))]).toEqual([role, "ERR_FORBIDDEN"]);
    }
  });
  it("the facility head of another branch sees only the openings there, the owner all; another clinic finds no patient", async () => {
    const v2 = await visit(A, pid, A.b2);
    await openedOn(NURB2, v2, 0);
    expect((await as(FHB2, (db) => patientAccessLog(db, pid))).rows.map((r) => [r.staff, r.branch])).toEqual([[NURB2.name, "RA2"]]);
    expect((await as(FH, (db) => patientAccessLog(db, pid))).rows.map((r) => r.branch)).not.toContain("RA2");
    expect((await as(OWN, (db) => patientAccessLog(db, pid))).rows.map((r) => r.staff)).toContain(NURB2.name);
    for (const p of [BOWN, BFH]) expect(await code(as(p, (db) => patientAccessLog(db, pid)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(OWN, (db) => patientAccessLog(db, crypto.randomUUID())))).toBe("ERR_NOT_FOUND");
  });
  it("twenty days with openings at a time, older ones after `next`; a day on which the patient was not there says so", async () => {
    const p = await patient(A), v = await visit(A, p);
    for (let i = 1; i <= 23; i++) await openedOn(NUR, v, i);
    const one = await as(OWN, (db) => patientAccessLog(db, p));
    expect([one.rows.length, one.rows.some((r) => r.present)]).toEqual([20, false]);
    expect(one.next).toBe(one.rows.at(-1)!.day);
    const two = await as(OWN, (db) => patientAccessLog(db, p, one.next));
    expect([two.rows.length, two.next]).toEqual([3, null]);
    expect(two.rows.every((r) => r.day < one.next!)).toBe(true);
  }, 60_000);
  it("the kinds are said in words, an unknown one as other clinical data", () => {
    expect(openedText(["tindakan", "foto"])).toBe("Catatan tindakan, foto");
    expect(openedText(["baru", "lain"])).toBe("Data klinis lain");
  });
});
