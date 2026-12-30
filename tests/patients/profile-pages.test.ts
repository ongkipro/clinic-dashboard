// Wave 37 (row 2): pagination on Profil Pasien tabs (visits, records, prescriptions, conversations count).
// Real PostgreSQL tests covering:
// - 45 visits -> page 1 has 20 with total 45 and count 3, page 3 has 5, page 9 = page 3, no duplicate or missing row across pages;
// - another branch's front office counts only its own visits;
// - another clinic gets total 0;
// - page 2 of records writes no record_viewed audit row;
// - render test of the Pager line and single-page silence.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { VisitsNow } from "../../src/app/(app)/pasien/[id]/overview-part";
import { loadTabs, pageRangeText } from "../../src/app/(app)/pasien/[id]/tabs";
import { Pager } from "../../src/components/templates/data-table";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { openExam, saveExam } from "../../src/modules/clinical/exam/exam";
import { signRecord } from "../../src/modules/clinical/records/records";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { cancelArrival } from "../../src/modules/visits/visits";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";

vi.mock("server-only", () => ({}));
process.env.DEPLOY_ENV = "local";

let hdb: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "admin_pusat", "central_cs"];
const key = () => crypto.randomUUID();

async function tenant(label: string): Promise<T> {
  const tenantId = (await hdb.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await hdb.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, `PT Halaman ${label}`]);
  const br = async (c: string) => (await hdb.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("PG1"), b2: await br("PG2") };
}
async function person(t: T, role: Role, at: string = t.b1): Promise<P> {
  const acc = (await hdb.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`pg${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf PG ${n}` });
  const rid = await assignRole(hdb.admin, { tenantId: t.tenantId, staffId, role });
  const branch = WIDE.includes(role) ? undefined : at;
  if (branch) await assignBranch(hdb.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);

async function insertClosedVisit(t: T, branch: string, patientId: string, staffId: string, minutesAgo: number): Promise<string> {
  const v = (await hdb.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at)
     values ($1, $2, $3, 'walk_in', $4, now() - make_interval(mins => $5)) returning id`,
    [t.tenantId, branch, patientId, staffId, minutesAgo],
  )).rows[0].id as string;
  await hdb.admin.query(`alter table visits disable trigger visits_guard`);
  try {
    await hdb.admin.query(`update visits set closed_at = checked_in_at + interval '10 minutes', closed_by = $2 where id = $1`, [v, staffId]);
  } finally {
    await hdb.admin.query(`alter table visits enable always trigger visits_guard`);
  }
  return v;
}

let A: T; let B: T;
let FO1: P; let FO2: P; let DOC1: P; let OWN: P; let BFO: P;
let patientId: string;
const b1VisitIds: string[] = [];
const b2VisitIds: string[] = [];

beforeAll(async () => {
  hdb = await createHarness();
  app = await openAppPool({ connectionString: hdb.urlAs(await hdb.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: hdb.ownerUrl(), max: 2 });
  A = await tenant("A");
  B = await tenant("B");
  FO1 = await person(A, "fo_cashier", A.b1);
  FO2 = await person(A, "fo_cashier", A.b2);
  DOC1 = await person(A, "doctor", A.b1);
  OWN = await person(A, "owner");
  BFO = await person(B, "fo_cashier", B.b1);

  patientId = (await hdb.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-000101', 'Rina Halaman', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`,
    [A.tenantId, A.b1, FO1.staffId],
  )).rows[0].id as string;

  // 42 closed visits in branch 1 + 3 closed visits in branch 2 = 45 total visits for Owner.
  for (let i = 0; i < 42; i++) {
    b1VisitIds.push(await insertClosedVisit(A, A.b1, patientId, FO1.staffId, 100 + i * 10));
  }
  for (let i = 0; i < 3; i++) {
    b2VisitIds.push(await insertClosedVisit(A, A.b2, patientId, FO2.staffId, 20 + i * 10));
  }

  // 22 examinations on branch 1: 2 real signed exams (one newest -> page 1, one oldest -> page 2) + 20 draft rows in between.
  const makeSignedVisit = async (assessment: string, minutesAgo: number) => {
    const vid = (await hdb.admin.query(
      `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at)
       values ($1, $2, $3, 'walk_in', $4, now() - make_interval(mins => $5)) returning id`,
      [A.tenantId, A.b1, patientId, FO1.staffId, minutesAgo],
    )).rows[0].id as string;
    const { examId } = await as(DOC1, (db) => openExam(db, key(), vid));
    await as(DOC1, (db) => saveExam(db, key(), examId, {
      subjective: "Kulit kering", objective: "Normal", assessment, plan_note: "Pelembab", icd10_codes: ["L85.3"], vitals: {},
    }));
    await as(DOC1, (db) => signRecord(db, key(), examId, stepUpForTests()));
    await hdb.admin.query(`alter table visits disable trigger visits_guard`);
    try {
      await hdb.admin.query(`update visits set closed_at = clock_timestamp(), closed_by = $2 where id = $1`, [vid, FO1.staffId]);
    } finally {
      await hdb.admin.query(`alter table visits enable always trigger visits_guard`);
    }
    return { vid, examId };
  };
  const { vid: openVisit1 } = await makeSignedVisit("Xerosis ringan", 1);
  const { vid: openVisit2, examId: oldExamId } = await makeSignedVisit("Xerosis lama", 2);
  b1VisitIds.push(openVisit1, openVisit2);
  // Keep exact 45 total visits for Owner (42 b1 + 3 b2 = 45): remove 2 unused oldest b1 visits.
  const drop = [b1VisitIds.shift()!, b1VisitIds.shift()!];
  await hdb.admin.query(`alter table visits disable trigger user`);
  try {
    await hdb.admin.query(`delete from visits where id = any($1::uuid[])`, [drop]);
  } finally {
    await hdb.admin.query(`alter table visits enable trigger user`);
  }

  // Push oldExamId to page 2 (40 days ago) and insert 20 draft examinations in between.
  await hdb.admin.query(`alter table examinations disable trigger user`);
  try {
    await hdb.admin.query(`update examinations set signed_at = now() - interval '40 days', created_at = now() - interval '40 days' where id = $1`, [oldExamId]);
    for (let i = 0; i < 20; i++) {
      await hdb.admin.query(
        `insert into examinations (tenant_id, branch_id, visit_id, patient_id, author_id, state, created_at)
         values ($1, $2, $3, $4, $5, 'draft', now() - make_interval(days => $6))`,
        [A.tenantId, A.b1, b1VisitIds[i], patientId, DOC1.staffId, i + 2],
      );
    }
  } finally {
    await hdb.admin.query(`alter table examinations enable trigger user`);
  }
}, 300_000);

