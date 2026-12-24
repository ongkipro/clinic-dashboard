// P21 (rulebook 25, 116 to 124, 139; 0258): the time between treatments confirmed by the responsible doctor, the warning that never blocks, the follow-up
// calls and Jadwalkan Kontrol. Empty numbers give no warning and no call. Roles, branches, another clinic, double clicks. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { controlLines, moveControl, scheduleControl } from "../../src/modules/cashier/consultation/consultation";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../src/modules/clinical/exam/exam";
import { signRecord, type StepUp } from "../../src/modules/clinical/records/records";
import { openIntake, saveIntake, sendIntake } from "../../src/modules/clinical/intake/intake";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { reserveSession, setPackageContents } from "../../src/modules/packages/packages";
import { QUESTIONS } from "../../src/modules/treatment/call-questions";
import { type CallInput, type CallView, decideCall, followUpCalls, recordCall } from "../../src/modules/treatment/calls";
import { adoptValues, clinicalValues, clinicalValuesOpen, setRescue } from "../../src/modules/treatment/adopt-values";
import { type AdoptInput, PAIR_LINES, PAIRS_SOURCE, pairsFrom, PROPOSAL, momentsOf, type Sort, SORTS, sortsOf } from "../../src/modules/treatment/starting-values";
import { roomNotes } from "../../src/modules/safety/delegation";
import { bookingEarly, intervalDays, intervalRule, type Moment, packageTooShort, setIntervalRule, startWithReason, visitIntervals } from "../../src/modules/treatment/intervals";
import { finishTreatment, startTreatment, type StartInput } from "../../src/modules/treatment/treatment";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { billAndPay } from "../support/bill";
import { wibDay } from "../support/dates";
import { png } from "../support/png";
import { stepUpForTests } from "../support/step-up";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];
const STEP: StepUp = stepUpForTests();

async function tenant(state = "live"): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Jarak Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("R1"), b2: await br("R2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`itv${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Ruang ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const key = () => crypto.randomUUID();
const day = wibDay; // HYG-018: the Asia/Jakarta calendar date (the branch-local day the writers compare with)
async function credential(t: T, p: P, profession: "dokter" | "perawat", branch: string, by = OWN, decider?: P) {
  const permit = profession === "dokter" ? "sip" : "sipp";
  for (const [kind, b] of [["str", null], [permit, branch]] as const) {
    const id = (await h.admin.query(
      `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', $5, $6, '2024-01-01', $7, $8) returning id`,
      [t.tenantId, p.staffId, kind, `NO-${++n}`, profession, b, b ? "2099-12-31" : null, by.staffId])).rows[0].id as string;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, decider ? decider.staffId : t === B ? BOWN.staffId : p === FH ? OWN.staffId : FH.staffId]);
  }
}
async function patient(t: T, branch: string): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Jarak', '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`,
    [t.tenantId, branch, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
}
// A visit with a signed exam, one plan of `versions` (one item each), an active consent and (unless bill is false) the paid bill.
async function ready(versions: string[], opts: { sign?: boolean; consent?: boolean; bill?: boolean; pid?: string } = {}) {
  const pid = opts.pid ?? await patient(A, A.b1);
  const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [A.tenantId, A.b1, pid, FO.staffId])).rows[0].id as string;
  const { examId } = await as(DOC, (db) => openExam(db, key(), v));
  const { planId } = await as(DOC, (db) => createPlan(db, key(), examId, "Program Ruang", "Kondisi uji"));
  const items: string[] = [];
  for (const ver of versions) items.push((await as(DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: ver, qty: 1 }))).itemId);
  if (opts.sign !== false) await as(DOC, (db) => signRecord(db, key(), examId, STEP));
  if (opts.consent !== false && opts.sign !== false) {
    const t = await as(DOC, (db) => consentText(db, v, planId));
    await as(DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
  }
  if (opts.bill !== false) await billAndPay(h.admin, (fn) => as(FO, fn), v, items);
  return { v, examId, planId, items, pid };
}
const start = (who: P, v: string, s: Partial<StartInput> & { planItemId: string }, k = key()) =>
  as(who, (db) => startTreatment(db, k, v, { performerId: who.staffId, identityConfirmed: true, ...s }));

const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
let A: T; let B: T;
let OWN: P; let FH: P; let FH2: P; let DOC: P; let NUR: P; let TH: P; let FO: P; let BC: P; let MGR: P; let AUD: P; let NUR2: P; let FO2: P; let BFH: P; let BNUR: P; let BFO: P; let BOWN: P;
let seq = 0;

const itemOf = async (v: string) => (await h.admin.query(`select item_id from catalog_versions where id = $1`, [v])).rows[0].item_id as string;
async function service(category = "facial", over: Record<string, unknown> = {}, codeName = `IV-${++seq}`, itemId?: string) {
  const v = await as(OWN, (db) => publish(db, itemId ? { itemId } : { kind: "service", code: codeName }, {
    name: `Layanan ${codeName}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category, prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat persetujuan.", delegation: "Dokter", aftercare_text: "Perawatan",
    eligibility: [{ role: "doctor", mode: "performs" }, ...(category === "facial" ? [{ role: "nurse", mode: "performs" }] : [])], ...over,
  } as never, "Layanan uji"));
  if (v.approvalId) await as(FH, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
  return { v: v.versionId, item: await itemOf(v.versionId), code: codeName };
}
const rule = async (item: string, minDays: number | null, moments: Moment[] = [], who = FH, k = key(), from = day(0)) =>
  as(who, async (db) => setIntervalRule(db, k, item, { minDays, moments, source: minDays || moments.length ? "Manual alat, hasil diskusi dokter" : null, from, seen: (await intervalRule(db, item)).rows[0]?.id ?? null }));
