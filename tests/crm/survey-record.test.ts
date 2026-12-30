// HYG-AUDIT-22 (/lead/survei "Catat Survei", 19:170): the candidates the manager's form offers (closed visits of the last 14 days
// without a survey, src/app/(app)/lead/survei/visits.ts) under the caller's RLS, and the keyed record over survey_record. A visit
// at another branch or another tenant is never offered; a recorded visit leaves the list. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { unsurveyed, unsurveyedTotal } from "../../src/app/(app)/lead/survei/visits";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { recordSurvey } from "../../src/modules/crm/surveys/surveys";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { cancelArrival } from "../../src/modules/visits/visits";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Survei Catat Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $2, 'Asia/Jakarta', 'Jl. Uji') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("SC1"), b2: await br("SC2") };
}
async function person(t: T, role: Role, branch: string): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`sc${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf SC ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
async function patient(t: T, name: string) {
  return (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation,
       education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-06-15', 'female', 'newborn_via_guardian', 'Fixture sintetis',
       'islam', 'Karyawan', 's1', 'kawin', $3, (select id from staff where tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t.tenantId, name, t.b1])).rows[0].id as string;
}
// A visit at `branch`, closed unless `open` (fixture rows; the visit guard is paused for the close only).
async function visit(t: T, by: P, branch: string, open = false) {
  const pt = await patient(t, `Pasien Survei ${++n}`);
  const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [t.tenantId, branch, pt, by.staffId])).rows[0].id as string;
  if (!open) {
    await h.admin.query(`alter table visits disable trigger visits_guard`);
    try {
      await h.admin.query(`update visits set closed_at = clock_timestamp(), closed_by = $2 where id = $1`, [v, by.staffId]);
    } finally {
      await h.admin.query(`alter table visits enable always trigger visits_guard`);
    }
  }
  return v;
}

let A: T; let B: T;
let MGR1: P; let FO1: P; let FO2: P; let BMGR: P; let BFO: P;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  MGR1 = await person(A, "manager", A.b1);
  FO1 = await person(A, "fo_cashier", A.b1);
  FO2 = await person(A, "fo_cashier", A.b2);
  BMGR = await person(B, "manager", B.b1);
  BFO = await person(B, "fo_cashier", B.b1);
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("Catat Survei (HYG-AUDIT-22)", () => {
  it("offers the manager's closed, unsurveyed visits only; a recorded visit leaves the list; replay with the same key", async () => {
    const closed = await visit(A, FO1, A.b1);
    const open = await visit(A, FO1, A.b1, true);
    const otherBranch = await visit(A, FO2, A.b2);
    const otherTenant = await visit(B, BFO, B.b1);

    const ids = (await as(MGR1, (db) => unsurveyed(db))).map((v) => v.id);
    expect(ids).toContain(closed);
    expect(ids).not.toContain(open);
    expect(ids).not.toContain(otherBranch);
    expect(ids).not.toContain(otherTenant);
    expect((await as(MGR1, (db) => unsurveyed(db))).find((v) => v.id === closed)?.label).toMatch(/^Pasien Survei \d+ · RM-\d+ · .+ · SC1$/);

    const key = crypto.randomUUID();
    const s = await as(MGR1, (db) => recordSurvey(db, key, { visitId: closed, score: 5 }));
    expect(await as(MGR1, (db) => recordSurvey(db, key, { visitId: closed, score: 5 }))).toEqual({ surveyId: s.surveyId, replayed: true });
    expect((await as(MGR1, (db) => unsurveyed(db))).map((v) => v.id)).not.toContain(closed);
  });

  it("a cancelled arrival (0667) is not offered and not counted", async () => {
    const before = await as(MGR1, (db) => unsurveyedTotal(db));
    const v = await visit(A, FO1, A.b1, true);
    await as(FO1, (db) => cancelArrival(db, crypto.randomUUID(), v, "wrong_patient"));
    expect((await as(MGR1, (db) => unsurveyed(db))).map((x) => x.id)).not.toContain(v);
    expect(await as(MGR1, (db) => unsurveyedTotal(db))).toBe(before);
  });

  it("a manager of two branches acting at one lists and records only that branch's visits, as survey_record does (review L1)", async () => {
    const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`sc${++n}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(owner, { tenantId: A.tenantId, accountId: acc, displayName: `Manajer Dua Cabang ${n}` });
    const rid = await assignRole(h.admin, { tenantId: A.tenantId, staffId, role: "manager" });
    for (const b of [A.b1, A.b2]) await assignBranch(h.admin, { tenantId: A.tenantId, staffRoleId: rid, branchId: b });
    const two: P = { acc, staffId, tenantId: A.tenantId, role: "manager", branch: A.b1 };
    const here = await visit(A, FO1, A.b1);
    const there = await visit(A, FO2, A.b2);
    const ids = (await as(two, (db) => unsurveyed(db))).map((v) => v.id);
    expect(ids).toContain(here);
    expect(ids).not.toContain(there);
    expect(await code(as(two, (db) => recordSurvey(db, crypto.randomUUID(), { visitId: there, score: 4 })))).toBe("ERR_NOT_FOUND");
    const atB = (await as({ ...two, branch: A.b2 }, (db) => unsurveyed(db))).map((v) => v.id);
    expect(atB).toContain(there);
    expect(atB).not.toContain(here);
  });

  it("cross-tenant: tenant B's manager never sees or records tenant A's visit", async () => {
    const a = await visit(A, FO1, A.b1);
    expect((await as(BMGR, (db) => unsurveyed(db))).map((v) => v.id)).not.toContain(a);
    expect(await code(as(BMGR, (db) => recordSurvey(db, crypto.randomUUID(), { visitId: a, score: 4 })))).toBe("ERR_NOT_FOUND");
  });

  it("52 closed visits -> 50 rows, total >= 52; oldest found by No. RM and name in other case; '%' finds nothing; other branch/clinic excluded", async () => {
    // Insert the oldest target visit first with a distinct name and explicit closed_at 10 days ago.
    const oldestPt = (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation,
         education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-7775551', 'Cempaka Kuno Unik', '1990-06-15', 'female', 'newborn_via_guardian', 'Fixture sintetis',
         'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id, mrn`,
      [A.tenantId, A.b1, FO1.staffId],
    )).rows[0] as { id: string; mrn: string };
    const oldestVisit = (await h.admin.query(
      `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at)
       values ($1, $2, $3, 'walk_in', $4, now() - interval '10 days') returning id`,
      [A.tenantId, A.b1, oldestPt.id, FO1.staffId],
    )).rows[0].id as string;
    await h.admin.query(`alter table visits disable trigger visits_guard`);
    try {
      await h.admin.query(`update visits set closed_at = now() - interval '10 days', closed_by = $2 where id = $1`, [oldestVisit, FO1.staffId]);
    } finally {
      await h.admin.query(`alter table visits enable always trigger visits_guard`);
    }

    // 51 newer closed visits in A.b1 so total >= 52 and oldestVisit falls past the newest 50.
    for (let i = 0; i < 51; i++) {
      await visit(A, FO1, A.b1);
    }
    // Also a matching-name visit in A.b2 and in clinic B to confirm scoping.
    const otherBranchPt = await patient(A, "Cempaka Kuno Unik Cabang Dua");
    const otherBranchVisit = (await h.admin.query(
      `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
      [A.tenantId, A.b2, otherBranchPt, FO2.staffId],
    )).rows[0].id as string;
    const otherTenantPt = await patient(B, "Cempaka Kuno Unik Klinik B");
    const otherTenantVisit = (await h.admin.query(
      `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
      [B.tenantId, B.b1, otherTenantPt, BFO.staffId],
    )).rows[0].id as string;
    await h.admin.query(`alter table visits disable trigger visits_guard`);
    try {
      await h.admin.query(`update visits set closed_at = clock_timestamp(), closed_by = $2 where id = $1`, [otherBranchVisit, FO2.staffId]);
      await h.admin.query(`update visits set closed_at = clock_timestamp(), closed_by = $2 where id = $1`, [otherTenantVisit, BFO.staffId]);
    } finally {
      await h.admin.query(`alter table visits enable always trigger visits_guard`);
    }

    const top = await as(MGR1, (db) => unsurveyed(db));
    const total = await as(MGR1, (db) => unsurveyedTotal(db));
    expect(top).toHaveLength(50);
    expect(total).toBeGreaterThanOrEqual(52);
    expect(top.map((v) => v.id)).not.toContain(oldestVisit);

    // Search by No. RM finds the oldest visit.
    const byMrn = await as(MGR1, (db) => unsurveyed(db, "7775551"));
    expect(byMrn.map((v) => v.id)).toEqual([oldestVisit]);
    expect(await as(MGR1, (db) => unsurveyedTotal(db, "7775551"))).toBe(1);

    // Search by part of name in other case finds only A.b1's visit, not A.b2's or B's.
    const byName = await as(MGR1, (db) => unsurveyed(db, "cempaka KUNO"));
    expect(byName.map((v) => v.id)).toEqual([oldestVisit]);
    expect(await as(MGR1, (db) => unsurveyedTotal(db, "cempaka KUNO"))).toBe(1);

    // '%' wildcard finds nothing.
    expect(await as(MGR1, (db) => unsurveyed(db, "%"))).toEqual([]);
    expect(await as(MGR1, (db) => unsurveyedTotal(db, "%"))).toBe(0);

    // Tenant B sees neither A's visits nor counts them.
    expect(await as(BMGR, (db) => unsurveyed(db, "7775551"))).toEqual([]);
    expect(await as(BMGR, (db) => unsurveyedTotal(db, "7775551"))).toBe(0);
    expect((await as(BMGR, (db) => unsurveyed(db, "cempaka KUNO"))).map((v) => v.id)).toEqual([otherTenantVisit]);
    expect(await as(BMGR, (db) => unsurveyedTotal(db, "cempaka KUNO"))).toBe(1);
  });
});
