// Mutu Layanan and Rekap untuk Dinas (migration 0397): the counts of the four national indicators with their refusals, versions and double submit; the recap of a month
// counted from visits, records, treatments, letters and incidents, small numbers hidden from roles without record access; the B3 waste balance of a half year. Each with
// refusals for role, branch and another clinic. Synthetic data.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { type QualityInput, qualityYear, reached, recordQuality, score, surveySize } from "../../src/modules/safety/quality";
import { activityRecap, wasteRecap, wasteTotals, weighed } from "../../src/modules/safety/recap";
import { recordEntry, SafetyError } from "../../src/modules/safety/safety";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "auditor", "finance", "admin_pusat"];
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Mutu Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("M1"), b2: await br("M2") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`mutu${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Petugas Mutu ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof SafetyError && e.reason ? `${e.code}:${e.reason}` : e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
const month = () => `${today().slice(0, 7)}-01`;
const half = () => `${today().slice(0, 4)}-${Number(today().slice(5, 7)) <= 6 ? "01" : "07"}-01`;
const year = () => Number(today().slice(0, 4));

let A: T; let B: T; let FH: P; let MGR: P; let MGR2: P; let OWN: P; let RO: P; let AP: P; let NUR: P; let BFH: P;
const hand = (o: Partial<QualityInput> = {}): QualityInput => ({ indicator: "hand_hygiene", period: month(), observed: 200, met: 170, seen: 0, ...o });
const put = (p: P, q: QualityInput, k = key(), branch = p.branch ?? A.b1) => as(p, (db) => recordQuality(db, k, branch, q));

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  FH = await person(A, "facility_head"); MGR = await person(A, "manager"); MGR2 = await person(A, "manager", A.b2); OWN = await person(A, "owner"); RO = await person(A, "records_officer");
  AP = await person(A, "admin_pusat"); NUR = await person(A, "nurse"); BFH = await person(B, "facility_head");
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

describe("the four indicators", () => {
  it("keeps every version, shows the newest, and one key makes one result", async () => {
    const k = key();
    const first = await put(FH, hand(), k);
    expect(await put(FH, hand(), k)).toEqual({ resultId: first.resultId, replayed: true });
    await put(MGR, hand({ met: 180, seen: 1 }));
    const y = await as(OWN, (db) => qualityYear(db, A.b1, year()));
    expect(y.can_write).toBe(false);
    expect(y.results).toHaveLength(1);
    expect(y.results[0]).toMatchObject({ indicator: "hand_hygiene", period: month(), version: 2, observed: 200, met: 180, recorded_as: "manager" });
    expect((await h.admin.query(`select count(*)::int as c from quality_results where tenant_id = $1`, [A.tenantId])).rows[0].c).toBe(2);
    expect((await as(MGR2, (db) => qualityYear(db, A.b2, year()))).results).toEqual([]);
  });
  it("refuses a result somebody else changed since, also when two save at once", async () => {
    expect(await why(put(FH, hand({ seen: 1 })))).toBe("ERR_VERSION_CONFLICT:result_changed");
    const id = (met: number) => ({ indicator: "identification", period: month(), observed: 10, met, seen: 0 }) as const;
    expect((await Promise.all([why(put(FH, id(9))), why(put(MGR, id(10)))])).sort()).toEqual(["ERR_VERSION_CONFLICT:result_changed", "ok"]);
  });
  it("refuses impossible numbers and periods", async () => {
    expect(await why(put(FH, hand({ met: 201, seen: 2 })))).toBe("ERR_INVALID_INPUT:met");
    expect(await why(put(FH, hand({ observed: 0, met: 0, seen: 2 })))).toBe("ERR_INVALID_INPUT:observed");
    expect(await why(put(FH, hand({ period: `${year() + 1}-01-01` })))).toBe("ERR_INVALID_INPUT:period");
    expect(await why(put(FH, hand({ period: `${year() - 1}-03-15` })))).toBe("ERR_INVALID_INPUT:period");
    const s = (o: Partial<QualityInput>): QualityInput => ({ indicator: "satisfaction", period: half(), respondents: 10, observed: 90, met: 290, seen: 0, ...o });
    expect(await why(put(FH, s({ respondents: undefined })))).toBe("ERR_INVALID_INPUT:respondents");
    expect(await why(put(FH, s({ observed: 91 })))).toBe("ERR_INVALID_INPUT:answers");
    expect(await why(put(FH, s({ met: 361 })))).toBe("ERR_INVALID_INPUT:score");
    expect(await why(put(FH, s({ period: `${year() - 1}-02-01` })))).toBe("ERR_INVALID_INPUT:period");
    expect(await why(put(FH, s({})))).toBe("ok");
  });
  it("is written by the facility head and the manager of the branch only, and never read or written from another clinic", async () => {
    expect(await why(put(NUR, hand()))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(put(OWN, hand()))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(put(MGR2, hand(), key(), A.b1))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(put(BFH, hand(), key(), A.b1))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(NUR, (db) => qualityYear(db, A.b1, year())))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(MGR2, (db) => qualityYear(db, A.b1, year())))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(BFH, (db) => qualityYear(db, A.b1, year())))).toMatch(/^ERR_NOT_FOUND/);
    expect((await as(BFH, (db) => qualityYear(db, B.b1, year()))).results).toEqual([]);
    expect(await why(as(FH, (db) => db.query(`select 1 from quality_results`)))).toBe("raw:42501");
    expect(await why(h.admin.query(`update quality_results set met = 1 where tenant_id = $1`, [A.tenantId]))).toBe("raw:42501");
  });
  it("counts as the annex does: target reached, rounded down, survey size", () => {
    expect(reached({ indicator: "hand_hygiene", observed: 200, met: 170 })).toBe(true);
    expect(score({ indicator: "hand_hygiene", observed: 100_000, met: 84_999 })).toBe(8499);
    expect(reached({ indicator: "protective_equipment", observed: 30, met: 29 })).toBe(false);
    expect(score({ indicator: "satisfaction", observed: 90, met: 290 })).toBe(8055);
    expect([10, 100, 1000].map(surveySize)).toEqual([10, 80, 278]); // the table of Krejcie and Morgan
  });
});

describe("the activity of a month", () => {
  let patients: string[];
  const patient = async (t: T, sex: string, born: string, staff: string) =>
    (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, $2, 'Pasien Sintetis', $3, $4, 'online_pending', 'Pendaftaran awal lewat telepon, lengkapi identitas saat datang', 'islam', 'karyawan', 'sma', 'belum_kawin', $5, $6, 'fo_cashier') returning id`, [t.tenantId, `RM-${String(++n).padStart(6, "0")}`, born, sex, t.b1, staff])).rows[0].id as string;
  // Closed at once, past the rules of closing (they have their own tests): one open visit per patient.
  const visit = async (t: T, p: string, staff: string, at = "now()", purpose: string | null = "konsultasi", branch = t.b1) => {
    const { id } = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_at, checked_in_by, purpose) values ($1, $2, $3, 'walk_in', ${at}, $4, $5) returning id`, [t.tenantId, branch, p, staff, purpose])).rows[0];
    await h.admin.query("begin");
    await h.admin.query("set local session_replication_role = replica");
    await h.admin.query("update visits set closed_at = checked_in_at, closed_by = $2 where id = $1", [id, staff]);
    await h.admin.query("commit");
  };
  beforeAll(async () => {
    patients = [];
    for (let i = 0; i < 7; i++) patients.push(await patient(A, i < 6 ? "female" : "male", i < 6 ? "1995-01-01" : "1960-01-01", FH.staffId));
    for (const p of patients) await visit(A, p, FH.staffId);
    await visit(A, patients[0], FH.staffId); // the second visit of the same patient: returning
    await visit(A, patients[1], FH.staffId, "now()", "produk"); // only a product: not counted
    await visit(A, patients[2], FH.staffId, "now() - interval '40 days'"); // came before this month, so this month's visit is a returning one
    await h.admin.query(`insert into clinical_incidents (tenant_id, branch_id, classification, occurred_at, summary, immediate_response, state, reported_by, reported_as, command_key)
      values ($1, $2, 'knc', now(), 'Hampir tertukar', 'Dicek ulang', 'reported', $3, 'facility_head', $4)`, [A.tenantId, A.b1, FH.staffId, key()]);
  });
  const of = (l: { key: string; n: number | null }[]) => Object.fromEntries(l.filter((x) => x.n !== 0).map((x) => [x.key, x.n]));

  it("counts visits, new and returning, sex, age and incidents of the branch", async () => {
    const a = await as(FH, (db) => activityRecap(db, A.b1, month()));
    expect(a).toMatchObject({ masked: false, visits: 8, referrals: 0, treatments: [], diagnoses: [] });
    expect(of(a.arrival)).toEqual({ new: 6, returning: 2 });
    expect(of(a.sex)).toEqual({ female: 7, male: 1 });
    expect(of(a.age)).toEqual({ "20-44": 7, "60-69": 1 });
    expect(of(a.incidents)).toEqual({ knc: 1 });
    expect((await as(RO, (db) => activityRecap(db, A.b1, month()))).masked).toBe(false);
  });
  it("counts finished treatments per category, the newest codes of signed records and signed referrals, and hides the small ones from the manager", async () => {
    const t = await tenant(); const fh = await person(t, "facility_head"); const mgr = await person(t, "manager");
    const p = await patient(t, "female", "1990-01-01", fh.staffId);
    await visit(t, p, fh.staffId);
    const v = (await h.admin.query(`select id from visits where tenant_id = $1`, [t.tenantId])).rows[0].id as string;
    const u = () => crypto.randomUUID(); const hash = "a".repeat(64);
    const [exam, item, cat, ...plans] = [u(), u(), u(), u(), u(), u()];
    await h.admin.query("begin");
    await h.admin.query("set local session_replication_role = replica"); // bare rows for the count: the commands that write them have their own tests
    for (const x of ["treatment_executions", "catalog_versions", "plan_items", "examinations", "record_versions", "medical_letters"]) await h.admin.query(`alter table ${x} disable trigger user`); // the guards that fire always, in the database of this file only
    await h.admin.query(`insert into catalog_versions (id, tenant_id, item_id, version, state, name, tax_category, tax_basis, normal_price, reason, created_by, created_as, category, control_count)
      values ($1, $2, $3, 1, 'active', 'Facial Uji', 'taxable_service', 'uji', 1, 'uji', $4, 'owner', 'facial', 0)`, [cat, t.tenantId, item, fh.staffId]);
    for (const plan of plans) await h.admin.query(`insert into plan_items (id, tenant_id, branch_id, plan_id, examination_id, stage, catalog_version_id, qty) values ($1, $2, $3, $4, $5, 1, $6, 1)`, [plan, t.tenantId, t.b1, u(), exam, cat]);
    const run = (plan: string, done: boolean) => h.admin.query(`insert into treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id, identity_confirmed, started_by, started_as, start_command_key, state, finished_at, finished_by, finished_as, finish_command_key, outcome)
      values ($1, $2, $3, $4, $5, true, $5, 'nurse', $6, $7, $8, $9, $10, $11, $12)`, [t.tenantId, t.b1, v, plan, fh.staffId, u(), done ? "finished" : "started", ...(done ? [new Date(), fh.staffId, "nurse", u(), "completed"] : [null, null, null, null, null])]);
    await run(plans[0], true); await run(plans[1], true); await run(plans[2], false);
    await h.admin.query(`insert into examinations (id, tenant_id, branch_id, visit_id, patient_id, author_id, state, signed_at, signed_by, signed_as, content_hash, signed_late) values ($1, $2, $3, $4, $5, $6, 'signed', now(), $6, 'doctor', $7, false)`, [exam, t.tenantId, t.b1, v, p, fh.staffId, hash]);
    const version = (n: number, codes: string[]) => h.admin.query(`insert into record_versions (tenant_id, branch_id, examination_id, version, kind, content, content_hash, delta, reason, created_by, created_as)
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'doctor')`, [t.tenantId, t.b1, exam, n, n === 1 ? "original" : "correction", { icd10_codes: codes }, hash, n === 1 ? null : { icd10_codes: codes }, n === 1 ? null : "salah kode", fh.staffId]);
    await version(1, ["L80"]); await version(2, ["L70.0", "L81.1"]);
    await h.admin.query(`insert into medical_letters (tenant_id, branch_id, visit_id, patient_id, template_version_id, letter_type, body, author_id, state, signed_at, signed_by, signed_as, content_hash)
      values ($1, $2, $3, $4, $5, 'rujukan', 'Surat rujukan uji', $6, 'signed', now(), $6, 'doctor', $7), ($1, $2, $3, $4, $5, 'rujukan', 'Surat rujukan draf', $6, 'draft', null, null, null, null)`, [t.tenantId, t.b1, v, p, u(), fh.staffId, hash]);
    await h.admin.query("commit");
    const a = await as(fh, (db) => activityRecap(db, t.b1, month()));
    expect(a.treatments).toEqual([{ key: "facial", n: 2 }]);
    expect(a.diagnoses).toEqual([{ key: "L70.0", n: 1 }, { key: "L81.1", n: 1 }]); // the wrong code of the first version is gone
    expect(a.referrals).toBe(1);
    const m = await as(mgr, (db) => activityRecap(db, t.b1, month()));
    expect(m.treatments).toEqual([{ key: "facial", n: null }]);
    expect(m.diagnoses.map((x) => x.n)).toEqual([null, null]);
    expect(m.referrals).toBeNull();
  });
  it("hides small numbers from a role without record access, and what would give them away", async () => {
    const m = await as(MGR, (db) => activityRecap(db, A.b1, month()));
    expect(m).toMatchObject({ masked: true, visits: 8 });
    expect(of(m.sex)).toEqual({ female: null, male: null });
    expect(of(m.age)).toEqual({ "20-44": null, "60-69": null });
    expect(of(m.incidents)).toEqual({ knc: null });
    expect(of((await as(AP, (db) => activityRecap(db, A.b1, month()))).incidents)).toEqual({ knc: null });
    expect(of((await as(OWN, (db) => activityRecap(db, A.b1, month()))).incidents)).toEqual({ knc: 1 }); // the owner reads the register
  });
  it("takes at least two rows and five people out of a known total", async () => {
    const hide = async (ns: number[], total: boolean) => (await h.admin.query(`select recap_hide($1::jsonb, $2) as r`, [JSON.stringify(ns.map((x, i) => ({ key: String(i), n: x }))), total])).rows[0].r.map((x: { n: number | null }) => x.n);
    expect(await hide([20, 0, 9, 2], true)).toEqual([20, 0, null, null]);
    expect(await hide([20, 9, 1, 1], true)).toEqual([20, null, null, null]);
    expect(await hide([20, 9, 1, 1], false)).toEqual([20, 9, null, null]);
    expect(await hide([20, 9, 5], true)).toEqual([20, 9, 5]);
  });
  it("refuses other roles, branches and clinics, no branch, and a month that has not begun", async () => {
    expect(await why(as(NUR, (db) => activityRecap(db, A.b1, month())))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(MGR2, (db) => activityRecap(db, A.b1, month())))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(BFH, (db) => activityRecap(db, A.b1, month())))).toMatch(/^ERR_NOT_FOUND/);
    expect((await as(BFH, (db) => activityRecap(db, B.b1, month()))).visits).toBe(0);
    expect(await why(as(OWN, (db) => activityRecap(db, null as never, month())))).toBe("ERR_INVALID_INPUT:branch");
    expect(await why(as(OWN, (db) => activityRecap(db, A.b1, `${year() + 1}-01-01`)))).toBe("ERR_INVALID_INPUT:period");
  });
});

describe("the B3 waste of a half year", () => {
  it("balances what was left, came in and was handed over; a correction and a different weight show", async () => {
    const t = await tenant(); const nurse = await person(t, "nurse"); const fh = await person(t, "facility_head");
    const put2 = (e: Parameters<typeof recordEntry>[3]) => as(nurse, (db) => recordEntry(db, key(), t.b1, e)).then((r) => (r as { entryId: string }).entryId);
    const stored = (g: number, corrects?: string) => put2({ kind: "waste_stored", performedOn: today(), wasteCategory: "sharps", quantityGrams: g, storage: "normal", ...(corrects ? { corrects } : {}) } as never);
    const wrong = await stored(900);
    const a = await stored(300, wrong); // the wrong weight no longer counts
    await stored(200);
    await put2({ kind: "b3_waste", performedOn: today(), wasteCategory: "sharps", quantityGrams: 320, handlerName: "PT Angkut Sintetis", handoverRef: "M-1", closes: [a] } as never);
    await put2({ kind: "b3_waste", performedOn: today(), wasteCategory: "infectious", quantityGrams: 1000, handlerName: "PT Angkut Sintetis", handoverRef: "M-2" } as never);
    const r = await as(fh, (db) => wasteRecap(db, t.b1, half()));
    const rows = Object.fromEntries(r.rows.map((x) => [x.category, x]));
    expect(rows.sharps).toMatchObject({ month: month(), opening: 0, in: 500, out: 320, closing: 200 });
    expect(weighed(rows.sharps)).toBe(20);
    expect(rows.infectious).toMatchObject({ opening: 0, in: 1000, out: 1000, closing: 0 });
    expect(await why(as(BFH, (db) => wasteRecap(db, t.b1, half())))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(nurse, (db) => wasteRecap(db, t.b1, half())))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(fh, (db) => wasteRecap(db, t.b1, `${year() - 1}-02-01`)))).toBe("ERR_INVALID_INPUT:period");
  });
  it("adds the months of a kind up: first opening, last closing", () => {
    const row = (month: string, opening: number, came: number, out: number, closing: number) => ({ month, category: "sharps" as const, opening, in: came, out, closing });
    expect(wasteTotals([row("2026-08-01", 5, 2, 0, 7), row("2026-07-01", 4, 1, 0, 5)], "2026-07-01")).toEqual([{ category: "sharps", opening: 4, in: 3, out: 0, closing: 7 }]);
    expect(wasteTotals([row("2026-08-01", 0, 2, 0, 2)], "2026-07-01")[0].opening).toBe(0);
  });
});