const off = async (table: string, fn: () => Promise<unknown>) => {
  await h.admin.query(`alter table ${table} disable trigger ${table}_guard`);
  try { await fn(); } finally { await h.admin.query(`alter table ${table} enable always trigger ${table}_guard`); }
};
/** One finished treatment, moved `ago` days back afterwards. The visit is closed so that the patient can have another. */
async function treated(version: string, o: { pid?: string; ago?: number; outcome?: "completed" | "clinic_stop" } = {}) {
  const s = await ready([version], { pid: o.pid });
  const { executionId } = await start(DOC, s.v, { planItemId: s.items[0] });
  await as(DOC, (db) => finishTreatment(db, key(), executionId, o.outcome === "clinic_stop" ? { outcome: "clinic_stop", reason: "Alat rusak" } : { outcome: "completed" }));
  await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [s.v]);
  if (o.ago) await off("treatment_executions", () => h.admin.query(`update treatment_executions set started_at = started_at - make_interval(days => $2), finished_at = finished_at - make_interval(days => $2) where id = $1`, [executionId, o.ago]));
  return { ...s, e: executionId };
}
const calls = async (who: P, view: CallView) => (await as(who, (db) => followUpCalls(db, view))).calls;
const no = Object.fromEntries(QUESTIONS.map((q) => [q.code, false]));
const call = (who: P, id: string, p: CallInput, k = key()) => as(who, (db) => recordCall(db, k, id, p));
/** A call that is due today. */
async function dueCall(category = "facial") {
  const s = await service(category);
  await rule(s.item, null, [{ day: 1, by: "telepon" }]);
  const t = await treated(s.v);
  const { id } = (await h.admin.query(`select id from followup_calls where visit_id = $1`, [t.v])).rows[0];
  await off("followup_calls", () => h.admin.query(`update followup_calls set first_due_on = $2, due_on = $2 where id = $1`, [id, day(0)]));
  return { ...t, id: id as string, name: s.code };
}
const nextDay = (id: string) => off("followup_calls", () => h.admin.query(`update followup_calls set due_on = $2 where id = $1`, [id, day(0)]));

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head", A.b1); FH2 = await person(A, "facility_head", A.b2); DOC = await person(A, "doctor", A.b1);
  NUR = await person(A, "nurse", A.b1); TH = await person(A, "therapist", A.b1); FO = await person(A, "fo_cashier", A.b1); BC = await person(A, "bc", A.b1); MGR = await person(A, "manager", A.b1);
  AUD = await person(A, "auditor"); NUR2 = await person(A, "nurse", A.b2); FO2 = await person(A, "fo_cashier", A.b2);
  BFH = await person(B, "facility_head", B.b1); BNUR = await person(B, "nurse", B.b1); BFO = await person(B, "fo_cashier", B.b1); BOWN = await person(B, "owner");
  await credential(A, DOC, "dokter", A.b1);
  await credential(A, NUR, "perawat", A.b1);
  await credential(A, FH, "dokter", A.b1, MGR);
  await credential(A, FH2, "dokter", A.b2);
  await credential(B, BFH, "dokter", B.b1, BNUR);
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("the numbers of a service", () => {
  it("are empty until the responsible doctor confirms them; name, day and source are kept; the other branches are told", async () => {
    const s = await service();
    expect(await as(DOC, (db) => intervalRule(db, s.item))).toMatchObject({ now: null, rows: [] });
    const k = key();
    const r = await rule(s.item, 28, [{ day: 30, by: "kontrol" }, { day: 7, by: "telepon" }], FH, k);
    const again = await as(FH, (db) => setIntervalRule(db, k, s.item, { minDays: 28, moments: [{ day: 30, by: "kontrol" }, { day: 7, by: "telepon" }], source: "Manual alat, hasil diskusi dokter", from: day(0), seen: null }));
    expect(again).toEqual({ ruleId: r.ruleId, replayed: true }); // double click
    const got = await as(FH2, (db) => intervalRule(db, s.item));
    expect(got.rows).toHaveLength(1);
    expect(got.now).toBeNull(); // 0344: it works in the branch that confirmed it, until this one takes it over
    await as(FH2, async (db) => adoptValues(db, key(), A.b2, { seen: (await clinicalValues(db)).seen, services: [] }));
    expect((await as(FH2, (db) => intervalRule(db, s.item))).now).toMatchObject({ min_days: 28, moments: [{ day: 7, by: "telepon" }, { day: 30, by: "kontrol" }], source: "Manual alat, hasil diskusi dokter", effective_from: day(0) });
    const told = (await h.admin.query(`select recipient_role, branch_id from notifications where type = 'interval_rule_changed' and subject_id = $1`, [s.item])).rows;
    expect(told).toEqual([{ recipient_role: "facility_head", branch_id: A.b2 }]);
    // taken back with an empty confirmation; the history stays and cannot be rewritten
    await rule(s.item, null);
    expect(await as(FH, (db) => intervalRule(db, s.item))).toMatchObject({ now: { min_days: null, moments: [] }, rows: [{}, {}] });
    await expect(h.admin.query(`update service_interval_rules set min_days = 1 where id = $1`, [r.ruleId])).rejects.toThrow();
    await expect(h.admin.query(`delete from service_interval_rules where id = $1`, [r.ruleId])).rejects.toThrow();
  });
  it("refuse who is not the responsible doctor, another clinic, a stale screen and numbers that cannot be", async () => {
    const s = await service();
    const set = (who: P, p: Partial<Parameters<typeof setIntervalRule>[3]> = {}) => why(as(who, (db) => setIntervalRule(db, key(), s.item, { minDays: 28, moments: [], source: "Manual alat", from: day(0), seen: null, ...p })));
    for (const who of [OWN, DOC, NUR, MGR, FO, AUD]) expect(await set(who), who.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await set(BFH)).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(BFH, (db) => intervalRule(db, s.item)))).toMatch(/^ERR_NOT_FOUND/);
    for (const who of [FO, AUD]) expect(await why(as(who, (db) => intervalRule(db, s.item)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await set(FH, { minDays: 0 })).toBe("ERR_INVALID_INPUT:min_days");
    expect(await set(FH, { minDays: 731 })).toBe("ERR_INVALID_INPUT:min_days");
    expect(await set(FH, { source: null })).toMatch(/^ERR_INVALID_INPUT:source/);
    expect(await set(FH, { from: day(-1) })).toBe("ERR_INVALID_INPUT:effective_from");
    const m = (d: number, by: Moment["by"] = "telepon") => ({ day: d, by });
    for (const moments of [[m(1), m(2), m(3), m(4)], [m(7), m(7)], [m(0)], [m(366)], [m(3, "sms" as never)]]) expect(await set(FH, { moments })).toBe("ERR_INVALID_INPUT:moments");
    await rule(s.item, 28);
    expect(await set(FH)).toBe("ERR_VERSION_CONFLICT:interval_changed");
  });
});