afterAll(async () => {
  await owner?.end();
  await app?.end();
  await hdb?.close();
});

describe("a cancelled arrival (0667)", () => {
  it("stays in the history with its mark and is no recent visit", async () => {
    const pid = (await hdb.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-000102', 'Tuti Batal', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`,
      [A.tenantId, A.b1, FO1.staffId])).rows[0].id as string;
    const v = (await hdb.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [A.tenantId, A.b1, pid, FO1.staffId])).rows[0].id as string;
    const now = async () => {
      const tabs = await as(FO1, (db) => loadTabs(db, "fo_cashier", pid, A.b1, ["kunjungan"]));
      return { rows: tabs.visits.kind === "ok" ? tabs.visits.data : [], html: renderToStaticMarkup(h(VisitsNow, { tabs, tz: "Asia/Jakarta", patient: pid })) };
    };
    expect((await now()).html).toContain("(hari ini)");
    await as(FO1, (db) => cancelArrival(db, key(), v, "wrong_patient"));
    const after = await now();
    expect(after.rows).toMatchObject([{ id: v, closed: true, cancelled: true }]);
    expect(after.html).toContain("Belum ada kunjungan");
  });
});

describe("Profil Pasien pagination (row 2)", () => {
  it("45 visits -> page 1 has 20 with total 45 and count 3, page 3 has 5, page 9 = page 3, no row twice or missing", async () => {
    const p1 = await as(OWN, (db) => loadTabs(db, "owner", patientId, null, ["kunjungan"], { visits: 1 }));
    const p2 = await as(OWN, (db) => loadTabs(db, "owner", patientId, null, ["kunjungan"], { visits: 2 }));
    const p3 = await as(OWN, (db) => loadTabs(db, "owner", patientId, null, ["kunjungan"], { visits: 3 }));
    const p9 = await as(OWN, (db) => loadTabs(db, "owner", patientId, null, ["kunjungan"], { visits: 9 }));

    expect(p1.visits.kind).toBe("ok");
    expect(p2.visits.kind).toBe("ok");
    expect(p3.visits.kind).toBe("ok");
    expect(p9.visits.kind).toBe("ok");
    if (p1.visits.kind !== "ok" || p2.visits.kind !== "ok" || p3.visits.kind !== "ok" || p9.visits.kind !== "ok") return;

    expect(p1.visits.page).toEqual({ total: 45, current: 1, count: 3 });
    expect(p1.visits.data).toHaveLength(20);
    expect(p2.visits.data).toHaveLength(20);
    expect(p3.visits.page).toEqual({ total: 45, current: 3, count: 3 });
    expect(p3.visits.data).toHaveLength(5);
    expect(p9.visits.page).toEqual({ total: 45, current: 3, count: 3 });
    expect(p9.visits.data.map((v) => v.id)).toEqual(p3.visits.data.map((v) => v.id));

    const all = [...p1.visits.data, ...p2.visits.data, ...p3.visits.data].map((v) => v.id);
    expect(all).toHaveLength(45);
    expect(new Set(all).size).toBe(45);
    expect(new Set(all)).toEqual(new Set([...b1VisitIds, ...b2VisitIds]));
  });

  it("another branch's front office counts only its own; another clinic gets total 0", async () => {
    const fo2 = await as(FO2, (db) => loadTabs(db, "fo_cashier", patientId, A.b2, ["kunjungan"], { visits: 1 }));
    expect(fo2.visits.kind === "ok" && fo2.visits.page).toEqual({ total: 3, current: 1, count: 1 });
    expect(fo2.visits.kind === "ok" && fo2.visits.data.map((v) => v.id).sort()).toEqual([...b2VisitIds].sort());

    const bfo = await as(BFO, (db) => loadTabs(db, "fo_cashier", patientId, B.b1, ["kunjungan"], { visits: 1 }));
    expect(bfo.visits.kind === "ok" && bfo.visits.page).toEqual({ total: 0, current: 1, count: 1 });
    expect(bfo.visits.kind === "ok" && bfo.visits.data).toEqual([]);
  });

  it("page 2 of records writes no record_viewed row and opens no summaries", async () => {
    const countViews = async () =>
      Number((await hdb.admin.query(`select count(*) from audit_events where tenant_id = $1 and reason_code = 'record_viewed'`, [A.tenantId])).rows[0].count);
    const before = await countViews();
    const p2 = await as(DOC1, (db) => loadTabs(db, "doctor", patientId, A.b1, ["rekam-medis", "resep"], { records: 2, prescriptions: 1 }));
    expect(p2.records.kind).toBe("ok");
    if (p2.records.kind === "ok") {
      expect(p2.records.page).toEqual({ total: 22, current: 2, count: 2 });
      expect(p2.records.data).toHaveLength(2);
      expect(p2.records.data.every((r) => r.summary === null)).toBe(true);
    }
    expect(await countViews()).toBe(before);

    // Page 1 of both opens the newest record and writes record_viewed.
    const p1 = await as(DOC1, (db) => loadTabs(db, "doctor", patientId, A.b1, ["rekam-medis", "resep"], { records: 1, prescriptions: 1 }));
    expect(p1.records.kind === "ok" && p1.records.data[0].summary?.assessment).toBe("Xerosis ringan");
    expect(await countViews()).toBeGreaterThan(before);
  });

  it("renders the Pager line with section anchor and hides it on a single page", () => {
    const multi = renderToStaticMarkup(h(Pager, {
      text: pageRangeText({ total: 63, current: 2, count: 4 }, 20),
      prefetch: false,
      pages: { current: 2, count: 4, href: (n) => `/pasien/p1?bagian=kunjungan${n > 1 ? `&hal=${n}` : ""}#kunjungan` },
    }));
    expect(multi).toContain("Baris 21 sampai 40 dari 63.");
    expect(multi).toContain("Halaman 2 dari 4");
    expect(multi).toContain("/pasien/p1?bagian=kunjungan&amp;hal=3#kunjungan");

    const single = renderToStaticMarkup(h(Pager, {
      text: pageRangeText({ total: 15, current: 1, count: 1 }, 15),
      prefetch: false,
      pages: { current: 1, count: 1, href: (n) => `/pasien/p1?bagian=kunjungan&hal=${n}#kunjungan` },
    }));
    expect(single).toBe("");

    const conv = renderToStaticMarkup(h(Pager, { shown: 10, total: 14, noun: "percakapan terbaru", hint: "Yang lain dicari di Pesan." }));
    expect(conv).toContain("Menampilkan 10 percakapan terbaru dari 14. Yang lain dicari di Pesan.");
  });
});
