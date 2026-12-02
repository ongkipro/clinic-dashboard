// DEC-138 (2) / audit F2-03: SET-47 "masa berlaku persetujuan tindakan" is enforced where the consent state is decided
// (consent_state, re-created in 0147). A consent older than the window no longer unlocks treatment: the start check
// names consent_mismatch and the consent page shows the plan as outdated until a new consent is captured. The window
// is the SET-47 value in force when the consent was captured (DATA-6). Before 0147 a two-year-old consent passed.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { publish } from "../../src/modules/catalog/catalog";
import { captureConsent, checkTreatmentStart, consentPage, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../src/modules/clinical/exam/exam";
import { signRecord } from "../../src/modules/clinical/records/records";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { changeSetting } from "../../src/modules/settings/settings";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const STEP = stepUpForTests();
const key = () => crypto.randomUUID();

function png(): Buffer {
  const b = Buffer.alloc(80);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(640, 16);
  b.writeUInt32BE(240, 20);
  return b;
}

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Masa Persetujuan Sintetis', 'emkm')`, [tenantId]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'MP1', 'MP1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`cvl${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Masa ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (role !== "owner") await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, staffId, tenantId: t.tenantId, role, branch: role === "owner" ? undefined : t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);

let A: T;
let OWN: P; let FH: P; let DOC: P;
let facial: string;

// A verified STR + SIP for the doctor (recorded by the owner, verified by the facility head).
async function credential(p: P) {
  for (const [kind, b] of [["str", null], ["sip", A.b1]] as const) {
    const id = (await h.admin.query(
      `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`,
      [A.tenantId, p.staffId, kind, `NO-${++n}`, b, b ? "2099-12-31" : null, OWN.staffId])).rows[0].id as string;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, FH.staffId]);
  }
}
async function patient(): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), 'Pasien Masa Persetujuan', '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`,
    [A.tenantId, A.b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)],
  )).rows[0].id as string;
}
// A signed examination with one facial plan item and a consent captured now.
async function consented() {
  const v = (await h.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [A.tenantId, A.b1, await patient(), OWN.staffId])).rows[0].id as string;
  const { examId } = await as(DOC, (db) => openExam(db, key(), v));
  const { planId } = await as(DOC, (db) => createPlan(db, key(), examId, "Program Tindakan", "Kondisi uji"));
  const { itemId } = await as(DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: facial, qty: 1 }));
  const t = await as(DOC, (db) => consentText(db, v, planId));
  await as(DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
  await as(DOC, (db) => signRecord(db, key(), examId, STEP));
  return { v, planId, itemId };
}
// Move a row's time back (test only: the guards keep consents and setting versions append-only).
async function backdate(table: "procedure_consents" | "setting_versions", trigger: string, col: string, where: string, arg: string, days: number) {
  await h.admin.query(`alter table public.${table} disable trigger ${trigger}`);
  try {
    await h.admin.query(`update public.${table} set ${col} = ${col} - make_interval(days => $2) where ${where} = $1`, [arg, days]);
  } finally {
    await h.admin.query(`alter table public.${table} enable always trigger ${trigger}`);
  }
}
const ageConsent = (planId: string, days: number) => backdate("procedure_consents", "procedure_consents_guard", "captured_at", "plan_id", planId, days);
const state = async (v: string) => (await as(DOC, (db) => consentPage(db, v))).plans[0].consent;
const blockers = async (v: string, item: string) => (await as(DOC, (db) => checkTreatmentStart(db, v, [item], DOC.staffId, null))).blockers;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  OWN = await person(A, "owner");
  FH = await person(A, "facility_head");
  DOC = await person(A, "doctor");
  await credential(DOC);
  const s = await as(OWN, (db) => publish(db, { kind: "service", code: "MP-FAC" }, {
    name: "Facial Masa Persetujuan", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 300_000, category: "facial",
    prep_min: 10, treatment_min: 30, buffer_min: 10, indications: "Indikasi", consent_template: "Templat persetujuan facial.", delegation: "Dokter",
    aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan baru"));
  if (s.approvalId) await as(FH, (db) => db.query(`select approval_decide($1, true, null)`, [s.approvalId]));
  facial = s.versionId;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("SET-47 consent validity (DEC-138)", () => {
  it("a consent inside the default 90-day window unlocks the start; past it the plan is outdated and the start is blocked", async () => {
    const c = await consented();
    expect(await state(c.v)).toBe("active");
    expect(await blockers(c.v, c.itemId)).toEqual([]);
    await ageConsent(c.planId, 89);
    expect(await state(c.v)).toBe("active");
    await ageConsent(c.planId, 2); // 91 days old
    expect(await state(c.v)).toBe("outdated");
    expect(await blockers(c.v, c.itemId)).toEqual(["consent_mismatch"]);
  });

  it("a two-year-old consent never passes (the audit case)", async () => {
    const c = await consented();
    await ageConsent(c.planId, 730);
    expect(await blockers(c.v, c.itemId)).toEqual(["consent_mismatch"]);
  });

  it("the window is the SET-47 value in force when the consent was captured; a later change does not re-date it", async () => {
    // SET-47 = 30 days, in force from 60 days ago; a consent captured 40 days ago (under 30) is expired, though the
    // default (90) would still accept it.
    const r = await as(FH, (db) => changeSetting(db, { key: "SET-47", branchId: null, value: 30, reason: "Masa berlaku uji" }));
    await backdate("setting_versions", "setting_versions_guard", "effective_from", "id", r.versionId, 60);
    const c = await consented();
    await ageConsent(c.planId, 40);
    expect(await state(c.v)).toBe("outdated");
    // Raising SET-47 now (365) does not revive it: the value in force at capture (30) decides.
    await as(FH, (db) => changeSetting(db, { key: "SET-47", branchId: null, value: 365, reason: "Masa berlaku uji 2" }));
    expect(await blockers(c.v, c.itemId)).toEqual(["consent_mismatch"]);
    // A consent captured now, under 365, passes.
    const d = await consented();
    expect(await state(d.v)).toBe("active");
  });
});