describe("too early is a warning, never a refusal", () => {
  it("an empty field warns nobody; 15 of 28 days warns; the treatment starts without a reason as well", async () => {
    const s = await service();
    const t = await treated(s.v, { ago: 15 });
    expect(await as(FO, (db) => bookingEarly(db, t.pid, s.v, day(0)))).toBeNull();
    await rule(s.item, 28);
    expect(await as(FO, (db) => bookingEarly(db, t.pid, s.v, day(0)))).toEqual({ days: 15, from: day(13) }); // no name, no clinical word
    expect(await as(FO, (db) => bookingEarly(db, t.pid, s.v, day(13)))).toBeNull();
    const next = await ready([s.v], { pid: t.pid });
    expect((await as(DOC, (db) => visitIntervals(db, next.v))).early[next.items[0]]).toEqual({ days: 15, min_days: 28, last_on: day(-15), from: day(13) });
    expect(await why(start(DOC, next.v, { planItemId: next.items[0] }))).toBe("ok");
  });
  it("the reason stays with the treatment, once; no warning keeps none", async () => {
    const s = await service();
    const t = await treated(s.v, { ago: 3 });
    await rule(s.item, 28);
    const next = await ready([s.v], { pid: t.pid });
    const k = key();
    const input = { planItemId: next.items[0], performerId: DOC.staffId, identityConfirmed: true };
    const go = () => as(DOC, (db) => startWithReason(db, k, next.v, input, "Area lain, disetujui dokter"));
    const a = await go();
    expect(await go()).toMatchObject({ executionId: a.executionId, replayed: true });
    expect((await h.admin.query(`select days, reason, written_as from treatment_interval_reasons where execution_id = $1`, [a.executionId])).rows).toEqual([{ days: 3, reason: "Area lain, disetujui dokter", written_as: "doctor" }]);
    expect((await as(NUR, (db) => visitIntervals(db, next.v))).reasons[next.items[0]]).toMatchObject({ days: 3, reason: "Area lain, disetujui dokter" });
    const fresh = await ready([s.v]);
    const f = await as(DOC, (db) => startWithReason(db, key(), fresh.v, { ...input, planItemId: fresh.items[0] }, "Tidak perlu"));
    expect((await h.admin.query(`select 1 from treatment_interval_reasons where execution_id = $1`, [f.executionId])).rowCount).toBe(0);
    // a refused reason starts nothing
    const again = await ready([s.v], { pid: (await treated(s.v, { ago: 2 })).pid });
    expect(await why(as(DOC, (db) => startWithReason(db, key(), again.v, { ...input, planItemId: again.items[0] }, "x")))).toMatch(/^ERR_INVALID_INPUT/);
    expect((await h.admin.query(`select 1 from treatment_executions where visit_id = $1`, [again.v])).rowCount).toBe(0);
  });
  it("two areas of one service at the same visit are one treatment: no warning, no reason", async () => {
    const s = await service();
    await rule(s.item, 28);
    const v = await ready([s.v, s.v]);
    const a = await start(DOC, v.v, { planItemId: v.items[0] });
    await as(DOC, (db) => finishTreatment(db, key(), a.executionId, { outcome: "completed" }));
    expect((await as(DOC, (db) => visitIntervals(db, v.v))).early).toEqual({});
    const b = await as(DOC, (db) => startWithReason(db, key(), v.v, { planItemId: v.items[1], performerId: DOC.staffId, identityConfirmed: true }, "Area kedua"));
    expect((await h.admin.query(`select 1 from treatment_interval_reasons where execution_id = $1`, [b.executionId])).rowCount).toBe(0);
    // an earlier visit still counts
    const old = await treated(s.v, { ago: 3 });
    const w = await ready([s.v, s.v], { pid: old.pid });
    const c = await start(DOC, w.v, { planItemId: w.items[0] });
    await as(DOC, (db) => finishTreatment(db, key(), c.executionId, { outcome: "completed" }));
    expect((await as(DOC, (db) => visitIntervals(db, w.v))).early[w.items[1]]).toMatchObject({ days: 3 });
  });
  it("lives through a new version of the service and another branch; what the clinic broke off does not count", async () => {
    const s = await service();
    await rule(s.item, 28);
    const t = await treated(s.v, { ago: 5 });
    const v2 = await service("facial", { aftercare_text: "Perawatan baru" }, s.code, s.item);
    expect(v2.item).toBe(s.item);
    expect(v2.v).not.toBe(s.v);
    expect(await as(FO2, (db) => bookingEarly(db, t.pid, v2.v, day(0)))).toBeNull();
    await as(FH2, async (db) => adoptValues(db, key(), A.b2, { seen: (await clinicalValues(db)).seen, services: [] }));
    expect(await as(FO2, (db) => bookingEarly(db, t.pid, v2.v, day(0)))).toMatchObject({ days: 5 });
    const c = await treated(v2.v, { ago: 5, outcome: "clinic_stop" });
    expect(await as(FO, (db) => bookingEarly(db, c.pid, s.v, day(0)))).toBeNull();
  });
  it("shows the room the last peel, laser or needle treatment; refuses other roles, branches and clinics", async () => {
    const s = await service("microneedling");
    const t = await treated(s.v, { ago: 4 });
    const next = await ready([(await service()).v], { pid: t.pid });
    expect((await as(NUR, (db) => visitIntervals(db, next.v))).skin).toEqual({ name: `Layanan ${s.code}`, on: day(-4) });
    const f = await treated((await service("filler")).v); // the card the patient takes home
    expect((await as(NUR, (db) => visitIntervals(db, f.v))).filler).toEqual(f.items);
    expect((await as(NUR, (db) => visitIntervals(db, t.v))).filler).toEqual([]);
    for (const who of [FO, OWN, MGR, BC]) expect(await why(as(who, (db) => visitIntervals(db, next.v))), who.role).toMatch(/^ERR_FORBIDDEN/);
    for (const who of [NUR2, BNUR]) expect(await why(as(who, (db) => visitIntervals(db, next.v)))).toMatch(/^ERR_NOT_FOUND/);
    for (const who of [NUR, DOC, BC, AUD]) expect(await why(as(who, (db) => bookingEarly(db, t.pid, s.v, day(0)))), who.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(BFO, (db) => bookingEarly(db, t.pid, s.v, day(0))))).toMatch(/^ERR_NOT_FOUND/);
  });
  it("a package that cannot fit: 10 sessions, 42 days apart, valid 365", async () => {
    const s = await service();
    await rule(s.item, 42);
    const days = await as(OWN, (db) => intervalDays(db));
    expect(packageTooShort(10, days[s.item], 365)).toBe(378);
    expect(packageTooShort(9, days[s.item], 365)).toBeNull();
    expect(packageTooShort(10, undefined, 1)).toBeNull();
    for (const who of [AUD, FO, MGR]) expect(await why(as(who, (db) => intervalDays(db))), who.role).toMatch(/^ERR_FORBIDDEN/);
    expect((await as(BOWN, (db) => intervalDays(db)))[s.item]).toBeUndefined();
  });
});

describe("follow-up calls", () => {
  it("no confirmed moment, no call; a 'telepon' moment gives one call per visit and day; nothing for a clinic stop", async () => {
    const s = await service();
    const none = await treated(s.v);
    expect((await h.admin.query(`select 1 from followup_calls where visit_id = $1`, [none.v])).rowCount).toBe(0);
    await rule(s.item, null, [{ day: 7, by: "telepon" }, { day: 14, by: "kontrol" }]);
    const t = await treated(s.v);
    expect((await h.admin.query(`select first_due_on::text as d, watched, state from followup_calls where visit_id = $1`, [t.v])).rows).toEqual([{ d: day(7), watched: false, state: "open" }]);
    const c = await treated(s.v, { outcome: "clinic_stop" });
    expect((await h.admin.query(`select 1 from followup_calls where visit_id = $1`, [c.v])).rowCount).toBe(0);
    const [next] = (await calls(NUR, "next")).filter((x) => x.patient_id === t.pid);
    expect(next).toMatchObject({ due_on: day(7), treated_on: day(0) });
    expect(await why(call(NUR, next.id, { result: "missed", seen: 0 }))).toBe("ERR_VERSION_CONFLICT:not_due");
    await expect(h.admin.query(`delete from followup_calls where id = $1`, [next.id])).rejects.toThrow(/never deleted/);
  });
  it("the front office calls with name and number only; every 'ya' becomes a complaint at its most urgent level", async () => {
    const c = await dueCall();
    const [fo] = (await calls(FO, "due")).filter((x) => x.id === c.id);
    expect(fo).toMatchObject({ patient_name: "Pasien Jarak", state: "open", missed: 0 });
    for (const k of ["treatments", "answers", "note", "watched", "doctor", "visit_id"]) expect(fo).not.toHaveProperty(k);
    expect(JSON.stringify(fo)).not.toContain(c.name);
    expect((await calls(NUR, "due")).find((x) => x.id === c.id)!.treatments).toContain(c.name);
    const k = key();
    const out = await call(FO, c.id, { result: "reached", answers: { ...no, luka: true, pandangan: true }, note: "Sejak tadi pagi" }, k);
    expect(out).toMatchObject({ state: "done", replayed: false });
    expect(await call(FO, c.id, { result: "reached", answers: { ...no, luka: true, pandangan: true }, note: "Sejak tadi pagi" }, k)).toMatchObject({ complaint_id: out.complaint_id, replayed: true });
    const task = (await h.admin.query(`select kind, triage, source, visit_id, summary from complaint_tasks where patient_id = $1`, [c.pid])).rows;
    expect(task).toEqual([{ kind: "klinis", triage: "merah", source: "followup_call", visit_id: c.v, summary: expect.stringMatching(/Pandangan terganggu.*Lepuh.*Sejak tadi pagi/) }]);
    expect(await why(call(NUR, c.id, { result: "missed", seen: 0 }))).toBe("ERR_VERSION_CONFLICT:call_closed");
    const audit = (await h.admin.query(`select reason_code, reason from audit_events where object_id = $1`, [c.id])).rows;
    expect(audit).toEqual([{ reason_code: "followup_call_reached", reason: null }]);
  });
  it("no complaint closes the call; an answer missing is refused", async () => {
    const c = await dueCall();
    const { napas: _, ...short } = no;
    expect(_).toBe(false);
    expect(await why(call(NUR, c.id, { result: "reached", answers: short }))).toBe("ERR_INVALID_INPUT:answers");
    expect(await call(NUR, c.id, { result: "reached", answers: no })).toMatchObject({ state: "done", complaint_id: null });
    expect((await calls(NUR, "closed")).map((x) => x.id)).toContain(c.id);
  });
  it("two missed calls: a message by hand and one more day, then the call closes", async () => {
    const c = await dueCall();
    expect(await why(call(FO, c.id, { result: "message_sent" }))).toBe("ERR_VERSION_CONFLICT:call_first");
    expect(await call(FO, c.id, { result: "missed", seen: 0 })).toMatchObject({ state: "open", missed: 1 });
    expect(await call(FO, c.id, { result: "missed", seen: 1 })).toMatchObject({ state: "open", missed: 2 });
    expect((await calls(FO, "due")).find((x) => x.id === c.id)).toMatchObject({ due_on: day(1), message_sent: false }); // stays in sight for the message
    await call(FO, c.id, { result: "message_sent" });
    expect(await why(call(FO, c.id, { result: "message_sent" }))).toBe("ERR_VERSION_CONFLICT:message_sent");
    expect((await calls(FO, "due")).map((x) => x.id)).not.toContain(c.id);
    expect(await why(call(FO, c.id, { result: "missed", seen: 0 }))).toBe("ERR_VERSION_CONFLICT:not_due");
    await nextDay(c.id);
    expect(await call(FO, c.id, { result: "missed", seen: 2 })).toMatchObject({ state: "unreached" });
  });
  it("after filler the doctor decides about a patient who was not reached", async () => {
    const c = await dueCall("filler");
    await call(NUR, c.id, { result: "missed", seen: 0 });
    expect(await call(NUR, c.id, { result: "missed", seen: 1 })).toMatchObject({ state: "waiting_doctor" });
    expect((await h.admin.query(`select recipient_role, branch_id from notifications where type = 'followup_unreached' and subject_id = $1`, [c.id])).rows).toEqual([{ recipient_role: "doctor", branch_id: A.b1 }]);
    for (const who of [NUR, FO]) expect(await why(as(who, (db) => decideCall(db, key(), c.id, { decision: "stopped", note: "Cukup" })))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(DOC, (db) => decideCall(db, key(), c.id, { decision: "stopped", note: "" })))).toMatch(/^ERR_INVALID_INPUT/);
    const k = key();
    await as(DOC, (db) => decideCall(db, k, c.id, { decision: "call_again", on: day(0) }));
    expect(await as(DOC, (db) => decideCall(db, k, c.id, { decision: "call_again", on: day(0) }))).toEqual({ replayed: true });
    expect((await calls(NUR, "due")).find((x) => x.id === c.id)).toMatchObject({ state: "open", missed: 0 });
    await call(NUR, c.id, { result: "missed", seen: 0 });
    await call(NUR, c.id, { result: "missed", seen: 1 });
    await as(DOC, (db) => decideCall(db, key(), c.id, { decision: "stopped", note: "Pasien sudah datang sendiri" }));
    expect(await why(as(DOC, (db) => decideCall(db, key(), c.id, { decision: "stopped", note: "Lagi" })))).toBe("ERR_VERSION_CONFLICT:decided");
  });
  it("one unanswered call noted by two people, or by a second click, counts once", async () => {
    const c = await dueCall("filler");
    const out = await Promise.all([why(call(NUR, c.id, { result: "missed", seen: 0 })), why(call(FO, c.id, { result: "missed", seen: 0 }))]);
    expect(out.sort()).toEqual(["ERR_VERSION_CONFLICT:missed_noted", "ok"]);
    expect((await calls(NUR, "due")).find((x) => x.id === c.id)).toMatchObject({ state: "open", missed: 1 }); // the doctor is not called yet
    const k = key();
    await call(FO, c.id, { result: "missed", seen: 1 }, k);
    expect(await call(FO, c.id, { result: "missed", seen: 1 }, k)).toMatchObject({ state: "waiting_doctor", missed: 2, replayed: true });
    for (const seen of [-1, 1.5, "1"]) expect(await why(call(NUR, (await dueCall()).id, { result: "missed", seen: seen as number })), String(seen)).toMatch(/^ERR_INVALID_INPUT/);
  });
  it("every sign at once with the longest note fits the complaint", async () => {
    const c = await dueCall();
    const all = Object.fromEntries(QUESTIONS.map((q) => [q.code, true]));
    expect(await call(FO, c.id, { result: "reached", answers: all, note: "x".repeat(500) })).toMatchObject({ state: "done" });
    const [t] = (await h.admin.query(`select triage, length(summary) as n from complaint_tasks where patient_id = $1`, [c.pid])).rows;
    expect(t.triage).toBe("merah");
    expect(t.n).toBeLessThanOrEqual(1000);
  });
  it("a call that cannot be planned never stops the end of a treatment; the failure is an event without content", async () => {
    const s = await service();
    await rule(s.item, null, [{ day: 1, by: "telepon" }]);
    await h.admin.query(`alter table followup_calls add constraint broken_for_test check (false) not valid`);
    try {
      const t = await treated(s.v);
      expect((await h.admin.query(`select state from treatment_executions where id = $1`, [t.e])).rows[0].state).toBe("finished");
      expect((await h.admin.query(`select payload from domain_events where type = 'FollowUpCallFailed' and aggregate_id = $1`, [t.e])).rows).toEqual([{ payload: { execution_id: t.e, error: "sqlstate_23514" } }]);
    } finally { await h.admin.query(`alter table followup_calls drop constraint broken_for_test`); }
  });
  it("refuses other roles, another branch and another clinic", async () => {
    const c = await dueCall();
    for (const who of [OWN, MGR, BC, TH, AUD]) {
      expect(await why(as(who, (db) => followUpCalls(db, "due"))), who.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(call(who, c.id, { result: "missed", seen: 0 })), who.role).toMatch(/^ERR_FORBIDDEN/);
    }
    for (const who of [NUR2, BNUR]) {
      expect((await calls(who, "due")).map((x) => x.id)).not.toContain(c.id);
      expect(await why(call(who, c.id, { result: "missed", seen: 0 }))).toMatch(/^ERR_NOT_FOUND/);
    }
    expect(await why(as(BFH, (db) => decideCall(db, key(), c.id, { decision: "stopped", note: "Bukan kami" })))).toMatch(/^ERR_NOT_FOUND/);
  });
  it("the questions of the form are the questions of the database", async () => {
    expect((await h.admin.query(`select code, triage, label from followup_call_questions() order by n`)).rows).toEqual(QUESTIONS.map((q) => ({ ...q })));
  });
});

describe("Jadwalkan Kontrol", () => {
  const line = async (visitId: string) => (await h.admin.query(`select l.id from invoice_lines l join invoices i on i.id = l.invoice_id where i.visit_id = $1`, [visitId])).rows[0].id as string;
  const plan = (who: P, l: string, d: string, k = key()) => as(who, (db) => scheduleControl(db, k, l, d));
  it("two confirmed moments give two free controls, until the last moment; nothing confirmed gives none", async () => {
    const s = await service();
    const before = await ready([s.v]);
    expect((await as(FO, (db) => controlLines(db, before.pid))).lines).toEqual([]);
    expect(await why(plan(FO, await line(before.v), day(7)))).toBe("ERR_VERSION_CONFLICT:no_control");
    await rule(s.item, null, [{ day: 14, by: "kontrol" }, { day: 30, by: "kontrol" }]);
    const t = await ready([s.v]);
    const l = await line(t.v);
    expect((await as(FO, (db) => controlLines(db, t.pid))).lines).toMatchObject([{ line_id: l, allowed: 2, left: 2, until: day(30), moments: [day(14), day(30)], here: true }]);
    expect(await why(plan(FO, l, day(31)))).toBe("ERR_INVALID_INPUT:control_date");
    const k = key();
    const first = await plan(FO, l, day(14), k);
    expect(first).toMatchObject({ valid_until: day(21) });
    expect(await plan(FO, l, day(14), k)).toMatchObject({ control_id: first.control_id, replayed: true });
    await plan(DOC, l, day(30));
    expect(await why(plan(FO, l, day(20)))).toBe("ERR_VERSION_CONFLICT:controls_used");
    expect((await as(DOC, (db) => controlLines(db, t.pid))).lines[0]).toMatchObject({ left: 0, number: null });
  });
  it("the service's own number stays when it is higher; an earlier bill keeps its rule", async () => {
    const s = await service("facial", { control_count: 3, control_validity_days: 60 });
    const old = await ready([s.v]);
    await rule(s.item, null, [{ day: 14, by: "kontrol" }], FH, key(), day(1)); // from tomorrow
    expect((await as(FO, (db) => controlLines(db, old.pid))).lines[0]).toMatchObject({ allowed: 3, until: day(60), moments: [] });
  });
  it("another day keeps the count and gives new 7 days; the first one stays in the history", async () => {
    const s = await service("facial", { control_count: 1, control_validity_days: 30 });
    const t = await ready([s.v]);
    const l = await line(t.v);
    const c = await plan(FO, l, day(5));
    const k = key();
    const m = await as(MGR, (db) => moveControl(db, k, c.control_id, day(10)));
    expect(m).toMatchObject({ control_date: day(10), valid_until: day(17) });
    expect(await as(MGR, (db) => moveControl(db, k, c.control_id, day(10)))).toMatchObject({ control_id: m.control_id, replayed: true });
    expect((await as(FO, (db) => controlLines(db, t.pid))).lines[0]).toMatchObject({ left: 0, controls: [{ id: c.control_id, state: "cancelled", moved: true }, { id: m.control_id, state: "scheduled", moved: false }] });
    expect(await why(as(FO, (db) => moveControl(db, key(), c.control_id, day(11))))).toBe("ERR_VERSION_CONFLICT:control_not_open");
    expect(await why(as(FO, (db) => moveControl(db, key(), m.control_id, day(10))))).toBe("ERR_INVALID_INPUT:same_date");
    // too late: outside the period; the plan that stood still stands
    expect(await why(as(FO, (db) => moveControl(db, key(), m.control_id, day(31))))).toBe("ERR_INVALID_INPUT:control_date");
    expect((await h.admin.query(`select state from consultation_controls where id = $1`, [m.control_id])).rows[0].state).toBe("scheduled");
    // roles, branches, clinics
    for (const who of [NUR, BC, AUD, FH]) {
      expect(await why(as(who, (db) => controlLines(db, t.pid))), who.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(as(who, (db) => moveControl(db, key(), m.control_id, day(12)))), who.role).toMatch(/^ERR_FORBIDDEN/);
    }
    expect((await as(FO2, (db) => controlLines(db, t.pid))).lines[0]).toMatchObject({ here: false, number: null }); // the bill of another branch stays there
    expect((await as(FO, (db) => controlLines(db, t.pid))).lines[0].number).toEqual(expect.any(String));
    for (const who of [FO2, BFO]) expect(await why(as(who, (db) => moveControl(db, key(), m.control_id, day(12))))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(BFO, (db) => controlLines(db, t.pid)))).toMatch(/^ERR_NOT_FOUND/);
  });
  it("a session of a package gives the free controls of its service, from the day it is done", async () => {
    const s = await service();
    await rule(s.item, null, [{ day: 14, by: "kontrol" }]);
    const pack = await as(OWN, (db) => publish(db, { kind: "package", code: `PK-${++seq}` }, { name: "Paket Jarak", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 900_000, validity_days: 365 } as never, "Paket uji"));
    await as(OWN, (db) => setPackageContents(db, key(), pack.versionId, [{ serviceItemId: s.item, count: 2 }]));
    const v = await ready([s.v], { bill: false });
    const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: v.pid }));
    await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: pack.itemId, quantity: 1 }]));
    await as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 900_000, cashTendered: 900_000 }]));
    const pkg = (await h.admin.query(`select id from packages where invoice_id = $1`, [invoiceId])).rows[0].id as string;
    expect((await as(FO, (db) => controlLines(db, v.pid))).lines).toEqual([]); // nothing was done yet
    await as(FO, (db) => reserveSession(db, key(), pkg, v.v));
    const { executionId } = await start(DOC, v.v, { planItemId: v.items[0] });
    await as(DOC, (db) => finishTreatment(db, key(), executionId, { outcome: "completed" }));
    const [l] = (await as(FO, (db) => controlLines(db, v.pid))).lines;
    expect(l).toMatchObject({ item: "Paket Jarak", allowed: 1, left: 1, until: day(14), moments: [day(14)] });
    await plan(FO, l.line_id, day(14));
    expect(await why(plan(FO, l.line_id, day(10)))).toBe("ERR_VERSION_CONFLICT:controls_used");
    // a session done on somebody else, or taken back, is not the buyer's treatment
    const other = await patient(A, A.b1);
    await off("package_sessions", () => h.admin.query(`update package_sessions set beneficiary_patient_id = $2 where package_id = $1 and state = 'redeemed'`, [pkg, other]));
    expect((await as(FO, (db) => controlLines(db, v.pid))).lines).toEqual([]);
  });
  it("two people plan the last control, or move the same one, at once: one wins and the count stays", async () => {
    const s = await service("facial", { control_count: 1, control_validity_days: 30 });
    const t = await ready([s.v]);
    const l = await line(t.v);
    expect((await Promise.all([why(plan(FO, l, day(5))), why(plan(MGR, l, day(6)))])).sort()).toEqual(["ERR_VERSION_CONFLICT:controls_used", "ok"]);
    const id = (await h.admin.query(`select id from consultation_controls where invoice_line_id = $1`, [l])).rows[0].id as string;
    expect((await Promise.all([FO, MGR].map((who, i) => why(as(who, (db) => moveControl(db, key(), id, day(9 + i))))))).sort()).toEqual(["ERR_VERSION_CONFLICT:control_not_open", "ok"]);
    expect((await h.admin.query(`select state, count(*)::int as n from consultation_controls where invoice_line_id = $1 group by 1 order by 1`, [l])).rows).toEqual([{ state: "cancelled", n: 1 }, { state: "scheduled", n: 1 }]);
  });
});

// 0344 (DECIDED-q-clinical C1, C2, C3, C7, C10, C11, C13): one confirmation takes the proposal over; it works in the branch whose doctor confirmed it.
describe("Angka Awal Klinis", () => {
  const seen = async (who = FH) => (await as(who, (db) => clinicalValues(db))).seen;
  const row = (item_id: string, sort: Sort, over: Record<string, unknown> = {}) => ({ item_id, sort, min_days: PROPOSAL[sort].minDays, moments: momentsOf(PROPOSAL[sort]), source: PROPOSAL[sort].source, ...over });
  const adopt = async (who: P, p: Partial<AdoptInput> = {}, k = key()) => { const s = p.seen ?? await seen(who); return as(who, (db) => adoptValues(db, k, who.branch!, { services: [], ...p, seen: s })); };
  const pairs = pairsFrom(Object.fromEntries(PAIR_LINES.map((l) => [l.code, l.days])));
  const rows = async (item: string) => (await h.admin.query(`select count(*)::int as n from service_interval_rules where item_id = $1`, [item])).rows[0].n as number;

  it("the list of the form and of the database are one list; every proposal and pair can be stored", async () => {
    const kinds = Object.fromEntries((await h.admin.query(`select s, pair_kind(s) as k from unnest($1::text[]) s`, [SORTS])).rows.map((x) => [x.s, x.k]));
    expect(kinds).toEqual({ facial: "facial", body: null, peel_light: "light", peel_medium: "heavy", microneedling: "light", laser_toning: "light", ipl_face: "light", hair_face: "light", hair_body: null, laser_other: "light",
      laser_ablative: "heavy", rf: "rf", hifu: "hifu", toxin: "toxin", filler: "filler", skin_booster: "booster", injection_other: null, infusion: null, threads: "threads" });
    for (const s of SORTS) { const p = PROPOSAL[s]; expect(momentsOf(p).length, s).toBeLessThanOrEqual(3); expect(p.source !== null, s).toBe(p.minDays !== null || momentsOf(p).length > 0); }
    expect(new Set(PAIR_LINES.flatMap((l) => l.pairs)).size).toBe(PAIR_LINES.flatMap((l) => l.pairs).length); // no pair twice
    expect(sortsOf("peeling_chemical", [])).toEqual(["peel_light", "peel_medium"]);
    expect(sortsOf(null, ["hifu"])).toEqual(["hifu"]);
    expect(sortsOf("facial", ["facial_machine"])).toEqual(["facial"]);
    for (const d of ["rf", "hifu"]) expect(sortsOf("facial", [d])).toEqual([d]); // kept under Facial, known by the device
  });

  it("one press writes every row with name, source and sort, the pairs, the kit, the filler answer and the start day of the papers; a second press writes nothing more", async () => {
    const a = await service("microneedling"); const b = await service("filler", { delegation: "Dokter" });
    const before = await as(FH, (db) => clinicalValues(db));
    expect(before).toMatchObject({ licensed: true, adopted: null, pairs: null, kit: null, rescue: null, hold_from: null });
    expect(before.services.find((x) => x.item_id === a.item)).toMatchObject({ sort: null, rule: null, category: "microneedling", aftercare: true });
    expect((await as(FH, (db) => clinicalValuesOpen(db)))).toMatchObject([{ branch_id: A.b1, adopted: false, rescue: "missing", kit_never: true }]);
    const k = key();
    const p = { seen: before.seen, services: [row(a.item, "microneedling"), row(b.item, "filler")], pairs, pairs_source: PAIRS_SOURCE, kit: { place: "Ruang tindakan", contents: "Adrenalin 1 mg/mL: 4 ampul" },
      rescue: { kind: "hospital" as const, hospital: "RS Sintetis", phone: "021 555 0101", minutes: 20, asked_on: day(-1), contact: "Perawat IGD" }, hold_from: day(14) };
    const one = await adopt(FH, p, k);
    expect(await adopt(FH, p, k)).toEqual({ adoptionId: one.adoptionId, replayed: true });
    expect(await why(adopt(FH, p))).toBe("ERR_VERSION_CONFLICT:interval_changed"); // the same page, sent as new
    expect(await rows(a.item)).toBe(1);
    const now = await as(FH, (db) => clinicalValues(db));
    expect(now).toMatchObject({ pairs: { here: true, pairs }, kit: { place: "Ruang tindakan" }, rescue: { kind: "hospital", hospital: "RS Sintetis", minutes: 20, due: false }, hold_from: day(14) });
    expect(now.adopted?.by).toBeTruthy();
    expect(now.services.find((x) => x.item_id === b.item)).toMatchObject({ sort: "filler", rule: { min_days: 14, here: true, moments: [{ day: 1, by: "telepon" }, { day: 3, by: "telepon" }, { day: 14, by: "kontrol" }] } });
    const [open] = await as(FH, (db) => clinicalValuesOpen(db));
    expect(open).toMatchObject({ adopted: true, newer: 0, rescue: "hospital" });
    for (const t of ["treatment_pair_rules", "filler_rescue_answers", "clinical_values_adopted"]) {
      await expect(h.admin.query(`delete from ${t}`), t).rejects.toThrow(/never changed or deleted/);
      expect((await as(FH, (db) => db.query(`select has_table_privilege(current_user, $1, 'select') as r`, [t]))).rows[0].r, t).toBe(false);
    }
    expect((await h.admin.query(`select recipient_role, branch_id from notifications where type = 'clinical_values_changed' and subject_id = $1`, [one.adoptionId])).rows).toEqual([{ recipient_role: "facility_head", branch_id: A.b2 }]);
  });

  it("works in the branch that confirmed it; another branch takes it over with one press and keeps it when the first one changes a number later", async () => {
    const s = await service("microneedling");
    const t = await treated(s.v, { ago: 10 });
    await adopt(FH, { services: [row(s.item, "microneedling")] });
    expect(await as(FO, (db) => bookingEarly(db, t.pid, s.v, day(0)))).toEqual({ days: 10, from: day(18) });
    expect(await as(FO2, (db) => bookingEarly(db, t.pid, s.v, day(0)))).toBeNull();
    expect((await as(FH2, (db) => clinicalValues(db))).services.find((x) => x.item_id === s.item)?.rule).toMatchObject({ min_days: 28, here: false });
    expect((await as(FH2, (db) => clinicalValuesOpen(db)))[0].newer).toBeGreaterThan(0);
    await adopt(FH2);
    expect(await as(FO2, (db) => bookingEarly(db, t.pid, s.v, day(0)))).toEqual({ days: 10, from: day(18) });
    expect((await as(FH2, (db) => clinicalValuesOpen(db)))[0]).toMatchObject({ adopted: true, newer: 0 });
    await rule(s.item, 42); // the first branch, on Jarak Perawatan
    expect(await as(FO, (db) => bookingEarly(db, t.pid, s.v, day(0)))).toEqual({ days: 10, from: day(32) });
    expect(await as(FO2, (db) => bookingEarly(db, t.pid, s.v, day(0)))).toEqual({ days: 10, from: day(18) });
    expect((await as(FH, (db) => clinicalValues(db))).services.find((x) => x.item_id === s.item)?.sort).toBe("microneedling"); // the sort stays
    // a number confirmed before this page keeps working at every branch
    const old = await service("facial");
    await h.admin.query(`insert into service_interval_rules (tenant_id, item_id, min_days, source, effective_from, confirmed_by, confirmed_as, everywhere) values ($1, $2, 21, 'Manual alat', $3, $4, 'facility_head', true)`, [A.tenantId, old.item, day(-1), FH.staffId]);
    const o = await treated(old.v, { ago: 5 });
    expect(await as(FO2, (db) => bookingEarly(db, o.pid, old.v, day(0)))).toMatchObject({ days: 5 });
  });

  it("all rows or none; refuses other roles, another branch, another clinic, a facility head without a doctor's licence, and what cannot be", async () => {
    const a = await service("microneedling"); const b = await service("toxin");
    const good = [row(a.item, "microneedling"), row(b.item, "toxin")];
    const s = await seen();
    for (const who of [OWN, DOC, NUR, MGR, FO, AUD]) {
      expect(await why(as(who, (db) => adoptValues(db, key(), A.b1, { seen: s, services: good }))), who.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(as(who, (db) => clinicalValues(db))), who.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(as(who, (db) => setRescue(db, key(), A.b1, { kind: "not_offered" }))), who.role).toMatch(/^ERR_FORBIDDEN/);
    }
    for (const who of [DOC, NUR, FO, AUD]) expect(await why(as(who, (db) => clinicalValuesOpen(db))), who.role).toMatch(/^ERR_FORBIDDEN/);
    expect((await as(OWN, (db) => clinicalValuesOpen(db))).map((x) => x.branch_id).sort()).toEqual([A.b1, A.b2].sort());
    expect((await as(BOWN, (db) => clinicalValuesOpen(db))).map((x) => x.branch_id)).toEqual([B.b1, B.b2].sort((x, y) => (x === B.b1 ? -1 : y === B.b1 ? 1 : 0)));
    expect(await why(as(FH2, (db) => adoptValues(db, key(), A.b1, { seen: s, services: good })))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(adopt(BFH, { services: good }))).toMatch(/^ERR_NOT_FOUND/);
    expect((await as(BFH, (db) => clinicalValues(db))).services.map((x) => x.item_id)).not.toContain(a.item);
    const nurseHead = await person(A, "facility_head", A.b1);
    const noLicence = "ERR_INVALID_INPUT:doctor_licence";
    expect(await why(adopt(nurseHead, { services: good }))).toBe(noLicence);
    await credential(A, nurseHead, "perawat", A.b1);
    expect(await why(adopt(nurseHead, { services: good }))).toBe(noLicence); // licensed, but no doctor
    expect(await why(as(nurseHead, async (db) => setIntervalRule(db, key(), a.item, { minDays: 28, moments: [], source: "Manual alat", from: day(0), seen: null })))).toBe(noLicence);
    expect(await as(nurseHead, (db) => intervalRule(db, a.item))).toMatchObject({ licensed: false });
    // 0398: a nurse's valid licence and a doctor's SIP without a doctor's STR are no doctor's licence together
    const sip = (await h.admin.query(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, 'sip', $3, 'Konsil Kesehatan', 'dokter', $4, '2024-01-01', '2099-12-31', $5) returning id`, [A.tenantId, nurseHead.staffId, `NO-${++n}`, A.b1, OWN.staffId])).rows[0].id as string;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [sip, FH.staffId]);
    expect(await why(adopt(nurseHead, { services: good }))).toBe(noLicence);
    expect(await why(as(nurseHead, (db) => setRescue(db, key(), A.b1, { kind: "not_offered" })))).toBe(noLicence);
    const bad = (x: Partial<AdoptInput>) => why(adopt(FH, x));
    expect(await bad({ services: [good[0], row(b.item, "toxin", { min_days: 0 })] })).toBe("ERR_INVALID_INPUT:min_days");
    expect(await bad({ services: [good[0], row(b.item, "toxin", { sort: "sulam" })] })).toBe("ERR_INVALID_INPUT:sort");
    expect(await bad({ services: [good[0], good[0]] })).toBe("ERR_INVALID_INPUT:values");
    expect(await bad({ services: [good[0]], pairs: { "filler>light": 0 }, pairs_source: "Sumber" })).toBe("ERR_INVALID_INPUT:pairs");
    expect(await bad({ services: [good[0]], pairs: { "filler>gigi": 7 }, pairs_source: "Sumber" })).toBe("ERR_INVALID_INPUT:pairs");
    expect(await bad({ services: [good[0]], rescue: { kind: "own", product: "Penawar", license_no: "NA18240100001" } })).toBe("ERR_INVALID_INPUT:rescue_cosmetic");
    expect(await bad({ services: [good[0]], rescue: { kind: "hospital", hospital: "RS Sintetis", phone: "021 555", minutes: 20, asked_on: day(1), contact: "Perawat" } })).toBe("ERR_INVALID_INPUT:rescue_asked_on");
    expect(await bad({ services: [good[0]], rescue: { kind: "hospital", hospital: "RS Sintetis" } as never })).toMatch(/^ERR_INVALID_INPUT/);
    expect(await bad({ services: [good[0]], hold_from: day(-1) })).toBe("ERR_INVALID_INPUT:from");
    expect(await bad({ services: [good[0]], hold_from: null as never })).toBe("ERR_INVALID_INPUT:hold_from"); // null would end the waiting of the clinic
    for (const no of ["BPOM NA18240100001", "NA/18240100001"]) expect(await bad({ rescue: { kind: "own", product: "Penawar", license_no: no } }), no).toBe("ERR_INVALID_INPUT:rescue_cosmetic");
    expect(await rows(a.item)).toBe(0); // none of them left a row
    // two doctors, or two tabs, at once: one wins, the other sees a change
    expect((await Promise.all([why(as(FH, (db) => adoptValues(db, key(), A.b1, { seen: s, services: good }))), why(as(FH, (db) => adoptValues(db, key(), A.b1, { seen: s, services: good })))])).sort()).toEqual(["ERR_VERSION_CONFLICT:interval_changed", "ok"]);
  });

  it("a different treatment before: the desk reads a day and no name, the room reads which one; the reason is kept", async () => {
    const f = await service("filler"); const l = await service("laser_non_ablative"); const body = await service("body_treatment");
    const t = await treated(f.v, { ago: 8 });
    const desk = (v: string, d = day(0), who = FO) => as(who, (db) => bookingEarly(db, t.pid, v, d));
    expect(await desk(l.v)).toBeNull(); // a service without a sort takes part in no pair
    await adopt(FH, { services: [row(f.item, "filler"), row(l.item, "laser_toning"), row(body.item, "body")], pairs, pairs_source: PAIRS_SOURCE });
    expect(await desk(l.v)).toEqual({ days: 8, from: day(20), other: true });
    expect(await desk(l.v, day(20))).toBeNull();
    expect(await desk(body.v)).toBeNull();
    expect(await desk(f.v)).toEqual({ days: 8, from: day(6) }); // the own interval, without `other`
    const next = await ready([l.v, body.v], { pid: t.pid });
    const d = await as(NUR, (db) => visitIntervals(db, next.v));
    expect(d.pairs).toEqual({ [next.items[0]]: { name: `Layanan ${f.code}`, days: 8, min_days: 28, last_on: day(-8), from: day(20) } });
    expect(d.early[next.items[0]]).toBeUndefined();
    expect(d.adopted).toBe(true);
    const x = await as(DOC, (db) => startWithReason(db, key(), next.v, { planItemId: next.items[0], performerId: DOC.staffId, identityConfirmed: true }, "Area lain"));
    expect((await h.admin.query(`select rule_id, pair_rule_id is not null as pair, days, last_on::text as d from treatment_interval_reasons where execution_id = $1`, [x.executionId])).rows).toEqual([{ rule_id: null, pair: true, days: 8, d: day(-8) }]);
    // off for one pair: the days are empty
    const less = pairsFrom(Object.fromEntries(PAIR_LINES.map((p) => [p.code, p.code === "filler_skin" ? null : p.days])));
    await adopt(FH, { pairs: less, pairs_source: PAIRS_SOURCE });
    expect(await desk(l.v)).toBeNull();
  });

  it("a call on a closed day moves to the next open day; filler day 1 stays and is on the list the day before", async () => {
    const f = await service("filler"); const m = await service("microneedling");
    await adopt(FH, { services: [row(f.item, "filler"), row(m.item, "microneedling", { moments: [{ day: 1, by: "telepon" }, { day: 2, by: "telepon" }], source: "Uji" })] });
    const closed = [day(1), day(2)];
    for (const d of closed) await h.admin.query(`insert into branch_closures (tenant_id, branch_id, closed_on, reason, created_by) values ($1, $2, $3, 'Libur uji', $4)`, [A.tenantId, A.b1, d, MGR.staffId]);
    try {
      const a = await treated(m.v); const b = await treated(f.v);
      const due = async (v: string) => (await h.admin.query(`select first_due_on::text as d from followup_calls where visit_id = $1 order by 1`, [v])).rows.map((x) => x.d);
      expect(await due(a.v)).toEqual([day(3)]); // both moments meet on the first open day: one call
      expect(await due(b.v)).toEqual([day(1), day(3)]);
      const today = await calls(NUR, "due");
      const c = today.find((x) => x.patient_id === b.pid)!;
      expect(c).toMatchObject({ due_on: day(1), ahead: true });
      expect((await calls(NUR, "next")).filter((x) => x.patient_id === b.pid).map((x) => x.due_on)).toEqual([day(3)]);
      expect(today.some((x) => x.patient_id === a.pid)).toBe(false);
      expect(await why(call(NUR, c.id, { result: "reached", answers: no }))).toBe("ok");
    } finally {
      await h.admin.query(`delete from branch_closures where tenant_id = $1 and reason = 'Libur uji'`, [A.tenantId]);
    }
  });

  it("a kit list, filler answer or start day changed in another tab refuses the confirmation (0398)", async () => {
    const change: Partial<AdoptInput>[] = [{ kit: { place: "Ruang tindakan", contents: "Adrenalin 1 mg, 5 ampul" } }, { rescue: { kind: "not_offered" } }, { hold_from: day(30) }];
    for (const x of change) {
      const old = await seen(), other = await seen(FH2);
      await adopt(FH, x);
      expect(await why(adopt(FH, { ...x, seen: old })), Object.keys(x)[0]).toBe("ERR_VERSION_CONFLICT:interval_changed");
      expect(await seen(FH2)).toBe(other); // another branch's own parts disturb nobody
    }
  });

  it("a clinic that is being set up confirms everything before it opens; one that has left nothing (0398)", async () => {
    const C = await tenant("onboarding");
    const boss = await person(C, "owner"); const head = await person(C, "facility_head", C.b1);
    await credential(C, head, "dokter", C.b1, boss, await person(C, "admin_pusat"));
    const all: Partial<AdoptInput> = { pairs, pairs_source: PAIRS_SOURCE, kit: { place: "Ruang tindakan", contents: "Adrenalin 1 mg" }, rescue: { kind: "not_offered" }, hold_from: day(14) };
    expect(await why(adopt(head, all))).toBe("ok");
    expect(await as(head, (db) => clinicalValues(db))).toMatchObject({ kit: { place: "Ruang tindakan" }, hold_from: day(14), rescue: { kind: "not_offered" } });
    const s = await seen(head);
    await h.admin.query(`update tenants_registry set lifecycle_state = 'exit' where id = $1`, [C.tenantId]);
    expect(await why(adopt(head, { seen: s, rescue: { kind: "not_offered" } }))).toMatch(/^ERR_(TENANT_SUSPENDED|FORBIDDEN)/);
  });

  it("the extra day after two missed calls is an open day: not again on the same day, and not on a closed one", async () => {
    const c = await dueCall();
    await h.admin.query(`insert into branch_closures (tenant_id, branch_id, closed_on, reason, created_by) values ($1, $2, $3, 'Libur uji', $4)`, [A.tenantId, A.b1, day(1), MGR.staffId]);
    try {
      await call(FO, c.id, { result: "missed", seen: 0 });
      await call(FO, c.id, { result: "missed", seen: 1 });
      expect((await calls(FO, "due")).find((x) => x.id === c.id)).toMatchObject({ due_on: day(2), ahead: false });
      expect(await why(call(FO, c.id, { result: "missed", seen: 2 }))).toBe("ERR_VERSION_CONFLICT:not_due");
    } finally {
      await h.admin.query(`delete from branch_closures where tenant_id = $1 and reason = 'Libur uji'`, [A.tenantId]);
    }
  });

  it("the room reads pregnancy also when the patient's answer is the same as at the last visit, and a doctor's correction once", async () => {
    const f = await service("filler"); const pid = await patient(A, A.b1);
    const visit = async (facts: Record<string, unknown>[]) => {
      const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [A.tenantId, A.b1, pid, FO.staffId])).rows[0].id as string;
      const { intakeId } = await as(BC, (db) => openIntake(db, key(), v));
      expect(await as(BC, (db) => saveIntake(db, key(), intakeId, { complaint: "Kontrol", facts }))).toMatchObject({ ok: true });
      await as(BC, (db) => sendIntake(db, key(), intakeId));
      return { v, close: () => h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v]) };
    };
    const said = async (v: string) => (await as(NUR, (db) => roomNotes(db, v))).advice?.pregnancy;
    await adopt(FH, { services: [row(f.item, "filler")] });
    const one = await visit([{ kind: "pregnancy", value: "Hamil 3 bulan" }]);
    expect(await said(one.v)).toEqual(["Hamil 3 bulan"]);
    await one.close();
    const two = await visit([{ kind: "pregnancy", value: "Hamil 3 bulan" }]);
    expect(await said(two.v)).toEqual(["Hamil 3 bulan"]);
    const { examId } = await as(DOC, (db) => openExam(db, key(), two.v));
    const fact = (await h.admin.query(`select id from intake_facts where patient_id = $1 and kind = 'pregnancy'`, [pid])).rows[0].id as string;
    await h.admin.query(`insert into intake_verifications (tenant_id, branch_id, examination_id, fact_id, decision, corrected_value, provenance, verified_by) values ($1, $2, $3, $4, 'corrected', 'Menyusui', 'clinician_verified', $5)`, [A.tenantId, A.b1, examId, fact, DOC.staffId]);
    expect(await said(two.v)).toEqual(["Menyusui"]);
  });

  it("the room reads the filler answer and how the session before ended", async () => {
    const f = await service("filler");
    await as(FH, (db) => setRescue(db, key(), A.b1, { kind: "own", product: "Hyaluronidase injeksi", license_no: "DKI0000000001A1" }));
    const t = await treated(f.v);
    expect(await as(NUR, (db) => roomNotes(db, t.v))).toMatchObject({ rescue: { kind: "own", license_no: "DKI0000000001A1", due: false } });
    expect(await why(as(NUR2, (db) => roomNotes(db, t.v)))).toMatch(/^ERR_NOT_FOUND/);
    await off("filler_rescue_answers", () => h.admin.query(`update filler_rescue_answers set confirmed_at = confirmed_at - interval '7 months' where branch_id = $1`, [A.b1]));
    expect((await as(FH, (db) => clinicalValuesOpen(db)))[0].rescue).toBe("due");
    // what the patient said stands beside the treatment only in a branch that confirmed the advice
    expect((await as(NUR, (db) => roomNotes(db, t.v))).advice).toEqual({ pregnancy: [], answers: {} });
    const x = await treated((await service("filler")).v, { branch: "b" } as never).catch(() => null);
    expect(x === null || x.v !== t.v).toBe(true);
  });
});
